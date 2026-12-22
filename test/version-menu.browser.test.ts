import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

type Controls = { waiting: ((official: number | null) => void)[]; refresh(official: number): void };

describe.skipIf(!process.env.E2E_CHROME)("Version menu with slow replies", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => { screen = await openScreen("test/fixtures/version-menu.tsx", async () => {}); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(15_000);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(screen.origin);
    // The first request is still on its way when the feed brings version 2 and the menu opens again.
    await open(1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[role=menu]"));
    await page.evaluate(() => (window as unknown as Controls).refresh(2));
    await open(2);
  });
  async function open(requests: number) {
    await page.locator(".lib-version-pick").click();
    await page.waitForFunction(count => (window as unknown as Controls).waiting.length === count, {}, requests);
  }
  /** Answers one request and lets the page draw the result. */
  const answer = (index: number, official: number | null) => page.evaluate(async (index, official) => {
    (window as unknown as Controls).waiting[index](official);
    await new Promise(done => setTimeout(done, 100));
  }, index, official);
  const shown = () => page.evaluate(() => ({
    button: document.querySelector(".lib-version-pick")!.textContent,
    link: document.querySelector("[role=menu] a")?.getAttribute("href") ?? null,
    loading: Boolean(document.querySelector("[role=menu] [role=status]")),
    error: document.querySelector("[role=alert]")?.textContent ?? null,
  }));
  const newest = { button: "Official v2", link: "/s/report?version=v2", loading: false, error: null };

  it.each([["an older list", 1], ["an error", null]])("keeps the newest list when %s arrives after it", async (_name, late) => {
    await answer(1, 2);
    expect(await shown()).toEqual(newest);
    await answer(0, late);
    expect(await shown()).toEqual(newest);
  });

  it.each([["an older list", 1], ["an error", null]])("keeps loading when %s arrives first", async (_name, early) => {
    await answer(0, early);
    expect(await shown()).toEqual({ button: "Official v2", link: null, loading: true, error: null });
    await answer(1, 2);
    expect(await shown()).toEqual(newest);
  });
});
