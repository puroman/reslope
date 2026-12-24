import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const rules = { db: { rules: [{ path: "scores/owner", read: "owner", write: "owner" }] } };
const visualSelector = "iframe.visual-editor-frame";
const sourceSelector = "iframe.editor-preview";
const readerSelector = "iframe.fs-frame";
const sourceButton = ".editor-bar .ve-secondary";
const fixturePage = (heading: string, link = "") => `<!doctype html><html><head><title>Surface fixture</title></head>
<body><h1>${heading}</h1><p>Text to edit or read.</p>${link}<output></output>
<script>
(async () => {
  const output = document.querySelector("output");
  const db = await window.reslope?.use("db");
  if (!db) { output.dataset.error = "unavailable"; return; }
  const doc = db.doc("scores/open");
  const owner = db.doc("scores/owner");
  output.dataset.owner = String((await owner.get()).exists);
  doc.onSnapshot(snapshot => { output.dataset.score = String(snapshot.data()?.score); },
    error => { output.dataset.error = error.code; });
  window.readOwner = async () => (await owner.get()).exists;
  window.readScore = async () => (await doc.get()).data()?.score;
  window.writeScore = async score => doc.set({ score }).then(() => "saved", error => error.code);
})().catch(error => { document.querySelector("output").dataset.error = error.code ?? error.message; });
</script></body></html>`;

for (const mount of ["", "/migration"]) {
  test("Data through presentation and editor previews at " + (mount || "/"), {
    timeout: 120_000,
    skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL) && "Requires the disposable managed deployment",
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const anonymousContext = await signedOutContext(browser, publicUrl);
    const anonymous = await anonymousContext.newPage();
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    const account = "button[name=account][value=owner]";
    await owner.waitForSelector(account);
    await Promise.all([owner.waitForNavigation(), owner.click(account)]);

    async function json(path: string, method: any, body?: any) {
      const result = await owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, data: await response.json() };
      }, { url: publicUrl + path, method, body });
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify({ path, ...result }));
      return result.data;
    }

    const publish = (body: any) => json("/api/v1/publications", "POST", body);
    const single = await publish({ title: "Single preview", html: fixturePage("Historical"), visibility: "private", capabilities: rules });
    const singleApi = "/api/v1/artifacts/" + single.slug;
    const singleUrl = publicUrl + "/s/" + single.slug;
    async function seed(api: any) {
      await json(api + "/data/write", "POST", {
        action: "batch", writes: ["open", "owner"].map(key => ({ action: "set", path: "scores/" + key, data: { score: 42 } })),
      });
    }
    await seed(singleApi);
    const pinned = await json(singleApi + "/shares", "POST", { policy: "public", mode: "view", versionId: single.versionId });
    const latest = await publish({ slug: single.slug, expected_version: single.versionId, html: fixturePage("Current"), capabilities: rules });

    async function frame(tab: Page, selector: string, heading: string, score: any, ownerVisible: any) {
      const element = await tab.waitForSelector(selector);
      assert.equal(await element!.evaluate((iframe: any) => iframe.contentDocument), null);
      assert.equal(await element!.evaluate((iframe: any) => iframe.sandbox.contains("allow-same-origin")), false);
      const child = await element!.contentFrame();
      await child!.waitForFunction(() => document.querySelector("output")?.dataset.score || document.querySelector("output")?.dataset.error,
        { timeout: 8_000 });
      assert.deepEqual(await child!.$eval("output", (el: any) => [el.dataset.score, el.dataset.owner, el.dataset.error]),
        [String(score), String(ownerVisible), null]);
      assert.equal(await child!.$eval("h1", (el: any) => el.textContent), heading);
      return child;
    }

    async function assertReadOnly(child: any) {
      const effective = await child.evaluate(async () => {
        const [user, permissions] = await Promise.all(["user", "permissions"].map(name => window.reslope.use(name)));
        return {
          read: await user.can("read", "scores/open"), write: await user.can("write", "scores/open"),
          db: await permissions.state("db"), mutation: await window.writeScore(999),
        };
      });
      assert.deepEqual(effective, { read: true, write: false, db: "granted", mutation: "not_granted" });
    }

    async function score(child: any, value: any) {
      await child.waitForFunction((value: any) => document.querySelector("output")?.dataset.score === String(value), { timeout: 8_000 }, value);
    }

    await openPage(owner, singleUrl + "?presentation=1");
    const current = await frame(owner, readerSelector, "Current", 42, true);
    assert.equal(await current!.evaluate(async () =>
      (await window.reslope.use("user")).can("write", "scores/open")), true);
    assert.equal(await current!.evaluate(() => window.writeScore(43)), "saved");
    await score(current, 43);
    await openPage(owner, singleUrl + "?presentation=1&version=" + single.versionId);
    const historical = await frame(owner, readerSelector, "Historical", 43, true);

    const sharedUrl = publicUrl + "/v/" + pinned.token + "?presentation=1";
    await anonymous.bringToFront();
    const privatePresentation = await anonymous.goto(singleUrl + "?presentation=1", { waitUntil: "domcontentloaded" });
    assert.equal(privatePresentation!.status(), 403);
    assert.equal(await anonymous.$(readerSelector), null);
    await openPage(anonymous, sharedUrl);
    const shared = await frame(anonymous, readerSelector, "Historical", 43, false);
    await assertReadOnly(shared);
    assert.ok(!shared!.url().includes(pinned.token));
    const narrowed = { db: { rules: [{ path: "scores/open", read: "owner", write: "owner" }] } };
    await publish({ slug: single.slug, expected_version: latest.versionId, html: fixturePage("Narrowed"), capabilities: narrowed });
    assert.equal(await historical!.evaluate(() => window.readScore()), 43);
    assert.equal(await shared!.evaluate(() => window.readScore()), undefined);
    assert.equal(await shared!.evaluate(() => window.readOwner()), false);
    await json(singleApi + "/shares/" + pinned.share.id, "DELETE");
    await shared!.waitForFunction(() => document.querySelector("output")?.dataset.error === "unavailable", { timeout: 8_000 });
    assert.equal(await shared!.evaluate(() => window.reslope.use("db")), null);
    await openPage(anonymous, sharedUrl);
    assert.equal(await anonymous.$eval("h1", heading => heading.textContent), "This link is no longer valid");
    assert.equal(await anonymous.$(readerSelector), null);

    const watchRequests = (tab: Page) => tab.evaluateOnNewDocument(() => {
      if (window !== window.top) return;
      const fetch = window.fetch.bind(window);
      const calls = window.hostCalls = [] as any[];
      window.fetch = (input, init) => {
        const url = new URL(input as string | URL, location.href);
        if (/\/api\/v1\/artifacts\/[^/]+\/(?:data(?:\/read|\/write)?|events)$/.test(url.pathname)) {
          const call = { path: url.pathname, version: url.searchParams.get("version_id"), aborted: false };
          calls.push(call);
          init?.signal?.addEventListener("abort", () => { call.aborted = true; }, { once: true });
        }
        return fetch(input, init);
      };
    });

    async function stream(tab: Page, api: any, version: any, after = -1) {
      const path = mount + api + "/events";
      await tab.waitForFunction((path: any, version: any, after: any) => window.hostCalls.some((call: any, index: any) =>
        index > after && call.path === path && call.version === version && !call.aborted), {}, path, version, after);
      return tab.evaluate((path: any, version: any, after: any) => window.hostCalls.findIndex((call: any, index: any) =>
        index > after && call.path === path && call.version === version && !call.aborted), path, version, after);
    }

    const assertReleased = (tab: Page, index: any) => tab.waitForFunction((index: any) => window.hostCalls[index]?.aborted, { timeout: 3000 }, index);
    async function assertNoWrites(api: any) {
      assert.ok((await owner.evaluate(() => window.hostCalls)).every((call: any) => call.path !== mount + api + "/data/write"));
      const stored = await json(api + "/data/read", "POST", { action: "get", path: "scores/open" });
      assert.notEqual(stored.document.data.score, 999);
    }

    await watchRequests(owner);
    await owner.bringToFront();
    await openPage(owner, singleUrl + "/edit?version=" + single.versionId);
    const visual = await frame(owner, visualSelector, "Historical", 43, true);
    await owner.waitForSelector(".ve-mode button:first-child[aria-pressed=true]:not([disabled])");
    await assertReadOnly(visual);
    await owner.locator(".ve-mode button:last-child:not([disabled])").click();
    await owner.waitForSelector(".ve-mode button:last-child[aria-pressed=true]");
    await assertReadOnly(visual);
    const visualStream = await stream(owner, singleApi, single.versionId);
    await owner.locator(sourceButton).click();
    await assertReleased(owner, visualStream);
    const live = await frame(owner, sourceSelector, "Historical", 43, true);
    await assertReadOnly(live);
    const liveStream = await stream(owner, singleApi, single.versionId, visualStream);
    await owner.$eval("textarea.editor-textarea", input => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input,
        input.value.replace("<h1>Historical</h1>", "<h1>Draft</h1>"));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await assertReleased(owner, liveStream);
    const draft = await frame(owner, sourceSelector, "Draft", 43, true);
    await assertReadOnly(draft);
    await stream(owner, singleApi, single.versionId, liveStream);
    await assertNoWrites(singleApi);

    const { versionId: uploadId } = await json("/api/v1/uploads", "POST", { title: "Folder preview" });
    for (const [name, html] of [
      ["index.html", fixturePage("Folder", '<a id="next" href="next.html">Next page</a>')],
      ["next.html", fixturePage("Folder next")],
    ]) {
      const status = await owner.evaluate(async ({ url, html }) => (await fetch(url, { method: "PUT", body: html })).status,
        { url: publicUrl + "/api/v1/uploads/" + uploadId + "/files/" + name, html });
      assert.equal(status, 200);
    }
    const folder = await publish({ title: "Folder preview", visibility: "private", capabilities: rules, upload_id: uploadId });
    const folderApi = "/api/v1/artifacts/" + folder.slug;
    await seed(folderApi);
    const folderUrl = publicUrl + "/s/" + folder.slug;
    const editor = await browser.newPage();
    await watchRequests(editor);
    await editor.bringToFront();
    await openPage(editor, folderUrl + "/edit?version=" + folder.versionId);
    await assertReadOnly(await frame(editor, visualSelector, "Folder", 42, true));
    await editor.locator(sourceButton).click();
    const saved = await frame(editor, sourceSelector, "Folder", 42, true);
    await assertReadOnly(saved);
    const [next] = await Promise.all([
      saved!.waitForNavigation({ waitUntil: "domcontentloaded" }),
      saved!.$eval("#next", (link: any) => link.click()),
    ]);
    assert.match(next!.headers()["content-security-policy"], /^sandbox /);
    await assertReadOnly(await frame(editor, sourceSelector, "Folder next", 42, true));
    assert.ok((await editor.evaluate(() => window.hostCalls)).every((call: any) => call.path !== mount + folderApi + "/data/write"));

    await openPage(editor, folderUrl + "?presentation=1");
    const presenting = await frame(editor, readerSelector, "Folder", 42, true);
    const presentationStream = await stream(editor, folderApi, folder.versionId);
    const [presented] = await Promise.all([
      presenting!.waitForNavigation({ waitUntil: "domcontentloaded" }),
      presenting!.$eval("#next", (link: any) => link.click()),
    ]);
    assert.match(presented!.headers()["content-security-policy"], /^sandbox /);
    await assertReleased(editor, presentationStream);
    await frame(editor, readerSelector, "Folder next", 42, true);
    await stream(editor, folderApi, folder.versionId, presentationStream);
  });
}
