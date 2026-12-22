import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { activityLines, createVersions, newsmakers, timeline, type VersionStamp } from "@reslope/ui/comments/core/activity";
import { createLikes, type Likes } from "@reslope/ui/comments/core/likes";
import { createUnread, joinProgress, parseProgress, type ReadMark, type ReadProgress, type Unread } from "@reslope/ui/comments/core/unread";

let hidden = false;
const clock = { now: () => Date.now(), visible: () => !hidden,
  after(ms: number, run: () => void) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } };
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });
/** An answer that a test gives later. */
function later<T>() {
  let give!: (value: T) => Promise<unknown>;
  const promise = new Promise<T>(resolve => { give = value => { resolve(value); return tick(); }; });
  return { promise, give };
}
beforeEach(() => { hidden = false; vi.useFakeTimers({ now: 1000 }); });
afterEach(() => { vi.useRealTimers(); });

const message = (id: string, createdAt: number) => ({ id, threadId: "thread-" + id, createdAt });
const answer = (snapshotAt: number, since: number, ...messages: Unread["messages"]): Unread => ({ initialized: true, since, snapshotAt, hasMore: false, messages });
function reader({ guest = null as ReadProgress | null | "new" } = {}) {
  let saved = guest === "new" ? null : guest;
  const source = { read: vi.fn(async (_since?: number) => answer(1000, 500)), mark: vi.fn(async ({ through = 1000 }: ReadMark) => answer(through, through)) };
  const unread = createUnread(source, clock, guest && { load: () => saved, save: progress => { saved = progress; } });
  return { source, unread, stop: unread.poll.start(), saved: () => saved, save: (progress: ReadProgress) => { saved = progress; }, otherTab(progress: ReadProgress) { saved = progress; unread.progressChanged(); },
    ids: () => unread.getState().messages.map(({ id }) => id) };
}

describe("asking again", () => {
  it("asks every minute, and every 15 seconds while the reader looks", async () => {
    const { source, unread, stop } = reader();
    await tick();
    expect(source.read).toHaveBeenCalledTimes(1);
    await tick(59_999);
    expect(source.read).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(source.read).toHaveBeenCalledTimes(2);
    unread.poll.watched(true);
    await tick();
    expect(source.read).toHaveBeenCalledTimes(3);
    await tick(15_000);
    expect(source.read).toHaveBeenCalledTimes(4);
    stop();
    await tick(600_000);
    expect(source.read).toHaveBeenCalledTimes(4);
  });

  it("waits longer after each failure, whoever asks", async () => {
    const { source, unread } = reader();
    source.read.mockRejectedValue(refusal(503));
    await tick();
    unread.poll.watched(true);
    unread.poll.focused();
    await tick(19_999);
    expect(source.read).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(source.read).toHaveBeenCalledTimes(2);
    await tick(39_999);
    expect(source.read).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(source.read).toHaveBeenCalledTimes(3);
  });

  it("rests in a hidden tab and asks once on return", async () => {
    const { source, unread } = reader();
    await tick();
    hidden = true;
    unread.poll.visibilityChanged();
    await tick(600_000);
    expect(source.read).toHaveBeenCalledTimes(1);
    hidden = false;
    unread.poll.visibilityChanged();
    unread.poll.focused();
    await tick();
    expect(source.read).toHaveBeenCalledTimes(2);
    unread.poll.focused();
    await tick();
    expect(source.read).toHaveBeenCalledTimes(2);
  });

  it("ignores an answer that may predate a change", async () => {
    const { source, unread, ids } = reader();
    const old = later<Unread>();
    source.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(answer(1200, 500, message("new", 900)));
    await tick();
    unread.poll.discard();
    unread.poll.soon();
    await tick();
    expect(ids()).toEqual(["new"]);
    await old.give(answer(5000, 500));
    expect(ids()).toEqual(["new"]);
  });
});

describe("unread messages of an account", () => {
  it("records the first visit", async () => {
    const { source, unread } = reader();
    source.read.mockResolvedValueOnce({ ...answer(1000, 1000), initialized: false });
    await tick();
    expect(source.mark).toHaveBeenCalledWith({ through: 1000 });
    expect(unread.getState().snapshotAt).toBe(1000);
  });

  it("sends nothing for a first visit that ended before its answer arrived", async () => {
    const { source, stop } = reader();
    const first = later<Unread>();
    source.read.mockReturnValueOnce(first.promise);
    await tick();
    stop();
    await first.give({ ...answer(1000, 1000), initialized: false });
    expect(source.mark).not.toHaveBeenCalled();
  });

  it("marks everything seen so far as read, and an older answer cannot bring it back", async () => {
    const { source, unread, ids } = reader();
    source.read.mockResolvedValue(answer(1000, 500, message("a", 600)));
    await tick();
    expect(ids()).toEqual(["a"]);
    await unread.markAllRead();
    expect(source.mark).toHaveBeenCalledWith({ through: 1000 });
    expect(ids()).toEqual([]);
    await tick(60_000);
    expect(ids()).toEqual([]);
  });

  it("keeps a message unread that a server with a slower clock has not confirmed", async () => {
    const { source, unread, ids } = reader();
    source.read.mockResolvedValue(answer(300, 100, message("a", 250)));
    source.mark.mockResolvedValueOnce(answer(249, 249));
    await tick();
    await unread.markAllRead();
    source.read.mockResolvedValue(answer(400, 249, message("a", 250)));
    await tick(60_000);
    expect(ids()).toEqual(["a"]);
    await unread.markAllRead();
    expect(source.mark.mock.calls).toEqual([[{ through: 300 }], [{ through: 400 }]]);
    expect(ids()).toEqual([]);
  });

  it("forgets what a reader may no longer see, but not after a passing failure", async () => {
    const { source, ids } = reader();
    source.read.mockResolvedValueOnce(answer(1000, 500, message("a", 600))).mockRejectedValueOnce(refusal(503)).mockRejectedValueOnce(refusal(403));
    await tick();
    await tick(60_000);
    expect(ids()).toEqual(["a"]);
    await tick(20_000);
    expect(ids()).toEqual([]);
  });
});

describe("seen by an account", () => {
  /** The server's rules: receipts for messages, one time for everything else, and since moves up to the oldest unread message. */
  function account(...messages: Unread["messages"]) {
    const { source, unread, stop, ids } = reader(), receipts = new Set<string>();
    let since = 100, slow = 0;
    const page = () => {
      const open = messages.filter(({ id, createdAt }) => createdAt > since && !receipts.has(id));
      return { ...answer(Date.now() - slow, since, ...open.slice(0, 1000)), hasMore: open.length > 1000 };
    };
    source.read.mockImplementation(async () => page());
    source.mark.mockImplementation(async ({ messageIds = [], through = 0 }) => {
      since = Math.max(since, Math.min(through, Date.now() - slow));
      messageIds.forEach(id => receipts.add(id));
      since = Math.max(since, page().messages.length ? page().messages[0].createdAt - 1 : Date.now() - slow);
      return page();
    });
    return { source, unread, stop, ids, marks: () => source.mark.mock.calls.map(([mark]) => mark), arrive: (...more: Unread["messages"]) => { messages.push(...more); },
      slowDown(ms: number) { slow = ms; } };
  }
  const many = (count: number) => Array.from({ length: count }, (_, n) => message("m" + n, 200 + n / 10));

  it("marks nothing until something was on screen", async () => {
    const { unread, marks } = account(message("a", 200));
    unread.poll.watched(true);
    await tick(120_000);
    expect(marks()).toEqual([]);
  });

  it("collects marks for a second, and leaves an unseen older message unread", async () => {
    const { unread, marks, ids } = account(message("old", 200), message("b", 300), message("c", 400));
    await tick();
    unread.see(["c"]);
    await tick(600);
    unread.see(["b", "c", "already read"]);
    await tick(399);
    expect(marks()).toEqual([]);
    await tick(1);
    expect(marks()).toEqual([{ messageIds: ["c", "b"] }]);
    expect(ids()).toEqual(["old"]);
    await tick(120_000);
    expect(marks()).toHaveLength(1);
  });

  it("sends at most a hundred at a time and each message once", async () => {
    const { unread, marks, ids } = account(...many(250));
    await tick();
    unread.see(many(250).map(({ id }) => id));
    await tick(3000);
    expect(marks().map(({ messageIds }) => messageIds!.length)).toEqual([100, 100, 50]);
    expect(new Set(marks().flatMap(({ messageIds }) => messageIds)).size).toBe(250);
    expect(ids()).toEqual([]);
  });

  it("tries a failed batch again with the next poll", async () => {
    const { source, unread, marks, ids } = account(message("a", 200));
    await tick();
    source.mark.mockRejectedValueOnce(refusal(503));
    unread.see(["a"]);
    await tick(1000);
    unread.see(["a"]);
    await tick(19_999);
    expect(marks()).toHaveLength(1);
    expect(ids()).toEqual(["a"]);
    await tick(1);
    expect(marks()).toHaveLength(2);
    expect(ids()).toEqual([]);
  });

  it("does not repeat a mark whose answer was ignored", async () => {
    const { source, unread, marks } = account(message("a", 200), message("b", 300));
    const late = later<Unread>();
    await tick();
    source.mark.mockReturnValueOnce(late.promise);
    unread.see(["b"]);
    await tick(1000);
    unread.poll.discard();
    await late.give(answer(2000, 199, message("a", 200)));
    unread.poll.soon();
    await tick(120_000);
    expect(marks()).toHaveLength(1);
  });

  it("marks a message that was on screen before the server listed it", async () => {
    const { unread, marks, arrive } = account(message("a", 200));
    await tick();
    arrive(message("b", 300));
    unread.see(["b"]);
    await tick(60_000);
    expect(marks()).toEqual([]);
    await tick(1000);
    expect(marks()).toEqual([{ messageIds: ["b"] }]);
  });

  it("marks what was seen while a question was on its way", async () => {
    const { source, unread, marks } = account(message("a", 200));
    await tick();
    const slow = later<Unread>();
    source.read.mockReturnValueOnce(slow.promise);
    await tick(60_000);
    unread.see(["a"]);
    await slow.give(answer(Date.now(), 100, message("a", 200)));
    await tick(1000);
    expect(marks()).toEqual([{ messageIds: ["a"] }]);
  });

  it("sends nothing after the discussion was left or while the tab is hidden", async () => {
    const { unread, marks, stop } = account(message("a", 200), message("b", 300));
    await tick();
    hidden = true;
    unread.poll.visibilityChanged();
    unread.see(["a"]);
    await tick(60_000);
    expect(marks()).toEqual([]);
    hidden = false;
    unread.poll.visibilityChanged();
    await tick();
    expect(marks()).toHaveLength(1);
    unread.see(["b"]);
    stop();
    await tick(60_000);
    expect(marks()).toHaveLength(1);
  });

  it.each([503, 401, 404])("keeps what was seen when a mark fails with %i, and sends it with a later check", async status => {
    const { source, unread, marks, ids } = account(message("a", 200));
    await tick();
    source.mark.mockRejectedValueOnce(refusal(status));
    unread.see(["a"]);
    await tick(1000);
    await tick(120_000);
    expect(marks()).toEqual([{ messageIds: ["a"] }, { messageIds: ["a"] }]);
    expect(ids()).toEqual([]);
  });

  it("forgets what was seen once the server says that someone else is signed in", async () => {
    const { source, unread, marks, ids } = account(message("a", 200));
    await tick();
    source.mark.mockRejectedValueOnce(refusal(409));
    unread.see(["a"]);
    await tick(1000);
    expect(unread.getState().seen.size).toBe(0);
    await tick(600_000);
    expect(marks()).toHaveLength(1);
    expect(ids()).toEqual(["a"]);
  });

  it("moves the progress for a like only up to the oldest thing that was not seen", async () => {
    const { unread, marks, ids } = account(message("a", 300));
    unread.tell([message("early like", 200), message("late like", 500)]);
    await tick();
    unread.see(["early like", "late like"]);
    await tick(1000);
    expect(marks()).toEqual([{ through: 299 }]);
    expect(ids()).toEqual(["a"]);
    unread.see(["a"]);
    await tick(1000);
    expect(marks()[1]).toEqual({ messageIds: ["a"], through: 2000 });
    expect(unread.getState().since).toBe(3000);
  });

  it("does not pass a version that was not seen", async () => {
    const { unread, marks } = account();
    unread.tell([message("like", 200), message("version", 300)]);
    await tick();
    unread.see(["like"]);
    await tick(1000);
    expect(marks()).toEqual([{ through: 299 }]);
  });

  it("does not pass messages that the server left out of its answer", async () => {
    const { unread, marks, ids } = account(...many(1001));
    unread.tell([message("like", 900)]);
    await tick();
    unread.see(["like", ...many(1000).map(({ id }) => id)]);
    await tick(1000);
    expect(marks()[0].through).toBeUndefined();
    await tick(10_000);
    expect(ids()).toEqual(["m1000"]);
  });

  it("marks a new message that did not fit into the server's answer, once", async () => {
    const { unread, marks } = account(...many(1000), message("newest", 900));
    unread.tell([message("like", 950)]);
    await tick();
    unread.see(["newest", "like"]);
    await tick(1000);
    expect(marks()).toEqual([{ messageIds: ["newest"] }]);
    await tick(120_000);
    expect(marks()).toHaveLength(1);
  });

  it("asks a server with a slower clock again only with the next poll", async () => {
    const { unread, marks, slowDown } = account();
    unread.tell([message("like", 900)]);
    await tick();
    slowDown(5000);
    unread.see(["like"]);
    await tick(1000);
    expect(marks()).toHaveLength(1);
    await tick(59_999);
    expect(marks()).toHaveLength(1);
    await tick(1);
    expect(marks()).toHaveLength(2);
    await tick(600_000);
    expect(marks()).toHaveLength(2);
  });
});

describe("seen by a guest", () => {
  const three = [message("a", 600), message("b", 700), message("c", 800)];

  it("remembers single messages, and moves on once nothing older is unseen", async () => {
    const { source, unread, ids, saved } = reader({ guest: { version: 1, since: 500, seen: [] } });
    source.read.mockResolvedValue(answer(1000, 500, ...three));
    await tick();
    unread.see(["b"]);
    expect([ids(), saved()]).toEqual([["a", "c"], { version: 1, since: 500, seen: ["b"] }]);
    unread.see(["a"]);
    expect([ids(), saved()]).toEqual([["c"], { version: 1, since: 799, seen: [] }]);
    expect(source.mark).not.toHaveBeenCalled();
  });

  it("keeps the message seen last when the browser holds as many as it can", async () => {
    const full = Array.from({ length: 2000 }, (_, n) => "z" + n);
    const { source, unread, ids, saved } = reader({ guest: { version: 1, since: 500, seen: full } });
    source.read.mockResolvedValue(answer(1000, 500, ...three));
    await tick();
    unread.see(["b"]);
    expect(saved()!.seen).toEqual([...full.slice(1), "b"]);
    expect(ids()).toEqual(["a", "c"]);
  });

  it("does not answer another tab's progress with its own, or two tabs would never rest", async () => {
    const { source, unread, otherTab, saved } = reader({ guest: { version: 1, since: 500, seen: [] } });
    source.read.mockResolvedValue(answer(1000, 500, ...three));
    await tick();
    unread.see(["b"]);
    const theirs: ReadProgress = { version: 1, since: 500, seen: Array.from({ length: 2000 }, (_, n) => "z" + n) };
    otherTab(theirs);
    await tick();
    expect(saved()).toBe(theirs);
  });

  it("moves past a full answer whose messages were all seen", async () => {
    const page = Array.from({ length: 1000 }, (_, n) => message("m" + n, 600 + n / 10));
    const { source, saved } = reader({ guest: { version: 1, since: 500, seen: page.map(({ id }) => id) } });
    source.read.mockResolvedValue({ ...answer(1000, 500, ...page), hasMore: true });
    await tick();
    expect(saved()!.since).toBeCloseTo(698.9);
  });
});

describe("unread messages of a guest", () => {
  it("starts at the first visit and continues from there", async () => {
    const { source, saved } = reader({ guest: "new" });
    await tick();
    expect(source.read).toHaveBeenLastCalledWith(undefined);
    expect(saved()).toEqual({ version: 1, since: 500, seen: [] });
    await tick(60_000);
    expect(source.read).toHaveBeenLastCalledWith(500);
  });

  it("keeps what this browser recorded before, message by message", async () => {
    const { source, ids } = reader({ guest: { version: 1, since: 700, seen: ["b"] } });
    source.read.mockResolvedValue(answer(1000, 700, message("a", 600), message("b", 800), message("c", 900)));
    await tick();
    expect(source.read).toHaveBeenCalledWith(700);
    expect(ids()).toEqual(["c"]);
  });

  it("marks everything as read without asking the server", async () => {
    const { source, unread, ids, saved } = reader({ guest: { version: 1, since: 700, seen: ["b"] } });
    source.read.mockResolvedValue({ ...answer(1000, 700, message("c", 900)), hasMore: true });
    await tick();
    await unread.markAllRead();
    expect(source.mark).not.toHaveBeenCalled();
    expect(saved()).toEqual({ version: 1, since: 1000, seen: ["b"] });
    expect([ids(), unread.getState().hasMore]).toEqual([[], false]);
  });

  it("never takes back what a newer tab has saved", async () => {
    const { source, unread, saved, save } = reader({ guest: { version: 1, since: 200, seen: [] } });
    source.read.mockResolvedValue(answer(300, 200, message("a", 250)));
    await tick();
    save({ version: 1, since: 600, seen: ["b"] });
    await unread.markAllRead();
    expect(saved()).toEqual({ version: 1, since: 600, seen: ["b"] });
  });

  it("follows another tab", async () => {
    const { source, otherTab, ids } = reader({ guest: "new" });
    source.read.mockResolvedValue(answer(1000, 500, message("a", 600)));
    await tick();
    otherTab({ version: 1, since: 650, seen: [] });
    expect(ids()).toEqual([]);
    await tick();
    expect(source.read).toHaveBeenLastCalledWith(650);
  });

  it("refuses stored progress of another form", () => {
    for (const text of [null, "broken", "null", "7", '{"since":5,"seen":[]}', '{"version":1,"since":-1,"seen":[]}', '{"version":1,"since":5}']) expect(parseProgress(text)).toBeNull();
    expect(parseProgress('{"version":1,"since":5,"seen":["a",7]}')).toEqual({ version: 1, since: 5, seen: ["a"] });
  });

  it("joins the progress of two tabs, its own last, and drops the oldest over the limit", () => {
    const one: ReadProgress = { version: 1, since: 100, seen: ["b"] }, other: ReadProgress = { version: 1, since: 200, seen: ["a"] };
    expect(joinProgress(one, other)).toEqual({ version: 1, since: 200, seen: ["a", "b"] });
    expect(joinProgress(other, one)).toEqual({ version: 1, since: 200, seen: ["b", "a"] });
    expect(joinProgress({ ...one, seen: Array.from({ length: 3000 }, (_, n) => String(n)) }, other).seen).toEqual(Array.from({ length: 2000 }, (_, n) => String(n + 1000)));
  });
});

describe("likes", () => {
  function setup() {
    const source = { read: vi.fn(async (): Promise<Likes> => ({ count: 1, liked: false })), save: vi.fn(async (liked: boolean): Promise<Likes> => ({ count: liked ? 2 : 1, liked })) };
    const likes = createLikes(source, clock);
    likes.poll.start();
    return { source, likes };
  }

  it("likes, and takes the like back", async () => {
    const { source, likes } = setup();
    await tick();
    expect(await likes.press()).toBe(true);
    expect(likes.getState()).toEqual({ likes: { count: 2, liked: true }, known: "yes", saving: false });
    expect(await likes.press()).toBe(false);
    expect(source.save.mock.calls).toEqual([[true], [false]]);
  });

  it("keeps a new like when an older answer arrives after it", async () => {
    const { source, likes } = setup();
    await tick();
    const old = later<Likes>();
    source.read.mockReturnValueOnce(old.promise);
    await tick(60_000);
    await likes.press();
    await old.give({ count: 1, liked: false });
    expect(likes.getState().likes).toEqual({ count: 2, liked: true });
  });

  it("sends one like at a time and reports a refused one", async () => {
    const { source, likes } = setup();
    await tick();
    source.save.mockRejectedValueOnce(refusal(503));
    const first = likes.press();
    expect(await likes.press()).toBe(false);
    await expect(first).rejects.toThrow("Refused");
    expect(source.save).toHaveBeenCalledTimes(1);
    expect(likes.getState()).toEqual({ likes: { count: 1, liked: false }, known: "yes", saving: false });
  });

  it("sends no like once access is gone, only the question", async () => {
    const { source, likes } = setup();
    await tick();
    source.read.mockRejectedValueOnce(refusal(404));
    await tick(60_000);
    expect(likes.getState().known).toBe("failed");
    await likes.press();
    expect(source.save).not.toHaveBeenCalled();
    expect(source.read).toHaveBeenCalledTimes(3);
  });

  it("asks again on a press only when nothing is known", async () => {
    const { source, likes } = setup();
    source.read.mockRejectedValueOnce(refusal(503));
    await tick();
    expect(likes.getState().known).toBe("failed");
    expect(await likes.press()).toBe(false);
    expect(likes.getState()).toMatchObject({ likes: { count: 1 }, known: "yes" });
    source.read.mockRejectedValue(refusal(503));
    await tick(120_000);
    expect(likes.getState().known).toBe("yes");
    expect(source.save).not.toHaveBeenCalled();
  });
});

describe("the timeline", () => {
  const ben = { id: "ben", name: "Ben" }, cleo = { id: "cleo", name: "Cleo" };
  const row = (id: string, updatedAt: number) => ({ thread: { id, updatedAt }, messages: { items: [{ authorUserId: "ben", authorDisplayName: "Ben" }] } }) as CommentThreadDetail;
  const like = (id: string, createdAt: number, own = false) => ({ ...cleo, id, createdAt, own });
  const version = (number: number, createdAt: number, own = false): VersionStamp => ({ id: "v" + number, number, createdAt, actor: { ...ben, own } });
  const all = timeline({ since: 25, unread: new Set(["t1"]), seen: new Set(), rows: [row("t1", 30), row("t2", 5)],
    likes: [like("l3", 60), like("l2", 50, true), like("l1", 20)], versions: [version(3, 40), version(2, 35, true), version(1, 10)] });

  it("puts the newest first and calls news what others did since the last visit", () => {
    expect(all.map(({ id }) => id)).toEqual(["l3", "l2", "v3", "v2", "t1", "l1", "v1", "t2"]);
    expect(all.filter(({ fresh }) => fresh).map(({ id }) => id)).toEqual(["l3", "v3", "t1"]);
    expect(timeline({ since: 0, unread: new Set(), rows: [], likes: [like("l1", 20)], versions: [], seen: new Set() })[0].fresh).toBe(false);
    expect(timeline({ since: 5, unread: new Set(), rows: [], likes: [like("l2", 30), like("l1", 20)], versions: [], seen: new Set(["l2"]) }).map(({ fresh }) => fresh)).toEqual([false, true]);
  });

  it("shares a line between neighbours", () => {
    expect(activityLines(all, "All")).toMatchObject([
      { kind: "Likes", id: "l3", others: 1 }, { kind: "Versions", newest: { number: 3 }, oldest: { number: 2 } }, { kind: "Comments", id: "t1", pin: 1 },
      { kind: "Likes", id: "l1", others: 0 }, { kind: "Versions", newest: { number: 1 }, oldest: { number: 1 }, before: undefined }, { kind: "Comments", id: "t2", pin: 2 }]);
  });

  it("gives every version a line of its own when only versions show", () => {
    expect(activityLines(all, "Versions")).toMatchObject([{ id: "v3", before: { number: 2 } }, { id: "v2", before: { number: 1 } }, { id: "v1" }]);
    expect(activityLines(all, "Likes")).toMatchObject([{ id: "l3", others: 2 }]);
  });

  it("shows two different people", () => {
    expect(newsmakers(all).map(person => person.name)).toEqual(["Cleo", "Ben"]);
    expect(newsmakers(all.filter(({ kind }) => kind === "Likes"))).toHaveLength(1);
    expect(newsmakers([])).toEqual([]);
  });

  it("keeps the versions through a passing failure", async () => {
    const read = vi.fn(async () => [version(1, 10)]), versions = createVersions(read, clock);
    versions.poll.start();
    await tick();
    read.mockRejectedValueOnce(refusal(503)).mockRejectedValueOnce(refusal(404));
    await tick(60_000);
    expect(versions.getState()).toHaveLength(1);
    await tick(20_000);
    expect(versions.getState()).toEqual([]);
  });
});
