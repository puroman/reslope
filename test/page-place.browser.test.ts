import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { launch, type Browser, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { keepsPlace } from "@reslope/contracts/page-place";
import { buildDocumentWrapperFiles, refreshDocumentWrapper } from "@/lib/documents/pages";
import { framePage, PREVIEW_SANDBOX_CSP } from "@/lib/viewing/page";
import { buildCommentPdf } from "./fixtures/comment-pdf";

const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/146.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
/** What an Android phone with three buttons leaves of its screen for the page. */
const upright = { width: 411, height: 848, isMobile: true, hasTouch: true }, sideways = { ...upright, width: 848, height: 387 };
const ROOT = "/api/preview/deck~key/";

describe.skipIf(!process.env.E2E_CHROME)("A page for the app on a phone that turns", () => {
  let server: Server, browser: Browser, origin: string, page: Page | undefined;
  beforeAll(async () => {
    // Slides, 16 to 9.
    const pdf = new TextDecoder().decode(buildCommentPdf(6)).replace("[0 0 612 792]", "[0 0 960 540]");
    const [viewer] = buildDocumentWrapperFiles("", { format: "pdf", originalName: "Deck.pdf", originalRelpath: "original/Deck.pdf" }, pdf.length, null);
    const pages: Record<string, string> = {
      "deck.html": refreshDocumentWrapper("", new TextDecoder().decode(viewer.bytes), false, true)!,
      // Their height follows the width of the screen.
      "slides.html": `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0}section{width:100vw;height:56.25vw}</style></head><body>${"<section><h1>Slide</h1></section>".repeat(60)}</body></html>`,
    };
    server = createServer(async (request, response) => {
      const { pathname } = new URL(request.url!, "http://local"), name = pathname.slice(ROOT.length);
      response.setHeader("access-control-allow-origin", "*"); // the page has no origin of its own in the sandbox
      if (pathname.startsWith("/vendor/pdfjs/")) {
        response.setHeader("content-type", "text/javascript");
        const bytes = await readFile(path.join("public", pathname)).catch(() => null);
        return void response.writeHead(bytes ? 200 : 404).end(bytes);
      }
      if (name === "original/Deck.pdf") return void response.end(pdf);
      response.setHeader("content-type", "text/html");
      // The app's own page around an artifact that uses shared data.
      if (pathname === "/app") return void response.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}iframe{border:0;display:block;width:100%;height:100%}</style>
        <iframe sandbox="allow-scripts allow-forms allow-modals" src="${ROOT}slides.html"></iframe>`);
      if (!pages[name]) return void response.writeHead(404).end();
      response.setHeader("content-security-policy", PREVIEW_SANDBOX_CSP);
      response.end(framePage(pages[name], { root: ROOT, mount: "", reader: origin, path: name, document: name === "deck.html", forApp: true }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  afterEach(async () => { await page?.close(); page = undefined; });
  afterAll(async () => {
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
  });

  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  async function open(address: string, system: string, slides: string) {
    page = await browser.newPage();
    await page.setUserAgent({ userAgent: system });
    await page.setViewport(upright);
    // Only the text itself makes an observer with one of its own functions.
    await page.evaluateOnNewDocument(text => {
      const Own = ResizeObserver, seen = window as unknown as { keepers: number };
      seen.keepers = 0;
      window.ResizeObserver = class extends Own { constructor(hears: ResizeObserverCallback) { super(hears); if (text.includes(`new ResizeObserver(${hears})`)) seen.keepers++; } };
    }, keepsPlace);
    await page.goto(origin + address);
    const frame = () => page!.frames().at(-1)!;
    await expect.poll(() => frame().$$eval(slides, all => all.length), { timeout: 15_000 }).toBeGreaterThan(5);
    await pause(700);
    return {
      keepers: () => frame().evaluate(() => (window as unknown as { keepers: number }).keepers),
      /** Brings that part of the slides to a quarter of the screen. */
      go: async (to: number) => {
        await frame().$$eval(slides, (all, to) => { const { top, height } = all[Math.floor(to) - 1]!.getBoundingClientRect(); scrollBy(0, top + (to % 1) * height - innerHeight / 4); }, to);
        await pause(600);
      },
      /** The slide a quarter down the screen, and how much of it is above that. */
      place: () => frame().$$eval(slides, all => all.reduce((at, slide, index) => {
        const { top, height } = slide.getBoundingClientRect(), down = innerHeight / 4 - top;
        return down < 0 ? at : index + 1 + Math.min(down / height, 1);
      }, 0)),
      turn: async (to: typeof upright) => { await page!.setViewport(to); await pause(900); },
    };
  }

  it.each([
    ["a deck in the document viewer", `${ROOT}deck.html`, ".pdf-page canvas", 3.6],
    ["slides as wide as the screen, in the frame of an artifact with shared data", "/app", "section", 30.3],
  ])("keeps the place on Android, there and back twice: %s", async (_, address, slides, from) => {
    const { go, keepers, place, turn } = await open(address, ANDROID, slides), places: number[] = [];
    await go(from);
    places.push(await place());
    for (const to of [sideways, upright, sideways, upright]) { await turn(to); places.push(await place()); }
    console.info(places.map(at => at.toFixed(2)).join(" → "));
    for (const at of places) expect(Math.abs(at - from)).toBeLessThan(0.05);
    expect(await keepers()).toBe(1);
  }, 30_000);

  it.each([["an iPhone, where the app has its own", IPHONE], ["a computer", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"]])("does nothing on %s", async (_, system) => {
    const { keepers } = await open("/app", system, "section");
    expect(await keepers()).toBe(0);
  });
});
