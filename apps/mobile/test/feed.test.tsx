import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Artifact, Page } from "../src/data.ts";
import { coverQueue } from "../src/parts/cover-queue.ts";
import { changesFor, createPins } from "../src/pins.ts";
import { createFeed, reloadFeeds, useFeed } from "../src/screens/feed.ts";

const art = (slug: string): Artifact => ({ slug, title: slug, kind: "single", own: true, pinned: false, updatedAt: 0, official: false, page: `/s/${slug}` });
const page = (slugs: string, more = false, pinned = ""): Page<Artifact> => ({ ok: true, more, pinned: [...pinned].map(art), items: [...slugs].map(art) });
const offline: Page<Artifact> = { ok: false, reason: "offline" };
const later = () => new Promise(done => setTimeout(done));

it("is asked for again after the person has published something, as long as it is open", async () => {
  let asked = 0, items = "a";
  const root = createRoot(document.createElement("div")), seen = () => act(later);
  function List() { return useFeed<Artifact>(async () => { asked++; return page(items); }, ({ slug }) => slug).items.map(({ slug }) => slug).join(""); }
  await act(async () => root.render(<List />));
  items = "ba";
  reloadFeeds();
  await seen();
  assert.equal(asked, 2);
  await act(async () => root.unmount());
  reloadFeeds();
  assert.equal(asked, 2);
});

describe("the list", () => {
  /** What was asked, each with the function that answers it. */
  let asked: { page: number; signal: AbortSignal; answer: (page: Page<Artifact>) => Promise<unknown> }[];
  let feed: ReturnType<typeof createFeed<Artifact>>;
  const pages = () => asked.map(({ page }) => page);
  const shown = () => feed.now().items.map(({ slug }) => slug).join("");
  const answer = (page: Page<Artifact>) => asked.at(-1)!.answer(page);
  beforeEach(() => {
    asked = [];
    feed = createFeed<Artifact>((page, signal) => new Promise(resolve => { asked.push({ page, signal, answer: value => { resolve(value); return later(); } }); }), ({ slug }) => slug);
    feed.update();
  });

  it("has each artifact once: on the shelf or in the list, also if one moved to another page", async () => {
    await answer(page("abc", true, "b"));
    assert.deepEqual([shown(), feed.now().pinned!.map(({ slug }) => slug)], ["ac", ["b"]]);
    void feed.more();
    await answer(page("cbd"));
    assert.deepEqual([shown(), feed.now().next], ["acd", undefined]);
    void feed.more();
    assert.deepEqual(pages(), [0, 1]);
  });

  it("goes on by itself where a page brings nothing new, because the end is not reached a second time", async () => {
    await answer(page("b", true, "b"));
    assert.deepEqual(pages(), [0, 1]);
    await answer(page("a", true));
    void feed.more();
    await answer(page("ab", true));
    assert.deepEqual([pages(), shown()], [[0, 1, 2, 3], "a"]);
  });

  it("asks for one page at a time", async () => {
    await answer(page("ab", true));
    void feed.more();
    void feed.more();
    assert.deepEqual(pages(), [0, 1]);
    await answer(page("c", true));
    assert.deepEqual([pages(), shown()], [[0, 1], "abc"]);
  });

  it("starts again with the first page, and an answer from before is lost", async () => {
    await answer(page("ab", true));
    void feed.more();
    const [, late] = asked;
    void feed.refresh();
    assert.deepEqual([late.signal.aborted, feed.now().refreshing, shown()], [true, true, "ab"]);
    await late.answer(page("x"));
    await answer(page("yab", true));
    // The end had come near before, so the next page follows.
    assert.deepEqual([shown(), feed.now().refreshing, pages()], ["yab", false, [0, 1, 0, 1]]);
  });

  it("asks for the next page after a refresh if the end came near meanwhile", async () => {
    await answer(page("ab", true));
    void feed.refresh();
    void feed.more();
    assert.deepEqual(pages(), [0, 0]);
    await answer(page("ab", true));
    assert.deepEqual(pages(), [0, 0, 1]);
  });

  it("keeps the list if the next page does not come, and asks again only when told", async () => {
    await answer(page("ab", true));
    void feed.more();
    await answer(offline);
    void feed.more();
    assert.deepEqual([shown(), feed.now().stuck, pages()], ["ab", true, [0, 1]]);
    void feed.moreAgain();
    // The covers did not come either.
    assert.deepEqual([feed.now().stuck, feed.now().round], [false, 2]);
    await answer(page("c"));
    assert.deepEqual([shown(), pages()], ["abc", [0, 1, 1]]);
  });

  it("keeps the list if a refresh brings nothing, and says so each time", async () => {
    await answer(page("ab"));
    for (const missed of [1, 2]) {
      void feed.refresh();
      await answer(offline);
      assert.deepEqual([shown(), feed.now().refreshing, feed.now().missed, feed.now().problem], ["ab", false, missed, undefined]);
    }
  });

  it("says why there is no list, also while it tries again", async () => {
    await answer(offline);
    assert.equal(feed.now().problem, "offline");
    void feed.refresh();
    assert.deepEqual([feed.now().problem, feed.now().refreshing], ["offline", true]);
    await answer(page("a"));
    assert.deepEqual([feed.now().problem, feed.now().refreshing, shown()], [undefined, false, "a"]);
  });

  it("counts what was asked for in vain without a list too, and forgets it when the list comes", async () => {
    await answer(offline);
    assert.equal(feed.now().missed, 0);
    void feed.refresh();
    await answer(offline);
    assert.equal(feed.now().missed, 1);
    void feed.refresh();
    await answer(page("a"));
    assert.equal(feed.now().missed, 0);
  });

  it("is brought up to date after five minutes, or at once if there is none", async t => {
    await answer(offline);
    feed.update();
    await answer(page("abc", true));
    feed.update();
    assert.deepEqual(pages(), [0, 0]);
    const now = Date.now() + 5 * 60_000;
    t.mock.method(Date, "now", () => now);
    feed.update();
    feed.update();
    assert.deepEqual([pages(), feed.now().refreshing], [[0, 0, 0], false]);
    await answer(offline);
    assert.deepEqual([shown(), feed.now().missed], ["abc", 0]);
    feed.update();
    await answer(page("zab", true));
    assert.equal(shown(), "zab");
  });

  it("leaves the list alone while the person is further down, also if they went there meanwhile", async t => {
    await answer(page("abc"));
    const now = Date.now() + 5 * 60_000;
    t.mock.method(Date, "now", () => now);
    feed.scrolled(true);
    feed.update();
    assert.deepEqual(pages(), [0]);
    feed.scrolled(false);
    feed.update();
    feed.scrolled(true);
    await answer(page("zabc"));
    assert.deepEqual([pages(), shown()], [[0, 0], "abc"]);
    void feed.refresh();
    await answer(page("zabc"));
    assert.equal(shown(), "zabc");
  });

  it("asks for nothing after its page is gone", async () => {
    const [first] = asked;
    feed.stop();
    await first.answer(page("a"));
    assert.deepEqual([first.signal.aborted, shown()], [true, ""]);
  });
});

describe("the queue of covers", () => {
  let running: Map<string, () => void>, order: string[];
  const start = (slots = 2) => {
    [running, order] = [new Map(), []];
    const queue = coverQueue(slots);
    return { ...queue, want: (slug: string) => queue.want(slug, signal => new Promise(done => {
      order.push(slug);
      const end = () => { running.delete(slug); done(); };
      running.set(slug, end);
      signal.addEventListener("abort", end);
    })) };
  };
  const now = () => [...running.keys()].join("");

  it("loads a few at a time, and first what is on the screen", async () => {
    const queue = start();
    for (const slug of "abcdef") queue.want(slug);
    assert.equal(now(), "ab");
    queue.look("list", ["e", "f"]);
    for (const slug of "ab") { running.get(slug)!(); await later(); }
    assert.equal(now(), "ef");
    for (const slug of "ef") { running.get(slug)!(); await later(); }
    assert.deepEqual([now(), order.join("")], ["cd", "abefcd"]);
  });

  it("stops loading for a card that left the screen, until it is back", async () => {
    const queue = start(1);
    queue.look("shelf", ["s"]);
    queue.look("list", ["a"]);
    for (const slug of "ab") queue.want(slug);
    queue.look("list", ["b"]);
    await later();
    assert.deepEqual([now(), order.join("")], ["b", "ab"]);
    running.get("b")!();
    await later();
    assert.equal(now(), "");
    queue.look("list", ["a"]);
    assert.equal(now(), "a");
  });

  it("forgets a card that is gone, and its place is free", async () => {
    const queue = start(1), [a] = [..."abc"].map(slug => queue.want(slug));
    a();
    await later();
    assert.equal(now(), "b");
  });
});

describe("a pin", () => {
  let asked: { answer: (page: Page<Artifact>) => Promise<unknown> }[], sent: { pinned: boolean; answer: (done: boolean) => Promise<unknown> }[];
  let pins: ReturnType<typeof createPins>;
  const make = (shelf: boolean) => {
    const changes = changesFor(pins, shelf), feed = createFeed<Artifact>(() => new Promise(resolve => { asked.push({ answer: value => { resolve(value); return later(); } }); }), ({ slug }) => slug, changes);
    changes.subscribe(feed.changed);
    feed.update();
    return feed;
  };
  const set = (slug: string, pinned: boolean) => pins.set({ ...art(slug), pinned: !pinned }, pinned, on => new Promise<boolean>(resolve => { sent.push({ pinned: on, answer: done => { resolve(done); return later(); } }); }));
  /** The server names a pinned one in both places. */
  const list = (slugs: string, pinned = "", more = false): Page<Artifact> => {
    const all = [...slugs].map(slug => ({ ...art(slug), pinned: pinned.includes(slug) }));
    return { ok: true, more, pinned: [...pinned].map(slug => all.find(each => each.slug === slug) ?? { ...art(slug), pinned: true }), items: all };
  };
  const seen = (feed: ReturnType<typeof make>) => [feed.now().pinned!, feed.now().items].map(all => all.map(({ slug, pinned }) => slug + (pinned ? "!" : "")).join(""));
  const failed = () => {
    const last = pins.takeFailed();
    return last && [last.artifact.slug, last.pinned];
  };
  beforeEach(() => { [asked, sent, pins] = [[], [], createPins()]; });

  it("moves the card at once: first on the shelf, or back to its own place", async () => {
    const feed = make(true);
    await asked[0].answer(list("abcd", "c"));
    assert.deepEqual(seen(feed), ["c!", "abd"]);
    void set("b", true);
    void set("d", true);
    assert.deepEqual(seen(feed), ["d!b!c!", "a"]);
    void set("c", false);
    assert.deepEqual(seen(feed), ["d!b!", "ac"]);
  });

  it("moves back if the server refuses or does not answer", async () => {
    const feed = make(true);
    await asked[0].answer(list("abc", "c"));
    const [pin, unpin] = [set("a", true), set("c", false)];
    assert.deepEqual(seen(feed), ["a!", "bc"]);
    await sent[0].answer(false);
    await sent[1].answer(false);
    await Promise.all([pin, unpin]);
    assert.deepEqual(seen(feed), ["c!", "ab"]);
  });

  it("stays when a list arrives that was asked for before it, and gives way to a later one", async () => {
    const feed = make(true);
    await asked[0].answer(list("ab"));
    void feed.refresh();
    void set("b", true);
    await sent[0].answer(true);
    await asked[1].answer(list("ab"));
    assert.deepEqual(seen(feed), ["b!", "a"]);
    void feed.refresh();
    // Meanwhile somebody has unpinned it in the browser.
    await asked[2].answer(list("ab"));
    assert.deepEqual(seen(feed), ["", "ab"]);
  });

  it("counts again when the person changes it after a newer list", async () => {
    const feed = make(true);
    await asked[0].answer(list("ab"));
    void set("a", true);
    await sent[0].answer(true);
    void feed.refresh();
    await asked[1].answer(list("ab", "a"));
    void set("a", false);
    await sent[1].answer(true);
    assert.deepEqual(seen(feed), ["", "ab"]);
  });

  it("ends as the last tap said, with one request at a time", async () => {
    const feed = make(true);
    await asked[0].answer(list("ab"));
    const first = set("a", true);
    void set("a", false);
    assert.deepEqual([sent.length, seen(feed)], [1, ["", "ab"]]);
    await sent[0].answer(true);
    assert.deepEqual(sent.map(({ pinned }) => pinned), [true, false]);
    // The server has it pinned, whatever the list said before.
    await sent[1].answer(false);
    await first;
    assert.deepEqual(seen(feed), ["a!", "b"]);
    // The pin was made, so it is the other one that failed. It is said once.
    assert.deepEqual([failed(), failed()], [["a", false], undefined]);
  });

  it("is sent again after somebody has taken it away in the browser", async () => {
    const feed = make(true);
    await asked[0].answer(list("ab"));
    void set("a", true);
    await sent[0].answer(true);
    void feed.refresh();
    await asked[1].answer(list("ab"));
    void set("a", true);
    assert.deepEqual([sent.length, seen(feed)], [2, ["a!", "b"]]);
    // A list from before it says nothing about it, although the server had confirmed a pin by then.
    void feed.refresh();
    await sent[1].answer(true);
    await asked[2].answer(list("ab"));
    assert.deepEqual(seen(feed), ["a!", "b"]);
    void feed.refresh();
    await asked[3].answer(list("ab"));
    void set("a", true);
    await sent[2].answer(false);
    assert.deepEqual([seen(feed), failed()], [["", "ab"], ["a", true]]);
  });

  it("stays after an unpin with a slow answer and a newer list", async () => {
    const feed = make(true);
    await asked[0].answer(list("ab"));
    void set("a", true);
    await sent[0].answer(true);
    void set("a", false);
    void feed.refresh();
    await sent[1].answer(true);
    await asked[1].answer(list("ab"));
    void set("a", true);
    await sent[2].answer(true);
    // The next change draws the list again.
    void set("b", true);
    assert.deepEqual(seen(feed), ["b!a!", ""]);
  });

  it("from a folder is on the shelf too, and stays where it is in the folder", async () => {
    const all = make(true), folder = make(false);
    await asked[0].answer(list("xy"));
    await asked[1].answer({ ...list("ab"), pinned: [] } as Page<Artifact>);
    void set("a", true);
    assert.deepEqual([seen(all), seen(folder)], [["a!", "xy"], ["", "a!b"]]);
    await sent[0].answer(true);
    void folder.refresh();
    await asked[2].answer({ ...list("ab", "a"), pinned: [] } as Page<Artifact>);
    assert.deepEqual([seen(all), seen(folder)], [["a!", "xy"], ["", "a!b"]]);
  });
});
