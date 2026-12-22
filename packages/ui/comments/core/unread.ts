import { isRefused, statusOf, type FeedClock } from "./feed";
import { createPoll, followed } from "./poll";

/** What a reader has not read, as the server saw it at `snapshotAt`. */
export interface Unread {
  /** False before the first visit of an account: nothing is unread yet, but nothing is recorded either. */
  initialized?: boolean;
  since: number;
  snapshotAt: number;
  hasMore: boolean;
  messages: { id: string; threadId: string; createdAt: number }[];
}
/** What an account has read: single messages, or everything up to a time. */
export interface ReadMark { messageIds?: string[]; through?: number }
export interface UnreadSource {
  read(since?: number): Promise<Unread>;
  /** Records what this account has read and answers with the rest. Fails with 409 once someone else is signed in. */
  mark(read: ReadMark): Promise<Unread>;
}
/** Something that can be seen: a message, a like or a version. */
export interface Sight { id: string; createdAt: number }

/** Reading progress of someone without an account. Browsers hold it in this form. */
export interface ReadProgress { version: 1; since: number; seen: string[] }
export interface ProgressStore { load(): ReadProgress | null; save(progress: ReadProgress): void }

type Listing = Pick<UnreadState, "page" | "hasMore" | "snapshotAt">;
export interface UnreadState extends Unread {
  /** What the server listed. `messages` leaves out what is known to be read since. */
  page: Unread["messages"];
  /** What was on screen since the page opened. */
  seen: ReadonlySet<string>;
}

const MOST_SEEN = 2000;
/** The server takes this many messages at a time; marks are collected for this long. */
const BATCH = 100, COLLECT = 1000;
const start: ReadProgress = { version: 1, since: 0, seen: [] };
export const nothingUnread: UnreadState = { since: 0, snapshotAt: 0, hasMore: false, messages: [], page: [], seen: new Set() };

export function parseProgress(text: string | null): ReadProgress | null {
  let stored: Partial<ReadProgress> | null;
  try { stored = JSON.parse(text ?? "null"); } catch { return null; }
  if (stored?.version !== 1 || !Number.isFinite(stored.since) || stored.since! < 0 || !Array.isArray(stored.seen)) return null;
  return { version: 1, since: stored.since!, seen: stored.seen.filter(id => typeof id === "string").slice(-MOST_SEEN) };
}
/** Two tabs of one reader: what either of them has read is read. Only the latest fit in a browser, with those of `one` at the end. */
export function joinProgress(one: ReadProgress, other: ReadProgress | null): ReadProgress {
  if (!other) return one;
  const own = new Set(one.seen);
  return { version: 1, since: Math.max(one.since, other.since), seen: [...other.seen.filter(id => !own.has(id)), ...one.seen].slice(-MOST_SEEN) };
}

/** The time up to which nothing is unseen: just before the oldest unseen thing, or before what the server left out. */
export function seenThrough({ page, hasMore, snapshotAt }: Listing, unseen: Sight[]) {
  const listed = hasMore ? page.at(-1)!.createdAt - 1 : snapshotAt;
  return unseen.reduce((through, { createdAt }) => Math.min(through, createdAt - 1), Math.min(snapshotAt, listed));
}

/** Follows what one reader has not read in one discussion. The server knows the progress of an account; a guest's is in `store`. */
export function createUnread(source: UnreadSource, clock: FeedClock, store: ProgressStore | null) {
  const state = followed(nothingUnread);
  /** An account's `seen` holds the messages that the server confirmed. */
  let progress = start;
  /** Likes and versions by others. */
  let news: Sight[] = [];
  /** What was in a mark before. It is sent again only with a later poll. */
  const tried = new Set<string>();

  /** Progress only moves forward, also when another tab has saved more. It is saved only when it moves, so two tabs do not keep waking each other. */
  function advance(since: number, seen: string[] = []) {
    const moves = since > progress.since || seen.length > 0, latest = new Set(seen);
    progress = joinProgress({ version: 1, since: Math.max(progress.since, since), seen: [...progress.seen.filter(id => !latest.has(id)), ...seen] }, store?.load() ?? null);
    if (moves) store?.save(progress);
  }
  /** A guest's progress moves past what was seen, as the server does it for an account. */
  function advanceGuest(listing: Listing, unseen: Sight[]) {
    const through = seenThrough(listing, unseen);
    const passed = new Set(listing.page.filter(({ createdAt }) => createdAt > progress.since && createdAt <= through).map(({ id }) => id));
    if (!passed.size) return;
    progress = { ...progress, since: through, seen: progress.seen.filter(id => !passed.has(id)) };
    store?.save(progress);
  }
  function accept(answer: Unread) {
    const before = state.getState();
    if (answer.snapshotAt < before.snapshotAt) return;
    const page = answer.messages;
    advance(answer.since);
    const read = new Set(progress.seen);
    const messages = page.filter(({ id, createdAt }) => createdAt > progress.since && !read.has(id));
    if (store) advanceGuest({ ...answer, page }, messages);
    state.set({ ...answer, since: progress.since, page, messages, seen: before.seen });
  }

  /**
   * What the server has yet to record. Messages are marked one by one, so an unseen older one stays unread. Likes and
   * versions only have the account's progress, which must not pass anything unseen. When the server left messages out of
   * its answer, any message on screen may be one of them.
   */
  function due() {
    const now = state.getState(), isSeen = ({ id }: Sight) => now.seen.has(id);
    const listed = new Set(now.messages.map(({ id }) => id)), others = new Set(news.map(({ id }) => id)), confirmed = new Set(progress.seen);
    const messageIds = [...now.seen].filter(id => !confirmed.has(id) && (now.hasMore ? !others.has(id) : listed.has(id))).slice(0, BATCH);
    const through = seenThrough(now, [...now.messages, ...news].filter(item => item.createdAt > now.since && !isSeen(item)));
    const passed = news.filter(item => isSeen(item) && item.createdAt > now.since && item.createdAt <= through).map(({ id }) => id);
    return { ids: [...messageIds, ...passed], mark: { ...(messageIds.length && { messageIds }), ...(passed.length && { through }) } as ReadMark };
  }
  function collect() { if (!store && due().ids.some(id => !tried.has(id))) poll.within(COLLECT); }

  const poll = createPoll({ clock, every: { open: 15_000, closed: 60_000 },
    async ask(current) {
      if (store) {
        progress = joinProgress(progress, store.load());
        return source.read(progress.since || undefined);
      }
      const { ids, mark } = due();
      if (ids.length) {
        ids.forEach(id => tried.add(id));
        const answer = await source.mark(mark);
        advance(0, mark.messageIds);
        return answer;
      }
      const answer = await source.read();
      return answer.initialized === false && current() ? source.mark({ through: answer.snapshotAt }) : answer;
    },
    take(answer) { accept(answer); collect(); },
    failed(cause) {
      const now = state.getState();
      if (isRefused(cause)) state.set({ ...nothingUnread, seen: now.seen });
      // What was seen belongs to one account. It outlives every other failure.
      if (statusOf(cause) === 409) state.set({ ...now, seen: new Set() });
    },
  });
  return {
    ...state, poll,
    /** Which likes and versions by others the page knows. */
    tell(known: Sight[]) { news = known; },
    /** These were on screen. */
    see(ids: string[]) {
      const now = state.getState();
      const added = ids.filter(id => !now.seen.has(id));
      if (!added.length) return;
      state.set({ ...now, seen: new Set([...now.seen, ...added]) });
      if (!store) { collect(); return; }
      advance(0, added);
      accept({ ...now, messages: now.page });
    },
    async markAllRead() {
      const { snapshotAt } = state.getState();
      // Only the server knows how far it has marked an account; a guest's mark is made here.
      if (!store) { accept(await source.mark({ through: snapshotAt })); return; }
      advance(snapshotAt);
      accept({ ...state.getState(), messages: [], hasMore: false });
    },
    /** Another tab of this guest has read something. */
    progressChanged() {
      const now = state.getState();
      accept({ ...now, messages: now.page });
      poll.soon();
    },
  };
}
