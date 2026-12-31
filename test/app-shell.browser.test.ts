import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

const TOGGLE = '.app-toggle [aria-label="Toggle sidebar"]', RAIL = "#feed-filters";

describe.skipIf(!process.env.E2E_CHROME)("The sidebar in the browser", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => { screen = await openScreen("test/fixtures/app-shell.tsx", async (_request, response) => { response.end('{"hasUnread":true,"items":[],"nextCursor":null}'); }); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    await page?.close();
    page = await (await screen.browser.createBrowserContext()).newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = async (width: number, fontSize = 16, query = "") => {
    await page.setViewport({ width, height: 800 });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: fontSize } });
    await page.goto(screen.origin + query);
    await page.waitForSelector(TOGGLE);
  };
  const rail = () => page.$eval(RAIL, node => { const { left, right } = node.getBoundingClientRect(); return { left, right, shut: (node as HTMLElement).inert, focus: node.contains(document.activeElement) }; });
  const label = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

  it.each([16, 20, 32])("opens and searches on a wide window with a browser font of %i px", async fontSize => {
    await open(1280, fontSize);
    if (!(await rail()).shut) await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).shut).toBe(true);
    await page.click(TOGGLE);
    await expect.poll(rail).toMatchObject({ left: 0, shut: false });
    await page.keyboard.press("/");
    await expect.poll(label).toBe("Search artifacts");
  });

  it("keeps the keyboard in the open drawer, and gives it back", async () => {
    await open(375);
    await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).focus).toBe(true);
    await page.keyboard.press("Tab");
    expect((await rail()).focus).toBe(true);
    expect(await page.$eval("#main", node => (node as HTMLElement).inert)).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(label).toBe("Toggle sidebar");
  });

  const FIELD = '[aria-label="Search artifacts"]';
  const field = () => page.evaluate(selector => [...document.querySelectorAll<HTMLInputElement>(selector)].map(input => ({
    place: input.closest("aside") ? "sidebar" : "page", value: input.value, focus: input === document.activeElement, cursor: input.selectionStart, shown: input.checkVisibility() && !input.closest("[inert]"),
  })), FIELD);

  it("has the search of the phone app on a narrow page: a button in the drawer, and the field over the list", async () => {
    await open(390, 16, "/?signed-in");
    await page.waitForSelector('[aria-label="Display"]');
    expect(await field()).toEqual([]);
    await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).left).toBe(0);
    expect(await field()).toEqual([]);
    expect(await page.$$eval(".app-side-tools :is(a, button)", nodes => nodes.map(node => node.getAttribute("aria-label") ?? node.textContent))).toEqual(["Search", "Settings"]);
    await page.click(".app-side-tools button");
    expect(await field(), "at once, or a phone shows no keyboard").toEqual([{ place: "page", value: "", focus: true, cursor: 0, shown: true }]);
    await expect.poll(async () => (await rail()).shut).toBe(true);
    await page.keyboard.type("report");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe("app-scroll");
    expect(await field()).toMatchObject([{ place: "page", value: "report" }]);
    await page.keyboard.press("/");
    await page.keyboard.press("Escape");
    await expect.poll(field).toMatchObject([{ value: "" }]);
    await page.keyboard.press("Escape");
    await expect.poll(field).toEqual([]);
    await expect.poll(label).toBe("Toggle sidebar");
  });

  it("keeps the words and the cursor when the window becomes narrow or wide", async () => {
    await open(1280);
    await page.keyboard.press("/");
    await page.keyboard.type("report");
    await page.keyboard.press("ArrowLeft");
    for (const [width, place] of [[700, "page"], [1280, "sidebar"], [390, "page"]] as const) {
      await page.setViewport({ width, height: 800 });
      await expect.poll(field).toEqual([{ place, value: "report", focus: true, cursor: 5, shown: true }]);
    }
    await page.$eval("main .app-scroll", node => (node as HTMLElement).focus());
    await page.setViewport({ width: 1280, height: 800 });
    await expect.poll(field).toMatchObject([{ place: "sidebar", value: "report", focus: false }]);
  });

  it("keeps the field in the sidebar of the desktop app at every width", async () => {
    await open(700, 16, "/?desktop-app");
    expect(await field()).toMatchObject([{ place: "sidebar", shown: false }]);
    await page.keyboard.press("/");
    await expect.poll(field).toMatchObject([{ place: "sidebar", focus: true, shown: true }]);
    expect(await page.$(".app-side-tools")).toBeNull();
    await page.keyboard.type("report");
    await page.setViewport({ width: 1280, height: 800 });
    await expect.poll(field).toMatchObject([{ place: "sidebar", value: "report", focus: true }]);
  });

  it("keeps the keyboard in the field of the desktop app when the window becomes narrow, and opens nothing for anybody else", async () => {
    await open(1280, 16, "/?desktop-app");
    const turn = (width: number) => page.setViewport({ width, height: 800 });
    await page.click(FIELD);
    await page.keyboard.type("report");
    await page.keyboard.press("ArrowLeft");
    for (const width of [700, 1280, 700, 1280]) {
      await turn(width);
      await expect.poll(field).toEqual([{ place: "sidebar", value: "report", focus: true, cursor: 5, shown: true }]);
      await expect.poll(rail).toMatchObject({ left: 0, shut: false });
      // Only then has the page itself seen the new width.
      await expect.poll(() => page.$eval("#main", main => (main as HTMLElement).inert)).toBe(width === 700);
      await page.keyboard.type("s");
      await page.keyboard.press("Backspace");
    }
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await turn(700);
    await expect.poll(rail).toMatchObject({ shut: true, focus: false });
    expect(await field()).toMatchObject([{ value: "report", focus: false }]);
  });

  it("shows what was found after Enter, and leaves an empty search with Escape", async () => {
    await open(700, 16, "/?desktop-app");
    const search = async () => { await page.keyboard.press("/"); await expect.poll(label).toBe("Search artifacts"); };
    const shut = () => expect.poll(async () => (await rail()).shut).toBe(true);
    await search();
    await page.keyboard.type("report");
    await page.keyboard.press("Enter");
    await shut();
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe("app-scroll");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Report");

    await search();
    await page.keyboard.press("Escape");
    await expect.poll(() => page.$eval(RAIL + " input", node => (node as HTMLInputElement).value)).toBe("");
    expect((await rail()).shut).toBe(false);
    await page.keyboard.press("Escape");
    await shut();
    await expect.poll(label).toBe("Toggle sidebar");
  });

  it("leaves room beside the drawer to close it, with text twice as large", async () => {
    await open(375, 32);
    await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).left).toBe(0);
    expect((await rail()).right).toBeLessThan(375 - 44);
    await page.mouse.click(355, 400);
    await expect.poll(async () => (await rail()).right).toBeLessThanOrEqual(0);
  });

  const signedIn = async (viewport: { width: number; height: number }, fontSize = 16) => {
    await page.setViewport({ ...viewport, hasTouch: true, isMobile: true });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: fontSize } });
    await page.goto(screen.origin + "/?signed-in");
    await page.waitForSelector('[aria-label="Display"]');
  };
  it.each([[320, 24], [320, 32], [375, 32], [402, 32]])("keeps the title and every button of the head on a %i px screen with a font of %i px", async (width, fontSize) => {
    await signedIn({ width, height: 800 }, fontSize);
    const head = await page.$$eval(".app-toggle button, .app-head h1, .app-head button", nodes => nodes.map(node => { const { left, right, width } = node.getBoundingClientRect(); return { name: node.getAttribute("aria-label") ?? node.textContent, left, right, width }; }));
    expect(head.map(({ name }) => name)).toEqual(["Toggle sidebar", "Artifacts", "Display", "Upload"]);
    expect(head[0].right).toBeLessThanOrEqual(head[1].left);
    for (const { name, left, right, width: wide } of head) expect([name, left >= 0, right <= width, wide > 20]).toEqual([name, true, true, true]);
  });

  it.each([1280, 390])("has the account and the notifications only in the sidebar, %i px wide", async width => {
    await open(width, 16, "/?signed-in");
    const head = () => page.$$eval(".app-head button", nodes => nodes.map(node => node.getAttribute("aria-label")));
    const news = () => page.$eval(TOGGLE, node => node.getAttribute("aria-description"));
    const buttons = ["Display", "Upload"], wide = width > 1000, place = () => page.$eval(TOGGLE, node => node.getBoundingClientRect().toJSON()), before = await place(), end = (await rail()).right;
    await expect.poll(async () => (await rail()).shut).toBe(!wide);
    expect(await head()).toEqual(buttons);
    if (wide) await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).shut).toBe(true);
    expect(await head()).toEqual(buttons);
    // It stays at the right end of the open sidebar, and at the left end of the bar without one.
    if (wide) expect([before.right <= end && before.right > end - 24, (await place()).x < 20, (await place()).y]).toEqual([true, true, before.y]);
    else expect(await place()).toEqual(before);
    // A closed sidebar says that something in it is unread.
    await expect.poll(news).toBe("Some unread");
    await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).left).toBe(0);
    expect(await news()).toBeNull();
  });

  it("fits the page to the screen when the phone is turned with a menu open", async () => {
    await signedIn({ width: 874, height: 402 });
    await page.locator('[aria-label="Display"]').click();
    await page.waitForSelector("[role=menu][data-open]");
    await page.setViewport({ width: 402, height: 874, hasTouch: true, isMobile: true });
    await expect.poll(() => page.$eval("[role=menu]", menu => menu.getBoundingClientRect().right <= 402)).toBe(true);
    expect(await page.evaluate(() => [innerWidth, visualViewport!.scale])).toEqual([402, 1]);
  });
});
