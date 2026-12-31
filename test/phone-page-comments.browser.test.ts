import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { launch, type Browser, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { framePage, PREVIEW_SANDBOX_CSP } from "@/lib/viewing/page";
import { askPage, followPlaces, inRoom, marking, readPage, wayToPage, type PageAnswer, type PageQuestion, type Places } from "../apps/mobile/src/page-comments";

const markLook = { line: "teal", fill: "aqua", corner: 4 };

// An ordinary artifact is opened by itself in the phone's web view. What the app puts into it for a question about its comments runs here in the server's
// own page, with the server's own script for comments, which has to go on taking words that a script in its window says.
const artifact = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><script>let parent=1;var innerWidth=3;window.clicks=0</script></head><body style="margin:0"><h1>Title</h1>
<a href="/away" onclick="clicks++">Link here</a><button onclick="clicks++">Press here</button><div style="height:3000px"></div><p id="end">The last line</p><div style="height:600px"></div></body></html>`;

describe.skipIf(!process.env.E2E_CHROME)("The phone app's questions to a page that is opened by itself", () => {
  let server: Server, browser: Browser, page: Page;
  const answers: PageAnswer[] = [];
  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = request.url!, reader = path.includes("anywhere") ? "*" : `http://${request.headers.host}`;
      response.writeHead(200, { "content-type": "text/html", "content-security-policy": PREVIEW_SANDBOX_CSP });
      response.end(framePage(artifact, { root: "/api/preview/a~k/", mount: "", reader, path: "sub/index.html", readerBinding: path.includes("shared") ? "b" : undefined, database: true, comments: true, forApp: true }));
    });
    await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
    browser = await launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  let stop = () => {};
  afterEach(async () => { stop(); answers.length = 0; await page.close(); });
  afterAll(async () => { await browser?.close(); server?.close(); });

  async function open(path = "/") {
    page = await browser.newPage();
    await page.setViewport({ width: 390, height: 700, hasTouch: true, isMobile: true });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
  }
  /** As `useQuestion` in the app does it. The web view gives the app what a script comes to only if that is a text. */
  function ask(question: PageQuestion) {
    const run = (script: string) => { void page.evaluate(script).then(said => { if (typeof said === "string") asked.hear(readPage(said)); }, () => {}); }, way = wayToPage(run);
    const asked = askPage(question, { newId: randomUUID, post: way.post, tapped: () => true, mark: place => run(marking(markLook, place)), answer: said => { answers.push(said); } });
    return stop = () => { asked.close(); run(marking(markLook)); way.close(); };
  }
  const slow = { timeout: 5000 };
  const selects = () => page.$eval("html", root => root.hasAttribute("data-artifact-comment-select")), chooses = () => vi.waitFor(async () => { expect(await selects()).toBe(true); }, slow);
  const tap = async (selector: string) => { const box = (await (await page.$(selector))!.boundingBox())!; await page.touchscreen.tap(box.x + 5, box.y + 5); };
  const left = () => page.evaluate(() => [String(window.postMessage).includes("[native code]"), "reslopeComments" in window, document.getElementById("reslope-mark") !== null, document.documentElement.hasAttribute("data-artifact-comment-select")]);
  const clicks = () => page.evaluate(() => (window as unknown as { clicks: number }).clicks);

  for (const path of ["/", "/shared", "/anywhere"]) it(`lets the person choose a place, marks it and leaves nothing behind (${path})`, async () => {
    await open(path);
    const { href } = new URL(page.url());
    for (const selector of ["a", "button"]) {
      const close = ask({ covered: { top: 100, bottom: 420 } });
      await chooses();
      await tap(selector);
      // A second tap as quick as a person's does not reach the artifact either.
      await new Promise(done => { setTimeout(done, 200); });
      await tap(selector);
      await page.waitForSelector("#reslope-mark", slow);
      await vi.waitFor(() => { expect(answers.splice(0)).toMatchObject([{ place: { kind: "html", filePath: "sub/index.html", selector: `html>body:nth-of-type(1)>${selector}:nth-of-type(1)` } }]); }, slow);
      close();
      await vi.waitFor(async () => { expect(await left()).toEqual([true, false, false, false]); });
    }
    expect([await clicks(), page.url()]).toEqual([0, href]);
    await tap("button");
    expect(await clicks()).toBe(1);
  });

  it("lets no text out of the page that is longer than all that the script can say, whatever the page has changed", async () => {
    await open();
    await page.evaluate(() => { let next = 0; JSON.stringify = () => ["x".repeat(10_000_000), { length: 1 }, "[1]"][next++ % 3] as string; });
    const said: unknown[] = [], way = wayToPage(script => { void page.evaluate(script).then(each => { if (each !== undefined) said.push(each); }, () => {}); });
    await vi.waitFor(() => { expect(said.length).toBeGreaterThan(2); }, slow);
    way.close();
    expect(said.slice(0, 3)).toEqual(["[]", "[]", "[1]"]);
  });

  it("brings a place out from under the comments, also far down in a long page", async () => {
    await open();
    await page.evaluate(() => scrollTo(0, 99_999));
    const close = ask({ covered: { top: 100, bottom: 420 } });
    await chooses();
    await page.evaluate(() => scrollTo(0, document.getElementById("end")!.offsetTop - 400));
    await tap("#end");
    await vi.waitFor(() => { expect(answers).toMatchObject([{ place: { quote: { exact: "The last line" } } }]); }, slow);
    expect(await page.$eval("#end", node => node.getBoundingClientRect().top)).toBeLessThan(400);
    close();
  });

  it("lets the person scroll while they choose", async () => {
    await open();
    const close = ask({});
    await chooses();
    const finger = await page.touchscreen.touchStart(200, 500);
    for (let y = 480; y >= 200; y -= 20) await finger.move(200, y);
    await finger.end();
    await new Promise(done => { setTimeout(done, 400); });
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect([answers, await selects()]).toEqual([[], true]);
    close();
  });

  for (const path of ["/", "/shared"]) it(`goes to a place far down, marks it for a moment and leaves nothing behind (${path})`, async () => {
    await open(path);
    const find = { kind: "html", schemaVersion: 1, filePath: "sub/index.html", selector: "#end", quote: { exact: "The last line" }, viewport: { width: 390, height: 700 } } as const;
    const close = ask({ find, covered: { top: 60, bottom: 0 } });
    // The mark goes while the page still moves, and comes back.
    await vi.waitFor(async () => {
      const [mark, end] = await page.evaluate(() => ["reslope-mark", "end"].map(id => document.getElementById(id)?.getBoundingClientRect().top));
      expect(Math.abs(mark! - end!)).toBeLessThan(3);
      expect(end).toBeGreaterThan(60);
      expect(end).toBeLessThan(680);
    }, slow);
    expect(answers).toEqual([{ found: true }]);
    // The page can be used meanwhile.
    expect(await selects()).toBe(false);
    await vi.waitFor(() => { expect(answers).toEqual([{ found: true }, { ended: "seen" }]); }, slow);
    close();
    await vi.waitFor(async () => { expect(await left()).toEqual([true, false, false, false]); });
    answers.length = 0;
    ask({ find: { ...find, selector: "#gone", quote: { exact: "Nobody wrote this" } } });
    await vi.waitFor(() => { expect(answers).toEqual([{ found: false }]); }, slow);
  });

  describe("about the places of pins", () => {
    const place = (selector: string, exact: string, filePath = "sub/index.html") => ({ threadId: `ours ${exact}`, anchor: { kind: "html", schemaVersion: 1, filePath, selector, quote: { exact }, viewport: { width: 390, height: 700 } } as const });
    let shown: (Places | undefined)[] = [], ran: string[] = [], ended = 0;
    /** As `usePins` in the app does it. */
    function follow() {
      [shown, ran, ended] = [[], [], 0];
      const run = (script: string) => { ran.push(script); void page.evaluate(script).then(said => { if (typeof said === "string") follows.hear(readPage(said)); }, () => {}); }, way = wayToPage(run, true);
      const follows = followPlaces({ newId: randomUUID, post: way.post, show: now => { shown.push(now); }, end: () => { ended++; } });
      follows.tell([place("h1", "Title"), place("#end", "The last line"), place("#end", "The last line", "other.html")]);
      return stop = () => { follows.close(); way.close(); };
    }
    const now = () => shown.at(-1) && Object.fromEntries(inRoom(shown.at(-1)!, { width: 390, height: 700 }, 0).filter(({ seen }) => seen).map(({ threadId, y }) => [threadId, Math.round(y)]));
    const top = (selector: string) => page.$eval(selector, node => { const { visualViewport: view } = window; return Math.round((node.getBoundingClientRect().top - view!.offsetTop) * view!.scale); });

    for (const path of ["/", "/shared", "/anywhere"]) it(`says where they are, hides them while the page moves and leaves nothing behind (${path})`, async () => {
      await open(path);
      const close = follow();
      await vi.waitFor(async () => { expect(now()).toEqual({ "ours Title": await top("h1") }); }, slow);
      expect(ran.join("\n")).not.toContain("ours");
      shown = [];
      for (let y = 0; y < 6; y++) { await page.evaluate(() => scrollBy(0, 5)); await new Promise(done => { setTimeout(done, 90); }); }
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.filter(Boolean)).toEqual([]);
      await vi.waitFor(async () => { expect(now()).toEqual({ "ours Title": await top("h1") }); }, slow);
      await page.evaluate(() => scrollTo(0, 99_999));
      await vi.waitFor(async () => { expect(now()).toEqual({ "ours The last line": await top("#end") }); }, slow);
      close();
      await vi.waitFor(async () => { expect(await left()).toEqual([true, false, false, false]); });
      expect(ended).toBe(0);
      // The page can be used all the time.
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);
    });

    it("finds them in a page that is zoomed in or wider than the phone", async () => {
      await open();
      const session = await page.createCDPSession();
      follow();
      await vi.waitFor(async () => { expect(now()).toEqual({ "ours Title": await top("h1") }); }, slow);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      await vi.waitFor(async () => { expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(2); // The script says whole numbers, which are two points each here.
        expect(Math.abs(now()!["ours Title"]! - await top("h1"))).toBeLessThan(2); }, slow);
      stop();
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await page.evaluate(() => { document.querySelector("meta")!.content = "width=780"; document.querySelector("h1")!.style.marginTop = "200px"; });
      await vi.waitFor(async () => { expect(await page.evaluate(() => Math.round(window.visualViewport!.width))).toBe(780); }, slow);
      follow();
      await vi.waitFor(async () => { expect([now(), await page.$eval("h1", node => node.getBoundingClientRect().top)]).toEqual([{ "ours Title": 100 }, 200]); }, slow);
    });

    it("ends when the page goes on to another one", async () => {
      await open();
      follow();
      await vi.waitFor(() => { expect(now()).toBeTruthy(); }, slow);
      await page.goto(`${page.url()}?again`);
      await vi.waitFor(() => { expect(ended).toBeGreaterThan(0); }, slow);
    });
  });

  it("ends when the page goes on to another one", async () => {
    await open();
    const close = ask({});
    await chooses();
    await page.goto(`${page.url()}?again`);
    await vi.waitFor(() => { expect(answers).toEqual([{ ended: "by the page" }]); }, slow);
    close();
    expect((await left())[1]).toBe(false);
  });
});
