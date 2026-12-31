import assert from "node:assert/strict";
import test, { after, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { webkit, type Browser, type Page } from "playwright-core";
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

let browser: Browser | undefined;
after(() => browser?.close());

type Phone = { page: Page; open: (address: string) => Promise<void> };
/**
 * Runs the steps on a phone. On a Mac a process WebKit has just started now and then waits for macOS for ever (#862),
 * so steps that do not come to an end are done again in a new browser. Steps that fail are not.
 */
async function phone(t: TestContext, width: number, account: string, fixture: Parameters<typeof startFixtureApi>[1], steps: (phone: Phone) => Promise<void>) {
  const executablePath = process.env.E2E_WEBKIT;
  if (!executablePath) throw new Error("Set E2E_WEBKIT to Playwright's WebKit (pw_run.sh)");
  const api = await startFixtureApi(t, fixture);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  for (let left = 3; left > 0; left--) {
    const used = browser ??= await webkit.launch({ executablePath });
    const done = (async () => {
      const context = await used.newContext({ viewport: { width, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
      await context.addCookies([{ name: "reslope_session", value: account, url: api.apiUrl }]);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await steps({ page, async open(address) {
        await page.goto(api.apiUrl + address);
        await page.waitForFunction(() => !document.getElementById("web-state"));
      } });
      await context.close();
      return true;
    })();
    if (await Promise.race([done, setTimeout(20_000, false)])) return;
    done.catch(() => {});
    console.warn(`WebKit got stuck in "${t.name}" (#862)`);
    browser = undefined;
    void used.close().catch(() => {});
  }
  throw new Error("WebKit got stuck three times (#862)");
}
async function whole(page: Page, screen: string) {
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.evaluate(cutOff), [], screen);
}

for (const width of [320, 390]) {
  test(`the library shows everything whole in WebKit at ${width}px`, { timeout: 90_000 }, t => phone(t, width, "owner", { readerFixture: true, liveSetup: true }, async ({ page, open }) => {
    for (const address of ["/?scope=team", "/?scope=public"]) {
      await open(address);
      await page.waitForSelector("h1");
      await whole(page, address);
    }
  }));

  test(`the reader shows everything whole in WebKit at ${width}px`, { timeout: 90_000 }, t => phone(t, width, "owner", { readerFixture: true, liveSetup: true }, async ({ page, open }) => {
    await open("/s/q3");
    await page.waitForSelector(".reader-bar");
    await whole(page, "the bar over the artifact");
    await page.locator('.reader-bar [aria-label="Full screen"]').tap();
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
  }));

  test(`Share shows everything whole in WebKit at ${width}px`, { timeout: 90_000 }, t => phone(t, width, "member", { focusSurfaces: true }, async ({ page, open }) => {
    await open("/s/public-a");
    await page.locator(".reader-indicator").tap();
    await page.locator(".reader-share").tap();
    await page.waitForSelector(".unified-audience button");
    await whole(page, "the dialog");
    await page.locator(".unified-audience button").tap();
    await page.waitForSelector('[role="menuitemradio"]');
    await whole(page, "who can open it");
  }));
}
