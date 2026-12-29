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
/** What an Android phone with three buttons leaves of its screen for the page. Turned, the page has the whole screen for a moment, until the app has made room for the camera and the buttons. */
const upright = { width: 412, height: 848, isMobile: true, hasTouch: true }, whole = { ...upright, width: 960, height: 412 }, sideways = { ...upright, width: 848, height: 388 };
const ROOT = "/api/preview/deck~key/";

describe.skipIf(!process.env.E2E_CHROME)("A page for the app on a phone that turns", () => {
  let server: Server, browser: Browser, origin: string, page: Page | undefined;
  beforeAll(async () => {
    // Slides, 16 to 9.
    const files: Record<string, string | Uint8Array> = { "original/Deck.pdf": new TextDecoder().decode(buildCommentPdf(6)).replace("[0 0 612 792]", "[0 0 960 540]"), "original/Report.pdf": buildCommentPdf(24),
      "original/Slides.pdf": new TextDecoder().decode(buildCommentPdf(14)).replace("[0 0 612 792]", "[0 0 960 540]"), "original/Letter.pdf": buildCommentPdf(14) };
    const viewer = (originalRelpath: string, forApp = true) => {
      const [{ bytes }] = buildDocumentWrapperFiles("", { format: "pdf", originalName: path.basename(originalRelpath), originalRelpath }, files[originalRelpath]!.length, null);
      return refreshDocumentWrapper("", new TextDecoder().decode(bytes), false, forApp)!;
    };
    const pages: Record<string, string> = {
      "deck.html": viewer("original/Deck.pdf"),
      "report.html": viewer("original/Report.pdf"),
      "web/deck.html": viewer("original/Deck.pdf", false),
      "web/slides.html": viewer("original/Slides.pdf", false),
      "web/letter.html": viewer("original/Letter.pdf", false),
      // Their height follows the width of the screen.
      "slides.html": `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0}section{width:100vw;height:56.25vw}</style></head><body>${"<section><h1>Slide</h1></section>".repeat(60)}</body></html>`,
      // All of it is fixed, with a scroll area of its own, as many apps are built.
      "app.html": `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0}#shell{position:fixed;inset:0}#in{height:100%;overflow:auto}section{height:56.25vw}</style></head><body><div id="shell"><div id="in">${"<section><h1>Part</h1></section>".repeat(40)}</div></div></body></html>`,
      // Two dialogs over a page: a fixed box, and a modal one, under which a browser finds nothing.
      "dialogs.html": `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0}section{height:56.25vw}#box{position:fixed;inset:12%}</style></head><body>${"<section><h1>Slide</h1></section>".repeat(40)}<div id="box" hidden>Box</div><dialog id="modal">Modal</dialog></body></html>`,
    };
    server = createServer(async (request, response) => {
      const { pathname, search } = new URL(request.url!, "http://local"), name = pathname.slice(ROOT.length);
      response.setHeader("access-control-allow-origin", "*"); // the page has no origin of its own in the sandbox
      if (pathname.startsWith("/vendor/pdfjs/")) {
        response.setHeader("content-type", "text/javascript");
        const bytes = await readFile(path.join("public", pathname)).catch(() => null);
        return void response.writeHead(bytes ? 200 : 404).end(bytes);
      }
      if (files[name]) return void response.end(files[name]);
      response.setHeader("content-type", "text/html");
      // The app's own page around an artifact that uses shared data, or the reader's around a document.
      if (pathname === "/around") return void response.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}iframe{border:0;display:block;width:100%;height:100%}</style>
        <iframe sandbox="allow-scripts allow-forms allow-modals" src="${ROOT}${search.slice(1)}"></iframe>`);
      if (!pages[name]) return void response.writeHead(404).end();
      response.setHeader("content-security-policy", PREVIEW_SANDBOX_CSP);
      response.end(framePage(pages[name], { root: ROOT, mount: "", reader: origin, path: name, document: !["slides.html", "app.html", "dialogs.html"].includes(name), forApp: !name.startsWith("web/") }));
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
      frame,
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
      turn: async (to: typeof upright) => {
        if (to === sideways) { await page!.setViewport(whole); await pause(50); }
        await page!.setViewport(to);
        await pause(900);
      },
      /** How far the browser is zoomed, and how wide the page is. */
      size: async () => [await page!.evaluate(() => visualViewport!.scale), await frame().evaluate(() => document.documentElement.scrollWidth)],
    };
  }

  it.each([
    ["a deck in the document viewer", `${ROOT}deck.html`, ".pdf-page canvas", 3.6],
    ["a long document", `${ROOT}report.html`, ".pdf-page canvas", 12.5],
    ["slides as wide as the screen, in the frame of an artifact with shared data", "/around?slides.html", "section", 30.3],
    ["a short deck in a browser", "/around?web/deck.html", ".pdf-page canvas", 3.6],
    ["a longer deck in a browser", "/around?web/slides.html", ".pdf-page canvas", 12.45],
    ["a letter in a browser", "/around?web/letter.html", ".pdf-page canvas", 12.5],
    ["a letter in a browser, by itself", `${ROOT}web/letter.html`, ".pdf-page canvas", 12.5],
  ])("keeps the place and the width on Android, there and back twice: %s", async (_, address, slides, from) => {
    const { go, keepers, place, size, turn } = await open(address, ANDROID, slides), places: number[] = [], sizes: number[][] = [];
    await go(from);
    places.push(await place());
    for (const to of [sideways, upright, sideways, upright]) { await turn(to); places.push(await place()); sizes.push(await size()); }
    console.info(places.map(at => at.toFixed(2)).join(" → "), JSON.stringify(sizes));
    expect(sizes).toEqual([sideways, upright, sideways, upright].map(({ width }) => [1, width]));
    for (const at of places) expect(Math.abs(at - from)).toBeLessThan(0.05);
    expect(await keepers()).toBe(1);
  }, 30_000);

  it("keeps the page under a presentation that turns with the phone", async () => {
    const { frame, go, place, turn } = await open("/around?web/slides.html", ANDROID, ".pdf-page canvas"), places: number[] = [];
    await turn(sideways);
    await go(6.45);
    await frame().evaluate(() => { Object.assign(document.documentElement, { requestFullscreen: undefined }); }); // as on an iPhone
    await frame().click("#play");
    await turn({ ...sideways, height: 412 }); // the browser's bars go
    await turn(upright);
    await frame().click("#shx");
    places.push(await place());
    await turn(sideways);
    places.push(await place());
    for (const at of places) expect(at).toBeCloseTo(6.45, 1);
  }, 30_000);

  it("keeps the place in an area of a fixed page, and its start after somebody went back to it", async () => {
    const { frame, place, turn } = await open(`${ROOT}app.html`, ANDROID, "section"), places: number[] = [];
    const scroll = async (to: number) => { await frame().$eval("#in", (area, to) => { area.scrollTop = to; }, to); await pause(600); };
    await scroll(3000);
    for (const to of [sideways, upright]) { places.push(await place()); await turn(to); }
    places.push(await place());
    for (const at of places) expect(at).toBeCloseTo(places[0]!, 1);
    await scroll(0);
    await turn(sideways);
    expect(await frame().$eval("#in", area => area.scrollTop)).toBe(0);
  }, 30_000);

  it.each(["box", "modal"])("keeps the page under a dialog, also when the system has scrolled a little before the turn: %s", async kind => {
    const { frame, go, place, turn } = await open(`${ROOT}dialogs.html`, ANDROID, "section"), places: number[] = [];
    await go(9);
    await frame().evaluate(kind => { const over = document.getElementById(kind)!; if (over instanceof HTMLDialogElement) over.showModal(); else over.hidden = false; }, kind);
    for (const to of [sideways, upright]) {
      await frame().evaluate(() => scrollBy(0, 1));
      await pause(400);
      await turn(to);
      places.push(await place());
    }
    console.info(places.map(at => at.toFixed(2)).join(" → "));
    for (const at of places) expect(Math.abs(at - 9)).toBeLessThan(0.05);
  }, 30_000);

  it.each([["an iPhone, where the app has its own", IPHONE], ["a computer", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"]])("does nothing on %s", async (_, system) => {
    const { keepers } = await open("/around?slides.html", system, "section");
    expect(await keepers()).toBe(0);
  });
});
