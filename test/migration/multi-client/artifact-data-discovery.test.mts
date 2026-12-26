import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { until } from "../../../apps/api/test/fixture.mts";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const declaration = { db: { rules: [
  { path: "scores/owner", read: "owner" },
  { path: "scores/open", write: "interact" },
] } };
const pageHtml = (heading: string, link = "", image = "") => `<!doctype html><title>Data discovery fixture</title>
<h1>${heading}</h1>${link}${image}<output></output>
<script>
  const output = document.querySelector("output");
  const reference = "scores/open";
  window.discoverData = async () => {
    const db = await window.reslope.use("db");
    if (!db) { output.textContent = "Unavailable"; return; }
    const doc = db.doc(reference);
    const [visible, privateRow] = await Promise.all([doc.get(), db.doc("scores/owner").get()]);
    output.textContent = String(visible.data()?.score);
    output.dataset.owner = String(privateRow.exists);
    output.dataset.write = await db.doc("notes/page").set({ score: 99 }).then(() => "saved", error => error.code);
    window.stopData = doc.onSnapshot(snapshot => { output.dataset.live = String(snapshot.data()?.score); },
      error => { output.dataset.subscriptionError = error.code; });
    window.readData = async () => {
      output.dataset.read = await doc.get().then(snapshot => String(snapshot.data()?.score), error => error.code);
    };
  };
  window.startupData = window.discoverData();
</script>`;

for (const mount of ["", "/migration"]) {
  test("Reader discovery, relative navigation and guest access at " + (mount || "/"), {
    timeout: 120_000,
    skip: !!process.env.RESLOPE_MULTI_CLIENT_URL && "Requires the disposable managed deployment",
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, {
      guestSignIn: true, operatorFixture: true,
    });
    const owner = await browser.newPage();
    const guestContext = await signedOutContext(browser, publicUrl);
    const guest = await guestContext.newPage();

    async function signIn(page: Page, role: string) {
      const query = new URLSearchParams({ return_to: mount + "/", ...(role === "guest" && { guest: "1" }) });
      await openPage(page, publicUrl + "/api/auth/login?" + query);
      const account = `button[name=account][value=${role}]`;
      await page.waitForSelector(account);
      await Promise.all([page.waitForNavigation(), page.click(account)]);
      const status = await json(page, "/api/v1/auth/me");
      assert.equal(status.user?.email, role === "guest" ? "guest@outside.example.test" : "owner@team.example.test");
      return status.user;
    }

    async function http(page: Page, path: string, method = "GET", body?: any, headers = {}) {
      return page.evaluate(async ({ url, method, body, headers }: { url: any; method: any; body: any; headers: any }) => {
        const response = await fetch(url, { method, headers, body });
        const text = await response.text();
        return { status: response.status, data: text ? JSON.parse(text) : null };
      }, { url: publicUrl + path, method, body, headers });
    }

    async function json(page: Page, path: string, method?: any, body?: any) {
      const response = await http(page, path, method, JSON.stringify(body),
        { "content-type": "application/json", "idempotency-key": crypto.randomUUID() });
      assert.ok(response.status >= 200 && response.status < 300, JSON.stringify({ path, ...response }));
      return response.data;
    }

    async function publish(body: any) {
      const result = await json(owner, "/api/v1/publications", "POST", body);
      if (result.slug) return result;
      assert.ok(result.versionId, JSON.stringify(result));
      return until(async () => {
        const job = await json(owner, "/api/v1/uploads/" + result.versionId);
        assert.notEqual(job.status, "failed", JSON.stringify(job));
        return job.status === "completed" && job.result;
      }, "fixture package publication");
    }

    function seeRequests(tab: Page, endpoint: any) {
      const requests: any[] = [];
      tab.on("request", (request: any) => {
        const url = new URL(request.url());
        if (url.origin === new URL(publicUrl).origin && ["/data", "/data/read", "/data/write"].some(
          suffix => url.pathname === mount + endpoint + suffix)) {
          requests.push({ path: url.pathname, version: url.searchParams.get("version_id"),
            share: request.headers()["x-artifact-share"] });
        }
      });
      return requests;
    }

    async function iframe(tab: Page, url: any) {
      await openPage(tab, url);
      const element = await tab.waitForSelector("iframe.fs-frame", { timeout: 8000 });
      assert.equal(await element!.evaluate((frame: any) => frame.contentDocument), null);
      assert.equal(await element!.evaluate((frame: any) => frame.sandbox.contains("allow-same-origin")), false);
      return await element!.contentFrame();
    }

    async function output(frame: Frame, heading: string, ownerVisible: any) {
      await frame.waitForFunction(() => document.querySelector("output")?.dataset.live === "42", { timeout: 8000 });
      assert.equal(await frame.$eval("h1", (el: any) => el.textContent), heading);
      assert.deepEqual(await frame.$eval("output", (el: any) => [el.textContent, el.dataset.write, el.dataset.owner]),
        ["42", ownerVisible ? "saved" : "not_granted", String(ownerVisible)]);
    }

    async function follow(frame: Frame, selector: string) {
      await frame.waitForSelector(selector);
      const [response] = await Promise.all([
        frame.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 8000 }),
        frame.$eval(selector, (anchor: any) => anchor.click()),
      ]);
      assert.equal(response?.status(), 200);
      assert.match(response.headers()["content-security-policy"], /^sandbox /);
    }

    async function seed(endpoint: any) {
      await json(owner, endpoint + "/data/write", "POST", {
        action: "batch", writes: ["open", "owner"].map(key => ({ action: "set", path: "scores/" + key, data: { score: 42 } })),
      });
    }

    await signIn(owner, "owner");
    const guestUser = await signIn(guest, "guest");
    const { versionId: uploadId } = await json(owner, "/api/v1/uploads", "POST", { title: "Slow database discovery" });
    const upload = "/api/v1/uploads/" + uploadId + "/files/";
    for (const [name, bytes] of [
      ["index.html", Buffer.from(pageHtml("Slow discovery", '<a id="continue" href="next.html">Continue</a>', '<img alt="" src="slow.gif">'))],
      ["next.html", Buffer.from(pageHtml("Next page"))],
      ["slow.gif", Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")],
    ] as [string, Buffer][]) {
      const status = await owner.evaluate(async ({ url, bytes }) => (await fetch(url, {
        method: "PUT", body: new Uint8Array(bytes),
      })).status, { url: publicUrl + upload + name, bytes: [...bytes] });
      assert.equal(status, 200);
    }
    const slowSite = await publish({
      title: "Slow database discovery", visibility: "public", capabilities: declaration, upload_id: uploadId,
    });
    const slowEndpoint = "/api/v1/artifacts/" + slowSite.slug;
    const slowReader = publicUrl + "/s/" + slowSite.slug;
    await seed(slowEndpoint);

    const slow = await browser.newPage();
    const slowRequests = seeRequests(slow, slowEndpoint);
    let releaseImage!: (value?: unknown) => void;
    const imageGate = new Promise(resolve => { releaseImage = resolve; });
    let imageRequestCount = 0;
    let discoveryAttempts = 0;
    await slow.setRequestInterception(true);
    slow.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/slow.gif")) {
        imageRequestCount++;
        return imageGate.then(() => request.continue());
      }
      if (url.pathname === mount + slowEndpoint + "/data" && ++discoveryAttempts === 1) {
        return request.respond({ status: 503, contentType: "application/json", body: '{"error":"Fixture outage"}' });
      }
      return request.continue();
    });
    const slowFrame = await iframe(slow, slowReader + "?imageCache=0");
    try {
      await slowFrame!.waitForFunction(() => !!window.startupData && document.readyState === "interactive", { timeout: 8000 });
      const started = Date.now();
      await delay(11_000);
      assert.ok(Date.now() - started > 10_000);
      assert.equal(await slowFrame!.evaluate(() => document.readyState), "interactive");
      assert.equal(imageRequestCount, 1);
      assert.equal(discoveryAttempts, 0);
      assert.equal(await slowFrame!.$eval("output", (el: any) => el.textContent), "");
    } finally {
      releaseImage();
    }
    await slowFrame!.waitForFunction(() => document.querySelector("output")?.textContent === "Unavailable", { timeout: 8000 });
    assert.equal(discoveryAttempts, 1);
    await slowFrame!.waitForFunction(() => document.querySelector("img")!.naturalWidth === 1);
    await slowFrame!.evaluate(() => window.discoverData());
    await output(slowFrame!, "Slow discovery", true);
    assert.equal(discoveryAttempts, 2);
    await follow(slowFrame!, "#continue");
    await output(slowFrame!, "Next page", true);
    assert.equal(discoveryAttempts, 3);
    assert.ok(slowRequests.every(read => read.version === slowSite.versionId && read.share === undefined));
    await slowFrame!.goto(publicUrl + "/api/preview/" + slowSite.slug + "/next.html");
    await slowFrame!.waitForFunction(() => document.querySelector("output")?.textContent === "Unavailable", { timeout: 3000 });
    assert.equal(discoveryAttempts, 3);
    await slow.close();

    const guestReader = await iframe(guest, slowReader);
    await output(guestReader!, "Slow discovery", false);
    const dataWrite = JSON.stringify({ action: "set", path: "scores/open", data: { score: 99 } });
    const refused = await http(guest, slowEndpoint + "/data/write?version_id=" + slowSite.versionId, "POST",
      dataWrite, { "content-type": "application/json" });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.code, "invalid_argument");
    await guestReader!.evaluate(() => window.readData());
    assert.equal(await guestReader!.$eval("output", (el: any) => el.dataset.read), "42");
    await follow(guestReader!, "#continue");
    await output(guestReader!, "Next page", false);
    const moderationPath = "/api/v1/admin/artifacts/" + slowSite.slug;
    await json(owner, moderationPath, "PATCH", { takenDown: true, reason: "Reader discovery fixture" });
    await assertInvalidated(guestReader!, 410);
    await json(owner, moderationPath, "PATCH", { takenDown: false });

    const scopePath = "/api/v1/me/sharing/scopes";
    const scope = { folderId: null, enabled: true, policy: { audience: "login", comments: true } };
    const preview = await json(owner, scopePath, "POST", scope);
    await json(owner, scopePath, "POST", { ...scope, confirmation: preview.confirmation });
    const { url: collectionPath } = await json(owner, scopePath);
    await openPage(owner, publicUrl + collectionPath);
    const inCollection = `a[href*="/s/${slowSite.slug}?collection="]`;
    await owner.waitForSelector(inCollection);
    assert.equal(await owner.$("iframe.fs-frame"), null);
    const collectionRequests = seeRequests(owner, slowEndpoint);
    await owner.click(inCollection);
    const fromCollection = await owner.waitForSelector("iframe.fs-frame");
    await output(await fromCollection!.contentFrame(), "Slow discovery", true);
    assert.ok(collectionRequests.length >= 4);
    assert.ok(collectionRequests.every(read => read.version === slowSite.versionId && read.share === undefined));

    const raw = await browser.newPage();
    const noRequests = seeRequests(raw, slowEndpoint);
    await openPage(raw, publicUrl + "/api/preview/" + slowSite.slug + "/");
    const rawFrame = raw.mainFrame();
    await rawFrame.waitForFunction(() => document.querySelector("output")?.textContent === "Unavailable", { timeout: 3000 });
    assert.deepEqual(await rawFrame.evaluate(() =>
      Promise.all(["db", "user", "permissions"].map(name => window.reslope.use(name)))), [null, null, null]);
    await follow(rawFrame, "#continue");
    await rawFrame.waitForFunction(() => document.querySelector("output")?.textContent === "Unavailable", { timeout: 3000 });
    assert.deepEqual(noRequests, []);
    await raw.close();

    const packageFiles = (revision: any) => [
      { path: "reports/index.html", content: pageHtml(`${revision} first`, '<a id="continue" href="./next.htm?sort=1#note">Continue</a>') },
      { path: "reports/next.htm", content: pageHtml(`${revision} next`, '<a id="back" href="index.html">Back</a><p id="note">Notes</p>') },
    ];
    const pinned = await publish({
      title: "Package database reader", visibility: "private", capabilities: declaration, files: packageFiles("Pinned"),
    });
    const endpoint = "/api/v1/artifacts/" + pinned.slug;
    await seed(endpoint);
    async function createShare(label: string) {
      const link = await json(owner, endpoint + "/shares", "POST",
        { policy: "people", mode: "view", versionId: pinned.versionId, label });
      await json(owner, endpoint + "/shares/" + link.share.id, "PATCH", { grants: [{ email: guestUser.email }] });
      return link;
    }
    const share = await createShare("Revocation fixture");
    const administrativeShare = await createShare("Account cleanup fixture");
    const updated = await publish({
      slug: pinned.slug, expected_version: pinned.versionId, capabilities: declaration, files: packageFiles("Current"),
    });

    async function traverse(tab: Page, url: any, revision: any, version: any, shareToken?: string) {
      await tab.goto("about:blank"); // The page before may still refresh after its own write.
      const requests = seeRequests(tab, endpoint);
      const frame = await iframe(tab, url);
      await frame!.waitForSelector('[data-expand="true"]');
      await frame!.$eval('[data-expand="true"]', (button: any) => button.click());
      await follow(frame!, 'a[href="reports/index.html"]');
      await output(frame!, revision + " first", !shareToken);
      await follow(frame!, "#continue");
      assert.equal(new URL(frame!.url()).search, "?sort=1");
      assert.equal(new URL(frame!.url()).hash, "#note");
      await output(frame!, revision + " next", !shareToken);
      await follow(frame!, "#back");
      await output(frame!, revision + " first", !shareToken);
      assert.ok(requests.length >= 12);
      assert.ok(requests.every(read => read.version === version && read.share === shareToken && !(shareToken && read.path.endsWith("/write"))));
      assert.ok(!new URL(frame!.url()).searchParams.has("__artifact_data_reader"));
      if (shareToken) assert.ok(!frame!.url().includes(shareToken));
      return frame;
    }

    await traverse(owner, publicUrl + "/s/" + pinned.slug, "Current", updated.versionId);
    await traverse(owner, publicUrl + "/s/" + pinned.slug + "?version=" + pinned.versionId, "Pinned", pinned.versionId);
    assert.equal((await guest.goto(publicUrl + "/s/" + pinned.slug))!.status(), 403);
    assert.equal(await guest.$("iframe.fs-frame"), null);
    assert.equal((await http(guest, endpoint + "/data?version_id=" + pinned.versionId)).status, 404);
    const shared = await traverse(guest, publicUrl + "/v/" + share.token, "Pinned", pinned.versionId, share.token);
    async function assertInvalidated(frame: Frame, previewStatus = 404) {
      await frame.evaluate(() => window.readData());
      await frame.waitForFunction(() => document.querySelector("output")?.dataset.subscriptionError === "unavailable");
      assert.equal(await frame.$eval("output", (el: any) => el.dataset.read), "unavailable");
      assert.equal(await frame.evaluate(() => window.reslope.use("db")), null);
      assert.equal((await fetch(frame.url())).status, previewStatus);
    }

    await json(owner, endpoint + "/shares/" + share.share.id, "PATCH", { grants: [] });
    await assertInvalidated(shared!);
    await guest.goto(publicUrl + "/v/" + share.token);
    assert.match(await guest.$eval("main", main => main.textContent), /Access denied.*not on this link's access list/);
    assert.equal(await guest.$("iframe.fs-frame"), null);

    const active = await iframe(guest, publicUrl + "/v/" + administrativeShare.token);
    await active!.waitForSelector('[data-expand="true"]');
    await active!.$eval('[data-expand="true"]', (button: any) => button.click());
    await follow(active!, 'a[href="reports/index.html"]');
    await output(active!, "Pinned first", false);
    await json(owner, "/api/v1/admin/users/" + guestUser.id, "PATCH", { disabled: true, reason: "Reader discovery fixture" });
    // The session is over, so the reader loads again and asks to sign in.
    const previewAddress = active!.url();
    await active!.evaluate(() => { void window.readData(); });
    await guest.waitForFunction(() => document.querySelector("main")?.textContent.includes("Sign in to view") && !document.querySelector("iframe.fs-frame"));
    assert.equal((await fetch(previewAddress)).status, 404);
  });
}
