import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "puppeteer-core";
import { openScreen } from "./fixtures/screen";

describe.skipIf(!process.env.E2E_CHROME)("Reader side panel in the floating reader", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>;
  let page: Page;

  async function open(width: number, header: boolean) {
    await page.setViewport({ width, height: 800 });
    await page.goto(screen.origin + (header ? "/header" : "/"));
    await page.waitForSelector(header ? ".reader-header" : ".reader-indicator[data-placed]");
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
    return page.evaluate(() => {
      const box = (selector: string) => {
        const { top, bottom } = document.querySelector(selector)!.getBoundingClientRect();
        return { top, bottom };
      };
      const at = (x: number, y: number) => {
        const element = document.elementFromPoint(x, y);
        return element?.closest(".reader-data-panel") ? "panel" : element?.closest(".reader-header") ? "header" : element?.className || element?.tagName;
      };
      const panel = box(".reader-data-panel");
      const title = document.querySelector(".reader-data-panel h2")!.getBoundingClientRect();
      const header = document.querySelector(".reader-header") ? box(".reader-header") : null;
      const dot = document.querySelector(".reader-indicator")?.getBoundingClientRect();
      const panelLeft = document.querySelector(".reader-data-panel")!.getBoundingClientRect().left;
      return {
        panel, header,
        aboveStrip: at(innerWidth - 8, 4),
        belowHeader: at(innerWidth - 8, (header?.bottom ?? 0) + 4),
        panelTitle: at(title.left + title.width / 2, title.top + title.height / 2),
        dotOverlapsPanel: dot ? dot.right > panelLeft && dot.bottom > panel.top && dot.top < panel.bottom : false,
        viewport: innerHeight,
      };
    });
  }

  beforeAll(async () => {
    screen = await openScreen("test/fixtures/reader-side-panel.tsx", async (_request, response) => { response.end(); });
    page = await screen.browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  }, 60_000);
  afterAll(async () => { await screen?.close(); });

  it("starts at the top when the reader header is not shown", async () => {
    const shown = await open(1280, false);
    expect(shown.panel.top).toBe(0);
    expect(shown.aboveStrip).toBe("panel");
    expect(shown.panelTitle).toBe("panel");
    expect(shown.dotOverlapsPanel).toBe(false);
  });

  it("sits directly below the reader header when it is shown", async () => {
    const shown = await open(1280, true);
    expect(shown.header).not.toBeNull();
    expect(shown.panel.top).toBe(shown.header!.bottom);
    expect(shown.belowHeader).toBe("panel");
    expect(shown.panelTitle).toBe("panel");
  });

  it.each([false, true])("keeps the phone sheet at the bottom and uncovered (header %s)", async header => {
    const shown = await open(390, header);
    expect(shown.panel.bottom).toBe(shown.viewport);
    expect(shown.panel.top).toBeGreaterThanOrEqual(shown.header?.bottom ?? 0);
    expect(shown.panelTitle).toBe("panel");
    expect(shown.dotOverlapsPanel).toBe(false);
  });

  it("shows no focus ring on the heading but keeps it on real controls", async () => {
    await open(1280, false);
    const ring = (selector: string) => page.evaluate(sel => {
      const element = document.querySelector<HTMLElement>(sel)!;
      element.focus();
      return { focused: document.activeElement === element, visible: element.matches(":focus-visible"), outline: getComputedStyle(element).outlineStyle };
    }, selector);
    expect(await ring(".reader-data-panel h2")).toEqual({ focused: true, visible: true, outline: "none" });
    await page.keyboard.press("Tab");
    expect(await ring("[aria-label=Close]")).toEqual({ focused: true, visible: true, outline: "solid" });
  });
});
