import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bookmarkletSource, MAX_PAGE_BYTES } from "@reslope/ui/upload/bookmarklet";
import { isFromOpener, missingLocalAssets, parseIncomingPage } from "@reslope/ui/upload/incoming-page";

const host = "https://publish.example.test";
const source = "file:///exhibit.html";
const markup = "<html><body>Botanical prints</body></html>";
const capture = { title: "植物", url: source, html: markup };
const message = (fields: object) => ({ __reslopePage: fields });

describe("Receiving a page for confirmation", () => {
  const parent = {} as Window;
  const frame = {} as Window;

  it("recognizes the exact window that opened the receiver", () => {
    expect(isFromOpener(parent, parent)).toBe(true);
  });

  it.each([
    { name: "a preview frame", sender: frame, opener: parent },
    { name: "an unidentified sender", sender: null, opener: parent },
    { name: "a message after direct navigation", sender: frame, opener: null },
    { name: "two absent window references", sender: null, opener: null },
  ])("does not trust $name", ({ sender, opener }) => {
    expect(isFromOpener(sender, opener)).toBe(false);
  });

  it.each([
    ["null", null],
    ["text", "ready"],
    ["another protocol", { other: 1 }],
    ["unwrapped markup", { html: markup }],
    ["a scalar page", { __reslopePage: "fern" }],
    ["missing markup", message({ title: "Botanical prints" })],
    ["non-string markup", message({ html: 17 })],
    ["empty markup", message({ html: "" })],
    ["whitespace", message({ html: "\n \t" })],
  ])("rejects %s", (_, data) => {
    expect(parseIncomingPage(data)).toBeNull();
  });

  it("normalizes labels without changing the captured markup", () => {
    expect(parseIncomingPage(message(capture))).toEqual(capture);
    expect(parseIncomingPage(message({ ...capture, title: " 植物 ", url: " " + source }))).toEqual(capture);
    expect(parseIncomingPage(message({ html: markup, url: 12, title: [] }))).toEqual({ html: markup, title: "", url: "" });
    const title = "花".repeat(500);
    expect(parseIncomingPage(message({ html: markup, title, url: 17 }))).toEqual({
      html: markup, title: title.slice(0, 200), url: "",
    });
    const long = "fern".repeat(600);
    expect(parseIncomingPage(message({ html: markup, title: long, url: long }))).toEqual({
      html: markup, title: long.slice(0, 200), url: long.slice(0, 2000),
    });
  });

  it("accepts exactly the byte limit", () => {
    const html = "é".repeat(MAX_PAGE_BYTES / 2);
    expect(parseIncomingPage(message({ html }))?.html === html).toBe(true);
  });

  it("rejects oversized ASCII markup", () => {
    expect(parseIncomingPage(message({ html: "p".repeat(MAX_PAGE_BYTES + 1) }))).toBeNull();
  });

  it("rejects one extra byte even when the character count fits", () => {
    expect(parseIncomingPage(message({ html: "é".repeat(MAX_PAGE_BYTES / 2) + "!" }))).toBeNull();
  });
});

describe("Warning about files the page would leave behind", () => {
  it.each([
    ['<img src="fern.png"><script src="../zoom.js"></script><link href="./ink.css" rel="stylesheet">', ["fern.png", "../zoom.js", "./ink.css"]],
    ['<img src="/plates/pine.jpg"><img src="file:///elm.png">', ["/plates/pine.jpg", "file:///elm.png"]],
    ['<img src="bud"><img src="bud"><img src="bud">', ["bud"]],
    ['<img data-src="future" src="bud">', ["bud"]],
    ['<img srcset="data:image/png;base64,AAA 1x, tree.png 2x">', ["tree.png"]],
    ['<img src="low" srcset="low 1x, large/high 2x"><source srcset="data:image/png;base64,AAA 1x, print 2x">', ["low", "large/high", "print"]],
    ['<video src="wind.mov"><source src="wind.mp4"></video><audio src="rain.ogg"><iframe src="key.htm">', ["wind.mov", "wind.mp4", "rain.ogg", "key.htm"]],
    ['<link rel="preload" href="type.woff2"><link rel="icon" href="oak.ico">', ["type.woff2", "oak.ico"]],
    [`<style>@font-face{src:url('fonts/oak.woff2')}
      .oak{background-image:url("bark.jpg")}</style>`, ["fonts/oak.woff2", "bark.jpg"]],
    ['<style>@font-face{src:url("./face.woff")} body{background:url(../leaf.svg)}</style>', ["./face.woff", "../leaf.svg"]],
    [`<div style="background:url('paper.png')"></div><p style='background:url("ink.png")'></p>`, ["paper.png", "ink.png"]],
    [`<p style="background:url('one')"><i style='mask:url("two")'><b style="background:url(three)">`, ["one", "two", "three"]],
  ] as const)("reports distinct paths in order for %s", (html, paths) => {
    expect(missingLocalAssets(html)).toEqual(paths);
  });

  it.each([
    markup,
    '<html><style>body{color:#333}</style><body><h1>植物</h1><a href="https://example.test">Plants</a></body></html>',
    '<a href="#botany">Index</a><link rel="stylesheet" href="#">',
    '<link rel="stylesheet" href="https://cdn.example.test/a"><script src="http://cdn.example.test/b"></script>',
    '<img src="//cdn.example.test/fern"><img src="data:image/png;base64,AAA">',
    '<style>p{background:url(data:image/gif;base64,AAA)}a{mask:url(https://cdn.example.test/leaf)}</style>',
  ])("leaves self-contained or reachable content alone in %s", html => {
    expect(missingLocalAssets(html)).toEqual([]);
  });
});

function launch({ blocked = false, html = markup, doctype = true } = {}) {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const alert = vi.fn(), postMessage = vi.fn();
  const open = vi.fn(() => blocked ? null : { postMessage });
  const window = Object.assign(new EventTarget(), { open });
  const document = { documentElement: { outerHTML: html }, doctype: doctype ? { name: "html" } : null, title: capture.title };
  const program = bookmarkletSource(host).slice("javascript:".length);
  runInNewContext(program, { document, window, alert, setTimeout, URL, Blob, location: { href: source } });
  const receive = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data }));
  return { alert, open, postMessage, receive, ready: () => receive({ __reslopeReady: 1 }) };
}

describe("Sending the rendered document from a bookmark", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("fits a single JavaScript URL without a fragment", () => {
    const url = bookmarkletSource(host);
    expect(url).toMatch(/^javascript:/);
    expect(url).not.toMatch(/[#\r\n]/);
  });

  it("waits for readiness, delivers to the publishing origin once, and disarms the warning", () => {
    const tab = launch();
    expect(tab.open).toHaveBeenCalledWith(host + "/publish-from-page", "_blank");
    tab.receive({ unrelated: true });
    expect(tab.postMessage).not.toHaveBeenCalled();
    tab.ready();
    tab.ready();
    vi.runAllTimers();
    expect(tab.postMessage).toHaveBeenCalledOnce();
    expect(tab.postMessage).toHaveBeenCalledWith(message({ ...capture, html: "<!doctype html>" + markup }), host);
    expect(tab.alert).not.toHaveBeenCalled();
  });

  it("does not invent a doctype for a document without one", () => {
    const tab = launch({ doctype: false });
    tab.ready();
    expect(tab.postMessage).toHaveBeenCalledWith(message(capture), host);
  });

  it("refuses an oversized document before trying to open a tab", () => {
    const tab = launch({ html: "f".repeat(MAX_PAGE_BYTES + 1) });
    expect(tab.alert).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/over 12MB/));
    expect(tab.open).not.toHaveBeenCalled();
    expect(tab.postMessage).not.toHaveBeenCalled();
  });

  it("counts the doctype toward the limit before opening a tab", () => {
    const tab = launch({ html: "é".repeat(MAX_PAGE_BYTES / 2) });
    expect(tab.open).not.toHaveBeenCalled();
    expect(tab.alert).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/over 12MB/));
    expect(tab.postMessage).not.toHaveBeenCalled();
  });

  it("reports a blocked popup immediately and never sends the page", () => {
    const tab = launch({ blocked: true });
    expect(tab.alert).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/popup/i));
    tab.ready();
    vi.runAllTimers();
    expect(tab.postMessage).not.toHaveBeenCalled();
    expect(tab.alert).toHaveBeenCalledOnce();
  });

  it("warns after six seconds and ignores a late signal", () => {
    const tab = launch();
    vi.advanceTimersByTime(5999);
    expect(tab.alert).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tab.alert).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/cannot be published/));
    tab.ready();
    expect(tab.postMessage).not.toHaveBeenCalled();
  });
});
