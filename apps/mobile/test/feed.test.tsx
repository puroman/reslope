import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { Artifact, Page } from "../src/data.ts";
import { coverQueue } from "../src/parts/cover-queue.ts";
import { createFeed } from "../src/screens/feed.ts";

const art = (slug: string): Artifact => ({ slug, title: slug, kind: "single", own: true, updatedAt: 0, official: false, page: `/s/${slug}` });
const page = (slugs: string, more = false, pinned = ""): Page<Artifact> => ({ ok: true, more, pinned: [...pinned].map(art), items: [...slugs].map(art) });
const offline: Page<Artifact> = { ok: false, reason: "offline" };
const later = () => new Promise(done => setTimeout(done));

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
