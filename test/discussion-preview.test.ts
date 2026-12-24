import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_MARKERS, type CommentAnchor, type CommentScope, type PreviewCommentCommand } from "@reslope/contracts/discussions/contracts";
import { createPreview, type CommentMarker } from "@reslope/ui/comments/core/preview";

const scope: CommentScope = { siteId: "site", versionId: "v2", entry: { kind: "main" } };
const marker = (threadId: string): CommentMarker => ({ threadId, anchor: { kind: "document", schemaVersion: 1, filePath: "a.html" } });
const anchor = marker("").anchor;
const place = (threadId: string) => ({ threadId, x: 10, y: 20, width: 300, height: 40, edge: 310, seen: true });
const clock = { now: () => Date.now(), after(ms: number, run: () => void) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } };
const wait = (ms: number) => { vi.advanceTimersByTime(ms); };
beforeEach(() => { vi.useFakeTimers({ now: 1000 }); });
afterEach(() => { vi.useRealTimers(); });

/** A preview with a frame. `answer` is an event from the page on the latest channel. */
function connected({ loaded = false } = {}) {
  const sent: PreviewCommentCommand[] = [], pressed = vi.fn();
  const preview = createPreview(clock, () => crypto.randomUUID());
  const close = preview.open({ scope, post: message => { sent.push(message); }, canonical: path => path.startsWith("..") ? null : path, inWindow: ({ x, y }) => ({ x: x + 10, y: y + 60 }), covered: () => ({ top: 56, bottom: 0 }), pressed });
  const say = (event: object, change: object = {}) => { preview.receive({ protocol: "artifact-comments", schemaVersion: 1, channelId: sent.at(-1)!.channelId, scope, event, ...change }); };
  preview.load(loaded);
  return { preview, close, sent, say, pressed, now: preview.getState,
    ready: (filePath?: string) => { say({ type: "ready", filePath }); },
    commands: () => sent.map(({ command }) => command.type) };
}

describe("asking a page to answer", () => {
  it("asks a slow page until it answers, and then no more", () => {
    const { commands, ready, now } = connected();
    wait(6000);
    expect(commands().length).toBeGreaterThan(8);
    expect(now()).toMatchObject({ ready: false, unavailable: false });
    ready("a.html");
    const asked = commands().length;
    wait(60_000);
    expect(commands()).toHaveLength(asked);
    expect(now()).toMatchObject({ scope, ready: true, filePath: "a.html" });
  });

  it("gives up on a loaded page after eight questions, and then takes no answer", () => {
    const { commands, ready, now } = connected({ loaded: true });
    wait(2399);
    expect(now().unavailable).toBe(false);
    wait(1);
    expect([commands().length, now().unavailable]).toEqual([8, true]);
    ready("a.html");
    wait(60_000);
    expect([commands().length, now().ready]).toEqual([8, false]);
  });

  it("does not take the answer of the page that is being left for the next one", () => {
    const { preview, ready, now } = connected();
    ready("a.html");
    preview.navigate("b.html");
    expect(now()).toMatchObject({ ready: false, filePath: null });
    ready("a.html");
    ready();
    expect(now().ready).toBe(false);
    ready("b.html");
    expect(now()).toMatchObject({ ready: true, filePath: "b.html" });
  });

  it("takes whatever page has loaded, for example after a redirect", () => {
    const { preview, ready, now } = connected();
    preview.navigate("b.html");
    preview.load(true);
    ready("c.html");
    expect(now()).toMatchObject({ ready: true, filePath: "c.html" });
  });

  it("says and hears nothing until another version has loaded", () => {
    const { preview, sent, say, now } = connected();
    say({ type: "ready", filePath: "a.html" });
    const before = sent.length;
    preview.navigate(null);
    preview.select();
    wait(60_000);
    say({ type: "ready", filePath: "a.html" });
    expect([sent.length, now().ready]).toEqual([before, false]);
    preview.load(true);
    expect(sent).toHaveLength(before + 1);
  });

  it("ends with its frame", () => {
    const { preview, close, commands, ready, now } = connected();
    close();
    wait(60_000);
    ready("a.html");
    preview.load(true);
    expect(commands()).toEqual(["markers", "cancel"]);
    expect(now().ready).toBe(false);
  });

  it("tells a page that answers what it may offer", () => {
    const { preview, sent, ready } = connected();
    preview.offerWords(true, "Add comment");
    ready("a.html");
    expect(sent.at(-1)!.command).toEqual({ type: "text-selection", enabled: true, label: "Add comment" });
  });

  it("does not use a path that no file can have", () => {
    const { ready, now } = connected();
    ready("../secret.html");
    expect(now()).toMatchObject({ ready: true, filePath: null });
  });
});

describe("events from an untrusted page", () => {
  const chosen = { type: "selected", anchor, position: { x: 1, y: 2 } };

  it("count only on the latest channel, in the same scope and in the known form", () => {
    const { preview, say, ready, now } = connected();
    ready("a.html");
    preview.select();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    preview.receive(cyclic);
    for (const change of [{ channelId: crypto.randomUUID() }, { scope: { ...scope, versionId: "v1" } }, { scope: { ...scope, entry: { kind: "share", shareId: "s" } } },
      { token: "extra" }, { event: { ...chosen, anchor: { ...anchor, note: "x".repeat(65_537) } } }]) say(chosen, change);
    expect(now()).toMatchObject({ selecting: true, selected: null });
    say(chosen);
    expect(now()).toMatchObject({ selecting: false, selected: anchor, position: { x: 11, y: 62 } });
  });

  it("choose a position or words only while the reader may do that", () => {
    const { preview, say, ready, now } = connected();
    ready("a.html");
    say(chosen);
    say({ ...chosen, type: "text-selected" });
    expect(now().selected).toBeNull();
    preview.offerWords(true, "Add comment");
    say({ ...chosen, type: "text-selected" });
    expect(now().selected).toEqual(anchor);
    preview.cancel();
    preview.select();
    say({ type: "cancelled" });
    expect(now()).toMatchObject({ selecting: false, selected: null });
  });

  it("place only comments that the page was told about", () => {
    const { preview, say, ready } = connected();
    const placed = (...ids: string[]) => { say({ type: "places", places: ids.map(place) }); return preview.places.getState().map(({ threadId }) => threadId); };
    preview.showMarkers([marker("t1")], true);
    ready("a.html");
    expect(placed("t2", "t1")).toEqual(["t1"]);
    preview.locate(marker("t2"));
    expect(placed("t2", "t1", "t3")).toEqual(["t2", "t1"]);
    preview.load(true);
    expect(preview.places.getState()).toEqual([]);
  });

  it("pass on only the known shortcuts", () => {
    const { say, ready, pressed } = connected();
    say({ type: "key", key: "comment" });
    ready("a.html");
    say({ type: "key", key: "Enter" });
    expect(pressed).not.toHaveBeenCalled();
    say({ type: "key", key: "comment" });
    expect(pressed.mock.calls).toEqual([["comment"]]);
  });

  it("do not count from the page that is being left", () => {
    const { preview, say, ready, pressed, now } = connected();
    preview.showMarkers([marker("t1")], true);
    preview.offerWords(true, "Add comment");
    ready("a.html");
    preview.navigate("b.html");
    say({ type: "places", places: [place("t1")] });
    say({ type: "key", key: "comment" });
    say({ ...chosen, type: "text-selected" });
    expect([now().selected, preview.places.getState(), pressed.mock.calls]).toEqual([null, [], []]);
    ready("b.html");
    say({ type: "places", places: [place("t1")] });
    expect(preview.places.getState()).toEqual([place("t1")]);
  });

  it("report a place once, and only the one that was asked for", () => {
    const { preview, say, ready, now } = connected();
    ready("a.html");
    const found = (threadId: string, outcome: string) => { say({ type: "located", threadId, outcome }); return now().outcome; };
    expect(found("t1", "exact")).toBeNull();
    preview.locate(marker("t1"));
    expect([found("t2", "exact"), found("t1", "missing"), found("t1", "exact")]).toEqual([null, "missing", "missing"]);
  });
});

describe("a page that finishes loading after it answered", () => {
  function reloaded(path: string, { visible = false, after = 0 } = {}) {
    const all = connected();
    all.preview.showMarkers([], visible);
    all.ready("a.html");
    all.preview.locate(marker("t1"));
    all.preview.select();
    wait(after);
    const before = all.sent.length;
    all.preview.load(true);
    all.ready(path);
    return { ...all, repeated: all.commands().slice(before).filter(type => type === "locate" || type === "select") };
  }

  it("goes on with the choice of a position and points at the comment again", () => {
    const { repeated, now, say } = reloaded("a.html");
    expect(repeated).toEqual(["select", "locate"]);
    expect(now().selecting).toBe(true);
    say({ type: "located", threadId: "t1", outcome: "exact" });
    expect(now().outcome).toBe("exact");
  });

  it("does not go on with a choice that the reader gave up meanwhile", () => {
    const { preview, ready, say, commands, now } = connected();
    ready("a.html");
    preview.select();
    preview.load(true);
    wait(1000);
    preview.cancel();
    ready("a.html");
    expect(commands().at(-1)).toBe("text-selection");
    say({ type: "selected", anchor });
    expect(now()).toMatchObject({ selecting: false, selected: null });
  });

  it("starts afresh when it is another page", () => {
    const { repeated, now } = reloaded("b.html");
    expect([repeated, now().selecting]).toEqual([[], false]);
  });

  it("points again after a while only when pins are shown", () => {
    expect(reloaded("a.html", { after: 3000 }).repeated).toEqual(["select"]);
    expect(reloaded("a.html", { after: 3000, visible: true }).repeated).toEqual(["select", "locate"]);
  });
});

it("tells the page how much of it the reader's bars cover", () => {
  const { preview, sent, ready } = connected();
  ready("a.html");
  preview.locate(marker("t1"));
  expect(sent.at(-1)!.command).toEqual({ type: "locate", ...marker("t1"), covered: { top: 56, bottom: 0 } });
});

it("sends no more markers than the page accepts in one message", () => {
  const { preview, sent, ready } = connected();
  ready("a.html");
  const long: CommentAnchor = { kind: "html", schemaVersion: 1, filePath: "a.html", selector: "h1", quote: { exact: "x".repeat(2000), prefix: "y".repeat(200) }, viewport: { width: 1, height: 1 } };
  preview.showMarkers(Array.from({ length: 320 }, (_, n) => ({ threadId: "t" + n, anchor: { ...long, selector: "z".repeat(2000) } })), true);
  const { command } = sent.at(-1)!;
  expect(command.type === "markers" && command.markers.length).toBeGreaterThan(200);
  expect(JSON.stringify(sent.at(-1)).length).toBeLessThan(1024 * 1024);
});

it("sends as many pins as a page may have, and only when they change", () => {
  const { preview, sent, ready } = connected();
  ready("a.html");
  const before = sent.length, many = Array.from({ length: PREVIEW_MARKERS + 1 }, (_, n) => marker("t" + n));
  preview.showMarkers(many, true);
  preview.showMarkers([...many], true);
  expect(sent.slice(before).map(({ command }) => command)).toEqual([{ type: "markers", markers: many.slice(0, PREVIEW_MARKERS), visible: true }]);
});
