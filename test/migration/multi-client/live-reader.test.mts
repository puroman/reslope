import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { installCli } from "./cli.mts";
import { approveDevice, mountPath, openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
for (const mount of mounts) {
  test("Live revisions, reader choice and pinned snapshots at " + (mount || "/"), { timeout: 160_000 }, async t => {
    const { api, browser, directory, publicUrl, oidc } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    const cli = await installCli(directory, publicUrl);
    await approveDevice(t, page, cli, publicUrl, oidc);
    const file = join(directory, "review.html");
    const run = randomUUID();
    const content = (n: any) => `<!doctype html><html><head><title>Live review</title></head><body><h1 style='margin-top:200px' data-test-run="${run}">Revision ${n}</h1></body></html>`;
    await writeFile(file, content(1));
    const privateSite = await cli.run("publish", file, "--title", "Private review", "--visibility", "private", "--operation-key", randomUUID());
    const privateEvents = publicUrl + "/api/sites/" + privateSite.slug + "/events";
    assert.equal((await fetch(privateEvents)).status, 404);
    const shareToken = await page.evaluate(async ({ url, versionId }) => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ policy: "public", mode: "view", versionId }) });
      if (!response.ok) throw new Error("Fixture share HTTP " + response.status);
      return (await response.json()).token;
    }, { url: publicUrl + "/api/sites/" + privateSite.slug + "/shares", versionId: privateSite.versionId });
    assert.equal((await fetch(privateEvents, { headers: { "x-artifact-share": shareToken } })).status, 403);
    const site = await cli.run("publish", file, "--title", "Live review", "--visibility", "public", "--operation-key", randomUUID());
    const reader = publicUrl + "/s/" + site.slug;
    const events = publicUrl + "/api/sites/" + site.slug + "/events";
    const head = await fetch(events, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.match(head.headers.get("content-type")!, /^text\/event-stream/);
    const isFeed = (url: any) => url.split("?", 1)[0] === events;
    const stream = (tab: Page) => tab.waitForResponse((r: any) => isFeed(r.url()) && r.status() === 200 &&
      r.headers()["content-type"]?.startsWith("text/event-stream"), { timeout: 6000 });
    const version = async (tab: Page, id: any) => {
      await tab.waitForFunction((v: any) => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion === v &&
        new URL((document.querySelector(".fs-frame")! as HTMLIFrameElement).src).searchParams.get("__artifact_version") === v, { timeout: 8000 }, id);
    };
    async function update(n: any, expected: any) {
      await writeFile(file, content(n));
      const updated = await cli.run("update", "--expected-version", expected, "--operation-key", randomUUID(), "--", site.slug, file);
      assert.equal(updated.slug, site.slug);
      assert.notEqual(updated.versionId, expected);
      return updated.versionId;
    }
    const [feed] = await Promise.all([stream(page), openPage(page, reader)]);
    assert.match(feed.headers()["cache-control"], /no-transform/);
    assert.match(feed.headers()["cache-control"], /private, no-store/);
    assert.equal(feed.headers()["x-accel-buffering"], "no");
    await page.evaluate(() => { window.sameReaderDocument = true; });
    const second = await update(2, site.versionId);
    await version(page, second);
    assert.equal(await page.evaluate(() => window.sameReaderDocument), true);
    assert.ok(await page.$eval(".version-toast", el => el.textContent.includes("refreshed for you")));

    const reconnect = await fetch(events + "?" + new URLSearchParams({ version: site.versionId }), { signal: AbortSignal.timeout(8000) });
    assert.equal(reconnect.status, 200);
    const subscription = reconnect.body!.getReader();
    try {
      const decoder = new TextDecoder();
      let frames = "";
      while (!frames.includes("event: version\n") || !frames.endsWith("\n\n")) {
        const { done, value } = await subscription.read();
        assert.equal(done, false);
        frames += decoder.decode(value, { stream: true });
      }
      assert.match(frames, /event: hello\n/);
      const [, payload] = frames.match(/event: version\ndata: ([^\n]+)\n/)!;
      assert.equal(JSON.parse(payload).versionId, second);
    } finally {
      await subscription.cancel();
    }

    const anonymous = await signedOutContext(browser, publicUrl);
    try {
      const viewer = await anonymous.newPage();
      await viewer.bringToFront();
      await Promise.all([stream(viewer), openPage(viewer, reader)]);
      const third = await update(3, second);
      const refresh = '.version-toast ::-p-aria([name="Refresh to view"][role="button"])';
      await viewer.waitForSelector(refresh, { visible: true });
      await version(viewer, second);
      await viewer.locator(refresh).click();
      await version(viewer, third);

      const pinned = reader + "?version=" + encodeURIComponent(second);
      assert.equal((await viewer.goto(pinned))!.status(), 403);
      assert.equal(await viewer.$("main iframe"), null);
      await page.goto("about:blank");
      await page.bringToFront();
      let subscriptions = 0;
      page.on("request", r => { if (isFeed(r.url())) subscriptions++; });
      await openPage(page, pinned);
      await version(page, second);
      const fourth = await update(4, third);
      await version(page, second);
      assert.equal(subscriptions, 0);
      assert.equal(await page.$(".version-toast"), null);

      await Promise.all([stream(page), openPage(page, reader + "/comments")]);
      await page.locator(".quick-comment [aria-label='Select an element']").click();
      await page.waitForSelector(".comment-selection", { visible: true });
      const frame = await page.waitForFrame(candidate =>
        candidate.parentFrame() === page.mainFrame() && candidate.url().startsWith(publicUrl + "/api/preview/"));
      await frame.click("h1", { offset: { x: 12, y: 14 } });
      const comment = '.quick-comment textarea[aria-label="Comment"]';
      await page.waitForSelector(comment, { visible: true });
      await page.type(comment, "Keep this draft at its selected revision.");
      const fifth = await update(5, fourth);
      await page.waitForSelector(refresh, { visible: true });
      await version(page, fourth);
      assert.equal(await page.$eval(comment, el => el.value), "Keep this draft at its selected revision.");
      await page.locator('.quick-comment [aria-label="More"]').click();
      await page.waitForSelector(".comment-composer textarea", { visible: true });
      assert.equal(await page.$eval(".comment-composer textarea", el => el.value), "Keep this draft at its selected revision.");
      await page.locator("button::-p-text(Discard draft)").click();
      await version(page, fifth);
    } finally {
      await anonymous.close();
    }

    if (api) {
      const active = await fetch(api.base + "/api/sites/" + site.slug + "/events", { signal: AbortSignal.timeout(10_000) });
      assert.equal(active.status, 200);
      const stream = active.body!.getReader();
      try {
        const decoder = new TextDecoder();
        let hello = "";
        while (!hello.includes("event: hello\n")) {
          const { done, value } = await stream.read();
          assert.equal(done, false);
          hello += decoder.decode(value, { stream: true });
        }
        const stopped = api.stop();
        while (!(await stream.read()).done) { /* Drain the last queued event. */ }
        assert.deepEqual(await stopped, [0, null], api.log());
      } finally {
        await stream.cancel();
      }
    }
  });
}
