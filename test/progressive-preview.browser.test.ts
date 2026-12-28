import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

async function cardScript() {
  const built = await build({
    configFile: false,
    logLevel: "silent",
    resolve: { alias: { "@": resolve("src") } },
    define: {
      "process.env.NODE_ENV": JSON.stringify("development"),
      "process.env.RESLOPE_BASE_PATH": JSON.stringify(""),
    },
    build: {
      write: false,
      lib: { entry: resolve("test/fixtures/progressive-preview.tsx"), name: "Fixture", formats: ["iife"] },
    },
  });
  const bundle = Array.isArray(built) ? built[0] : built;
  if ("output" in bundle) {
    const script = bundle.output.find(file => file.type === "chunk");
    if (script) return script.code;
  }
  throw new Error("Missing preview fixture script");
}

describe.skipIf(!process.env.E2E_CHROME)("Feed card loading in Chrome", () => {
  let browser: Browser, page: Page, server: Server, origin: string;
  let holdResponse: boolean, away: boolean;
  const requests: string[] = [];
  const ready = '[data-preview-state="ready"] iframe';
  const cover = '[data-preview-state="cover"]';

  beforeAll(async () => {
    const script = await cardScript();
    server = createServer((request, response) => {
      const url = new URL(request.url!, "http://fixture.test");
      switch (url.pathname) {
        case "/bundle.js":
          response.writeHead(200, { "content-type": "text/javascript" }).end(script);
          break;
        case "/api/thumbnails/fixture":
          if (url.searchParams.get("v") !== "cached") {
            response.writeHead(404).end();
            break;
          }
          response.writeHead(200, { "content-type": "image/svg+xml" })
            .end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
          break;
        case "/content":
          requests.push(url.searchParams.get("__artifact_thumb") ?? "");
          if (away) request.socket.destroy();
          else if (!holdResponse) response.writeHead(200, { "content-type": "text/html" }).end("<h1>Preview</h1>");
          break;
        default:
          response.writeHead(200, { "content-type": "text/html" })
            .end('<div id="root"></div><script src="/bundle.js"></script>');
      }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    origin = "http://127.0.0.1:" + address.port;
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  });

  beforeEach(async () => {
    requests.length = 0;
    holdResponse = away = false;
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function expectQuietCover() {
    await page.waitForSelector(".artifact-cover");
    // Give an incorrectly scheduled load time to reach the fixture server.
    await pause(1800);
    expect(requests).toEqual([]);
    expect(await page.$("iframe")).toBeNull();
  }

  it("a phone shows cached artwork or a cover, and only a computer loads live content", async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(origin + "/?thumbnail=cached");
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('[data-preview-state="image"] img')?.naturalWidth === 4);
    await page.goto(origin + "/?thumbnail=missing");
    await page.waitForSelector(cover);
    expect(requests).toEqual([]);

    // In a window as narrow as a phone too.
    await page.setViewport({ width: 480, height: 800 });
    await page.goto(origin + "/?thumbnail=missing");
    await page.waitForSelector(ready);
    expect(requests).toEqual(["1"]);
    await page.setViewport({ width: 1280, height: 800 });
    await pause(300);
    expect([requests, await page.$(ready) !== null]).toEqual([["1"], true]);
  });

  it("leaving a page keeps an already loaded card visible", async () => {
    await page.goto(origin);
    await page.waitForSelector(ready);
    await page.click("#leave");
    expect(await page.$(ready)).not.toBeNull();
  });

  it("leaving while a sandboxed request is pending removes its frame", async () => {
    holdResponse = true;
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    const frame = await page.waitForSelector('[data-preview-state="loading"] iframe');
    expect(await frame!.evaluate(node => ({
      sandbox: node.getAttribute("sandbox"),
      inert: node.hasAttribute("inert"),
      tab: node.getAttribute("tabindex"),
      hidden: node.getAttribute("aria-hidden"),
      scrolling: node.getAttribute("scrolling"),
    }))).toEqual({ sandbox: "", inert: true, tab: "-1", hidden: "true", scrolling: "no" });
    await page.click("#leave");
    await page.waitForSelector(cover, { timeout: 3000 });
    expect(await page.$("iframe")).toBeNull();
    expect(requests).toEqual(["1"]);
  });

  it("keeps the cover while the server is away, and loads when the card is looked at again", async () => {
    away = true;
    await page.goto(origin);
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    await page.waitForFunction(selector => document.querySelector(selector) && !document.querySelector("iframe"), {}, cover);
    // It does not ask again and again by itself.
    await pause(300);
    const asked = requests.length;
    await pause(700);
    expect([requests.length, await page.$(ready)]).toEqual([asked, null]);
    away = false;
    await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForSelector(ready);
  });

  it("a site already taken down never starts a request", async () => {
    await page.goto(origin + "/?removed");
    await expectQuietCover();
  });

  it("restoring a site starts at the cover and makes one fresh request", async () => {
    await page.goto(origin);
    await page.waitForSelector(ready);
    await page.click("#remove");
    await page.waitForSelector(cover);
    expect(await page.$("iframe")).toBeNull();
    await pause(1800);
    expect(requests).toEqual(["1"]);

    await page.click("#restore");
    expect(await page.$("iframe")).toBeNull();
    expect(await page.$eval(".progressive-preview", node => node.getAttribute("data-preview-state"))).toBe("cover");
    await pause(100);
    expect(requests).toEqual(["1"]);
    await page.waitForSelector(ready);
    expect(requests).toEqual(["1", "1"]);
  });

  it("the last observation in each batch decides whether to load", async () => {
    await page.evaluateOnNewDocument(() => {
      class BatchedVisibility {
        constructor(private notify: IntersectionObserverCallback) {}
        observe(target: Element) {
          const report = (...values: boolean[]) => {
            const entries = values.map(isIntersecting => ({ target, isIntersecting }) as IntersectionObserverEntry);
            this.notify(entries, this as unknown as IntersectionObserver);
          };
          window.addEventListener("enter-preview", () => report(false, true));
          report(true, false);
        }
        disconnect() {}
      }
      window.IntersectionObserver = BatchedVisibility as unknown as typeof IntersectionObserver;
    });
    await page.goto(origin);
    await expectQuietCover();
    await page.evaluate(() => window.dispatchEvent(new Event("enter-preview")));
    await page.waitForSelector(ready);
    expect(requests).toEqual(["1"]);
  });
});
