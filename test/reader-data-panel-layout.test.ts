import { afterAll, beforeAll, describe, expect, it } from "vitest";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { readFileSync } from "node:fs";

describe.skipIf(!process.env.E2E_CHROME)("Reader side panel in the floating reader", () => {
  let browser: Browser;
  let page: Page;
  const css = [
    "packages/ui/design/tokens.css",
    "apps/web/src/base.css",
    "apps/web/src/floating-reader.css",
    "apps/web/src/reader-data-panel.css",
  ].map(file => readFileSync(file, "utf8")).join("\n");

  async function open(width: number, header: boolean) {
    await page.setViewport({ width, height: 800 });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>
      <div class="fs-viewer" data-floating data-reader-data>
        ${header ? '<header class="reader-header"><button type="button">Share</button></header>'
          : '<button type="button" class="reader-indicator" data-side="right" data-placed aria-label="Show artifact actions"></button>'}
        <div class="fs-stage-wrap"></div>
        <aside class="reader-data-panel" aria-labelledby="panel-title">
          <header><h2 id="panel-title" tabindex="-1">Live</h2><button type="button" aria-label="Close">×</button></header>
          <div class="reader-data-body"><p>Live. This artifact updates itself.</p></div>
        </aside>
      </div>`);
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
      const title = document.querySelector("#panel-title")!.getBoundingClientRect();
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
    browser = await puppeteer.launch({
      executablePath: process.env.E2E_CHROME, headless: true,
      args: process.env.E2E_CHROME_NO_SANDBOX === "1" || process.env.CI ? ["--no-sandbox"] : [],
    });
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  }, 60_000);
  afterAll(async () => { await browser?.close(); });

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
    expect(await ring("#panel-title")).toEqual({ focused: true, visible: true, outline: "none" });
    await page.keyboard.press("Tab");
    expect(await ring("[aria-label=Close]")).toEqual({ focused: true, visible: true, outline: "solid" });
  });
});
