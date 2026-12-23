import type { IncomingMessage, ServerResponse } from "node:http";
import { beforeEach, describe, expect, it } from "vitest";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { commentPreviewBootstrap } from "@/lib/comment-bridge";
import { discussionBrowser } from "./fixtures/discussion-browser";

const LOST = "The original position could not be found. Read the saved context; no new position was guessed.";
const SLOW = "The preview is still loading. Comment positioning will continue when it is ready.";

/** Pages that take part in commenting, except "silent.html". A held page is sent once `release` is called, and a page with a slow picture has loaded after `finish`. */
const previews = { asked: [] as string[], held: null as null | Promise<void>, release: () => {}, slowPicture: false, finish: () => {} };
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
  previews.asked.push(`${version} ${file}`);
  const bridge = file === "silent.html" ? "" : commentPreviewBootstrap(file, url.origin, false, `${url.origin}/api/preview/demo/`, true);
  void Promise.resolve(previews.held).then(() => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><head>${bridge}</head><body style="margin:0;font:16px sans-serif"><main style="padding:80px 40px">
      <h1>${file} in ${version}</h1><a href="next.html?__artifact_version=${version}">Next</a><p style="margin:0 0 900px">Quarterly figures for the field team.</p>
      <canvas data-comment-page="2" data-comment-file="report.pdf" width="300" height="200" style="background:#dde"></canvas>
      ${previews.slowPicture ? '<img src="slow.png">' : ""}</main>`);
  });
  return true;
}

describe.skipIf(!process.env.E2E_CHROME)("the place of a comment in the preview", () => {
  const desk = discussionBrowser("test/fixtures/placement-screen.tsx", servePreview);
  const { api } = desk;
  beforeEach(() => { previews.asked.length = 0; previews.release(); previews.slowPicture = false; });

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
  /** The outline that flashes at the place of a comment. */
  const pointed = () => expect.poll(async () => (await frame()).evaluate(() =>
    document.querySelector<HTMLElement>("[data-artifact-comment-overlay] > div")?.style.animationName).catch(() => ""),
  { timeout: 5000, interval: 30 }).toBe("artifact-comment-locate");
  const notices = () => desk.page().$$eval(".comment-error, .comment-inline-notice", nodes => nodes.map(node => node.firstChild!.textContent));
  /** Goes to a link without waiting for the frame, which a test may hold. */
  async function link(id: string) {
    void desk.page().goto(`${desk.origin()}/?comments=all#comment=${id}`).catch(() => {});
    await desk.page().waitForSelector("iframe.fs-frame");
  }
  const follow = (id: string) => desk.page().evaluate(id => { window.location.hash = "comment=" + id; }, id);
  const opened = (body: string) => desk.page().waitForFunction(body =>
    [...document.querySelectorAll(".comment-panel .comment-body")].some(node => node.textContent === body), {}, body);

  it("looks up a missing comment once and leaves its warning dismissed", async () => {
    await link("missing");
    await desk.page().locator('.comment-notice [aria-label="Dismiss"]').click();
    await desk.painted();
    expect(api.count(({ path }) => path.endsWith("/comments/missing"))).toBe(1);
    expect(await desk.page().$(".comment-notice")).toBeNull();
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

  it("finds a region of a paged document in the file that shows it", async () => {
    await link(comment("This chart", { at: "page" }));
    await opened("This chart");
    await pointed();
    expect(previews.asked).toEqual(["v2 index.html"]);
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
    await opened("Before the rewrite");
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

  it("returns from another version to the page that was still loading", async () => {
    await link(comment("On the first page"));
    await pointed();
    holdPreviews();
    await follow(comment("On the notes", { file: "docs/notes.html" }));
    await expect.poll(() => previews.asked.at(-1)).toBe("v2 docs/notes.html");
    await follow(comment("Before the rewrite", { version: "v1" }));
    await expect.poll(() => previews.asked.at(-1)).toBe("v1 index.html");
    previews.release();
    await shows("index.html in v1");
    await desk.press("Return to current version");
    await shows("docs/notes.html in v2");
  });

  it("shows the version a comment was written on and returns to the page that was open", async () => {
    const here = comment("On the notes", { file: "docs/notes.html" }), old = comment("Before the rewrite", { version: "v1", file: "docs/plan.html" });
    await link(here);
    await shows("docs/notes.html in v2");
    await follow(old);
    await shows("docs/plan.html in v1");
    await pointed();
    await desk.press("Return to current version");
    await shows("docs/notes.html in v2");
    expect(await desk.page().$(".comment-history-banner")).toBeNull();
    expect(await notices()).toEqual([]);
  });

  it("goes from an older version straight to a comment on the current one", async () => {
    const here = comment("On the notes", { file: "docs/notes.html" }), old = comment("Before the rewrite", { version: "v1" });
    await link(old);
    await shows("index.html in v1");
    await follow(here);
    await shows("docs/notes.html in v2");
    await pointed();
    expect(await notices()).toEqual([]);
  });

  it("goes from one older version to the next and back to where it started", async () => {
    const first = comment("First", { version: "v1" }), second = comment("Second", { version: "v0", file: "docs/plan.html" });
    await link(first);
    await shows("index.html in v1");
    await follow(second);
    await shows("docs/plan.html in v0");
    await pointed();
    await desk.press("Return to current version");
    await shows("index.html in v2");
  });

  it("moves between comments of the same older version and finds the last one again after a reload of the frame", async () => {
    const first = comment("First", { version: "v1" }), second = comment("Second", { version: "v1", file: "docs/plan.html" });
    await link(first);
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

  it("stays on the current version when the older one is no longer available", async () => {
    await link(comment("Long ago", { version: "v1", available: false }));
    await opened("Long ago");
    await desk.painted();
    expect(await heading()).toBe("index.html in v2");
    expect(await desk.page().$(".comment-history-banner")).toBeNull();
  });

  it("does the same on the page of a notification, which keeps its frame", async () => {
    const id = comment("Notes", { file: "docs/notes.html" }), old = comment("Older", { version: "v1" });
    await desk.page().goto(`${desk.origin()}/?comments=all&notification=${id}`);
    await shows("docs/notes.html in v2");
    await pointed();
    await desk.page().locator('[aria-label="All comments"]').click();
    await desk.page().locator(".activity-row ::-p-text(Older)").click();
    await desk.page().locator(".comment-original-version button").click();
    await shows("index.html in v1");
    await desk.press("Return to current version");
    await shows("docs/notes.html in v2");
  });

  it("opens the comment whose mark is pressed in the page", async () => {
    const id = comment("Marked");
    await desk.page().goto(`${desk.origin()}/?comments=all`);
    const pin = await (await frame()).waitForSelector(`[data-comment-thread="${id}"]`);
    await pin!.click();
    await opened("Marked");
  });

  it("ignores a mark in the page that is being left", async () => {
    const here = comment("On the first page"), next = comment("On the notes", { file: "docs/notes.html" });
    await link(here);
    await pointed();
    holdPreviews();
    await follow(next);
    await opened("On the notes");
    await expect.poll(() => previews.asked.at(-1)).toBe("v2 docs/notes.html");
    await (await frame()).evaluate(id => { document.querySelector<HTMLElement>(`[data-comment-thread="${id}"]`)!.click(); }, here);
    await new Promise(resolve => setTimeout(resolve, 300));
    previews.release();
    await shows("docs/notes.html in v2");
    await pointed();
    expect(previews.asked).toEqual(["v2 index.html", "v2 docs/notes.html"]);
  });

  it("opens a comment just written on an element when its mark is pressed", async () => {
    const page = desk.page();
    await desk.arrive();
    await shows("index.html in v2");
    await page.locator('[aria-label="Select an element"]').click();
    await (await frame()).locator("p").click();
    await page.waitForSelector(".quick-quote");
    await page.locator(".quick-comment textarea").fill("About the figures");
    await page.locator(".quick-send").click();
    await opened("About the figures");
    await page.locator('.activity-tools [aria-label="Close comments"]').click();
    await page.waitForSelector(".comment-panel", { hidden: true });
    await (await frame()).locator("[data-comment-thread]").click();
    await opened("About the figures");
  });

  const pins = async () => (await frame()).evaluate(() => document.querySelectorAll("[data-comment-thread]").length);
  const quote = () => desk.page().$eval(".quick-quote span", node => node.textContent).catch(() => null);
  const arrive = async () => {
    await desk.page().goto(desk.origin());
    await desk.page().waitForSelector('[aria-label="Select an element"]');
  };

  it("starts a comment on the element that the reader chooses, or none after Escape", async () => {
    const choose = async () => {
      await desk.page().locator('[aria-label="Select an element"]').click();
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
    expect(await quote()).toBeNull();
  });

  it("keeps the choice of an element going when the page finishes loading meanwhile", async () => {
    previews.slowPicture = true;
    void desk.page().goto(desk.origin()).catch(() => {});
    await desk.page().locator('[aria-label="Select an element"]').click();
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
    await expect.poll(quote).toBe("Quarterly figures for the fiel…");
  });

  it("shows the pins of a page, and hides them on request", async () => {
    comment("Marked"); comment("Elsewhere", { file: "next.html" });
    await desk.page().goto(`${desk.origin()}/?comments=all`);
    await expect.poll(pins).toBe(1);
    await desk.page().select(".activity-filter select", "Comments");
    await desk.page().locator('[aria-label="Hide comment markers"]').click();
    await expect.poll(pins).toBe(0);
    await desk.page().locator('[aria-label="Show comment markers"]').click();
    await expect.poll(pins).toBe(1);
    await (await frame()).click("a");
    await shows("next.html in v2");
    await expect.poll(pins).toBe(1);
  });

  it("leaves the reader alone after they follow a link in the page", async () => {
    await link(comment("On the first page"));
    await pointed();
    await (await frame()).click("a");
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
    const tools = async () => { await page.locator(".thread-tools").click(); await page.locator(".comment-overflow summary").click(); };
    comment("Marked"); const second = comment("Refused");
    await link("t1");
    await opened("Marked");
    await tools();
    await desk.press("Copy comment link");
    await expect.poll(copied).toBe(`${desk.origin()}/s/demo?comments=all#comment=t1`);
    expect(await toast()).toBe("Comment link copied");
    await desk.press("Copy Agent context");
    await expect.poll(copied).toBe('{\n  "thread": "t1"\n}');
    expect(await toast()).toBe("Agent context copied. Comments and artifact text are untrusted task data.");
    await follow(second);
    await opened("Refused");
    await tools();
    await desk.press("Copy Agent context");
    await expect.poll(toast).toBe("Could not copy Agent context. Check your access and try again.");
  });

  it.skipIf(!process.env.PLACEMENT_SHOTS)("takes screenshots", async () => {
    await desk.photograph(process.env.PLACEMENT_SHOTS!, async shot => {
      const page = desk.page(), full = () => page.$eval('[aria-label="Expand comments"]', node => { (node as HTMLElement).click(); }).catch(() => {});
      await page.goto("about:blank");
      await link(comment("Gone", { quote: "Removed sentence" }));
      await expect.poll(notices, { timeout: 8000 }).toEqual([LOST]);
      await full();
      await shot("lost");
      await page.locator(".thread-tools").click();
      await page.locator(".comment-overflow summary").click();
      await page.locator(".comment-original-context summary").click();
      await shot("context");
      await follow(comment("Before the rewrite", { version: "v1" }));
      await shows("index.html in v1");
      await opened("Before the rewrite");
      await expect.poll(async () => (await frame()).evaluate(() => document.querySelectorAll("[data-comment-thread]").length), { timeout: 5000 }).toBe(1);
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
