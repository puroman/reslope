import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { createDiscussionFeed, retryDelay, type DiscussionSource } from "@reslope/ui/comments/core/feed";
import { alongPage, hidesSome, listRequest, openOnes, opensHere, stillListed, type ReaderAccess } from "@reslope/ui/comments/core/view";

const main: CommentScope = { siteId: "site", versionId: "v2", entry: { kind: "main" } };
const share: CommentScope = { ...main, entry: { kind: "share", shareId: "link" } };
const reader: ReaderAccess = { userId: "ada", isAuthenticated: true, needsLogin: false, canReadVersions: false, canRead: true, canCreate: true,
  canReply: true, canAggregate: false, canManageSettings: false, canModerate: false, canResolveAny: false };
const manager = { ...reader, canAggregate: true };
const row = (id: string, { scope = main, replies = ["root"], more = null as string | null, status = "open" } = {}) => ({
  space: { ...scope, id: "space", createdAt: 1 },
  thread: { id, createdBy: "ben", revision: 1, resolution: { status } },
  messages: { items: replies.map(reply => ({ id: `${id}-${reply}`, reactions: [] })), nextCursor: more },
  permissions: { messages: {} },
}) as unknown as CommentThreadDetail;
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });

function setup(viewer: string | null = "ada") {
  let hidden = false;
  const lost = vi.fn(), identityChanged = vi.fn(), unread = new Set<string>();
  const source = {
    access: vi.fn(async () => reader),
    list: vi.fn<DiscussionSource["list"]>(async () => ({ items: [], nextCursor: null })),
    thread: vi.fn<DiscussionSource["thread"]>(async id => row(id)),
    replies: vi.fn<DiscussionSource["replies"]>(async () => ({ items: [], nextCursor: null, permissions: {} })),
    setStatus: vi.fn<DiscussionSource["setStatus"]>(async (detail, status) => ({ ...detail.thread, resolution: { status } }) as CommentThreadDetail["thread"]),
    remove: vi.fn(async () => ({})), react: vi.fn<DiscussionSource["react"]>(async (_thread, _message, emoji) => [{ emoji, count: 1, reacted: true }]),
  } satisfies DiscussionSource;
  const feed = createDiscussionFeed(source, { now: () => Date.now(), visible: () => !hidden,
    after(ms, run) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } }, viewer);
  const start = () => feed.start({ identityChanged, selectionLost: lost, unreadByGuest: id => unread.has(id) });
  const ids = () => feed.getState().rows.map(item => item.thread.id);
  const pages = (...all: CommentThreadDetail[][]) => source.list.mockImplementation(async (_request, cursor) => {
    const at = Number(cursor ?? 0);
    return { items: all[at] ?? [], nextCursor: at + 1 < all.length ? String(at + 1) : null, ...(at === 0 && { total: all.flat().length }) };
  });
  /** Leaves the next call of a method open until the returned function answers it. */
  function hold<K extends "list" | "replies" | "access" | "react">(name: K) {
    let answer!: (value: never) => void;
    const open = new Promise<never>(resolve => { answer = resolve; });
    (source[name] as unknown as { mockImplementationOnce(run: () => Promise<never>): void }).mockImplementationOnce(() => open);
    return (value: Awaited<ReturnType<DiscussionSource[K]>>) => { answer(value as never); return tick(); };
  }
  /** Leaves the next request for replies open until the returned function refuses it. */
  function holdReplies() {
    let refuse!: (cause: unknown) => void;
    source.replies.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    return (status: number) => refuse(refusal(status));
  }
  return { feed, start, source, ids, pages, hold, holdReplies, lost, identityChanged, unread, hide: (value: boolean) => { hidden = value; feed.visibilityChanged(); } };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function started(viewer?: string | null, ...pages: CommentThreadDetail[][]) {
  const all = setup(viewer);
  all.pages(...pages);
  all.feed.show(main, everything);
  all.start();
  await tick();
  return all;
}

const everything = { ...openOnes, status: "" } as const;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("which discussions belong on a page", () => {
  it("asks for every discussion only for a manager on the artifact's own page", () => {
    expect(listRequest(main, everything, manager)).toEqual({ everyDiscussion: true, query: { sort: "activity" } });
    expect(listRequest(main, everything, reader)).toEqual({ everyDiscussion: false, query: { versionId: "v2", history: "true" } });
    expect(listRequest(share, everything, manager)).toEqual({ everyDiscussion: false, query: { versionId: "v2", shareId: "link" } });
  });
  it("sends each filter, and personal ones only for a signed-in reader", () => {
    const filters = { search: "budget", status: "open", sort: "oldest", tab: "unread" } as const;
    expect(listRequest(main, filters, manager).query).toEqual({ sort: "oldest", q: "budget", status: "open", unread: "true" });
    expect(listRequest(main, filters, { ...manager, userId: null }).query).toEqual({ sort: "oldest", q: "budget", status: "open" });
    expect(listRequest(main, { ...everything, tab: "answered" }, { ...reader, userId: null }).query).toMatchObject({ answered: "true" });
    expect(hidesSome({ ...everything, sort: "oldest", status: "open" })).toBe(false);
    expect(hidesSome({ ...everything, tab: "unread" })).toBe(true);
    expect(hidesSome({ ...everything, search: "budget" })).toBe(true);
  });
  it("opens linked discussions without crossing artifacts or leaking a share", () => {
    const older = { ...main, versionId: "v1" }, elsewhere = { ...main, siteId: "other" };
    expect([opensHere(main, main, false), opensHere(older, main, false), opensHere(share, main, true)]).toEqual([true, true, true]);
    expect([opensHere(share, main, false), opensHere(main, share, false), opensHere({ ...share, versionId: "v1" }, share, false), opensHere(elsewhere, main, true)])
      .toEqual([false, false, false, false]);
  });
  it("keeps a displaced row only while it matches the status and the page", () => {
    expect(stillListed(row("a"), main, everything, false)).toBe(true);
    expect(stillListed(row("a", { scope: share }), main, everything, false)).toBe(false);
    expect(stillListed(row("a", { scope: share }), main, everything, true)).toBe(true);
    expect(stillListed(row("a"), main, { ...everything, status: "resolved" }, true)).toBe(false);
  });
});

it("follows the page: whole files first, then places from the top, then what the page does not show", () => {
  const on = (id: string, kind: string) => { const item = row(id); return { ...item, thread: { ...item.thread, anchor: { kind } } } as CommentThreadDetail; };
  const rows = [on("elsewhere", "html"), on("low", "html"), on("file", "document"), on("high", "html"), on("gone", "html")];
  expect(alongPage(rows, ["high", "low"]).map(item => item.thread.id)).toEqual(["file", "high", "low", "elsewhere", "gone"]);
});

describe("polling", () => {
  it("shows loading once, not on every poll, to a reader who sees no discussions", async () => {
    for (const refuse of [
      (all: ReturnType<typeof setup>) => all.source.access.mockResolvedValue({ ...reader, canRead: false }),
      (all: ReturnType<typeof setup>) => all.source.access.mockRejectedValue(refusal(403)),
      (all: ReturnType<typeof setup>) => all.source.list.mockRejectedValue(refusal(503)),
    ]) {
      const all = setup(), loading: number[] = [], began = Date.now();
      refuse(all);
      let before = false;
      all.feed.subscribe(() => {
        const now = all.feed.getState().loading;
        if (now && !before) loading.push(Date.now() - began);
        before = now;
      });
      all.feed.show(main, everything);
      const stop = all.start();
      await tick(300_000);
      expect(loading).toEqual([0]);
      expect(all.source.access.mock.calls.length).toBeGreaterThan(3);
      await all.feed.refresh();
      expect(loading).toHaveLength(2);
      all.feed.show(main, { ...everything, status: "open" });
      await tick();
      expect(loading).toHaveLength(3);
      stop();
    }
  });
  it("slows down while nothing changes and speeds up after a change", async () => {
    const { feed, source, pages } = await started("ada", [row("a")]);
    const gaps: number[] = [];
    source.list.mockClear();
    const until = async (calls: number) => { let waited = 0; while (source.list.mock.calls.length < calls) { await tick(1000); waited += 1000; } gaps.push(waited); };
    for (let call = 1; call <= 5; call++) await until(call);
    expect(gaps).toEqual([10_000, 20_000, 30_000, 30_000, 30_000]);
    pages([row("a"), row("b")]);
    await until(6); await until(7);
    expect(gaps.slice(-2)).toEqual([30_000, 10_000]);
    feed.beginChange(); feed.endChange();
    await tick();
    expect(source.list).toHaveBeenCalledTimes(8);
  });
  it("backs off after failures and keeps to it when the window gets focus", async () => {
    expect([1, 2, 3, 4, 50].map(retryDelay)).toEqual([20_000, 40_000, 80_000, 120_000, 120_000]);
    const { feed, source } = await started("ada", [row("a")]);
    source.list.mockRejectedValueOnce(new TypeError("offline"));
    await tick(10_000);
    source.list.mockClear();
    await tick(12_000);
    feed.focused();
    await tick(7_999);
    expect(source.list).not.toHaveBeenCalled();
    await tick(1);
    expect(source.list).toHaveBeenCalledTimes(1);
    expect(feed.getState().problem).toBeNull();
  });
  it("looks again soon after the first failure, until it knows what the reader may do", async () => {
    const { feed, source, start } = setup();
    source.access.mockRejectedValueOnce(new TypeError("offline"));
    source.access.mockRejectedValueOnce(new TypeError("offline"));
    feed.show(main, everything);
    start();
    await tick();
    expect(feed.getState()).toMatchObject({ access: null, problem: { from: "read" } });
    await tick(3_000);
    expect(source.access).toHaveBeenCalledTimes(2);
    await tick(39_999);
    expect(source.access).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(feed.getState()).toMatchObject({ access: reader, problem: null });
  });
  it("rests in a hidden tab and catches up once on return", async () => {
    const { feed, source, hide } = await started("ada", [row("a")]);
    hide(true);
    expect(vi.getTimerCount()).toBe(0);
    await tick(60_000);
    expect(source.list).toHaveBeenCalledTimes(1);
    hide(false);
    feed.focused(); feed.focused();
    await tick();
    expect(source.list).toHaveBeenCalledTimes(2);
  });
  it("learns the access in a hidden tab and lists once it is visible", async () => {
    const all = setup();
    all.hide(true);
    all.feed.show(main, everything);
    all.start();
    await tick(60_000);
    expect(all.feed.getState().access).toEqual(reader);
    expect(all.source.access).toHaveBeenCalledTimes(1);
    expect(all.source.list).not.toHaveBeenCalled();
    all.hide(false);
    await tick();
    expect(all.source.list).toHaveBeenCalledTimes(1);
  });
  it("opens the discussion again with the access of its reader, unless they closed it meanwhile", async () => {
    for (const closes of [false, true]) {
      const { feed, source } = await started("ada", [row("a")]);
      feed.select(row("a"));
      source.access.mockRejectedValueOnce(Object.assign(new Error(), { status: 404 }));
      await tick(10_000);
      expect(feed.getState()).toMatchObject({ denied: true, selected: null, rows: [] });
      if (closes) feed.select(null);
      await tick(60_000);
      expect(feed.getState().denied).toBe(false);
      expect(feed.getState().selected?.thread.id).toBe(closes ? undefined : "a");
      feed.select(null);
    }
  });
  it("does not open a discussion again that its reader closes while the server is asked for it", async () => {
    const { feed, source } = await started("ada", [row("a")]);
    feed.select(row("a"));
    source.access.mockRejectedValueOnce(refusal(404));
    let answer = (_row: CommentThreadDetail) => {};
    source.thread.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await tick(10_000);
    await vi.waitFor(async () => { await tick(1000); expect(source.thread).toHaveBeenCalledTimes(1); }, { timeout: 60_000 });
    feed.select(null);
    answer(row("a"));
    await tick();
    expect(feed.getState()).toMatchObject({ denied: false, selected: null });
  });
  it("shows a discussion again only as the server has it by then", async () => {
    const { feed, source, lost } = await started("ada", [row("a")]);
    feed.select(row("a"));
    source.access.mockRejectedValueOnce(refusal(404));
    source.thread.mockRejectedValueOnce(refusal(503)).mockRejectedValueOnce(refusal(404));
    await tick(10_000);
    expect(feed.getState()).toMatchObject({ denied: true, selected: null });
    await vi.waitFor(async () => { await tick(1000); expect(source.thread).toHaveBeenCalledTimes(1); }, { timeout: 60_000 });
    expect(feed.getState()).toMatchObject({ denied: true, selected: null });
    await vi.waitFor(async () => { await tick(1000); expect(source.thread).toHaveBeenCalledTimes(2); }, { timeout: 60_000 });
    expect(feed.getState()).toMatchObject({ denied: false, selected: null });
    expect(lost).toHaveBeenCalledTimes(1);
  });
  it("never overlaps reads, and stops for good", async () => {
    const { feed, start, source, hold } = await started("ada", [row("a")]);
    const answer = hold("list");
    await tick(10_000);
    feed.focused();
    await tick(60_000);
    expect(source.list).toHaveBeenCalledTimes(2);
    const stop = start();
    stop();
    await answer({ items: [row("late")], nextCursor: null });
    await tick(120_000);
    expect(feed.getState().rows.map(item => item.thread.id)).toEqual(["a"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the list", () => {
  it("counts new discussions without moving the rows, and draws them on request", async () => {
    const { feed, ids, pages } = await started("ada", [row("a"), row("b")]);
    pages([row("c"), row("b"), row("a")]);
    await tick(10_000);
    expect(ids()).toEqual(["a", "b"]);
    expect(feed.getState()).toMatchObject({ arrived: 1, total: 3 });
    await feed.refresh();
    expect(ids()).toEqual(["c", "b", "a"]);
    expect(feed.getState().arrived).toBe(0);
  });
  it("knows how many of each status there are until the filters change the answer", async () => {
    const all = setup();
    all.source.list.mockResolvedValue({ items: [row("a")], nextCursor: null, total: 1, counts: { open: 1, resolved: 4 } } as never);
    all.feed.show(main, everything);
    expect(all.feed.getState().counts).toBeNull();
    all.start();
    await tick();
    expect(all.feed.getState()).toMatchObject({ total: 1, counts: { open: 1, resolved: 4 } });
  });
  it("draws the list when the first successful read is an automatic one", async () => {
    const all = setup();
    all.source.list.mockRejectedValueOnce(refusal(503)).mockResolvedValue({ items: [row("a")], nextCursor: null });
    all.feed.show(main, everything);
    all.start();
    await tick();
    expect(all.feed.getState()).toMatchObject({ rows: [], problem: { from: "read" } });
    await tick(20_000);
    expect(all.ids()).toEqual(["a"]);
    expect(all.feed.getState()).toMatchObject({ arrived: 0, problem: null });
  });
  it("adds pages, repeats a page that failed, and reloads as many as were shown", async () => {
    const { feed, source, ids } = await started("ada", [row("a")], [row("b")], [row("c")]);
    expect(feed.getState()).toMatchObject({ hasMore: true, total: 3 });
    source.list.mockRejectedValueOnce(refusal(500));
    await feed.loadMore();
    expect(ids()).toEqual(["a"]);
    await feed.refresh();
    expect(ids()).toEqual(["a", "b"]);
    await feed.loadMore();
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(feed.getState().hasMore).toBe(false);
    source.list.mockClear();
    await tick(10_000);
    expect(source.list.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, "1", "2"]);
  });
  it("lists a discussion once when it moves between two pages", async () => {
    const { feed, ids } = await started("ada", [row("a"), row("b")], [row("b"), row("c")]);
    await feed.loadMore();
    expect(ids()).toEqual(["a", "b", "c"]);
  });
  it("still adds the page a reader asked for when a change interrupts it", async () => {
    const { feed, ids, hold } = await started("ada", [row("a")], [row("b")]);
    const answer = hold("list");
    void feed.loadMore();
    await tick();
    feed.beginChange();
    await answer({ items: [row("a")], nextCursor: "1" });
    expect(ids()).toEqual(["a"]);
    feed.endChange();
    await tick();
    expect(ids()).toEqual(["a", "b"]);
  });
  it("drops an answer that belongs to earlier filters", async () => {
    const { feed, ids, pages, hold } = await started("ada", [row("a")]);
    const answer = hold("list");
    void feed.refresh();
    await tick();
    pages([row("match")]);
    feed.show(main, { ...everything, search: "match" });
    expect(feed.getState().drawn).toBe(false);
    await tick();
    await answer({ items: [row("old")], nextCursor: null });
    expect(ids()).toEqual(["match"]);
  });
  it("checks displaced rows at most once a minute and drops the ones that left", async () => {
    const { feed, source, ids, pages } = await started("ada", [row("a"), row("b")]);
    pages([row("c")]);
    source.thread.mockImplementation(async id => { if (id === "b") throw refusal(404); return row(id); });
    await tick(10_000);
    expect(ids()).toEqual(["a"]);
    expect(source.thread.mock.calls).toEqual([["a"], ["b"]]);
    expect([...feed.getState().gone]).toEqual(["b"]);
    await tick(10_000);
    expect(source.thread).toHaveBeenCalledTimes(2);
    await tick(60_000);
    expect(source.thread).toHaveBeenCalledTimes(3);
    // Somebody may read it again, for example after a refusal that passed.
    pages([row("b"), row("c")]);
    await tick(60_000);
    expect(feed.getState().gone.size).toBe(0);
  });
  it("shows a guest only what this browser has not read", async () => {
    const all = setup(null);
    all.source.access.mockResolvedValue({ ...reader, userId: null } as never);
    all.pages([row("a"), row("b")]);
    all.unread.add("b");
    all.feed.show(main, { ...everything, tab: "unread" });
    all.start();
    await tick();
    expect(all.ids()).toEqual(["b"]);
  });
});

describe("the open discussion", () => {
  it("keeps replies that arrive while a poll overlaps the request, and after later polls", async () => {
    const long = () => row("a", { more: "next" });
    const { feed, source, hold } = await started("ada", [long()]);
    source.list.mockImplementation(async () => ({ items: [long()], nextCursor: null }));
    feed.select(feed.getState().rows[0]);
    const answer = hold("replies");
    void feed.loadReplies();
    await tick(10_000);
    expect(source.list).toHaveBeenCalledTimes(2);
    const page = { items: [{ id: "a-later" }], nextCursor: null, permissions: { "a-later": { canEdit: true, canDelete: true } } } as never;
    source.replies.mockResolvedValue(page);
    await answer(page);
    const shown = () => feed.getState().selected!.messages.items.map(message => message.id);
    expect(shown()).toEqual(["a-root", "a-later"]);
    await tick(10_000);
    expect(shown()).toEqual(["a-root", "a-later"]);
    expect(feed.getState().selected!.permissions.messages).toHaveProperty("a-later");
  });
  it("tells replies that did not load from a change that was not saved", async () => {
    const { feed, source } = await started("ada", [row("a", { more: "next" })]);
    feed.select(feed.getState().rows[0]);
    source.replies.mockRejectedValueOnce(refusal(503));
    await feed.loadReplies();
    expect(feed.getState().problem).toMatchObject({ from: "read" });
  });
  it.each([401, 403])("shows nothing any more when more replies are refused with %s, also after the feed was stopped", async status => {
    for (const stopped of [false, true]) for (const access of [reader, { ...reader, userId: "ben" }, null]) {
      const { feed, source, start, identityChanged, hold, holdReplies } = setup();
      source.list.mockResolvedValue({ items: [row("a", { more: "next" }), row("b")], nextCursor: null });
      feed.show(main, everything);
      const stop = start();
      await tick();
      await feed.setEnded(feed.getState().rows[1], true);
      await tick();
      feed.select(feed.getState().rows[0]);
      const refuse = holdReplies(), asked = feed.loadReplies();
      if (stopped) stop();
      source.access.mockClear();
      const answer = access ? hold("access") : undefined;
      if (!access) source.access.mockRejectedValue(new Error("No route"));
      refuse(status);
      // Nobody waits for the question that follows.
      expect(await asked).toBe(false);
      await tick();
      expect(feed.getState()).toMatchObject({ rows: [], selected: null, undo: null, access: null, denied: true, busy: false, problem: { cause: { status }, from: "read" } });
      expect(source.access).toHaveBeenCalledTimes(stopped ? 0 : 1);
      await answer?.(access!);
      expect(identityChanged.mock.calls).toEqual(access?.userId === "ben" && !stopped ? [["ben"]] : []);
      expect(feed.getState().rows).toHaveLength(access === reader && !stopped ? 2 : 0);
      stop();
    }
  });
  it("shows nothing that a poll had asked for before replies were refused", async () => {
    const { feed, source, hold } = await started("ada", [row("a", { more: "next" })]);
    feed.select(feed.getState().rows[0]);
    const poll = hold("list");
    await tick(10_000);
    source.replies.mockRejectedValueOnce(refusal(403));
    source.access.mockRejectedValueOnce(new Error("No route"));
    await feed.loadReplies();
    await poll({ items: [row("a")], nextCursor: null });
    expect(feed.getState()).toMatchObject({ rows: [], loading: false, denied: true });
  });
  it("can be reopened no more once a poll was refused", async () => {
    const { feed, source } = await started("ada", [row("a"), row("b")]);
    await feed.setEnded(feed.getState().rows[0], true);
    await tick();
    expect(feed.getState().undo).not.toBeNull();
    source.list.mockRejectedValueOnce(refusal(403));
    await tick(10_000);
    expect(feed.getState()).toMatchObject({ rows: [], undo: null, denied: true });
  });
  it("does not stop a poll that learns that access is gone when its replies are gone", async () => {
    const { feed, source, hold, holdReplies } = await started("ada", [row("a", { more: "next" }), row("b")]);
    feed.select(feed.getState().rows[0]);
    const refuse = holdReplies(), asked = feed.loadReplies(), poll = hold("access");
    await tick(10_000);
    source.access.mockRejectedValue(new Error("No route"));
    refuse(404);
    await asked;
    await poll({ ...reader, canRead: false });
    expect(feed.getState()).toMatchObject({ rows: [], access: { canRead: false } });
    expect(source.access).toHaveBeenCalledTimes(3);
  });
  it("goes alone when its replies are gone, whether it is still open or not", async () => {
    for (const left of [false, true]) {
      const { feed, source, ids, lost, holdReplies } = await started("ada", [row("a", { more: "next" }), row("b")]);
      feed.select(feed.getState().rows[0]);
      const refuse = holdReplies(), asked = feed.loadReplies();
      if (left) feed.select(feed.getState().rows[1]);
      source.list.mockClear();
      refuse(404);
      expect(await asked).toBe(false);
      expect(ids()).toEqual(["b"]);
      expect([...feed.getState().gone]).toEqual(["a"]);
      expect(feed.getState()).toMatchObject({ selected: left ? { thread: { id: "b" } } : null, denied: false, problem: null, busy: false });
      expect(lost).toHaveBeenCalledTimes(left ? 0 : 1);
      await tick();
      expect(source.list).toHaveBeenCalledTimes(1);
    }
  });
  it("leaves the wait for its replies behind when another one opens, but not when it comes back fresher", async () => {
    const { feed, source, hold } = await started("ada", [row("a", { more: "next" }), row("b", { more: "next" })]);
    const [a, b] = feed.getState().rows, late = hold("replies");
    feed.select(a);
    void feed.loadReplies();
    feed.select(row("a", { more: "next" }));
    expect(feed.getState().busy).toBe(true);
    feed.select(b);
    expect(feed.getState().busy).toBe(false);
    const own = hold("replies");
    void feed.loadReplies();
    await late({ items: [{ id: "a-later" }], nextCursor: null, permissions: {} } as never);
    expect(feed.getState()).toMatchObject({ busy: true, rows: [{ messages: { nextCursor: "next" } }, {}] });
    await own({ items: [], nextCursor: null, permissions: {} });
    expect(feed.getState().busy).toBe(false);
    source.replies.mockRejectedValueOnce(refusal(503));
    feed.select(a);
    const failed = feed.loadReplies();
    feed.select(null);
    await failed;
    expect(feed.getState()).toMatchObject({ problem: null, busy: false });
  });
  it("does not end a change when another one opens", async () => {
    const { feed, hold } = await started("ada", [row("a"), row("b")]);
    const [a, b] = feed.getState().rows, save = hold("react");
    feed.select(a);
    void feed.react(a, { id: "a-root" } as never, "🎉", true);
    feed.select(b);
    expect(feed.getState().busy).toBe(true);
    await save([]);
    expect(feed.getState().busy).toBe(false);
  });
  it("loses only the discussion that disappears while its replies are read again", async () => {
    const { feed, source, ids, lost } = await started("ada", [row("a", { more: "next" }), row("b")]);
    feed.select(feed.getState().rows[0]);
    await feed.loadReplies();
    source.replies.mockRejectedValue(refusal(404));
    await tick(10_000);
    expect(ids()).toEqual(["b"]);
    expect(feed.getState()).toMatchObject({ selected: null, denied: false, problem: null });
    expect(lost).toHaveBeenCalledTimes(1);
  });
  it("stays open outside the loaded pages and closes when it is gone", async () => {
    const { feed, source, lost } = await started("ada", [row("a")]);
    feed.select(row("linked"));
    await tick(10_000);
    expect(feed.getState().selected!.thread.id).toBe("linked");
    source.thread.mockRejectedValue(refusal(403));
    await tick(20_000);
    expect(feed.getState().selected).toBeNull();
    expect(lost).toHaveBeenCalledTimes(1);
  });
});

describe("changes", () => {
  it("discards a poll that began before the change was saved", async () => {
    const { feed, hold } = await started("ada", [row("a")]);
    const poll = hold("list"), save = hold("react");
    await tick(10_000);
    void feed.react(feed.getState().rows[0], { id: "a-root" } as never, "🎉", true);
    await poll({ items: [row("a", { status: "resolved" })], nextCursor: null });
    expect(feed.getState().rows[0].thread.resolution.status).toBe("open");
    expect(feed.getState().busy).toBe(true);
    await save([{ emoji: "🎉", count: 1, reacted: true }]);
    expect(feed.getState().busy).toBe(false);
  });
  it("saves once when the button is pressed twice, and offers an undo", async () => {
    const { feed, source } = await started("ada", [row("a")]);
    const [open] = feed.getState().rows;
    feed.select(open);
    await Promise.all([feed.setEnded(open, true), feed.setEnded(open, true)]);
    expect(source.setStatus).toHaveBeenCalledTimes(1);
    expect(feed.getState()).toMatchObject({ undo: { thread: { id: "a", resolution: { status: "resolved" } } }, selected: { thread: { resolution: { status: "resolved" } } } });
    feed.select(null);
    expect(feed.getState().undo).not.toBeNull();
    await feed.setEnded(open, false);
    expect(feed.getState().undo).toBeNull();
  });
  it("keeps the message about a failed change until the next one", async () => {
    const { feed, source } = await started("ada", [row("a")]);
    source.setStatus.mockRejectedValueOnce(refusal(409));
    expect(await feed.setEnded(feed.getState().rows[0], true)).toBeNull();
    await tick(10_000);
    expect(feed.getState()).toMatchObject({ busy: false, problem: { from: "change", cause: { status: 409 } } });
    await feed.setEnded(feed.getState().rows[0], true);
    expect(feed.getState().problem).toBeNull();
  });
});

describe("a change by somebody else", () => {
  it("is no problem when they did the same", async () => {
    const { feed, source } = await started("ada", [row("a")]);
    source.setStatus.mockRejectedValueOnce(refusal(409));
    source.thread.mockResolvedValueOnce(row("a", { status: "resolved" }));
    expect(await feed.setEnded(feed.getState().rows[0], true)).toMatchObject({ already: true, thread: { resolution: { status: "resolved" } } });
    // What they did is not this reader's to undo.
    expect(feed.getState()).toMatchObject({ problem: null, undo: null, rows: [{ thread: { resolution: { status: "resolved" } } }] });
  });
});

describe("access", () => {
  it("keeps the message about a failed change while polls bring no list", async () => {
    for (const status of [0, 503]) {
      const { feed, source, start } = setup();
      source.access.mockResolvedValue({ ...reader, canRead: false });
      feed.show(main, everything);
      const stop = start();
      await tick();
      const failed = refusal(500);
      feed.report(failed);
      if (status) source.access.mockRejectedValue(refusal(status));
      await tick(60_000);
      expect(feed.getState().problem).toEqual({ cause: failed, from: "change" });
      stop();
    }
  });
  it("lets the reader write before the list has arrived", async () => {
    const all = setup();
    all.hold("list");
    all.feed.show(main, everything);
    all.start();
    await tick();
    expect(all.feed.getState()).toMatchObject({ access: reader, drawn: false, loading: true });
  });
  it.each([401, 403, 404])("clears everything after refusal %s and recovers", async status => {
    const { feed, source, ids } = await started("ada", [row("a")]);
    feed.select(feed.getState().rows[0]);
    source.access.mockRejectedValueOnce(refusal(status));
    await tick(10_000);
    expect(feed.getState()).toMatchObject({ rows: [], selected: null, access: null, denied: true, total: 0 });
    source.access.mockClear();
    await tick(3_000);
    feed.focused();
    await tick();
    expect(source.access).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    await tick(17_000);
    expect(ids()).toEqual(["a"]);
    expect(feed.getState()).toMatchObject({ denied: false, problem: null });
  });
  it("hands over when someone else is signed in, even if the list was refused first", async () => {
    const { feed, source, identityChanged } = await started("ada", [row("a")]);
    source.list.mockRejectedValueOnce(refusal(401));
    source.access.mockResolvedValueOnce(reader).mockResolvedValue({ ...reader, userId: "ben" });
    await tick(10_000);
    expect(identityChanged).toHaveBeenCalledWith("ben");
    expect(feed.getState().rows).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
