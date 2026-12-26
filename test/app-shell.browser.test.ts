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

  it("leaves room beside the drawer to close it, with text twice as large", async () => {
    await open(375, 32);
    await page.click(TOGGLE);
    await expect.poll(async () => (await rail()).left).toBe(0);
    expect((await rail()).right).toBeLessThan(375 - 44);
    await page.mouse.click(355, 400);
    await expect.poll(async () => (await rail()).right).toBeLessThanOrEqual(0);
  });
});
