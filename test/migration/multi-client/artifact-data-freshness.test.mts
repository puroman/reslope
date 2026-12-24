import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const shots = process.env.DATA_FRESHNESS_SHOTS;
const baseline = process.env.DATA_FRESHNESS_BEFORE === "1";
const badge = ".reader-data-freshness";
const feedStamp = ".lib-data-freshness";

test("Reader controls and workspace cards show only audience-visible data freshness", { timeout: 120_000 }, async t => {
  const { browser, publicUrl } = await startClientHarness(t, "", { seedFeed: true });
  const owner = await browser.newPage();
  await openPage(owner, publicUrl + "/api/auth/login?return_to=/");
  const account = "button[name=account][value=owner]";
  await owner.waitForSelector(account);
  await Promise.all([owner.waitForNavigation(), owner.click(account)]);
  const post = async (url: any, body: any) => {
    const result = await owner.evaluate(async ({ url, body }) => {
      const response = await fetch(url, {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      return [response.status, await response.json()];
    }, { url: publicUrl + url, body });
    assert.ok(result[0] >= 200 && result[0] < 300, JSON.stringify(result));
    return result[1];
  };
  const html = '<body style="background:#faf9f4;color:#23382c;font:24px Georgia;padding:8vw"><h1>Harbor Cleanup Board</h1><p>Saturday shifts and waterfront stewardship.</p></body>';
  const capabilities = { db: { rules: [{ path: "shifts/secret", read: "owner" }] } };
  const publish = (body: any) => post("/api/v1/publications", body);
  const live = await publish({ title: "Harbor Cleanup Board", visibility: "private", html, capabilities });
  const empty = await publish({ title: "Empty board", visibility: "private", html, capabilities });
  const plain = await publish({ title: "Static board", visibility: "private", html });
  const siteRoute = "/api/v1/artifacts/" + live.slug;
  const versions = new Map();
  const write = async (path: string, value: any) => {
    const { writes } = await post(siteRoute + "/data/write", { action: "set", path, data: { value }, if_version: versions.get(path) });
    versions.set(path, writes[0].version);
  };
  await write("shifts/public", 1);
  const share = await post(siteRoute + "/shares", { policy: "public", mode: "view" });
  const anonymous = await signedOutContext(browser, publicUrl);
  const page = await anonymous.newPage();
  await page.evaluateOnNewDocument(events => {
    if (window !== window.top) return;
    const request = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (window.stopDataStream && new URL(input as string | URL, location.href).pathname === events) {
        return Promise.reject(new TypeError("Stream unavailable"));
      }
      return request(input, init);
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
      for (const [id, run] of [...timers]) { window.clearTimeout(id); run(); }
    };
  }, siteRoute + "/events");

  async function capture(page: Page, name: string) {
    if (shots) await page.screenshot({ path: join(shots, (baseline ? "before-" : "after-") + name + ".png") });
  }
  async function controls(page: Page) {
    await page.locator('button[aria-label="Show artifact actions"]').click();
    await page.waitForSelector("#reader-tools");
  }
  const time = (page: Page) => page.$eval(badge + " time", (el: any) => el.dateTime);
  for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
    const viewport = { width, height, isMobile: width < 720, hasTouch: width < 720 };
    await page.bringToFront();
    await page.setViewport(viewport);
    await openPage(page, publicUrl + "/v/" + share.token);
    await page.waitForSelector(".reader-indicator[data-placed]");
    assert.equal(await page.$(badge), null);
    const preview = await page.waitForSelector("iframe.fs-frame");
    const frame = await preview!.contentFrame();
    await frame!.waitForFunction(() => document.querySelector("h1")?.textContent === "Harbor Cleanup Board");
    const canvas = () => page.$eval("iframe.fs-frame", el => el.getBoundingClientRect().toJSON());
    const before = await canvas();
    await capture(page, width + "-closed");
    await controls(page);
    if (!baseline) {
      await page.waitForSelector(badge + " time");
      assert.match(await page.$eval(badge, el => el.textContent), /Live data\s*Beta/);
      const layout = await page.$eval(badge, el => {
        const bounds = el.getBoundingClientRect();
        return { width: Math.ceil(bounds.width), scrollWidth: el.scrollWidth, bottom: bounds.bottom,
          headerBottom: el.closest("header")!.getBoundingClientRect().bottom };
      });
      assert.ok(layout.width >= layout.scrollWidth && layout.bottom <= layout.headerBottom, JSON.stringify({ width, layout }));
    }
    assert.deepEqual(await canvas(), before);
    await capture(page, width + "-reader");
    await page.locator('button[aria-label="Hide artifact actions"]').click();
    assert.equal(await page.$(badge), null);

    await owner.bringToFront();
    await owner.setViewport(viewport);
    await openPage(owner, publicUrl + "/?q=Harbor+Cleanup&scope=feed");
    await owner.waitForSelector('.lib-card');
    if (!baseline) {
      await owner.waitForSelector(".ds-card-leading " + feedStamp);
      assert.equal(await owner.$eval(feedStamp, el => el.textContent), "Live");
      assert.match((await owner.$eval(feedStamp, el => el.getAttribute("aria-label")))!, /Live data · Beta · Data updated/);
      assert.equal(await owner.$(".ds-card-meta " + feedStamp), null);
    }
    await capture(owner, width + "-workspace");
  }
  if (baseline) return;

  await page.bringToFront();
  await openPage(page, publicUrl + "/v/" + share.token);
  await controls(page);
  await page.waitForSelector(badge + " time");
  const visibleTime = await time(page);
  await write("shifts/secret", 2);
  await Promise.all([
    page.waitForResponse(res => res.url().includes("/data/freshness")),
    page.evaluate(() => window.pollNow()),
  ]);
  assert.equal(await time(page), visibleTime);
  await write("shifts/public", 3);
  await page.waitForFunction((sel, before) => {
    const time = (document.querySelector(sel + " time") as HTMLTimeElement | null)?.dateTime;
    return time && time !== before;
  }, {}, badge, visibleTime);
  const streamed = await time(page);
  await page.evaluate(() => { window.stopDataStream = true; });
  await page.locator('button[aria-label="Hide artifact actions"]').click();
  await controls(page);
  await page.waitForSelector(badge + " time");
  await write("shifts/public", 4);
  await page.evaluate(() => window.pollNow());
  await page.waitForFunction((sel, before) => {
    const time = (document.querySelector(sel + " time") as HTMLTimeElement | null)?.dateTime;
    return time && time !== before;
  }, {}, badge, streamed);

  await publish({ slug: live.slug, expected_version: live.versionId, html: html + "\n", capabilities });
  await openPage(owner, publicUrl + "/?q=Harbor+Cleanup&scope=feed");
  await owner.waitForSelector(".lib-card");
  assert.equal(await owner.$(feedStamp), null);
  await capture(owner, "older-workspace");

  await owner.bringToFront();
  await openPage(owner, publicUrl + "/s/" + empty.slug);
  await controls(owner);
  await owner.waitForSelector(badge);
  assert.match(await owner.$eval(badge, el => el.textContent), /No data changes yet/);
  await capture(owner, "empty-reader");
  await openPage(owner, publicUrl + "/s/" + plain.slug);
  const [unavailable] = await Promise.all([
    owner.waitForResponse(res => res.url().includes("/data/freshness")),
    controls(owner),
  ]);
  assert.equal(unavailable.status(), 404);
  assert.equal(await owner.$(badge), null);
  await capture(owner, "no-capability-reader");

  await page.bringToFront();
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await openPage(page, publicUrl + "/v/" + share.token + "?lang=zh-CN");
  await page.locator(".reader-indicator").click();
  await page.waitForSelector(badge + " time");
  assert.match(await page.$eval(badge, el => el.textContent), /Live data\s*Beta/);
  assert.equal(await page.$eval("html", el => el.dataset.theme), "dark");
  await capture(page, "fallback-dark-reader");

  await page.locator(".reader-close").click();
  await page.waitForSelector(badge, { hidden: true });
});
