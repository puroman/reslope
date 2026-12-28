import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
const html = (revision: any) => `<!doctype html><title>Database reader</title>
<h1>${revision}</h1><output></output><script>
  (async () => {
    const output = document.querySelector("output");
    const db = await window.reslope.use("db");
    if (!db) { output.textContent = "Unavailable"; return; }
    const live = db.doc("scores/live");
    const snapshot = await live.get();
    output.textContent = String(snapshot.data()?.score);
    const query = await db.collection("scores").where("score", ">=", 0).orderBy("score").get();
    output.dataset.query = query.docs.map(doc => doc.id).join(",");
    output.dataset.write = await db.doc("notes/page").set({ score: 99 }).then(() => "saved", error => error.code);
    window.stopWatch = live.onSnapshot(value => {
      output.dataset.live = value.exists ? String(value.data().score) : "hidden";
      output.dataset.snapshots = Number(output.dataset.snapshots ?? 0) + 1;
      output.dataset.snapshotAt = Date.now();
    }, error => { output.dataset.error = error.code; });
    window.stopOther = db.doc("scores/other").onSnapshot(value => {
      output.dataset.other = String(value.data()?.score);
    });
    window.readAgain = async () => {
      output.dataset.read = await live.get().then(value => value.exists ? "visible" : "hidden", error => error.code);
    };
  })().catch(error => { document.querySelector("output").textContent = error.message; });
</script>`;

for (const mount of mounts) {
  test("Reader refreshes data across replicas and recovers from stream loss at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl, api, replica, owner: actor } = await startClientHarness(t, mount, {
      twoReplicas: true, seedFeed: true,
    });
    if (replica) assert.notEqual(api.base, replica.base);
    const owner = await browser.newPage();
    const account = "button[name=account][value=owner]";
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await owner.waitForSelector(account);
    await Promise.all([owner.waitForNavigation(), owner.click(account)]);
    const ownerOnly = { path: "scores/owner", read: "owner" };
    const origin = new URL(publicUrl).origin;

    async function request(path: string, method: any, body?: any) {
      const result = await owner.evaluate(async ({ url, method, body }) => {
        const headers = { "content-type": "application/json", "idempotency-key": crypto.randomUUID() };
        const response = await fetch(url, { method, headers, body: JSON.stringify(body) });
        return { status: response.status, data: response.status === 204 ? null : await response.json() };
      }, { url: publicUrl + path, method, body });
      assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
      return result.data;
    }
    const publish = (body: any) => request("/api/v1/publications", "POST", body);
    const site = await publish({
      title: "Database reader", visibility: "private", html: html("Pinned revision"), capabilities: { db: { rules: [ownerOnly] } },
    });
    const endpoint = "/api/v1/artifacts/" + site.slug;
    const seeded = await request(endpoint + "/data/write", "POST", {
      action: "batch", writes: ["live", "other", "owner"].map(path => ({ action: "set", path: "scores/" + path, data: { score: 42 } })),
    });
    const share = await request(endpoint + "/shares", "POST", { policy: "public", mode: "view", versionId: site.versionId });
    const update = (version: any, rules: any) => publish({
      slug: site.slug, expected_version: version, html: html("Current revision"), capabilities: { db: { rules } },
    });
    const current = await update(site.versionId, [ownerOnly]);

    async function read(page: Page, url: any, heading: string, query: any, score: any, write: any) {
      await openPage(page, url);
      const element = await page.waitForSelector("main iframe.fs-frame");
      assert.equal(await element!.evaluate((frame: any) => frame.contentDocument), null);
      assert.equal(await element!.evaluate((frame: any) => frame.sandbox.contains("allow-same-origin")), false);
      const frame = await element!.contentFrame();
      await frame!.waitForFunction(() => document.querySelector("output")?.textContent, { timeout: 15_000 });
      assert.equal(await frame!.$eval("h1", (el: any) => el.textContent), heading);
      assert.equal(await frame!.$eval("output", (el: any) => el.textContent), String(score));
      await frame!.waitForFunction(() => document.querySelector("output")?.dataset.other === "42");
      assert.deepEqual(await frame!.$eval("output", (el: any) => [el.textContent, el.dataset.query, el.dataset.write]),
        [String(score), query, write]);
      await frame!.waitForFunction(() => Number(document.querySelector("output")!.dataset.snapshots) >= 2);
      return frame;
    }

    function observeReads(page: Page) {
      const reads: any[] = [];
      page.on("request", (request: any) => {
        const url = new URL(request.url());
        if (url.origin === origin && url.pathname === mount + endpoint + "/data/read") {
          reads.push({
            version: url.searchParams.get("version_id"), share: request.headers()["x-artifact-share"],
            account: request.headers()["reslope-account"],
            path: JSON.parse(request.postData()).path,
          });
        }
      });
      return reads;
    }

    let liveVersion = seeded.writes.find((row: any) => row.path === "scores/live").version;
    async function agentWrite(score: any) {
      const body = { action: "set", path: "scores/live", if_version: liveVersion, data: { score } };
      let result;
      if (replica) {
        const response = await fetch(replica.base + endpoint + "/data/write", {
          method: "POST", body: JSON.stringify(body),
          headers: { authorization: "Bearer " + actor.token, "content-type": "application/json", "idempotency-key": randomUUID() },
        });
        result = await response.json();
        assert.equal(response.status, 200, JSON.stringify(result));
      } else result = await request(endpoint + "/data/write", "POST", body);
      liveVersion = result.writes[0].version;
    }

    async function snapshot(frame: Frame, score: any, timeout = 2000) {
      await frame.waitForFunction((expected: any) => document.querySelector("output")?.dataset.live === String(expected), { timeout }, score);
      return Number(await frame.$eval("output", (el: any) => el.dataset.snapshotAt));
    }

    async function writeAndObserve(frame: Frame, score: any, reader: string) {
      const start = Date.now();
      const [seen] = await Promise.all([snapshot(frame, score), agentWrite(score)]);
      const elapsed = seen - start;
      assert.ok(elapsed >= 0 && elapsed < 2000, `${reader} did not refresh within 2 seconds (${elapsed} ms)`);
      t.diagnostic(`${reader} onSnapshot: ${elapsed} ms from agent write start`);
    }

    const currentReads = observeReads(owner);
    const liveFrame = await read(owner, publicUrl + "/s/" + site.slug, "Current revision", "live,other,owner", 42, "saved");
    assert.ok(currentReads.length >= 4);
    assert.ok(currentReads.every(entry => entry.version === current.versionId && entry.share === undefined && entry.account === actor!.id));
    await writeAndObserve(liveFrame!, 43, "Current reader");
    const anonymous = await signedOutContext(browser, publicUrl);
    const pinned = await anonymous.newPage();
    await pinned.evaluateOnNewDocument(events => {
      if (window !== window.top) return;
      const fetch = window.fetch.bind(window);
      window.dataTest = { signals: [], rateLimited: 0, blocked: false, limitNext: false };
      window.fetch = (input, init) => {
        const path = new URL(input as string | URL, location.href).pathname;
        const state = window.dataTest;
        if (path === events + "/events") {
          if (state.blocked) return Promise.reject(new TypeError("Fixture stopped the event stream"));
          const controller = state.controller = new AbortController();
          const signal = AbortSignal.any([init!.signal!, controller.signal]);
          state.signals.push(signal);
          return fetch(input, { ...init, signal });
        }
        if (path === events + "/data/read" && state.limitNext && JSON.parse(init!.body as string).path === "scores/live") {
          state.limitNext = false;
          state.rateLimited++;
          return Promise.resolve(new Response(JSON.stringify({ code: "resource_exhausted" }), {
            status: 429, headers: { "Retry-After": "2" },
          }));
        }
        return fetch(input, init);
      };
      const schedule = window.setTimeout.bind(window);
      const clear = window.clearTimeout.bind(window);
      const timers = new Map();
      (window as any).setTimeout = (fn: any, delay: any, ...args: any[]) => {
        const id = schedule(fn, delay, ...args);
        if (delay === 30_000) timers.set(id, () => fn(...args));
        return id;
      };
      window.clearTimeout = id => { timers.delete(id); clear(id); };
      window.pollNow = () => {
        const batch = [...timers];
        for (const [id, run] of batch) { window.clearTimeout(id); run(); }
        return batch.length;
      };
    }, mount + endpoint);
    await pinned.bringToFront();
    const reads = observeReads(pinned);
    const frame = await read(pinned, publicUrl + "/v/" + share.token, "Pinned revision", "other,live", 43, "not_granted");
    assert.ok(!(await anonymous.cookies()).some(cookie => cookie.name === "reslope_session"));
    assert.ok(reads.length >= 4);
    assert.ok(reads.every(entry => entry.version === site.versionId && entry.share === share.token && entry.account === "visitor"));
    assert.ok(!frame!.url().includes(share.token));
    await Promise.all([
      frame!.waitForNavigation({ waitUntil: "load" }),
      pinned.$eval("iframe.fs-frame", iframe => { iframe.src = iframe.src; }),
    ]);
    await frame!.waitForFunction(() => document.querySelector("output")?.dataset.other === "42" &&
      Number(document.querySelector("output")!.dataset.snapshots) >= 2);
    assert.deepEqual(await pinned.evaluate(() => window.dataTest.signals.map((signal: any) => signal.aborted)), [true, false]);
    await frame!.evaluate(() => window.stopOther());
    const previousOtherReads = reads.filter(read => read.path === "scores/other").length;
    await writeAndObserve(frame!, 44, "Pinned reader");

    await pinned.evaluate(() => { window.dataTest.limitNext = true; });
    await agentWrite(45);
    await pinned.waitForFunction(() => window.dataTest.rateLimited === 1);
    await snapshot(frame!, 45, 4000);
    assert.equal(await frame!.$eval("output", (el: any) => el.dataset.error), undefined);

    const snapshotsBeforeDrop = await frame!.$eval("output", (el: any) => Number(el.dataset.snapshots));
    await pinned.evaluate(() => {
      window.dataTest.blocked = true;
      window.dataTest.controller.abort();
    });
    await frame!.waitForFunction((before: any) => Number(document.querySelector("output")?.dataset.snapshots) > before, {}, snapshotsBeforeDrop);
    await agentWrite(46);
    assert.equal(await frame!.$eval("output", (el: any) => el.dataset.live), "45");
    assert.equal(await pinned.evaluate(() => window.pollNow()), 1);
    await snapshot(frame!, 46);
    t.diagnostic("Pinned reader refreshed on the first 30-second fallback tick");

    const reconnected = pinned.waitForResponse(response => new URL(response.url()).pathname === mount + endpoint + "/data/read");
    await pinned.evaluate(() => { window.dataTest.blocked = false; });
    await reconnected;
    assert.deepEqual(await pinned.evaluate(() => window.dataTest.signals.map((signal: any) => signal.aborted)), [true, true, false]);
    await writeAndObserve(frame!, 47, "Reconnected pinned reader");
    assert.equal(reads.filter(read => read.path === "scores/other").length, previousOtherReads);

    await update(current.versionId, [ownerOnly, { path: "scores/live", read: "admin" }]);
    await snapshot(frame!, "hidden");
    await frame!.evaluate(() => window.readAgain());
    assert.equal(await frame!.$eval("output", (el: any) => el.dataset.read), "hidden");

    await request(endpoint + "/shares/" + share.share.id, "DELETE");
    await agentWrite(48);
    await frame!.waitForFunction(() => document.querySelector("output")?.dataset.error === "unavailable", { timeout: 2000 });
    assert.ok(await pinned.evaluate(() => window.dataTest.signals.every((signal: any) => signal.aborted)));
    assert.equal(await pinned.evaluate(() => window.pollNow()), 0);
    await frame!.evaluate(() => window.readAgain());
    assert.equal(await frame!.$eval("output", (el: any) => el.dataset.read), "unavailable");
  });
}

test("An open public artifact goes on as for a visitor after its reader's session was ended elsewhere", { timeout: 120_000 }, async t => {
  const { browser, publicUrl } = await startClientHarness(t, "", { seedFeed: true });
  const reader = await browser.newPage();
  await signInAs(reader, publicUrl, "owner");
  const post = (path: string, body: object) => reader.evaluate(async (url, body) => {
    const headers = { "content-type": "application/json", "idempotency-key": crypto.randomUUID() };
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return response.json();
  }, publicUrl + path, body);
  const site = await post("/api/v1/publications", {
    title: "Public board", visibility: "public", html: html("Public board"), capabilities: { db: { rules: [{ path: "scores/owner", read: "owner" }] } },
  });
  await post(`/api/v1/artifacts/${site.slug}/data/write`, {
    action: "batch", writes: ["live", "other", "owner"].map(path => ({ action: "set", path: "scores/" + path, data: { score: 42 } })),
  });
  const shown = async (query: string) => {
    const frame = await (await reader.waitForSelector("main iframe.fs-frame"))!.contentFrame();
    await frame!.waitForFunction(expected => {
      const { query, live } = document.querySelector("output")!.dataset;
      return query === expected && live === "42";
    }, {}, query);
  };
  await openPage(reader, `${publicUrl}/s/${site.slug}`);
  await shown("live,other,owner");

  const cookie = (await browser.cookies()).filter(cookie => new URL(publicUrl).hostname === cookie.domain).map(({ name, value }) => `${name}=${value}`).join("; ");
  const loaded = reader.waitForNavigation({ timeout: 60_000 });
  // From outside this browser, so that no other tab says so and the window keeps its focus.
  const ended = await fetch(publicUrl + "/api/v1/auth/logout", { method: "POST", headers: { cookie, origin: new URL(publicUrl).origin } });
  assert.equal(ended.status, 200);
  await loaded;
  // The page loads twice (#900), and the first frame can go while the test waits in it.
  await shown("live,other").catch(error => /detached/.test(String(error)) ? shown("live,other") : Promise.reject(error));
});
