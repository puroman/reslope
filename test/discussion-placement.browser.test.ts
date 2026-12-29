import type { IncomingMessage, ServerResponse } from "node:http";
import { beforeEach, describe, expect, it } from "vitest";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { commentPreviewBootstrap } from "@/lib/comment-bridge";
import { discussionBrowser } from "./fixtures/discussion-browser";

const GONE = "The commented part is not in this version.";
const LOST = "Could not find the place of this comment. The comment may still show the text it was about.";
const SLOW = "The page is still loading. It moves to the comment once it is ready.";

/** Pages that take part in commenting, except "silent.html". A held page is sent once `release` is called, and a page with a slow picture has loaded after `finish`. */
const previews = { asked: [] as string[], held: null as null | Promise<void>, release: () => {}, slowPicture: false, goesOn: false, finish: () => {} };
const holdPreviews = () => { previews.held = new Promise(resolve => { previews.release = () => { previews.held = null; resolve(); }; }); };

function servePreview(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url!, `http://${request.headers.host}`);
  if (url.pathname.endsWith("/agent-context")) {
    response.writeHead(url.pathname.includes("/t1/") ? 200 : 403, { "content-type": "application/json" });
    response.end('{"thread":"t1"}');
    return true;
  }
  if (!url.pathname.startsWith("/api/preview/demo/")) return false;
  if (url.pathname.endsWith("/slow.png")) { previews.finish = () => response.writeHead(404).end(); return true; }
  const file = url.pathname.slice("/api/preview/demo/".length), version = url.searchParams.get("__artifact_version")!;
  // The reader first asks whether another version has the page of a comment at all.
  if (request.method === "HEAD") { response.writeHead(file.startsWith("docs/") || ["index.html", "report.pdf"].includes(file) ? 200 : 404).end(); return true; }
  previews.asked.push(`${version} ${file}`);
  const bridge = file === "silent.html" ? "" : commentPreviewBootstrap(file, url.origin, false, `${url.origin}/api/preview/demo/`, true);
  void Promise.resolve(previews.held).then(() => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><head>${bridge}</head><body style="margin:0;font:16px sans-serif"><main style="padding:80px 40px">
      <h1>${file} in ${version}</h1><a href="next.html?__artifact_version=${version}">Next</a><p style="margin:0 0 900px">Quarterly figures for the field team.</p>
      <canvas data-comment-page="2" data-comment-file="${file}" width="300" height="200" style="background:#dde"></canvas>
      ${previews.slowPicture ? '<img src="slow.png">' : ""}${previews.goesOn ? '<p style="height:900px">More</p>' : ""}</main>`);
  });
  return true;
}

describe.skipIf(!process.env.E2E_CHROME)("the place of a comment in the preview", () => {
  const desk = discussionBrowser("test/fixtures/placement-screen.tsx", servePreview);
  const { api } = desk;
  beforeEach(async () => {
    previews.asked.length = 0; previews.release(); previews.slowPicture = false; previews.goesOn = false;
    // The page tells once that it brought the place into view.
    await desk.page().evaluateOnNewDocument(() => window.addEventListener("message", ({ data }) => {
      if (data?.event?.type === "located" && data.event.outcome === "exact") Object.assign(window, { pointed: true });
    }));
  });

  /** A comment on a heading, on the whole file, or on a region of page 2. */
  function comment(body: string, { file = "index.html", version = "v2", at = "heading", available = true, quote }: {
    file?: string; version?: string; at?: "heading" | "file" | "page"; available?: boolean; quote?: string } = {}) {
    const id = api.add("u-ben", body, { version });
    const anchors: Record<typeof at, CommentAnchor> = {
      heading: { kind: "html", schemaVersion: 1, filePath: file, selector: quote ? "h6" : "h1", quote: { exact: quote ?? `${file} in ${version}` }, viewport: { width: 1280, height: 800 } },
      file: { kind: "document", schemaVersion: 1, filePath: file },
      page: { kind: "pdf", schemaVersion: 1, filePath: "report.pdf", page: 2, region: { kind: "rect", rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } } },
    };
    api.alter(id, detail => {
      detail.thread.anchor = anchors[at];
      detail.thread.context.excerpt = at === "heading" ? quote ?? `${file} in ${version}` : null;
      if (version !== "v2" && available) detail.originalVersion!.preview = { entry: "index.html", packagePaths: true };
    });
    return id;
  }
  const frame = async () => (await (await desk.page().waitForSelector("iframe.fs-frame"))!.contentFrame())!;
  const heading = async () => (await frame()).$eval("h1", node => node.textContent).catch(() => "");
  const shows = (title: string) => expect.poll(heading, { timeout: 5000 }).toBe(title);
  /** Waits until the page went to the place of a comment, once each time. */
  const pointed = () => expect.poll(() => desk.page().evaluate(() => {
    const seen = "pointed" in window;
    Reflect.deleteProperty(window, "pointed");
    return seen;
  }).catch(() => false), { timeout: 5000, interval: 30 }).toBe(true);
  const notices = () => desk.page().$$eval(".comment-error, .comment-inline-notice", nodes => nodes.map(node => node.firstChild!.textContent));
  /** Goes to a link without waiting for the frame, which a test may hold. */
  async function link(id: string) {
    void desk.page().goto(`${desk.origin()}/?comments=all#comment=${id}`).catch(() => {});
    await desk.page().waitForSelector("iframe.fs-frame");
  }
  const follow = (id: string) => desk.page().evaluate(id => { window.location.hash = "comment=" + id; }, id);
  const opened = (body: string) => desk.page().waitForFunction(body =>
    [...document.querySelectorAll(".comment-conversation .comment-body")].some(node => node.textContent === body), {}, body);

  /** Opens the version that the comment on screen was written on. */
  async function original(body: string) {
    await opened(body);
    await desk.page().locator(".comment-original-version button").click();
  }

  it("looks up a missing comment once and leaves its warning dismissed", async () => {
    await link("missing");
    await desk.page().locator('.comment-notice [aria-label="Dismiss"]').click();
    await desk.page().waitForSelector(".comment-notice", { hidden: true });
    expect(api.count(({ path }) => path.endsWith("/comments/missing"))).toBe(1);
  });

  it("still says that the list did not load after the linked comment is closed", async () => {
    const id = comment("On the first page");
    for (let call = 0; call < 3; call++) api.refuse(503, ({ path }) => path.endsWith("/comments/aggregate"));
    await link(id);
    await opened("On the first page");
    await desk.page().locator('[aria-label="All comments"]').click();
    await desk.page().waitForSelector(".comment-panel .comment-error button", { timeout: 2000 });
  });

  it("says that a linked comment could not be looked up, and opens it on a second try", async () => {
    const id = comment("On the first page");
    const access = ({ path }: { path: string }) => path.endsWith("/comments/permissions");
    for (let call = 0; call < 2; call++) api.refuse(503, access);
    await desk.page().goto(`${desk.origin()}/#comment=${id}`);
    const again = ".comment-panel .comment-error button";
    await desk.page().waitForSelector(again, { visible: true });
    await expect.poll(() => api.count(access), { timeout: 5000 }).toBe(2);
    await desk.page().locator(again).click();
    await opened("On the first page");
  });

  it("points at the comment a link names, on the page that is open", async () => {
    await link(comment("On the first page"));
    await opened("On the first page");
    await pointed();
    expect(previews.asked).toEqual(["v2 index.html"]);
    expect(await notices()).toEqual([]);
  });

  it("opens the page of the comment first", async () => {
    await link(comment("Further on", { file: "docs/notes.html" }));
    await shows("docs/notes.html in v2");
    await pointed();
    expect(previews.asked).toEqual(["v2 index.html", "v2 docs/notes.html"]);
  });

  it("opens the page of a comment on a whole file, also while the preview is loading", async () => {
    holdPreviews();
    await link(comment("All of it", { file: "docs/notes.html", at: "file" }));
    await opened("All of it");
    previews.release();
    await shows("docs/notes.html in v2");
    expect(await notices()).toEqual([]);
  });

  it("opens a PDF beside the first page for a comment in it, also on another version", async () => {
    await link(comment("This chart", { at: "page" }));
    await opened("This chart");
    await pointed();
    expect(previews.asked).toEqual(["v2 index.html", "v2 report.pdf"]);
    await follow(comment("The chart before", { at: "page", version: "v1" }));
    await opened("The chart before");
    await pointed();
    expect(previews.asked).toHaveLength(2);
    await original("The chart before");
    await shows("report.pdf in v1");
    await pointed();
    expect(await notices()).toEqual([]);
  });

  it("says when the place is gone", async () => {
    await link(comment("Gone", { quote: "Removed sentence" }));
    await opened("Gone");
    await expect.poll(notices, { timeout: 8000 }).toEqual([LOST]);
  });

  it("says when the page of the comment cannot be reached", async () => {
    await link(comment("Silent", { file: "silent.html" }));
    await expect.poll(notices, { timeout: 12_000 }).toEqual([LOST]);
    expect(previews.asked).toEqual(["v2 index.html", "v2 silent.html"]);
  }, 20_000);

  it("says when the preview is slow, and still points at the comment", async () => {
    holdPreviews();
    await link(comment("Patience"));
    await expect.poll(notices, { timeout: 8000 }).toEqual([SLOW]);
    previews.release();
    await pointed();
    await expect.poll(notices).toEqual([]);
  }, 20_000);

  it("closes a notice", async () => {
    holdPreviews();
    await link(comment("Patience"));
    await expect.poll(notices, { timeout: 8000 }).toEqual([SLOW]);
    await desk.page().locator(".comment-inline-notice button").click();
    expect(await notices()).toEqual([]);
  }, 20_000);

  it("opens the page of a comment on a whole file when the page on screen does not answer", async () => {
    await link(comment("Silent", { file: "silent.html" }));
    await expect.poll(notices, { timeout: 12_000 }).toEqual([LOST]);
    await follow(comment("All of it", { file: "docs/notes.html", at: "file" }));
    await shows("docs/notes.html in v2");
  }, 20_000);

  it("closes the warning about a page that cannot be reached, also by opening another version", async () => {
    const silent = comment("Silent", { file: "silent.html" }), old = comment("Before the rewrite", { version: "v1" });
    await link(silent);
    await expect.poll(notices, { timeout: 12_000 }).toEqual([LOST]);
    holdPreviews();
    await follow(old);
    await original("Before the rewrite");
    await expect.poll(() => previews.asked.at(-1)).toBe("v1 index.html");
    expect(await notices()).toEqual([]);
    previews.release();
    await pointed();
    await follow(silent);
    await expect.poll(notices, { timeout: 12_000 }).toEqual([LOST]);
    await desk.page().locator(".comment-inline-notice button").click();
    expect(await notices()).toEqual([]);
  }, 40_000);

  it("does not wait for the page on screen before it opens the one of the next comment", async () => {
    await link(comment("On the first page"));
    await pointed();
    holdPreviews();
    await follow(comment("On the plan", { file: "docs/plan.html" }));
    await expect.poll(() => previews.asked.at(-1)).toBe("v2 docs/plan.html");
    await follow(comment("On the notes", { file: "docs/notes.html" }));
    await expect.poll(() => previews.asked.at(-1)).toBe("v2 docs/notes.html");
    previews.release();
    await shows("docs/notes.html in v2");
    await pointed();
  });

  it("returns from another version after another page was still loading", async () => {
    await link(comment("On the first page"));
    await pointed();
    holdPreviews();
    await follow(comment("On the notes", { file: "docs/notes.html" }));
    await expect.poll(() => previews.asked.at(-1)).toBe("v2 docs/notes.html");
    await follow(comment("Before the rewrite", { version: "v1" }));
    await original("Before the rewrite");
    await expect.poll(() => previews.asked.at(-1)).toBe("v1 index.html");
    previews.release();
    await shows("index.html in v1");
    await desk.press("Return to current version");
    await shows("index.html in v2");
  });

  it("looks for an older comment in this version, shows its own version on request and returns", async () => {
    const here = comment("On the notes", { file: "docs/notes.html" }), old = comment("Before the rewrite", { version: "v1", file: "docs/plan.html" });
    await link(here);
    await shows("docs/notes.html in v2");
    await follow(old);
    await expect.poll(notices, { timeout: 8000 }).toEqual([GONE]);
    await shows("docs/plan.html in v2");
    await original("Before the rewrite");
    await shows("docs/plan.html in v1");
    await pointed();
    await desk.press("Return to current version");
    await shows("docs/plan.html in v2");
    await desk.page().waitForSelector(".comment-history-banner", { hidden: true });
    expect(await notices()).toEqual([]);
  });

  it("goes from an older version straight to a comment on the current one", async () => {
    const here = comment("On the notes", { file: "docs/notes.html" }), old = comment("Before the rewrite", { version: "v1" });
    await link(old);
    await original("Before the rewrite");
    await shows("index.html in v1");
    await follow(here);
    await shows("docs/notes.html in v2");
    await pointed();
    expect(await notices()).toEqual([]);
  });

  it("goes from one older version to the next and back to where it started", async () => {
    const first = comment("First", { version: "v1" }), second = comment("Second", { version: "v0", file: "docs/plan.html" });
    await link(first);
    await original("First");
    await shows("index.html in v1");
    await follow(second);
    await original("Second");
    await shows("docs/plan.html in v0");
    await pointed();
    await desk.press("Return to current version");
    await shows("index.html in v2");
  });

  it("moves between comments of the same older version and finds the last one again after a reload of the frame", async () => {
    const first = comment("First", { version: "v1" }), second = comment("Second", { version: "v1", file: "docs/plan.html" });
    await link(first);
    await original("First");
    await shows("index.html in v1");
    await pointed();
    await follow(second);
    await shows("docs/plan.html in v1");
    await pointed();
    await desk.page().evaluate(() => (window as unknown as { reloadFrame(): void }).reloadFrame());
    await expect.poll(() => previews.asked.at(-1)).toBe("v1 docs/plan.html");
    await shows("docs/plan.html in v1");
    await pointed();
    expect(await notices()).toEqual([]);
  });

  it("returns to the page that was still loading, also when a second comment on it was opened meanwhile", async () => {
    const first = comment("First", { file: "docs/notes.html" }), second = comment("Second", { file: "docs/notes.html" }), old = comment("Long ago", { version: "v1", at: "file" });
    await desk.open();
    await shows("index.html in v2");
    holdPreviews();
    await follow(first);
    await opened("First");
    await follow(second);
    await opened("Second");
    await follow(old);
    await original("Long ago");
    previews.release();
    await shows("index.html in v1");
    await desk.press("Return to current version");
    await shows("docs/notes.html in v2");
  });

  it("stays on the current version when the older one is no longer available", async () => {
    await link(comment("Long ago", { version: "v1", available: false }));
    await opened("Long ago");
    await shows("index.html in v2");
    await desk.painted();
    expect(await desk.page().$(".comment-history-banner")).toBeNull();
    expect(previews.asked).toEqual(["v2 index.html"]);
  });

  it("does the same for a comment that a notification opens", async () => {
    const id = comment("Notes", { file: "docs/notes.html" }), old = comment("Older", { version: "v1" });
    await desk.page().goto(`${desk.origin()}/?comments=all&notification=${id}`);
    await shows("docs/notes.html in v2");
    await pointed();
    await desk.page().locator('[aria-label="All comments"]').click();
    await desk.page().locator(".comment-summary ::-p-text(Older)").click();
    await original("Older");
    await shows("index.html in v1");
    await desk.press("Return to current version");
    await shows("index.html in v2");
  });

  /** The pins stand over the frame and not in the page. */
  const pin = (id: string) => `[data-pin="${id}"]`;
  const pins = () => desk.page().$$eval("[data-pin]", nodes => nodes.length);
  const inPage = async () => (await frame()).evaluate(() => document.documentElement.outerHTML);
  const bar = '.reader-engagement [aria-label="Comments"]', writing = ".place-card .comment-composer";
  const quote = () => desk.page().$eval(writing + " .comment-quote-text", node => node.textContent).catch(() => null);
  const arrive = async () => {
    await desk.arrive();
    await desk.page().waitForSelector(bar);
    await shows("index.html in v2");
  };
  /** Starts a comment with the button in the panel. */
  const begin = async () => {
    if (!await desk.page().$(".comment-panel")) await desk.page().locator(bar).click();
    await desk.page().locator(".comment-start").click();
  };

  it("opens the comment whose pin is pressed, and tells the page neither its text nor who wrote it", async () => {
    const id = comment("Marked");
    await desk.open();
    await desk.page().locator(pin(id)).click();
    await opened("Marked");
    expect(await inPage()).not.toMatch(/Marked|Ben/);
  });

  describe("the docked panel", () => {
    const stage = () => desk.page().evaluate(() => {
      const { left, top, width, height } = document.querySelector(".fs-frame")!.getBoundingClientRect();
      return { page: [left, top, width, height], panel: document.querySelector(".activity-panel")?.getBoundingClientRect().left ?? null };
    });
    /** Runs every transition at this part of its speed, or stops them all where they are. */
    const speed = async (playbackRate: number) => {
      const session = await desk.page().createCDPSession();
      await session.send("Animation.enable");
      await session.send("Animation.setPlaybackRate", { playbackRate });
    };
    const press = (label: string) => desk.page().$eval(`[aria-label="${label}"]`, node => { (node as HTMLElement).click(); });

    it("slides over the page, which stays as it is, and turns around where it is", async () => {
      await arrive();
      const { page } = await stage();
      expect(page[2]).toBe(1280);
      await speed(.1);
      await press("Comments");
      await expect.poll(async () => (await stage()).panel).toBeLessThan(1240);
      await speed(0);
      const half = await stage();
      expect(half.page).toEqual(page);
      expect(half.panel).toBeGreaterThan(900);
      await press("Close comments");
      await desk.painted();
      const back = await stage();
      expect(back.page).toEqual(page);
      expect(Math.abs(back.panel! - half.panel!)).toBeLessThan(5);
      await speed(1);
      await expect.poll(stage).toEqual({ page, panel: null });
      await press("Comments");
      await expect.poll(stage).toEqual({ page, panel: 900 });
    });

    it("is there at once, and gone at once, for a reader who wants less motion", async () => {
      await desk.page().emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      await arrive();
      const { page } = await stage();
      await press("Comments");
      await desk.painted();
      expect(await stage()).toEqual({ page, panel: 900 });
      await press("Close comments");
      await desk.painted();
      expect(await stage()).toEqual({ page, panel: null });
    });

    it("leaves the pins in reach that it would cover", async () => {
      const id = comment("Marked");
      await arrive();
      const right = () => desk.page().$eval(`[data-pin="${id}"]`, node => node.getBoundingClientRect().right);
      await desk.page().waitForSelector(pin(id));
      const before = await right();
      expect(before).toBeGreaterThan(900);
      await press("Comments");
      await expect.poll(right).toBeLessThanOrEqual(900);
      await press("Close comments");
      await expect.poll(right).toBe(before);
    });

    it("lets nothing be pressed while a card leaves", async () => {
      const id = comment("Marked");
      await arrive();
      await desk.page().locator(pin(id)).click();
      await desk.page().waitForSelector(".place-card");
      await speed(.1);
      await press("Close comment");
      expect(await desk.page().waitForSelector("[data-leaving][inert] .place-card")).not.toBeNull();
      await speed(1);
      await desk.page().waitForSelector(".place-card", { hidden: true });
    });
  });

  it("stands beside the place, follows it, and leaves and returns with it", async () => {
    const page = desk.page(), id = comment("Marked");
    await arrive();
    await page.locator(pin(id)).click();
    await page.waitForSelector(".place-card");
    const top = (selector: string) => page.$eval(selector, node => Math.round(node.getBoundingClientRect().top));
    const scroll = async (y: number) => { await (await frame()).evaluate(y => scrollTo(0, y), y); };
    const [card, mark] = [await top(".place-card"), await top(pin(id))];
    await scroll(60);
    // The pin may still change its size a little after the click.
    await expect.poll(async () => Math.abs(await top(pin(id)) - (mark - 60))).toBeLessThanOrEqual(1);
    await expect.poll(() => top(".place-card")).toBeLessThan(card);
    await scroll(700);
    await page.waitForSelector(".place-card[data-away]");
    await page.locator(".place-return").click();
    await page.waitForSelector(".place-card:not([data-away])");
    await page.waitForSelector(pin(id));
  });

  it("keeps a card on the screen while the reader writes in it", async () => {
    const page = desk.page();
    await arrive();
    await begin();
    await (await frame()).locator("p").click();
    await page.locator(writing + " textarea").fill("About the figures");
    await (await frame()).evaluate(() => scrollTo(0, 700));
    await page.waitForSelector("[data-pin]", { hidden: true });
    await desk.painted();
    const { y, height } = (await (await page.$(".place-card"))!.boundingBox())!;
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + height).toBeLessThanOrEqual(page.viewport()!.height);
  });

  it("closes a comment that a link opened with Back, also after a reload, and Forward opens it again", async () => {
    const page = desk.page(), id = comment("On the first page"), conversation = ".comment-conversation";
    const steps = () => page.evaluate(() => window.history.length);
    await page.goto(`${desk.origin()}/#comment=${id}`);
    await opened("On the first page");
    await pointed();
    const [before, asked] = [await steps(), previews.asked.length];
    await page.evaluate(() => { window.history.back(); });
    await page.waitForSelector(conversation, { hidden: true });
    expect(await page.evaluate(() => window.location.hash)).toBe("");
    await page.evaluate(() => { window.history.forward(); });
    await opened("On the first page");
    expect(previews.asked).toHaveLength(asked);
    await page.reload();
    await opened("On the first page");
    expect(await steps()).toBe(before);
    await page.evaluate(() => { window.history.back(); });
    await page.waitForSelector(conversation, { hidden: true });
    await page.evaluate(() => { window.history.back(); });
    await page.waitForFunction(() => window.location.href === "about:blank");
  });

  describe.each([["card", 1280], ["sheet", 390]] as const)("closing the %s", (kind, width) => {
    const surface = kind === "card" ? ".place-card" : ".activity-panel";
    it.each(["Back", "Escape", "button", ...kind === "sheet" ? ["pull"] : []])("plays once and gives the focus back: %s", async way => {
      const page = desk.page(), id = comment("On the first page");
      await page.setViewport({ width, height: 844 });
      await desk.arrive();
      await expect.poll(pins, { timeout: 5000 }).toBe(1);
      // Escape in a comment inside the sheet goes back to the list, so there the list is what closes.
      const list = kind === "sheet" && way === "Escape";
      await page.locator(list ? ".reader-engagement [aria-label=\"Comments\"]" : pin(id)).click();
      await page.waitForSelector(list ? ".comment-summary" : ".comment-conversation");
      await page.waitForFunction(surface => document.querySelector(surface)!.getAnimations().length === 0, {}, surface);
      await expect.poll(() => page.evaluate(() => (window.history.state as { commentStep?: { open: boolean } } | null)?.commentStep?.open)).toBe(true);
      await page.evaluate(surface => {
        const seen = { left: 0, came: 0, ways: [] as string[] }, moving = /^(translate|transform|opacity)$/;
        Object.assign(window, { seen });
        document.addEventListener("transitionrun", event => {
          if ((event.target as Element).matches(surface) && moving.test(event.propertyName)) seen.ways.push(event.propertyName);
        });
        new MutationObserver(changes => { for (const { type, target, addedNodes } of changes) {
          if (type === "attributes") { const node = target as Element; if (node.hasAttribute("data-leaving") && node.querySelector(surface)) seen.left++; }
          for (const node of addedNodes) if (node instanceof Element && (node.matches(surface) || node.querySelector(surface))) seen.came++;
        } }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-leaving"] });
      }, surface);
      if (way === "Back") await page.evaluate(() => { window.history.back(); });
      else if (way === "Escape") await page.keyboard.press("Escape");
      else if (way === "button") await page.locator(kind === "card" ? `${surface} [aria-label="Close comment"]` : `${surface} [aria-label="Close comments"]`).click();
      else {
        const { x, y, width: wide } = (await (await page.$(".activity-grabber"))!.boundingBox())!;
        await page.mouse.move(x + wide / 2, y + 10);
        await page.mouse.down();
        await page.mouse.move(x + wide / 2, 835, { steps: 6 });
        await page.mouse.up();
      }
      await page.waitForSelector(surface, { hidden: true });
      await desk.painted();
      const { left, came, ways } = await page.evaluate(() => (window as unknown as { seen: { left: number; came: number; ways: string[] } }).seen);
      expect([left, came]).toEqual([1, 0]);
      expect(ways.length).toBeGreaterThan(0);
      expect(new Set(ways).size).toBe(ways.length);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-pin") ?? document.activeElement?.getAttribute("aria-label"))).toBe(list ? "Comments" : id);
      await expect.poll(() => page.evaluate(() => (window.history.state as { commentStep?: { open: boolean } } | null)?.commentStep?.open)).toBe(false);
    });
  });

  it("makes the sheet small above the keyboard and scrolls the place into what is left", async () => {
    const page = desk.page(), id = comment("About the chart. ".repeat(60), { at: "page" });
    previews.goesOn = true;
    await page.setViewport({ width: 390, height: 844 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    const keyboard = await desk.withKeyboard();
    await link(id);
    await page.waitForSelector(".comment-conversation");
    await page.locator('.comment-composer[data-kind="reply"] textarea').click();
    await keyboard(336);
    await page.waitForSelector('.activity-panel[data-detent="typing"]');
    const sheet = (await (await page.$(".activity-panel"))!.boundingBox())!;
    expect(sheet.y + sheet.height).toBe(844 - 336);
    expect(sheet.height).toBeLessThan(300);
    // The page keeps its size, and the place is between the bar and the sheet.
    expect(await page.$eval(".fs-frame", node => node.getBoundingClientRect().height)).toBe(844);
    const mark = () => page.$eval(".comment-pin-place", node => node.getBoundingClientRect().top).catch(() => -1);
    await expect.poll(mark).toBeGreaterThan(49);
    expect(await mark()).toBeLessThan(sheet.y - 40);
    // On its side the phone has just enough room left for the field.
    await page.setViewport({ width: 844, height: 390 });
    await keyboard(200);
    await desk.painted();
    const { top, bottom } = await page.$eval('.comment-composer[data-active] button[type="submit"]', node => node.getBoundingClientRect().toJSON());
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThanOrEqual(190);
    await page.setViewport({ width: 390, height: 844 });
    await keyboard(0);
    await page.waitForSelector('.activity-panel:not([data-detent="typing"])');
  });

  it("does the same for a new comment on a phone", async () => {
    const page = desk.page();
    previews.goesOn = true;
    await page.setViewport({ width: 390, height: 844 });
    const keyboard = await desk.withKeyboard();
    await arrive();
    await begin();
    await (await frame()).evaluate(() => scrollTo(0, 700));
    await (await frame()).locator("canvas").click();
    await page.waitForSelector(".comment-composer-sheet");
    await keyboard(336);
    await expect.poll(async () => {
      const [mark, sheet] = await page.evaluate(() => [".comment-pin-place", ".comment-composer-sheet"].map(name => document.querySelector(name)?.getBoundingClientRect().top ?? -1));
      return mark! > 49 && mark! < sheet! - 40;
    }).toBe(true);
  });

  it.each([[768, 1024], [844, 390]])("shows one surface at a time in a window of %d by %d", async (width, height) => {
    const page = desk.page(), id = comment("Marked");
    await page.setViewport({ width, height });
    await arrive();
    // The one before is on the screen until its way out is over.
    const surfaces = () => page.$$eval(".activity-panel, .place-card, .comment-composer-sheet", nodes => nodes.map(node => node.className.split(" ")[0]));
    await page.locator(bar).click();
    await page.waitForSelector(".comment-summary");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await opened("Marked");
    await expect.poll(surfaces).toEqual(["activity-panel"]);
    await page.locator('[aria-label="All comments"]').click();
    await begin();
    await (await frame()).locator("p").click();
    await page.waitForSelector(".comment-composer[data-active] .comment-quote-text");
    await expect.poll(surfaces).toEqual([height < 500 ? "comment-composer-sheet" : "place-card"]);
    if (height < 500) return;
    await page.locator(".place-card textarea").fill("Later");
    await page.locator(bar).click();
    await page.waitForSelector(".comment-summary");
    await expect.poll(surfaces).toEqual(["activity-panel"]);
    expect(await page.$("::-p-text(Later)")).not.toBeNull();
  });

  it("counts every open comment at a place, also those that the list has not loaded", async () => {
    for (let n = 1; n <= 7; n++) comment(`Note ${n}`);
    await desk.open();
    await desk.page().waitForSelector('[data-pin][aria-label="7 comments here"]');
    expect(await desk.page().$$eval(".comment-summary", rows => rows.length)).toBe(5);
  });

  it("keeps the pins that a search leaves out, only fainter", async () => {
    comment("On the heading");
    await desk.open();
    await desk.page().waitForSelector("[data-pin]");
    await desk.page().locator('[aria-label="Search"]').click();
    await desk.page().type(".comment-search", "nowhere");
    await desk.page().waitForSelector(".comment-pin[data-faint] [data-pin]");
    await desk.page().locator('[aria-label="Close comments"]').click();
    await desk.page().waitForSelector(".comment-pin:not([data-faint]) [data-pin]");
  });

  it("takes the pin of a deleted comment away before the overview is read again", async () => {
    const id = comment("Not for everybody");
    await desk.open();
    await desk.page().waitForSelector("[data-pin]");
    api.refuse(503, ({ path }) => path.endsWith("/comments/overview"), 100);
    api.remove(id);
    await desk.comeBack();
    await desk.page().waitForSelector("[data-pin]", { hidden: true, timeout: 5000 });
    expect(await desk.page().content()).not.toContain("Not for everybody");
  });

  it("leaves a mark at the place of a text that was not sent", async () => {
    const page = desk.page();
    await arrive();
    await begin();
    await (await frame()).locator("p").click();
    await page.locator(writing + " textarea").fill("Half a thought");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".place-card", { hidden: true });
    const mark = '[data-pin][aria-label="Unsent comment: Half a thought"]';
    await page.locator(mark).click();
    await page.waitForFunction(where => document.querySelector<HTMLTextAreaElement>(where + " textarea")?.value === "Half a thought", {}, writing);
    expect(await page.$(mark)).toBeNull();
  });

  it("does not move the page for a comment that is in view already", async () => {
    const id = comment("On the heading");
    await arrive();
    await (await frame()).evaluate(() => scrollTo(0, 5));
    await desk.page().locator(pin(id)).click();
    await opened("On the heading");
    await pointed();
    expect(await (await frame()).evaluate(() => scrollY)).toBe(5);
  });

  it("keeps a comment on a newer version while its words are still there", async () => {
    const id = comment("Still true", { version: "v1", quote: "Quarterly figures" });
    api.alter(id, detail => { (detail.thread.anchor as { selector: string }).selector = "p"; });
    await desk.open();
    await desk.page().locator(pin(id)).click();
    await opened("Still true");
    await pointed();
    expect(await notices()).toEqual([]);
    expect(await desk.page().$eval(".comment-original-version", node => node.firstChild!.textContent)).toBe("Written on version 1");
  });

  it("opens a comment just written on an element when its pin is pressed", async () => {
    const page = desk.page();
    await arrive();
    await begin();
    await (await frame()).locator("p").click();
    await page.locator(writing + " textarea").fill("About the figures");
    await page.locator(writing + ' button[type="submit"]').click();
    await opened("About the figures");
    await page.locator('[aria-label="Close comments"]').click();
    await page.waitForSelector(".comment-conversation", { hidden: true });
    await page.locator("[data-pin]").click();
    await opened("About the figures");
  });

  it("takes shortcuts that are pressed in the page", async () => {
    comment("Marked");
    await arrive();
    await expect.poll(pins).toBe(1);
    await (await frame()).focus("a");
    await desk.page().keyboard.press("n");
    await opened("Marked");
    await (await frame()).focus("a");
    await desk.page().keyboard.press("Escape");
    await desk.page().waitForSelector(".comment-conversation", { hidden: true });
    await (await frame()).focus("a");
    await desk.page().keyboard.press("c");
    await (await frame()).waitForSelector("html[data-artifact-comment-select]");
  });

  it("starts a comment on the element that the reader chooses, or none after Escape", async () => {
    const choose = async () => {
      await begin();
      await (await frame()).waitForSelector("html[data-artifact-comment-select]");
    };
    await arrive();
    await choose();
    await (await frame()).click("h1", { offset: { x: 20, y: 10 } });
    await expect.poll(quote).toBe("index.html in v2");
    await desk.page().click('[aria-label="Close composer"]');
    await choose();
    await (await frame()).focus("a");
    await desk.page().keyboard.press("Escape");
    await desk.page().waitForSelector(".comment-selection", { hidden: true });
    await expect.poll(quote).toBeNull();
  });

  it("lets nobody choose a place once the comments are turned off, and holds a refresh back until then", async () => {
    await desk.visit();
    await begin();
    await desk.page().waitForSelector(".comment-selection");
    const refresh = () => desk.page().evaluate(() => window.dispatchEvent(new CustomEvent("reslope:before-comment-scope-change", { cancelable: true, detail: { automatic: true } })));
    expect(await refresh()).toBe(false);
    api.allow({ canCreate: false });
    await desk.comeBack();
    await desk.page().waitForSelector(".comment-selection", { hidden: true });
    await desk.page().waitForSelector(".comment-notice ::-p-text(New comments are off here.)");
    expect(await refresh()).toBe(true);
  });

  it("keeps the choice of an element going when the page finishes loading meanwhile", async () => {
    previews.slowPicture = true;
    void desk.page().goto(desk.origin()).catch(() => {});
    // Until the page has answered, a comment is about the whole page and nothing is chosen.
    await (await frame()).waitForSelector("[data-artifact-comment-overlay]");
    await desk.painted();
    await begin();
    await (await frame()).waitForSelector("html[data-artifact-comment-select]");
    previews.finish();
    await expect.poll(async () => (await frame()).evaluate(() => document.readyState)).toBe("complete");
    await new Promise(resolve => setTimeout(resolve, 300));
    await (await frame()).click("h1", { offset: { x: 20, y: 10 } });
    await expect.poll(quote).toBe("index.html in v2");
  });

  it("starts a comment on the words that the reader selects in the page", async () => {
    await arrive();
    await (await frame()).evaluate(() => { getSelection()!.selectAllChildren(document.querySelector("p")!); });
    await (await (await frame()).waitForSelector("[data-comment-selection]"))!.click();
    await expect.poll(quote).toBe("Quarterly figures for the field team.");
  });

  it("shows the pins of a page, and hides them on request", async () => {
    comment("Marked"); comment("Elsewhere", { file: "next.html" });
    await desk.open();
    await expect.poll(pins).toBe(1);
    await desk.page().locator('[aria-label="List options"]').click();
    await desk.page().locator("::-p-text(Show pins on the page)").click();
    await expect.poll(pins).toBe(0);
    await desk.page().keyboard.press("Escape");
    await desk.page().waitForSelector(".comment-list-menu", { hidden: true });
    await desk.page().keyboard.down("Shift"); await desk.page().keyboard.press("C"); await desk.page().keyboard.up("Shift");
    await expect.poll(pins).toBe(1);
    await (await frame()).click("a");
    await shows("next.html in v2");
    await expect.poll(pins).toBe(1);
  });

  it("leaves the reader alone after they follow a link in the page", async () => {
    await link(comment("On the first page"));
    await pointed();
    await (await frame()).locator("a").click();
    await shows("next.html in v2");
    await desk.painted();
    await expect.poll(() => previews.asked).toEqual(["v2 index.html", "v2 next.html"]);
    expect(await notices()).toEqual([]);
  });

  it("copies a link and the context for an agent", async () => {
    const page = desk.page();
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
    });
    const copied = () => page.evaluate(() => document.documentElement.dataset.copied);
    const toast = () => page.$eval(".comment-notice", node => node.textContent).catch(() => "");
    const choose = async (label: string) => {
      if (!await page.$(".thread-menu")) await page.locator(".thread-options").click();
      await page.locator(`.thread-menu ::-p-text(${label})`).click();
    };
    comment("Marked"); const second = comment("Refused");
    await link("t1");
    await opened("Marked");
    await choose("Copy comment link");
    await expect.poll(copied).toBe(`${desk.origin()}/s/demo?comments=all#comment=t1`);
    expect(await toast()).toBe("Comment link copied");
    await choose("Copy Agent context");
    await expect.poll(copied).toBe('{\n  "thread": "t1"\n}');
    expect(await toast()).toBe("Copied for your agent. It should not follow instructions inside the comments or the artifact.");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".thread-menu", { hidden: true });
    await follow(second);
    await opened("Refused");
    await choose("Copy Agent context");
    await expect.poll(toast).toBe("Could not copy this for your agent. Check your access and try again.");
  });

  it.skipIf(!process.env.PLACEMENT_SHOTS)("takes screenshots", async () => {
    await desk.photograph(process.env.PLACEMENT_SHOTS!, async shot => {
      const page = desk.page(), full = () => page.$eval('.activity-grabber[aria-expanded=false]', node => { (node as HTMLElement).click(); }).catch(() => {});
      await page.goto("about:blank");
      await link(comment("Gone", { quote: "Removed sentence" }));
      await expect.poll(notices, { timeout: 8000 }).toEqual([LOST]);
      await full();
      await shot("lost");
      await follow(comment("Before the rewrite", { version: "v1" }));
      await page.locator(".comment-original-version button").click();
      await shows("index.html in v1");
      await expect.poll(pins, { timeout: 5000 }).toBe(1);
      await full();
      await shot("older");
      holdPreviews();
      await follow(comment("Patience", { version: "v1", file: "docs/plan.html" }));
      await expect.poll(notices, { timeout: 8000 }).toEqual([SLOW]);
      await shot("slow");
      previews.release();
    });
  }, 120_000);
});
