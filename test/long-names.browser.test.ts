import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

describe.skipIf(!process.env.E2E_CHROME)("A name without spaces on a small phone", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => {
    screen = await openScreen("test/fixtures/long-names.tsx", async () => {});
    page = await screen.browser.newPage();
    await page.setViewport({ width: 320, height: 760, isMobile: true, hasTouch: true });
  }, 60_000);
  afterAll(() => screen?.close());

  const open = async (what: string, selector: string) => {
    await page.goto("about:blank");
    await page.goto(`${screen.origin}/#${what}`);
    await page.waitForSelector(selector);
  };

  it.each([["an empty list", "empty", "[data-long]"], ["a menu", "menu", "[role=menu]"]])("wraps inside %s", async (_name, what, selector) => {
    await open(what, selector);
    expect(await page.$eval(selector, node => [node, node.parentElement!].map(box => box.scrollWidth - box.clientWidth))).toEqual([0, 0]);
  });

  it("does not shrink the buttons beside it", async () => {
    await open("row", "[data-long]");
    expect(await page.$$eval("[data-long] button", buttons => buttons.map(button => button.getBoundingClientRect().width))).toEqual([32, 32]);
  });
});
