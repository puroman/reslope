import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import puppeteer, { type Browser, type Frame, type Page } from "puppeteer-core";
import type { CommentAnchor, PreviewCommentCommand, PreviewCommentEvent } from "@reslope/contracts/discussions/contracts";
import { commentPreviewBootstrap } from "@/lib/comment-bridge";

const origin = "https://atlas.example";
const layer = "[data-artifact-comment-overlay]";
const action = "[data-comment-selection]";
const cluster = "[data-comment-cluster]";
const marker = layer + " button";
const link = {
  schemaVersion: 1, kind: "html", selector: "#route", filePath: "index.html", viewport: { width: 800, height: 600 },
} as const;

function resource(path: string) {
  if (path === "/") return `<!doctype html><script>
    window.notes = [];
    addEventListener("message", e => { if (e.source === frames[0]) notes.push(e.data); });
  </script><iframe width="800" height="600" sandbox="allow-scripts" src="/paper"></iframe>`;
  if (path.endsWith(".svg")) return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>';
  const nested = path === "/chapter";
  const folder = nested ? "reports/" : "";
  const script = nested
    ? commentPreviewBootstrap("reports/index.html", origin, false, origin + "/")
    : commentPreviewBootstrap("index.html", origin);
  const body = nested ? '<img src="pixel.svg">' : `
    <a id="route" href="/leave" style="display:block;margin:40px;width:240px;height:60px">Original
      target</a>
    <form><input value="PRIVATE_VALUE"><textarea>PRIVATE_FORM</textarea></form>
    <div style="height:1200px"></div>
    <canvas data-comment-page="2" data-comment-file="preview.pdf" data-comment-rotation="90"
      width="400" height="200" style="display:block;margin:20px"></canvas>
    <img src="pixel.svg" style="display:block;width:400px;height:400px;object-fit:contain">`;
  return `<!doctype html><head><base href="${origin}/${folder}">${script}</head><body style="margin:0">${body}</body>`;
}

type Reply = PreviewCommentEvent["event"];
type Mailbox = Window & { notes: PreviewCommentEvent[] };
type Pin = { threadId: string; anchor: CommentAnchor };

describe.skipIf(!process.env.E2E_CHROME)("Comments inside the sandbox", () => {
  let browser: Browser, page: Page, frame: Frame, channelId: string;

  beforeAll(async () => {
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, args: process.env.CI ? ["--no-sandbox"] : [] });
    page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    await page.setRequestInterception(true);
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      void request.respond({ body: resource(path), contentType: path.endsWith(".svg") ? "image/svg+xml" : "text/html" });
    });
  }, 30_000);
  afterAll(() => browser?.close());

  function post(command: PreviewCommentCommand["command"]) {
    const packet: PreviewCommentCommand = {
      command, channelId, protocol: "artifact-comments", schemaVersion: 1,
      scope: { siteId: "atlas", versionId: "autumn", entry: { kind: "main" } },
    };
    return page.evaluate(message => window.frames[0].postMessage(message, "*"), packet);
  }
  async function receive<T extends Reply["type"]>(type: T) {
    const answer = await page.waitForFunction((kind, id) => {
      const inbox = (window as unknown as Mailbox).notes;
      const index = inbox.findIndex(item => item.channelId === id && item.event?.type === kind);
      return index < 0 ? false : inbox.splice(index, 1)[0].event;
    }, {}, type, channelId);
    return await answer.jsonValue() as Extract<Reply, { type: T }>;
  }
  const pins = (markers: Pin[], visible = true) => post({ type: "markers", visible, markers });
  async function connect() {
    channelId = randomUUID();
    await pins([], false);
    return (await receive("ready")).filePath;
  }
  beforeEach(async () => {
    await page.goto(origin);
    frame = page.mainFrame().childFrames()[0];
    expect(await connect()).toBe("index.html");
  });

  async function removed(selector: string, timeout = 5000) {
    await frame.waitForFunction(css => !document.querySelector(css), { timeout }, selector);
  }
  async function select() {
    await post({ type: "select" });
    await frame.waitForSelector("html[data-artifact-comment-select]");
  }
  async function locate(anchor: CommentAnchor, outcome = "exact") {
    await post({ type: "locate", threadId: "stop", anchor });
    expect(await receive("located")).toMatchObject({ outcome, threadId: "stop" });
  }
  const words = (enabled: boolean) => post({ type: "text-selection", enabled, label: "Add comment" });
  async function quote(keyboard = false) {
    await frame.waitForSelector(action, { visible: true });
    if (keyboard) {
      await frame.focus(action);
      await page.keyboard.press("Enter");
    } else await frame.click(action);
    return (await receive("text-selected")).anchor;
  }
  const selectContents = (selector: string) => frame.$eval(selector, node => getSelection()!.selectAllChildren(node));

  it("picks a link without following it, then finds it again", async () => {
    expect(await frame.$eval(layer, node => node.textContent)).toBe("");
    await select();
    await frame.waitForFunction(() => getComputedStyle(document.querySelector("a")!).cursor.includes("data:image/svg+xml"));
    await frame.hover("#route");
    await frame.evaluate(() => scrollTo(0, 10));
    await frame.waitForFunction(() => document.querySelector<HTMLElement>("[data-artifact-comment-overlay] > div")?.style.top === "30px");
    await frame.click("#route");
    const { anchor } = await receive("selected");
    expect(frame.url()).toBe(origin + "/paper");
    expect(anchor).toMatchObject({ kind: "html", filePath: "index.html", quote: { exact: "Original target" } });
    await locate(anchor);
  });
  it("omits entered values from a form control anchor", async () => {
    await select();
    await frame.click("input");
    expect(JSON.stringify(await receive("selected"))).not.toContain("PRIVATE_VALUE");
  });
  it("cancels picking with Escape", async () => {
    await select();
    await frame.focus("a");
    await page.keyboard.press("Escape");
    await receive("cancelled");
    expect(await frame.$("html[data-artifact-comment-select]")).toBeNull();
  });
  it("only offers the keyboard action with permission and preserves both empty context strings", async () => {
    await selectContents("#route");
    await words(false);
    expect(await frame.$(action)).toBeNull();
    await words(true);
    await frame.waitForSelector(action);
    await words(false);
    await removed(action);
    expect(await frame.$(action)).toBeNull();
    await words(true);
    const anchor = await quote(true);
    expect(anchor).toMatchObject({ kind: "html", quote: { exact: "Original target", prefix: "", suffix: "" } });
    await locate(anchor);
    await words(false);
  });
  it("never offers to quote a textarea", async () => {
    await selectContents("#route");
    await words(true);
    await frame.waitForSelector(action);
    await selectContents("textarea");
    await words(true);
    await removed(action);
    expect(await frame.$(action)).toBeNull();
  });

  describe("Quoting across DOM boundaries", () => {
    it.each([
      ["paragraphs", "<p>foo</p><p>bar</p>", "foo bar"],
      ["inline boxes", '<div style="display:inline">foo</div><div style="display:inline">bar</div>', "foobar"],
      ["block boxes", '<span style="display:block">foo</span><span style="display:block">bar</span>', "foo bar"],
      ["breaks", "line1<br>line2", "line1 line2"],
      ["open details", "<details open><summary>Heading</summary>Content</details>", "Heading Content"],
      ["controls", "Click <button>private</button> to continue<i contenteditable>secret</i>", "to continue"],
    ])("restores the selected words across %s", async (_, markup, exact) => {
      await frame.evaluate(source => {
        const sample = document.createElement("div");
        sample.style.margin = "50px";
        sample.innerHTML = source;
        document.body.prepend(sample);
        const text = sample.querySelector("button")?.nextSibling;
        if (text) getSelection()!.setBaseAndExtent(text, 1, text, 12);
        else getSelection()!.selectAllChildren(sample);
      }, markup);
      await words(true);
      const anchor = await quote();
      expect(anchor).toMatchObject({ kind: "html", quote: { exact } });
      expect(JSON.stringify(anchor)).not.toMatch(/private|secret/);
      if (markup.includes("button")) expect(anchor).toMatchObject({ quote: { prefix: "Click", suffix: "" } });
      await locate(anchor);
    });

    it.each([
      [{ exact: "line1line2" }, "exact"],
      [{ exact: "line1line2", prefix: "", suffix: "" }, "missing"],
      [{ exact: "line1 line2", prefix: "", suffix: "" }, "exact"],
      [{ exact: "line 1line2" }, "missing"],
    ] as const)("distinguishes a legacy element from an exact text selection %j", async (quote, outcome) => {
      await frame.$eval("#route", node => { node.innerHTML = "line1<br>line2"; });
      await locate({ ...link, quote }, outcome);
    });
  });

  async function longSelection(repetitions: number) {
    if (repetitions === 310) await words(true);
    await frame.evaluate(count => {
      const sample = document.createElement("p");
      sample.innerHTML = count === 310
        ? "earlier ".repeat(count) + "<span>chosen words</span> after"
        : "prefix ".repeat(count) + "<span>chosen</span> words";
      document.body.prepend(sample);
      const chosen = sample.querySelector("span")!;
      chosen.scrollIntoView({ block: "center" });
      const compare = Range.prototype.comparePoint;
      let calls = 0;
      Object.defineProperty(window, "comparisons", { get: () => calls });
      Range.prototype.comparePoint = function (node, offset) {
        calls++;
        return compare.call(this, node, offset);
      };
      getSelection()!.setBaseAndExtent(chosen.firstChild!, 0, sample.lastChild!, 6);
    }, repetitions);
    if (repetitions !== 310) await words(true);
    await frame.waitForSelector(action);
  }

  it("can find a selection spanning inline text beyond the first 2000 characters", async () => {
    await longSelection(310);
    const selected = await quote();
    expect(selected).toMatchObject({ kind: "html", quote: { exact: "chosen words after", suffix: "" } });
    await locate(selected);
  });

  it("uses fewer than 100 range comparisons and recalculates after a resize", async () => {
    await longSelection(9000);
    const count = await frame.evaluate(() => Number(Reflect.get(window, "comparisons")));
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(100);
    await page.$eval("iframe", node => { node.width = "700"; });
    await frame.waitForFunction(() => innerWidth === 700);
    await frame.$eval("p span", span => span.scrollIntoView({ block: "center" }));
    await frame.waitForFunction(initial => Number(Reflect.get(window, "comparisons")) > initial, {}, count);
    expect(await quote()).toMatchObject({ viewport: { width: 700 }, quote: { exact: "chosen words" } });
  });

  async function surface(selector: "img" | "canvas") {
    const media = (await frame.$(selector))!;
    await media.evaluate(node => node.scrollIntoView());
    await select();
    return (await media.boundingBox())!;
  }
  it("reverses page rotation after scrolling and reprojects the pin when the PDF shrinks", async () => {
    const { x, y } = await surface("canvas");
    await page.mouse.click(x + 100, y + 100);
    const { anchor } = await receive("selected");
    expect(anchor).toMatchObject({ kind: "pdf", page: 2, region: { kind: "point", point: { x: .5, y: .75 } } });
    await locate(anchor);
    await frame.$eval("canvas", node => { node.style.width = "200px"; });
    await pins([{ threadId: "stop", anchor }]);
    await frame.waitForSelector(marker);
  });
  it("measures a dragged rectangle against the image inside the letterbox", async () => {
    const { x, y } = await surface("img");
    await page.mouse.move(x + 80, y + 140);
    await page.mouse.down();
    await page.mouse.move(x + 240, y + 220, { steps: 5 });
    await page.mouse.up();
    const { anchor } = await receive("selected");
    expect(anchor).toMatchObject({ kind: "image", filePath: "pixel.svg", region: {
      kind: "rect", rect: { x: .2, y: .2, width: expect.closeTo(.4), height: expect.closeTo(.4) },
    } });
    await locate(anchor);
  });
  it("reports a selector missing from this page", async () => {
    await locate({ ...link, selector: "#removed" }, "missing");
  });
  it("keeps the nested folder when locating a relative image", async () => {
    await frame.goto(origin + "/chapter");
    expect(await connect()).toBe("reports/index.html");
    await select();
    await frame.click("img");
    const { anchor } = await receive("selected");
    expect(anchor).toMatchObject({ kind: "image", filePath: "reports/pixel.svg" });
    await locate(anchor);
  });

  describe("Overlapping discussions", () => {
    async function stack(count: number) {
      const group = Array.from({ length: count }, (_, i) => ({ anchor: link, threadId: "trail-" + i }));
      await pins(group);
      await frame.waitForSelector(marker);
      expect(await frame.$eval(marker, pin => pin.textContent)).toBe(String(count));
      await frame.click(marker);
      await frame.waitForSelector(cluster);
      return group;
    }
    async function choose(index: number) {
      await frame.click(`${cluster} button:nth-child(${index + 1})`);
      expect(await receive("activated")).toMatchObject({
        threadId: "trail-" + index, position: { x: expect.any(Number), y: expect.any(Number) },
      });
    }
    it("opens either discussion at the same location", async () => {
      await stack(2);
      await choose(0);
      await frame.click(marker);
      await choose(1);
    });
    it("preserves all eight choices through menu scroll, page mutation and marker refresh", async () => {
      const group = await stack(8);
      await frame.$eval(cluster, menu => {
        menu.scrollTop = menu.scrollHeight;
        menu.dispatchEvent(new Event("scroll", { bubbles: true }));
        document.body.dataset.tick = "1";
      });
      await pins(group);
      await frame.waitForFunction(() => document.querySelectorAll("[data-comment-cluster] button").length === 8);
      await choose(7);
    });
    it("tracks viewport movement and closes off-screen or when selection starts", async () => {
      await stack(8);
      await frame.evaluate(() => scrollTo(0, 20));
      await frame.waitForFunction(() => document.querySelector<HTMLElement>("[data-comment-cluster]")?.style.top === "20px");
      await frame.evaluate(() => scrollTo(0, 300));
      await removed(cluster);
      await frame.evaluate(() => scrollTo(0, 0));
      await frame.waitForSelector(marker);
      await frame.click(marker);
      await frame.waitForSelector(cluster);
      await select();
      expect(await frame.$(cluster)).toBeNull();
      await post({ type: "cancel" });
    });
  });


  it("reuses positional matches on scroll but checks the text again after an edit", async () => {
    await frame.evaluate(() => {
      const walker = document.createTreeWalker.bind(document);
      let scans = 0;
      Object.defineProperty(window, "scans", { get: () => scans });
      document.createTreeWalker = (...args) => { scans++; return walker(...args); };
    });
    const scanCount = () => frame.evaluate(() => Reflect.get(window, "scans") as number);
    const anchor = { ...link, selector: "html>body:nth-of-type(1)>a:nth-of-type(1)", quote: { exact: "Original" } };
    await pins([{ threadId: "pass", anchor }]);
    await frame.waitForSelector(marker);
    const first = await scanCount();
    expect(first).toBeGreaterThan(0);
    await frame.evaluate(async () => {
      for (const top of [0, 1, 2, 3]) {
        scrollTo(0, top);
        dispatchEvent(new Event("scroll"));
        await new Promise(requestAnimationFrame);
      }
    });
    expect(await scanCount()).toBe(first);
    await frame.$eval("a", node => { node.firstChild!.textContent = "Changed target"; });
    await removed(marker);
    expect(await scanCount()).toBeGreaterThan(first);
  });
  it("rechecks a custom selector after its attribute changes", async () => {
    const rename = (name: string) => frame.$eval("a", (node, value) => { node.dataset.review = value; }, name);
    await frame.$eval("a", node => { node.firstChild!.textContent = "Changed target"; });
    await rename("one");
    const anchor = { ...link, selector: 'a[data-review="one"]', quote: { exact: "Changed target" } };
    await pins([{ threadId: "custom", anchor }]);
    await frame.waitForSelector(marker);
    await rename("two");
    await removed(marker);
  });
  it("still accepts a pick after hiding all pins", async () => {
    await pins([]);
    await select();
    await pins([], false);
    await frame.waitForFunction(() => document.documentElement.hasAttribute("data-artifact-comment-select"));
    await frame.click("a");
    expect((await receive("selected")).anchor.kind).toBe("html");
  });
  it("hides the current marker immediately and fades a later one-off location", async () => {
    const pin = { threadId: "stop", anchor: link };
    const shown = '[data-comment-thread="stop"]';
    await pins([pin]);
    await locate(link);
    await frame.waitForSelector(shown);
    await pins([pin], false);
    await removed("[data-comment-thread]", 1000);
    await locate(link);
    await frame.waitForSelector(shown);
    await frame.waitForFunction(selector => {
      const dot = document.querySelector(selector);
      const opacity = dot && Number(getComputedStyle(dot).opacity);
      return opacity && opacity < .8;
    }, {}, shown);
    await removed("[data-comment-thread]");
    expect(await frame.$eval(layer + " > div", box => (box as HTMLElement).style.display)).toBe("none");
  });
});
