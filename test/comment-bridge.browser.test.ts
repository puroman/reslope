import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import type { Browser, Frame, Page } from "puppeteer-core";
import { commentPreviewBootstrap } from "@/lib/comment-bridge";
import { bundledPdfViewer } from "@/lib/documents/pages";
import { previewCommentEventSchema, type CommentAnchor, type PreviewCommentCommand, type PreviewCommentEvent } from "@reslope/contracts/discussions/contracts";

type Sent = PreviewCommentEvent["event"];
type Selected = Extract<Sent, { type: "selected" | "text-selected" }>;
const channelId = "dc41869c-e1dd-46a2-93e1-7c58217737ae";
const scope = { siteId: "site", versionId: "v1", entry: { kind: "main" as const } };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="green"/></svg>';

/** Pages of two lines each. */
function pdf(pages: number, rotation: number) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let page = 1; page <= pages; page++) {
    const stream = `BT /F1 24 Tf 60 700 Td (Page ${page}) Tj 0 -40 Td (second line) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${rotation} /Contents ${objects.length + 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => { const at = file.length; file += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
  return `${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`;
}

describe.skipIf(!process.env.E2E_CHROME)("comment placement on real pages", () => {
  let server: Server, browser: Browser, origin: string, body: string | { rotation: number } = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
      const { pathname } = new URL(req.url!, "http://localhost");
      if (pathname.endsWith(".svg")) {
        res.setHeader("content-type", "image/svg+xml");
        setTimeout(() => res.end(svg), pathname === "/late.svg" ? 600 : 0);
        return;
      }
      if (pathname.startsWith("/vendor/pdfjs/") || pathname === "/report.pdf") {
        res.setHeader("access-control-allow-origin", "*");
        res.setHeader("content-type", pathname.endsWith(".pdf") ? "application/pdf" : "text/javascript");
        res.end(pathname.endsWith(".pdf") ? pdf(30, typeof body === "string" ? 0 : body.rotation) : readFileSync(`public${pathname}`));
        return;
      }
      res.setHeader("content-type", "text/html");
      if (pathname === "/frame" && typeof body !== "string") {
        res.end(bundledPdfViewer("", "report.pdf").replace("<head>", `<head><base href="${origin}/">${commentPreviewBootstrap("report.pdf", origin, true)}`));
        return;
      }
      res.end(pathname === "/frame"
        ? `<!doctype html><head><base href="${origin}/">${commentPreviewBootstrap("index.html", origin)}<style>body{margin:0}</style></head><body>${body}</body>`
        : pathname === "/embedded" ? "<!doctype html><p>Embedded</p>"
        : `<!doctype html><body style="margin:0"><script>window.sent=[];addEventListener("message",event=>{if(event.source===frames[0])sent.push(event.data)})</script><iframe sandbox="allow-scripts" src="/frame" style="width:800px;height:600px;border:0"></iframe></body>`);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const puppeteer = await import("puppeteer-core");
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  let tab: Page;
  beforeEach(async () => {
    tab = await browser.newPage();
    // A page can take more than 4 seconds to load while other suites run on the same computer.
    tab.setDefaultTimeout(15_000);
  });
  afterEach(() => tab.close());

  async function reader(html: typeof body) {
    body = html;
    const page = tab;
    await page.goto(origin);
    const frame: Frame = page.frames().find(item => item.url().endsWith("/frame"))!;
    const send = (command: PreviewCommentCommand["command"]) => page.evaluate(message => frames[0].postMessage(message, "*"),
      { protocol: "artifact-comments", schemaVersion: 1, channelId, scope, command });
    let seen = 0;
    async function next<T extends Sent["type"]>(type: T) {
      const at = await (await page.waitForFunction((type, seen) => {
        const index = (window as unknown as { sent: PreviewCommentEvent[] }).sent.findIndex((item, index) => index >= seen && item.event?.type === type);
        return index < 0 ? false : index + 1;
      }, {}, type, seen)).jsonValue() as number;
      seen = at;
      const message = await page.evaluate(at => (window as unknown as { sent: PreviewCommentEvent[] }).sent[at - 1], at);
      // The reader drops an event that does not match the contract, so every event must.
      return previewCommentEventSchema.parse(message).event as Extract<Sent, { type: T }>;
    }
    await send({ type: "markers", markers: [], visible: false });
    await next("ready");
    /** The comments in view, as the page reported them last. */
    const places = async () => {
      const last = await page.evaluate(() => (window as unknown as { sent: PreviewCommentEvent[] }).sent.filter(item => item.event?.type === "places").at(-1));
      return (previewCommentEventSchema.parse(last).event as Extract<Sent, { type: "places" }>).places.filter(place => place.seen);
    };
    const settle = () => frame.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const api = {
      page, frame, send, next, places, settle,
      async pick(selector: string, at?: { x: number; y: number }) {
        await send({ type: "select" });
        await frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
        const element = (await (await frame.$(selector))!.boundingBox())!;
        await page.mouse.click(element.x + (at?.x ?? element.width / 2), element.y + (at?.y ?? element.height / 2));
        return (await next("selected") as Selected).anchor;
      },
      async quote(selector: string) {
        await send({ type: "text-selection", enabled: true, label: "Add comment" });
        await frame.$eval(selector, element => {
          const range = document.createRange(); range.selectNodeContents(element);
          getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
        });
        await frame.waitForSelector("[data-comment-selection]");
        await frame.click("[data-comment-selection]");
        return (await next("text-selected") as Selected).anchor;
      },
      async locate(anchor: CommentAnchor) { await send({ type: "locate", threadId: "thread", anchor }); return (await next("located")).outcome; },
      /** Waits for the end of a smooth scroll. */
      async still() {
        await frame.evaluate(async () => {
          for (let last = NaN, same = 0; same < 10; same = scrollY === last ? same + 1 : 0, last = scrollY) await new Promise(resolve => setTimeout(resolve, 30));
        });
      },
      async show(anchor: CommentAnchor) { await send({ type: "markers", visible: true, markers: [{ threadId: "thread", anchor }] }); await settle(); },
      top: (selector: string) => frame.$eval(selector, element => element.getBoundingClientRect().top),
    };
    return api;
  }

  describe("generated markup", () => {
    it("finds a label inside a generated SVG diagram", async () => {
      const page = await reader('<svg width="400" height="200"><g><foreignObject x="20" y="20" width="200" height="80"><div xmlns="http://www.w3.org/1999/xhtml" id="label">Approve order</div></foreignObject></g></svg>');
      expect(await page.locate(await page.pick("#label"))).toBe("exact");
    });
    it("finds an element with a namespaced tag from a word processor", async () => {
      const page = await reader('<p>Intro</p><p><o:p id="word" style="display:block">Exported paragraph</o:p></p>');
      expect(await page.locate(await page.pick("#word"))).toBe("exact");
    });
    it("finds a deeply nested element", async () => {
      const page = await reader(`<div><p>Other</p></div>${"<div>".repeat(120)}<p id="deep">Deep text</p>${"</div>".repeat(120)}`);
      expect(await page.locate(await page.pick("#deep"))).toBe("exact");
    });
    it.each(["const parent = {}, innerWidth = 120, innerHeight = 90;", "var parent = {}, innerWidth = 120, innerHeight = 90, scrollY = 5000;"])("works when the page declares its own globals: %s", async script => {
      const page = await reader(`<h1 id="title" style="width:700px">Title</h1><script>${script}</script>`);
      const anchor = await page.pick("#title");
      expect(anchor).toMatchObject({ viewport: { width: 800, height: 600 } });
      await page.show(anchor);
      expect(await page.places()).toMatchObject([{ x: 0, width: 700, edge: 700 }]);
    });
    it("reports the place of the element when the page styles every button", async () => {
      const page = await reader('<style>button{width:100%;margin:40px 0 0;transform:scale(2)}</style><h1 id="title" style="width:300px;margin:100px 0">Title</h1>');
      await page.show(await page.pick("#title"));
      expect(await page.places()).toMatchObject([{ edge: 300, y: 100 }]);
    });
    it("offers a comment on text that the page shows in capitals", async () => {
      const page = await reader('<h2 id="caps" style="text-transform:uppercase">Quarterly plan</h2>');
      expect(await page.quote("#caps")).toMatchObject({ quote: { exact: "Quarterly plan" } });
    });
    it("offers a comment on a sentence that contains an inline control", async () => {
      const page = await reader('<p id="line">Press <button>Go</button> to continue</p>');
      const anchor = await page.quote("#line");
      expect(anchor).toMatchObject({ quote: { exact: "Press to continue" } });
      expect(await page.locate(anchor)).toBe("exact");
    });
    it("places a comment on an embedded frame instead of clicking into it", async () => {
      const page = await reader('<p>Intro</p><div><iframe id="chart" src="/embedded" style="width:300px;height:200px"></iframe></div>');
      const anchor = await page.pick("#chart");
      expect(anchor).toMatchObject({ kind: "html", selector: "html>body:nth-of-type(1)>div:nth-of-type(1)>iframe:nth-of-type(1)" });
    });
  });

  describe("after the page changes", () => {
    it("shows no pin for a target in a closed tab and restores it when the tab opens", async () => {
      const page = await reader('<div id="tab" style="margin:100px"><p id="target">Tab text</p></div>');
      const anchor = await page.pick("#target");
      await page.show(anchor);
      expect(await page.places()).toHaveLength(1);
      await page.frame.$eval("#tab", element => { (element as HTMLElement).style.display = "none"; });
      await page.settle();
      expect(await page.places()).toEqual([]);
      expect(await page.locate(anchor)).toBe("missing");
      await page.frame.$eval("#tab", element => { (element as HTMLElement).style.display = "block"; });
      await page.settle();
      expect(await page.places()).toMatchObject([{ y: expect.closeTo(await page.top("#target"), 0) }]);
    });
    it("follows a target that moves without a DOM change", async () => {
      const page = await reader('<img><p id="target">Below the image</p>');
      const anchor: CommentAnchor = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "#target", viewport: { width: 800, height: 600 } };
      await page.frame.$eval("img", element => { element.src = "/late.svg"; });
      await page.show(anchor);
      const before = await page.top("#target");
      await page.frame.waitForFunction(() => document.images[0].naturalWidth > 0);
      await page.settle();
      expect(await page.top("#target")).toBeGreaterThan(before);
      expect(await page.places()).toMatchObject([{ y: expect.closeTo(await page.top("#target"), 0) }]);
    });
    it("keeps a place inside the area that scrolls sideways", async () => {
      const page = await reader('<div id="area" style="width:500px;overflow:auto"><table><tr>' + '<td><div style="width:200px">Cell</div></td>'.repeat(4) + '<td id="target"><div style="width:200px">Last cell</div></td></tr></table></div>');
      await page.frame.$eval("#area", node => { node.scrollLeft = 9999; });
      const anchor = await page.pick("#target");
      await page.show(anchor);
      expect((await page.places())[0]!.edge).toBeLessThanOrEqual(500);
      await page.frame.$eval("#area", node => { node.scrollLeft -= 100; });
      await page.settle();
      const [cut] = await page.places();
      expect(cut!.x + cut!.width).toBe(500); expect(cut!.edge).toBe(500);
      await page.frame.$eval("#area", node => { node.scrollLeft = 0; });
      await page.settle();
      expect(await page.places()).toEqual([]);
    });
    it("waits for a target that the page renders after loading", async () => {
      const page = await reader('<main id="app" style="padding-top:2000px"></main>');
      const anchor: CommentAnchor = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "html>body:nth-of-type(1)>main:nth-of-type(1)>p:nth-of-type(1)", quote: { exact: "Rendered later" }, viewport: { width: 800, height: 600 } };
      await page.frame.evaluate(() => { setTimeout(() => { document.querySelector("#app")!.innerHTML = "<p>Rendered later</p>"; }, 300); });
      expect(await page.locate(anchor)).toBe("exact");
      await page.still();
      const top = await page.top("#app p");
      expect(top).toBeGreaterThan(0); expect(top).toBeLessThan(600);
    });
    it("keeps reporting when the page replaces its whole document", async () => {
      const page = await reader('<p id="target">Hydrated</p>');
      const anchor = await page.pick("#target");
      await page.show(anchor);
      await page.frame.evaluate(() => { const copy = document.body.cloneNode(true); document.documentElement.replaceChildren(document.head, copy); });
      await page.settle();
      expect(await page.places()).toHaveLength(1);
    });
    it("draws no pin in the page and names nobody there", async () => {
      const page = await reader('<p id="target" style="margin:100px">Text</p>');
      await page.show(await page.pick("#target"));
      expect(await page.places()).toHaveLength(1);
      expect(await page.frame.$$eval("[data-artifact-comment-overlay] button", items => items.length)).toBe(0);
    });
    it("stays quiet while the page animates something else", async () => {
      const page = await reader('<p id="target" style="margin:100px">Clock</p><div id="tick"></div><script>setInterval(()=>{document.querySelector("#tick").style.opacity=Math.random()},10)</script>');
      await page.show(await page.pick("#target"));
      const reports = () => page.page.evaluate(() => (window as unknown as { sent: PreviewCommentEvent[] }).sent.filter(item => item.event?.type === "places").length);
      const before = await reports();
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(await reports()).toBe(before);
    });
  });

  it("reports a comment once while it is located", async () => {
    const page = await reader('<p id="target" style="margin:100px">Text</p>');
    const anchor = await page.pick("#target");
    await page.show(anchor);
    expect(await page.locate(anchor)).toBe("exact");
    await page.settle();
    expect(await page.places()).toHaveLength(1);
  });

  it("passes on shortcuts, but neither typing nor keys that the page uses or invents", async () => {
    const page = await reader('<p id="text" tabindex="0">Text</p><input id="field"><script>addEventListener("keydown",event=>{if(event.key==="n")event.preventDefault()},true)</script>');
    const keys = () => page.page.evaluate(() => (window as unknown as { sent: PreviewCommentEvent[] }).sent.flatMap(({ event }) => event?.type === "key" ? [event.key] : []));
    await page.frame.focus("#field");
    await page.page.keyboard.type("crn");
    await page.frame.focus("#text");
    await page.page.keyboard.press("n");
    await page.page.keyboard.press("x");
    await page.frame.evaluate(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })); });
    await page.page.keyboard.down("Control"); await page.page.keyboard.press("p"); await page.page.keyboard.up("Control");
    await page.page.keyboard.press("r");
    await page.page.keyboard.press("c");
    await expect.poll(keys).toEqual(["reply", "comment"]);
  });

  describe("scrolling containers", () => {
    const app = '<header style="height:100px">Header</header><main id="main" style="height:300px;overflow:auto"><div style="height:1500px"></div><p id="target" style="margin:0">Row</p><div style="height:1500px"></div></main>';
    const anchor: CommentAnchor = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "#target", viewport: { width: 800, height: 600 } };
    it("scrolls the target into view inside its container", async () => {
      const page = await reader(app);
      expect(await page.locate(anchor)).toBe("exact");
      const top = await page.top("#target");
      expect(top).toBeGreaterThanOrEqual(100); expect(top).toBeLessThan(400);
    });
    it("reports as unseen a comment whose target is scrolled out of its container", async () => {
      const page = await reader(app);
      await page.frame.$eval("#main", element => { element.scrollTop = 1400; });
      await page.show(anchor);
      expect(await page.places()).toHaveLength(1);
      await page.frame.$eval("#main", element => { element.scrollTop = 1550; });
      await page.settle();
      expect(await page.places()).toEqual([]);
    });
  });

  describe("images", () => {
    it("measures a cropped image against the whole picture", async () => {
      // 200x100 scaled to 400x200 and cropped to its middle 200 pixels.
      const page = await reader('<img id="photo" src="/pixel.svg" style="width:200px;height:200px;object-fit:cover">');
      const anchor = await page.pick("#photo", { x: 50, y: 50 });
      expect(anchor).toMatchObject({ kind: "image", region: { kind: "point", point: { x: .375, y: .25 } } });
      await page.frame.$eval("#photo", element => { (element as HTMLElement).style.width = "400px"; });
      await page.show(anchor);
      expect(await page.places()).toMatchObject([{ x: 150, y: 50 }]);
    });
    it("excludes the padding and border of an image", async () => {
      const page = await reader('<img id="photo" src="/pixel.svg" style="width:200px;height:100px;padding:30px;border:10px solid">');
      expect(await page.pick("#photo", { x: 90, y: 65 })).toMatchObject({ region: { point: { x: .25, y: .25 } } });
    });
    it("keeps a region when the drag ends outside the image", async () => {
      const page = await reader('<img id="photo" src="/pixel.svg" style="display:block;width:200px;height:100px;margin:50px"><p>After</p>');
      await page.send({ type: "select" });
      await page.frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
      await page.page.mouse.move(150, 100); await page.page.mouse.down();
      await page.page.mouse.move(280, 170, { steps: 3 }); await page.page.mouse.up();
      expect((await page.next("selected") as Selected).anchor).toMatchObject({ region: { kind: "rect", rect: { x: .5, y: .5, width: .5, height: .5 } } });
    });
    it("uses the visible copy of an image", async () => {
      const page = await reader('<img src="/pixel.svg" style="display:none"><img id="shown" src="/pixel.svg">');
      expect(await page.locate(await page.pick("#shown"))).toBe("exact");
    });
  });

  it("keeps the beginning and the end of a passage that is too long, and finds all of it again", async () => {
    const lines = Array.from({ length: 90 }, (_, n) => `<p>Paragraph ${n + 1} says something that is about sixty letters long.</p>`).join("");
    const page = await reader(`<main><h1>Report</h1><section>${lines}</section><p>After</p></main>`);
    const anchor = await page.quote("section") as Extract<CommentAnchor, { kind: "html" }>;
    expect(anchor.quote!.exact.length).toBeLessThanOrEqual(2000);
    expect(anchor.quote!.exact).toMatch(/^Paragraph 1 says/);
    expect(anchor.quote!.end).toMatch(/Paragraph 90 says something that is about sixty letters long\.$/);
    expect(await page.locate(anchor)).toBe("exact");
    await page.show(anchor);
    const section = await page.frame.$eval("section", node => Math.round(node.getBoundingClientRect().height));
    expect((await page.places())[0].height).toBeGreaterThan(section * .95);
    await page.frame.$eval("section p:last-child", node => { node.textContent = "Rewritten"; });
    expect(await page.locate(anchor)).toBe("missing");
  });

  it("scrolls only to a place that is out of sight or covered", async () => {
    const page = await reader('<h1>Title</h1><p id="near" style="margin:0">Near</p><div style="height:3000px"></div><p id="far">Far</p><div style="height:3000px"></div>');
    const scrolled = () => page.frame.evaluate(() => scrollY);
    const near = await page.pick("#near");
    expect(await page.locate(near)).toBe("exact");
    expect(await scrolled()).toBe(0);
    await page.frame.evaluate(() => scrollTo(0, 60));
    // Under the reader's bar it does not count as in sight.
    await page.send({ type: "locate", threadId: "thread", anchor: near, covered: { top: 56, bottom: 0 } });
    await page.frame.waitForFunction(() => scrollY < 30);
    const far: CommentAnchor = { ...near as Extract<CommentAnchor, { kind: "html" }>, selector: "#far", quote: { exact: "Far" } };
    expect(await page.locate(far)).toBe("exact");
    await page.frame.waitForFunction(() => { const { top } = document.querySelector("#far")!.getBoundingClientRect(); return top > 0 && top < innerHeight / 2; });
  });

  it("offers a comment where a drag ends, including a backwards selection", async () => {
    const { page, frame, send } = await reader('<p style="margin:100px;font:24px monospace">A sentence long enough to drag across</p>');
    await send({ type: "text-selection", enabled: true, label: "Add comment" });
    for (const [start, end] of [[130, 390], [390, 130]]) {
      await page.mouse.move(start, 112);
      await page.mouse.down();
      await page.mouse.move(end, 112, { steps: 6 });
      await page.mouse.up();
      await frame.waitForSelector("[data-comment-selection]", { visible: true });
      await expect.poll(() => frame.$eval("[data-comment-selection]", (button, x) => {
        const { left, top } = button.getBoundingClientRect();
        return Math.hypot(left - x, top - 120);
      }, end)).toBeLessThan(3);
      await frame.evaluate(() => getSelection()?.removeAllRanges());
      await frame.waitForSelector("[data-comment-selection]", { hidden: true });
    }
  });

  describe("PDF pages", () => {
    it.each([0, 90, 180, 270])("finds the same words after zoom on a page rotated %i degrees", async rotation => {
      const { frame, quote, locate } = await reader({ rotation });
      const line = '[data-comment-text-page="1"] span';
      await frame.waitForSelector(line);
      await frame.$eval(line, span => span.scrollIntoView({ block: "center" }));
      const anchor = await quote(line);
      expect(anchor).toMatchObject({ kind: "pdf", page: 1, quote: { exact: "Page 1" } });
      if (anchor.kind !== "pdf" || anchor.region.kind !== "rect") throw Error("Expected a text rectangle");
      // PDF coordinates are relative to the unrotated sheet, regardless of the screen orientation.
      expect(anchor.region.rect.x).toBeCloseTo(60 / 612, 1);
      expect(anchor.region.rect.y).toBeCloseTo(1 - 700 / 792, 1);
      expect(anchor.region.rect.width).toBeLessThan(0.3);
      const width = await frame.$eval("canvas", canvas => canvas.clientWidth);
      await frame.click('[aria-label="Zoom in"]');
      await frame.waitForFunction(before => document.querySelector("canvas")!.clientWidth > before, {}, width);
      await frame.waitForSelector(line);
      expect(await locate(anchor)).toBe("exact");
    });

    it("records the page and relative position of a click after scrolling", async () => {
      const { frame, pick } = await reader({ rotation: 0 });
      const second = 'canvas[data-page="2"]';
      await frame.waitForSelector(second);
      await frame.$eval(second, canvas => canvas.scrollIntoView({ block: "center" }));
      await frame.waitForSelector('[data-comment-text-page="2"] span');
      const anchor = await pick(second);
      expect(anchor).toMatchObject({ kind: "pdf", page: 2, filePath: "report.pdf" });
      if (anchor.kind !== "pdf" || anchor.region.kind !== "point") throw Error("Expected a point");
      expect(anchor.region.point.x).toBeCloseTo(0.5, 2);
      expect(anchor.region.point.y).toBeCloseTo(0.5, 2);
    });
    it("finds a page that has not been opened yet", async () => {
      const page = await reader({ rotation: 0 });
      await page.frame.waitForSelector(".textLayer span");
      expect(await page.locate({ kind: "pdf", schemaVersion: 1, filePath: "report.pdf", page: 25, region: { kind: "point", point: { x: .5, y: .5 } } })).toBe("exact");
      await page.still();
      const top = await page.top('canvas[data-page="25"]');
      expect(top).toBeLessThan(600); expect(top).toBeGreaterThan(-800);
    });
    it("quotes the selected lines of a page", async () => {
      const page = await reader({ rotation: 0 });
      await page.frame.waitForSelector(".textLayer span");
      expect(await page.quote(".textLayer")).toMatchObject({ kind: "pdf", page: 1, filePath: "report.pdf", quote: { exact: "Page 1 second line" }, region: { kind: "rect" } });
    });
  });

  it("marks nothing for a finger that scrolls while a place is chosen", async () => {
    const { page, frame, send, next, settle } = await reader(`<p style="margin:0;height:200px">First</p><p style="margin:0;height:2000px">Second</p>`);
    const marked = () => frame.$$eval("[data-artifact-comment-overlay] > div", layers => layers.some(layer => layer.style.display !== "none"));
    await send({ type: "select" });
    await frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
    const finger = await page.touchscreen.touchStart(200, 400);
    for (const y of [380, 300, 200, 100]) await finger.move(200, y);
    await finger.end();
    await frame.waitForFunction(() => scrollY > 0);
    await settle();
    expect(await marked()).toBe(false);
    await page.touchscreen.tap(200, 300);
    expect((await next("selected") as Selected).anchor).toMatchObject({ kind: "html" });
  });

  it("chooses what Enter or a screen reader presses, but nothing that the page presses itself", async () => {
    const { page, frame, send, next, settle } = await reader(`<a id="link" href="/away" onclick="window.pressed=true">Read more</a><p>Text</p>`);
    await send({ type: "select" });
    await frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
    await frame.$eval("#link", link => { (link as HTMLElement).click(); });
    await settle();
    expect(await frame.evaluate(() => document.documentElement.hasAttribute("data-artifact-comment-select"))).toBe(true);
    await frame.focus("#link");
    await page.keyboard.press("Enter");
    expect((await next("selected") as Selected).anchor).toMatchObject({ kind: "html", quote: { exact: "Read more" } });
    expect(await frame.evaluate(() => [(window as unknown as { pressed?: boolean }).pressed ?? false, location.pathname])).toEqual([false, "/frame"]);
  });

  describe("an untrusted page", () => {
    it("does not swallow the next click after a cancelled press", async () => {
      const page = await reader('<button id="go" onclick="this.textContent=\'Clicked\'">Go</button><p id="text" style="height:200px">Text</p>');
      await page.send({ type: "select" });
      await page.frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
      await page.frame.$eval("#text", element => element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })));
      await page.send({ type: "cancel" });
      await page.frame.waitForFunction(() => !document.documentElement.hasAttribute("data-artifact-comment-select"));
      await page.frame.click("#go");
      expect(await page.frame.$eval("#go", element => element.textContent)).toBe("Clicked");
    });
    it("ignores commands that do not come from the reader window", async () => {
      const page = await reader('<iframe id="ad" src="/embedded"></iframe><p id="target">Text</p>');
      const message = { protocol: "artifact-comments", schemaVersion: 1, channelId, scope, command: { type: "select" } };
      await page.frame.evaluate(message => window.postMessage(message, "*"), message);
      const embedded = page.page.frames().find(item => item.url().endsWith("/embedded"))!;
      await embedded.evaluate(message => window.parent.postMessage(message, "*"), message);
      await page.settle();
      expect(await page.frame.evaluate(() => document.documentElement.hasAttribute("data-artifact-comment-select"))).toBe(false);
    });
    it("ignores another channel, another scope and oversized commands", async () => {
      const page = await reader('<p id="target">Text</p>');
      const valid = { protocol: "artifact-comments", schemaVersion: 1, channelId, scope, command: { type: "select" } };
      for (const message of [{ ...valid, channelId: crypto.randomUUID() }, { ...valid, scope: { ...scope, versionId: "v2" } }, { ...valid, schemaVersion: 2 }, { ...valid, junk: "x".repeat(1024 * 1024) }]) {
        await page.page.evaluate(message => frames[0].postMessage(message, "*"), message);
      }
      await page.settle();
      expect(await page.frame.evaluate(() => document.documentElement.hasAttribute("data-artifact-comment-select"))).toBe(false);
    });
    it("stays silent until the reader starts a channel", async () => {
      body = "<p>Text</p>";
      await tab.goto(origin);
      await tab.mouse.click(20, 20);
      expect(await tab.evaluate(() => (window as unknown as { sent: unknown[] }).sent)).toEqual([]);
    });
  });
});
