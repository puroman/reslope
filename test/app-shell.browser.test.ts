import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

const TOGGLE = 'header [aria-label="Toggle sidebar"]', RAIL = "#feed-filters";

describe.skipIf(!process.env.E2E_CHROME)("The sidebar in the browser", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => { screen = await openScreen("test/fixtures/app-shell.tsx", async (_request, response) => { response.end("{}"); }); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    await page?.close();
    page = await (await screen.browser.createBrowserContext()).newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = async (width: number, fontSize = 16) => {
    await page.setViewport({ width, height: 800 });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: fontSize } });
    await page.goto(screen.origin);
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

  it("shows what was found after Enter, and leaves an empty search with Escape", async () => {
    await open(700);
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
    await page.waitForSelector('[aria-label="Ann Lee"]');
  };
  it.each([[320, 24], [320, 32], [375, 32], [402, 32]])("keeps the title and every button of the head on a %i px screen with a font of %i px", async (width, fontSize) => {
    await signedIn({ width, height: 800 }, fontSize);
    const head = await page.$$eval(".app-head h1, .app-head button", nodes => nodes.map(node => { const { left, right, width } = node.getBoundingClientRect(); return { name: node.getAttribute("aria-label") ?? node.textContent, left, right, width }; }));
    expect(head.map(({ name }) => name)).toEqual(["Toggle sidebar", "Artifacts", "Display", "Upload", "Notifications", "Ann Lee"]);
    for (const { name, left, right, width: wide } of head) expect([name, left >= 0, right <= width, wide > 20]).toEqual([name, true, true, true]);
  });

  it.each(["Display", "Ann Lee"])("fits the page to the screen when the phone is turned with the menu of %s open", async name => {
    await signedIn({ width: 874, height: 402 });
    await page.locator(`[aria-label="${name}"]`).click();
    await page.waitForSelector("[role=menu][data-open]");
    await page.setViewport({ width: 402, height: 874, hasTouch: true, isMobile: true });
    await expect.poll(() => page.$eval("[role=menu]", menu => menu.getBoundingClientRect().right <= 402)).toBe(true);
    expect(await page.evaluate(() => [innerWidth, visualViewport!.scale])).toEqual([402, 1]);
  });
});
