import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildDocumentWrapperFiles, refreshDocumentWrapper } from "@/lib/documents/pages";
import { buildCommentPdf } from "./fixtures/comment-pdf";

const PAGES = 60;
/** What Chrome had not got yet in version 133, taken away again. */
const OLDER = "delete Uint8Array.prototype.toHex; delete Uint8Array.fromBase64; delete Map.prototype.getOrInsertComputed; delete Math.sumPrecise;\n";

describe.skipIf(!process.env.E2E_CHROME)("PDF viewer in the browser", () => {
  let browser: Browser, android: Browser, server: Server, origin: string, page: Page, stuck: boolean, older: boolean, linked: Uint8Array | undefined, held: Promise<void> | undefined;

  beforeAll(async () => {
    const pdf = buildCommentPdf(PAGES);
    const [viewer] = buildDocumentWrapperFiles("", { format: "pdf", originalName: "Report.pdf", originalRelpath: "original/Report.pdf" }, pdf.length, null);
    server = createServer(async (request, response) => {
      const { pathname } = new URL(request.url!, "http://local");
      response.setHeader("Access-Control-Allow-Origin", "*"); // the page has no origin of its own in the sandbox
      if (pathname === "/embed") {
        response.setHeader("Content-Type", "text/html");
        response.end('<iframe sandbox="allow-scripts allow-downloads" style="width:0;height:600px;border:0" src="/doc/"></iframe>');
      } else if (pathname === "/doc/") {
        response.setHeader("Content-Type", "text/html");
        response.end(viewer.bytes);
      } else if (pathname === "/app/") {
        response.setHeader("Content-Type", "text/html");
        response.end(refreshDocumentWrapper("", new TextDecoder().decode(viewer.bytes), false, true)!.replace("<head>", '<head><base href="/doc/">'));
      } else if (pathname === "/doc/original/Report.pdf") response.end(linked ?? pdf);
      else if (pathname.startsWith("/vendor/pdfjs/")) {
        if (stuck) return;
        await held;
        response.setHeader("Content-Type", "text/javascript");
        const bytes = await readFile(path.join("public", pathname)).catch(() => null);
        response.writeHead(bytes ? 200 : 404).end(bytes && older && pathname.endsWith(".mjs") ? OLDER + bytes : bytes);
      } else response.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const launch = (...args: string[]) => puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox", ...args] : args });
    // Android draws no text smaller than this, and PDF.js scales all of its text layer for that.
    [browser, android] = await Promise.all([launch(), launch("--blink-settings=minimumFontSize=8")]);
  });
  afterAll(async () => {
    await Promise.all([browser?.close(), android?.close()]);
    server?.closeAllConnections();
    server?.close();
  });
  async function visit(from: Browser) {
    page = await from.newPage();
    page.setDefaultTimeout(15_000);
    await page.setViewport({ width: 1280, height: 800 });
  }
  beforeEach(async () => {
    stuck = older = false;
    linked = held = undefined;
    await visit(browser);
  });
  afterEach(() => page.close());

  /** The pages that hold a drawing. The others only keep their place. */
  const drawn = () => page.$$eval("#stage canvas", found => (found as HTMLCanvasElement[])
    .filter(canvas => canvas.width > 0 && canvas.nextElementSibling?.className === "textLayer").map(canvas => Number(canvas.dataset.page)));
  const open = async () => { await page.goto(origin + "/doc/"); await expect.poll(drawn, { timeout: 15_000 }).toContain(1); };
  const slide = (text: string) => page.waitForFunction(wanted => document.getElementById("shpg")!.textContent === wanted, {}, text);

  it("draws only the pages near the screen and lets go of the ones left behind", async () => {
    await open();
    expect(await page.$$eval("#stage canvas", found => found.length)).toBe(PAGES);
    expect(await page.$eval("#pages", label => label.textContent)).toBe(`${PAGES} pages`);
    await expect.poll(() => page.$eval(".textLayer", layer => layer.textContent)).toBe(`Page 1 of ${PAGES}`);
    expect((await drawn()).length).toBeLessThanOrEqual(4);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(drawn, { timeout: 15_000 }).toContain(PAGES);
    const kept = await drawn();
    expect(kept).not.toContain(1);
    expect(kept.length).toBeLessThanOrEqual(4);
    expect(await page.$eval("#stage canvas", canvas => (canvas as HTMLCanvasElement).width)).toBe(0);
  });

  /** The viewer waits 20 seconds before it says that it still loads. */
  const hurry = () => page.evaluateOnNewDocument(() => {
    const wait = window.setTimeout;
    window.setTimeout = ((run: () => void, ms: number) => wait(run, ms === 20_000 ? 50 : ms)) as typeof setTimeout;
  });

  it("runs in a browser that lacks the newest functions", async () => {
    older = true;
    await open();
    expect(await page.$eval("#err", notice => getComputedStyle(notice).display)).toBe("none");
  });

  it("leaves the toolbar and the downloads out for an app, and follows light and dark", async () => {
    const ground = () => page.$eval("body", body => getComputedStyle(body).backgroundColor);
    await page.goto(origin + "/app/");
    await expect.poll(drawn, { timeout: 15_000 }).toContain(1);
    expect(await page.$$eval("a, button", all => all.filter(each => (each as HTMLElement).checkVisibility()).length)).toBe(0);
    for (const [value, color] of [["light", "rgb(228, 228, 230)"], ["dark", "rgb(34, 37, 42)"]]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      expect(await ground()).toBe(color);
    }
    await page.goto(origin + "/doc/");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    expect([await ground(), await page.$$eval(".bar button, .bar a", all => all.filter(each => (each as HTMLElement).checkVisibility()).length)]).toEqual(["rgb(34, 37, 42)", 4]);
  });

  it("keeps every button of the toolbar on a small phone, large enough for a finger", async () => {
    await page.setViewport({ width: 320, height: 568, hasTouch: true, isMobile: true });
    await open();
    const buttons = await page.$$eval(".bar button, .bar a", all => all.filter(each => (each as HTMLElement).checkVisibility()).map(each => {
      const { left, right, width, height } = each.getBoundingClientRect();
      return left >= 0 && right <= innerWidth && width >= 44 && height >= 44;
    }));
    expect(buttons).toEqual([true, true, true, true]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  it.each(["/doc/", "/app/"])("shows on %s that a slow document is coming, until its first page or a message is there", async path => {
    const waits = () => page.$eval("#wait", sign => sign.checkVisibility({ opacityProperty: true }));
    let arrive = () => {};
    held = new Promise(resolve => { arrive = resolve; });
    await page.goto(origin + path, { waitUntil: "domcontentloaded" });
    await expect.poll(waits).toBe(true);
    expect(await drawn()).toEqual([]);
    arrive();
    await expect.poll(drawn, { timeout: 15_000 }).toContain(1);
    expect(await waits()).toBe(false);

    stuck = true;
    await hurry();
    await page.goto(origin + path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#err", { visible: true });
    expect(await waits()).toBe(false);
  });

  it("promises an app no download while the document loads", async () => {
    stuck = true;
    await hurry();
    await page.goto(origin + "/app/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#err", { visible: true });
    expect(await page.$eval("#err", notice => notice.textContent)).toBe("Still loadingLarge file, still loading.");
  });

  it("offers the original when the viewer does not start", async () => {
    stuck = true;
    await hurry();
    await page.goto(origin + "/doc/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#err", { visible: true });
    expect(await page.$eval("#errtitle", title => title.textContent)).toBe("Still loading");
    expect(await page.$eval("#errmsg", text => text.textContent)).toContain("You can download the original");
    expect(await page.$eval("#err a", link => link.getAttribute("href"))).toBe("original/Report.pdf?__artifact_download=1");
  });

  it.each([["Chrome", 0], ["Chrome", 90], ["Android", 0], ["Android", 90]] as const)("opens the links in %s on a page turned by %i degrees, and shows none to a missing page", async (where, rotation) => {
    const [box, [wide, high]] = rotation ? [[690, 60, 30, 140], [792, 612]] : [[60, 72, 140, 30], [612, 792]];
    if (where === "Android") { await page.close(); await visit(android); }
    linked = buildCommentPdf(5, rotation, [["60 690 200 720", "https://example.org/a?b=1"], ["60 600 200 630", 4], ["60 500 200 530", "mailto:ada@example.org"], ["60 400 200 430", "javascript:alert\\(1\\)"], ["60 300 200 330", 55]]);
    await open();
    await page.waitForSelector("button.link");
    expect(await page.$$eval(".link", all => all.map(link => [link.tagName, link.getAttribute("href"), link.getAttribute("rel"), link.ariaLabel]))).toEqual([["A", "https://example.org/a?b=1", "noopener noreferrer", "Page 1 of 5"], ["BUTTON", null, null, "Go to another place in this document"]]);
    const [placed, hit] = await page.$eval("a.link", (link, w, h) => {
      const sheet = document.querySelector("#stage canvas")!.getBoundingClientRect(), { left, top, width, height } = link.getBoundingClientRect(), scale = [w / sheet.width, h / sheet.height];
      return [[(left - sheet.left) * scale[0], (top - sheet.top) * scale[1], width * scale[0], height * scale[1]].map(Math.round), document.elementFromPoint(left + width / 2, top + height / 2) === link];
    }, wide, high);
    expect(placed).toEqual(box);
    expect(hit).toBe(true);
    await page.click("button.link");
    // The place is 400 points above the lower edge of page 4, or as far from the edge that turning put on top.
    const offset = () => page.evaluate(() => {
      const sheet = document.querySelectorAll("#stage canvas")[3].getBoundingClientRect();
      return Math.round(100 * (document.querySelector(".bar")!.getBoundingClientRect().bottom + 12 - sheet.top) / sheet.height);
    });
    await expect.poll(offset).toBe(rotation ? 0 : 49);
  });

  it("shows one page at a time in the presentation and returns with Escape or Exit", async () => {
    await open();
    await page.click("#play");
    await slide(`1 / ${PAGES}`);
    expect(await page.$eval("#slide", canvas => (canvas as HTMLCanvasElement).getContext("2d")!
      .getImageData(0, 0, 1, 1).data[3])).toBe(255);
    await page.keyboard.press("ArrowRight");
    await slide(`2 / ${PAGES}`);
    await page.keyboard.press("End");
    await slide(`${PAGES} / ${PAGES}`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("show")!.hidden);
    await page.click("#play");
    await slide(`1 / ${PAGES}`);
    await page.focus("#shx");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("show")!.hidden);
  });

  it("waits in a sandboxed frame without a width, and draws once it has one", async () => {
    await page.goto(origin + "/embed");
    const frame = (await (await page.waitForSelector("iframe"))!.contentFrame())!;
    await frame.waitForFunction(count => document.getElementById("pages")!.textContent === `${count} pages`, {}, PAGES);
    expect(await frame.$$eval(".textLayer", layers => layers.length)).toBe(0);
    await page.$eval("iframe", element => { element.style.width = "900px"; });
    await frame.waitForSelector(".textLayer");
    expect(await frame.$eval("#stage canvas", canvas => (canvas as HTMLCanvasElement).clientWidth)).toBeLessThanOrEqual(900);
    expect(await frame.$eval("#err", notice => getComputedStyle(notice).display)).toBe("none");
  });
});
