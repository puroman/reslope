import assert from "node:assert/strict";
import test from "node:test";
import { openChromium } from "../../../apps/web/test/chromium.mts";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const html = (revision: any) => `<!doctype html><title>Shared scores</title>
<h1>${revision}</h1>
<form><input name="score" type="number" required><button type="submit">Save</button></form>
<output></output>
<script>
(async () => {
  const output = document.querySelector("output");
  const db = await window.reslope.use("db");
  if (!db) { output.dataset.error = "discovery"; return; }
  const live = db.doc("scores/live");
  const locked = db.doc("scores/locked");
  function show(key, snapshot) {
    output.dataset[key] = JSON.stringify({
      data: snapshot.data() ?? null, pending: snapshot.metadata.hasPendingWrites,
      version: snapshot.metadata.version ?? null,
    });
  }
  const reportError = failure => { output.dataset.error = failure.code; };
  live.onSnapshot(snapshot => show("live", snapshot), reportError);
  locked.onSnapshot(snapshot => show("locked", snapshot), reportError);
  db.collection("scores").where("score", ">=", 0).orderBy("score").onSnapshot(snapshot => {
    output.dataset.query = JSON.stringify({ pending: snapshot.metadata.hasPendingWrites,
      rows: snapshot.docs.map(row => [row.id, row.data().score]) });
  }, reportError);
  window.operations = {
    set: score => live.set({ score }),
    lock: score => locked.set({ score }),
    update: data => live.update(data),
    delete: id => db.doc("scores/" + id).delete(),
    add: async score => (await db.collection("scores").add({ score })).id,
    acquire: score => live.acquire({ ttlMs: 30_000, data: { score } }),
  };
  document.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    output.dataset.result = await live.set({ score: event.target.elements.score.valueAsNumber })
      .then(() => "saved", error => error.code);
  });
})().catch(error => { document.querySelector("output").dataset.error = error.message; });
</script>`;

for (const mount of ["", "/migration"]) {
  test("Page writes persist and roll back at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, {
      seedFeed: true,
    });
    const writerBrowser = await openChromium(t);
    const writerContext = await signedOutContext(writerBrowser, publicUrl);
    const owner = await browser.newPage();
    const writer = await writerContext.newPage();

    async function signIn(page: Page, name: string) {
      await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
      const button = `button[name=account][value=${name}]`;
      await page.waitForSelector(button);
      await Promise.all([page.waitForNavigation(), page.click(button)]);
    }

    await signIn(owner, "owner");
    await signIn(writer, "collaborator");

    async function request(path: string, method: any, body?: any) {
      const result = await owner.evaluate(async ({ url, method, body }) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, data: await response.json() };
      }, { url: publicUrl + path, method, body });
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
      return result.data;
    }

    const publish = (body: any) => request("/api/v1/publications", "POST", body);
    const capabilities = { db: { rules: [{ path: "scores/locked", write: "owner" }] } };
    const site = await publish({ title: "Shared scores", visibility: "private", html: html("First version"), capabilities });
    const api = "/api/v1/artifacts/" + site.slug;
    const reader = publicUrl + "/s/" + site.slug;
    await request(api + "/data/write", "POST", {
      action: "batch", writes: [
        { action: "set", path: "scores/live", data: { score: 1 } },
        { action: "set", path: "scores/locked", data: { score: 7 } },
      ],
    });
    const share = await request(api + "/shares", "POST", { policy: "public", mode: "edit" });
    const pinned = await request(api + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    const writerUrl = publicUrl + "/v/" + share.token;

    await writer.evaluateOnNewDocument(path => {
      if (window !== window.top) return;
      const fetch = window.fetch.bind(window);
      const test = window.writeTest = { hold: false, lose: false, fail: false, holdAccountCheck: false, calls: [] } as any;
      window.fetch = async (input, init) => {
        const url = new URL(input as string | URL, location.href);
        if (test.holdAccountCheck && url.pathname.endsWith("/api/v1/auth/me")) return new Response(null, { status: 503 });
        if (url.pathname !== path) return fetch(input, init);
        const headers = new Headers(init!.headers);
        test.calls.push({
          version: url.searchParams.get("version_id"), key: headers.get("idempotency-key"),
          share: headers.get("x-artifact-share"), body: JSON.parse(init!.body as string),
        });
        if (test.hold) await new Promise(resolve => { test.resume = resolve; });
        if (test.fail) return new Response(JSON.stringify({ code: "unknown_failure" }), { status: 503 });
        const response = await fetch(input, init);
        if (response.ok && test.lose) {
          test.lose = false;
          await response.body!.cancel();
          throw new TypeError("Fixture lost the committed write response");
        }
        return response;
      };
    }, mount + api + "/data/write");

    async function preview(page: Page, url: any, revision: any) {
      await openPage(page, url);
      const iframe = await page.waitForSelector("main iframe.fs-frame");
      assert.equal(await iframe!.evaluate((node: any) => node.sandbox.contains("allow-same-origin")), false);
      const frame = await iframe!.contentFrame();
      await frame!.waitForFunction(() => document.querySelector("output")?.dataset.query || document.querySelector("output")?.dataset.error);
      assert.equal(await frame!.$eval("output", (out: any) => out.dataset.error), undefined);
      assert.equal(await frame!.$eval("h1", (heading: any) => heading.textContent), revision);
      return frame;
    }

    async function snapshot(frame: Frame, key: string, score: any, pending = false) {
      await frame.waitForFunction((name: any, expected: any, pending: any) => {
        const raw = document.querySelector("output")?.dataset[name];
        if (!raw) return false;
        const { data, pending: local } = JSON.parse(raw);
        return data?.score === expected && local === pending;
      }, { timeout: 5000 }, key, score, pending);
      return frame.$eval("output", (out: any, name: any) => JSON.parse(out.dataset[name]), key);
    }

    async function submit(frame: Frame, score: any) {
      await frame.$eval("input", (node: any, score: any) => { node.value = score; }, score);
      await frame.click("button");
    }

    const observer = await preview(owner, reader, "First version");
    const active = await preview(writer, writerUrl, "First version");
    await snapshot(observer!, "live", 1);
    await snapshot(active!, "live", 1);

    await writer.evaluate(() => { window.writeTest.hold = true; });
    await submit(active!, 2);
    await snapshot(active!, "live", 2, true);
    await active!.waitForFunction(() => {
      const query = JSON.parse(document.querySelector("output")!.dataset.query!);
      return query.pending && query.rows[0][1] === 2;
    });
    await writer.waitForFunction(() => typeof window.writeTest.resume === "function");
    await snapshot(observer!, "live", 1);
    await writer.evaluate(() => { window.writeTest.hold = false; window.writeTest.resume(); });

    const committed = await snapshot(active!, "live", 2);
    await snapshot(observer!, "live", 2);
    await active!.waitForFunction(() => document.querySelector("output")!.dataset.result === "saved");
    const [call] = await writer.evaluate(() => window.writeTest.calls);
    assert.deepEqual(call, {
      version: site.versionId, key: call.key, share: share.token,
      body: { action: "set", path: "scores/live", data: { score: 2 } },
    });
    assert.match(call.key, /^[a-f0-9]{32}$/);

    await writer.evaluate(() => { window.writeTest.hold = true; window.writeTest.resume = undefined; });
    await active!.evaluate(() => { window.refused = window.operations.lock(99).catch((error: any) => error.code); });
    await snapshot(active!, "locked", 99, true);
    await snapshot(observer!, "locked", 7);
    await writer.waitForFunction(() => typeof window.writeTest.resume === "function");
    await writer.evaluate(() => { window.writeTest.hold = false; window.writeTest.resume(); });
    assert.equal(await active!.evaluate(() => window.refused), "not_granted");
    await snapshot(active!, "locked", 7);
    await snapshot(observer!, "locked", 7);

    await writer.evaluate(() => { window.writeTest.fail = true; });
    await submit(active!, 100);
    await active!.waitForFunction(() => document.querySelector("output")!.dataset.result === "unavailable");
    await snapshot(active!, "live", 2);
    await snapshot(observer!, "live", 2);
    await writer.evaluate(() => { window.writeTest.fail = false; });

    await writer.evaluate(() => { window.writeTest.lose = true; });
    await active!.evaluate(() => window.operations.update({ score: 3, nested: { enabled: true } }));
    const retried = await snapshot(observer!, "live", 3);
    assert.equal(retried.version, committed.version + 1);
    assert.deepEqual(retried.data.nested, { enabled: true });
    const retries = await writer.evaluate(() => window.writeTest.calls.slice(-2));
    assert.deepEqual(retries[0], retries[1], "retry reuses the body and operation key");

    const added = await active!.evaluate(() => window.operations.add(4));
    assert.match(added, /^[a-f0-9]{32}$/);
    await observer!.waitForFunction((id: any) => JSON.parse(document.querySelector("output")!.dataset.query!).rows.some((row: any) => row[0] === id), {}, added);
    await active!.evaluate((id: any) => window.operations.delete(id), added);
    await observer!.waitForFunction((id: any) => JSON.parse(document.querySelector("output")!.dataset.query!).rows.every((row: any) => row[0] !== id), {}, added);

    assert.deepEqual(await observer!.evaluate(() => window.operations.acquire(5)), { acquired: true });
    assert.deepEqual(await active!.evaluate(() => window.operations.acquire(6)), { acquired: false });
    await snapshot(observer!, "live", 5);
    await snapshot(active!, "live", 5);

    const writesBeforeRotation = await writer.evaluate(() => {
      window.writeTest.hold = true;
      window.writeTest.resume = undefined;
      window.writeTest.holdAccountCheck = true;
      return window.writeTest.calls.length;
    });
    await active!.evaluate(() => {
      window.oldEdits = Promise.all([61, 62].map(score => window.operations.set(score).catch((error: any) => error.code)));
    });
    await snapshot(active!, "live", 62, true);
    await writer.waitForFunction(() => typeof window.writeTest.resume === "function");
    const otherTab = await writerContext.newPage();
    await openPage(otherTab, publicUrl + "/");
    assert.equal(await otherTab.evaluate(async url => (await fetch(url, { method: "POST" })).status,
      publicUrl + "/api/v1/auth/logout"), 200);
    await signIn(otherTab, "team");
    await otherTab.close();
    await writer.evaluate(() => { window.writeTest.hold = false; window.writeTest.resume(); });
    // The page was opened for the collaborator, so it ends here, and nothing of it is written as somebody else.
    // Whether the server's refusal or the end of the page reaches an edit first is open.
    const refusals = await active!.evaluate(() => window.oldEdits);
    assert.ok(refusals.length === 2 && refusals.every((code: string) => ["not_granted", "unavailable"].includes(code)), String(refusals));
    assert.equal(await writer.evaluate(() => window.writeTest.calls.length), writesBeforeRotation + 1);
    await snapshot(observer!, "live", 5);
    assert.equal(await active!.evaluate(() => window.operations.set(8).catch((error: any) => error.code)), "unavailable");
    assert.equal(await writer.evaluate(() => window.writeTest.calls.length), writesBeforeRotation + 1);
    const again = await preview(writer, writerUrl, "First version");
    await snapshot(again!, "live", 5);
    await again!.evaluate(() => window.operations.set(8));
    await snapshot(again!, "live", 8);
    await snapshot(observer!, "live", 8);

    const history = await request(api + "/versions", "GET");
    assert.equal(history.currentVersionId, site.versionId);
    assert.deepEqual(history.versions.map((version: any) => version.id), [site.versionId]);
    const reloaded = await preview(writer, writerUrl, "First version");
    await snapshot(reloaded!, "live", 8);
    const next = await publish({ slug: site.slug, expected_version: site.versionId, html: html("Second version") });
    assert.notEqual(next.versionId, site.versionId);
    await snapshot((await preview(writer, writerUrl, "Second version"))!, "live", 8);
    await snapshot((await preview(owner, reader, "Second version"))!, "live", 8);

    const anonymous = await (await signedOutContext(browser, publicUrl)).newPage();
    for (const [page, url, revision] of [
      [anonymous, writerUrl, "Second version"],
      [owner, publicUrl + "/v/" + pinned.token, "First version"],
    ] as [Page, string, string][]) {
      let writes = 0;
      const watch = (req: any) => { if (new URL(req.url()).pathname === mount + api + "/data/write") writes++; };
      page.on("request", watch);
      const readOnly = await preview(page, url, revision);
      await snapshot(readOnly!, "live", 8);
      await submit(readOnly!, 20);
      await readOnly!.waitForFunction(() => document.querySelector("output")!.dataset.result === "not_granted");
      await snapshot(readOnly!, "live", 8);
      assert.equal(writes, 0);
      page.off("request", watch);
    }
  });
}
