import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const actions = '[aria-label="Actions"]';
const menu = '[role="menu"]';
const item = '[role="menuitem"]';
const desktop = { width: 800, height: 600 };

async function menuAssets() {
  const result = await build({
    configFile: false, logLevel: "silent",
    resolve: { alias: { "@": resolve("src") } },
    define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.RESLOPE_BASE_PATH": JSON.stringify("") },
    build: {
      write: false, minify: false,
      lib: { entry: resolve("test/fixtures/more-menu-browser.tsx"), name: "MenuFixture", formats: ["iife"] },
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const script = "output" in bundle && bundle.output.find(file => file.type === "chunk");
  if (!script) throw new Error("Missing action menu fixture");
  const styles = ["design/tokens.css", "more-menu.css", "reader/reader.css"]
    .map(name => readFileSync(resolve("packages/ui", name), "utf8")).join("\n");
  return new Map([
    ["/bundle.js", ["text/javascript", script.code]],
    ["/style.css", ["text/css", styles]],
  ]);
}

describe.skipIf(!process.env.E2E_CHROME)("Reader actions in Chrome", () => {
  let server: Server, browser: Browser, page: Page;
  beforeAll(async () => {
    const assets = await menuAssets();
    const shell = '<link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>';
    server = createServer((request, response) => {
      const [type, body] = assets.get(request.url!) ?? ["text/html", shell];
      response.writeHead(200, { "Content-Type": type }).end(body);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing menu server port");
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    page.on("pageerror", error => console.error(error));
    await page.setViewport(desktop);
    await page.goto("http://127.0.0.1:" + address.port);
    await page.waitForSelector(actions);
  }, 60_000);

  beforeEach(async () => {
    await page.setViewport(desktop);
    await page.reload();
    await page.waitForSelector(actions);
  });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  const painted = () => page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const closed = () => page.waitForSelector(menu + "[hidden]");
  const visible = () => page.$eval(menu, el => !(el as HTMLElement).hidden);
  const focused = (selector: string) => page.$eval(selector, el => document.activeElement === el);
  const addOptions = () => page.$eval(item, el => el.classList.add("official-version-options"));

  async function open() {
    await page.$eval(actions, button => {
      if (button.getAttribute("aria-expanded") !== "true") (button as HTMLButtonElement).click();
    });
    await page.waitForSelector(menu + ":not([hidden])");
    await painted();
  }

  it("uses the full label width from the first of twelve frames", async () => {
    const widths = await page.evaluate(async (button, popup) => {
      document.querySelector<HTMLButtonElement>(button)!.click();
      const element = document.querySelector(popup)!;
      const samples = [];
      while (samples.length < 12) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        samples.push(element.getBoundingClientRect().width);
      }
      return samples;
    }, actions, menu);
    expect(widths[0]).toBeGreaterThan(250);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
  });

  it.each([
    { start: item, name: "inside the menu", end: actions },
    { start: "#outside", name: "in the outside input", end: "#outside" },
  ])("scrolling the document with focus $name closes the popup", async ({ start, end }) => {
    await open();
    await page.focus(start);
    await page.evaluate(() => {
      document.body.style.minHeight = "2000px";
      window.scrollTo({ top: 800, behavior: "instant" });
    });
    await closed();
    expect(await focused(end)).toBe(true);
    if (start === item) {
      expect(await page.evaluate(() => window.scrollY)).toBe(800);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await painted();
    }
  });

  it("Escape returns keyboard focus to Actions", async () => {
    await open();
    await page.focus(item);
    await page.keyboard.press("Escape");
    await closed();
    expect(await focused(actions)).toBe(true);
  });

  it("a delayed scroll event on a stationary rail leaves the menu open", async () => {
    await open();
    await page.$eval("#trigger-rail", rail => rail.dispatchEvent(new Event("scroll")));
    await painted();
    expect(await visible()).toBe(true);
  });

  it("scrolling an independent panel leaves the menu open", async () => {
    await open();
    await page.evaluate(() => {
      const panel = document.createElement("div");
      panel.style.cssText = "position:fixed;top:0;left:0;width:100px;height:50px;overflow:auto";
      panel.innerHTML = '<div style="height:200px">Unrelated panel</div>';
      document.body.append(panel);
      return new Promise<void>(resolve => {
        panel.addEventListener("scroll", () => resolve(), { once: true });
        panel.scrollTop = 40;
      });
    });
    await painted();
    expect(await visible()).toBe(true);
  });

  it("a horizontal rail can reveal Actions on a phone and dismiss it on the next move", async () => {
    await page.setViewport({ width: 390, height: 844 });
    await page.$eval("#trigger-track", track => { (track as HTMLElement).style.width = "1200px"; });
    await page.click(actions);
    await painted();
    expect(await visible()).toBe(true);
    expect(await page.$eval("#trigger-rail", rail => rail.scrollLeft)).toBeGreaterThan(0);
    await page.$eval("#trigger-rail", rail => { rail.scrollLeft = 0; });
    await closed();
  });

  it("the bottom sheet fills a narrow phone with and without official version choices", async () => {
    await page.setViewport({ width: 160, height: 600 });
    await open();
    const measure = () => page.$eval(menu, el => {
      const { left, right, bottom } = el.getBoundingClientRect();
      return { left, right, bottom, sheet: el.classList.contains("is-sheet"), minWidth: getComputedStyle(el).minWidth };
    });
    const bounds = { left: 0, right: 160, bottom: 600, sheet: true, minWidth: "0px" };
    expect(await measure()).toEqual(bounds);
    await addOptions();
    expect(await measure()).toEqual(bounds);
  });

  it("the desktop minimum width changes when official version choices appear", async () => {
    await open();
    const measure = () => page.$eval(menu, el => ({
      sheet: el.classList.contains("is-sheet"), width: el.getBoundingClientRect().width, minWidth: getComputedStyle(el).minWidth,
    }));
    const ordinary = await measure();
    expect(ordinary.sheet).toBe(false);
    expect(ordinary.minWidth).toBe("220px");
    expect(ordinary.width).toBeGreaterThanOrEqual(220);
    await addOptions();
    const options = await measure();
    expect(options.minWidth).toBe("0px");
    expect(options.width).toBeLessThanOrEqual(340);
  });
});
