import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { webkit, type Page } from "playwright-core";
import { startFixtureApi, startWeb } from "./fixtures.mts";

// Safari measures some boxes differently: a text with `overflow: hidden` counts as nothing in the smallest width of
// its box, and Chrome counts it whole. So a few phone screens are measured in WebKit too.

/** What a reader cannot see whole: text that a box cuts off without dots, a cut number, and text or a control outside the screen. */
function cutOff() {
  const faults = new Set<string>(), wide = document.documentElement.scrollWidth;
  if (wide > innerWidth) faults.add(`the page is ${wide}px wide`);
  const look = (what: string, box: DOMRect, from: Element) => {
    if (box.width <= 1 || !from.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
    for (let around: Element | null = from; around; around = around.parentElement) {
      const { overflowX, textOverflow, position } = getComputedStyle(around), edge = around.getBoundingClientRect();
      if (overflowX === "auto" || overflowX === "scroll" || textOverflow === "ellipsis" && !/^"\d+"$/.test(what) || edge.width <= 1) return;
      if (overflowX !== "visible" && (box.left < edge.left - 1 || box.right > edge.right + 1)) faults.add(`${what} is cut by .${around.className}`);
      if (position === "fixed") break;
    }
    if (box.left < -1 || box.right > innerWidth + 1) faults.add(`${what} is outside the screen`);
  };
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    if (!node.textContent!.trim() || node.parentElement!.closest("script, style, noscript, svg")) continue;
    range.selectNodeContents(node);
    look(`"${node.textContent!.trim().slice(0, 40)}"`, range.getBoundingClientRect(), node.parentElement!);
  }
  for (const control of document.querySelectorAll("button, a[href], input, textarea, [role=menuitem]")) {
    look(control.getAttribute("aria-label") ?? control.outerHTML.slice(0, 60), control.getBoundingClientRect(), control);
  }
  return [...faults];
}

async function start(t: TestContext, width: number, account: string, fixture: Parameters<typeof startFixtureApi>[1] = { readerFixture: true, liveSetup: true }) {
  const executablePath = process.env.E2E_WEBKIT;
  if (!executablePath) throw new Error("Set E2E_WEBKIT to Playwright's WebKit (pw_run.sh)");
  const api = await startFixtureApi(t, fixture);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await webkit.launch({ executablePath });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
  await context.addCookies([{ name: "reslope_session", value: account, url: api.apiUrl }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return { page, async open(address: string) {
    await page.goto(api.apiUrl + address);
    await page.waitForFunction(() => !document.getElementById("web-state"));
  } };
}
async function whole(page: Page, screen: string) {
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.evaluate(cutOff), [], screen);
}

for (const width of [320, 390]) {
  test(`the library shows everything whole in WebKit at ${width}px`, { timeout: 60_000 }, async t => {
    const { page, open } = await start(t, width, "owner");
    for (const address of ["/?scope=team", "/?scope=public"]) {
      await open(address);
      await page.waitForSelector("h1");
      await whole(page, address);
    }
  });

  test(`the reader shows everything whole in WebKit at ${width}px`, { timeout: 60_000 }, async t => {
    const { page, open } = await start(t, width, "owner");
    await open("/s/q3");
    await page.waitForSelector(".reader-indicator[data-placed]");
    await whole(page, "the closed bar");
    await page.locator(".reader-indicator").tap();
    await page.waitForSelector("#reader-tools");
    await whole(page, "the open bar");
    await page.locator('#reader-tools [aria-label="More"]').tap();
    await page.waitForSelector('[role="menu"][data-open]');
    await whole(page, "the menu");
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="menu"]', { state: "hidden" });
    await page.locator('.reader-engagement [aria-label="Comments"]').tap();
    await page.waitForSelector(".comment-panel, .activity-panel");
    await whole(page, "the comments");
  });

  test(`Share shows everything whole in WebKit at ${width}px`, { timeout: 60_000 }, async t => {
    const { page, open } = await start(t, width, "member", { focusSurfaces: true });
    await open("/s/public-a");
    await page.locator(".reader-indicator").tap();
    await page.locator(".reader-share").tap();
    await page.waitForSelector(".unified-audience button");
    await whole(page, "the dialog");
    await page.locator(".unified-audience button").tap();
    await page.waitForSelector('[role="menuitemradio"]');
    await whole(page, "who can open it");
  });
}
