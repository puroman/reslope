import type { CommentMessage, CommentPage, CommentReaction, CommentScope, CommentThread, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { listRequest, stillListed, type ListFilters, type ListRequest, type ReaderAccess } from "./view";

type MessageGrants = CommentThreadDetail["permissions"]["messages"];
export type ReplyPage = CommentPage<CommentMessage> & { permissions: MessageGrants };

/** The server, as the feed sees it. A refused request rejects with an error that carries its HTTP status. */
export interface DiscussionSource {
  access(scope: CommentScope): Promise<ReaderAccess>;
  list(request: ListRequest, cursor?: string): Promise<CommentPage<CommentThreadDetail>>;
  thread(id: string): Promise<CommentThreadDetail>;
  replies(id: string, cursor: string): Promise<ReplyPage>;
  setStatus(row: CommentThreadDetail, status: "open" | "resolved"): Promise<CommentThread>;
  remove(row: CommentThreadDetail, message: CommentMessage): Promise<unknown>;
  react(threadId: string, messageId: string, emoji: string, reacted: boolean): Promise<CommentReaction[]>;
}
export interface FeedClock {
  now(): number;
  /** Runs once after a delay; the result cancels it. */
  after(ms: number, run: () => void): () => void;
  /** Whether the reader can see the page. */
  visible(): boolean;
}
/** The page around the feed. */
export interface FeedPage {
  /** Guests keep their reading progress in the browser, so only the page knows what they have not read. */
  unreadByGuest(threadId: string): boolean;
  /** Someone else is signed in now. */
  identityChanged(userId: string | null): void;
  /** The open discussion went away. */
  selectionLost(cause: unknown): void;
}

export interface FeedState {
  access: ReaderAccess | null;
  /** The server refused this reader; the reason may pass, so the feed keeps asking. */
  denied: boolean;
  rows: CommentThreadDetail[];
  total: number;
  /** How many discussions of each status match the other filters, once the server has told. */
  counts: { open: number; resolved: number } | null;
  hasMore: boolean;
  /** The rows belong to the current filters. False while the first page for new filters is on its way. */
  drawn: boolean;
  loading: boolean;
  /** Discussions that arrived since the list was last drawn. */
  arrived: number;
  selected: CommentThreadDetail | null;
  /** The discussion the reader resolved a moment ago and may reopen. */
  undo: CommentThreadDetail | null;
  /** Discussions the server knows no more, so that a pin from an older answer goes too. */
  gone: ReadonlySet<string>;
  /** A change is on its way to the server. */
  busy: boolean;
  problem: { cause: unknown; from: "read" | "change" } | null;
}

const empty = { rows: [] as CommentThreadDetail[], total: 0, counts: null, hasMore: false, drawn: false, arrived: 0, selected: null, undo: null, gone: new Set<string>() };
const IDLE = 10_000;
const LONGEST_IDLE = 30_000;
const LONGEST_RETRY = 120_000;
const RECHECK = 60_000;
const DENIED_RETRY = 3_000;
export const retryDelay = (failures: number) => Math.min(LONGEST_RETRY, IDLE * 2 ** Math.max(0, failures));

export const statusOf = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "status" in cause ? Number(cause.status) : 0;
export const isGone = (cause: unknown) => [403, 404].includes(statusOf(cause));
export const isRefused = (cause: unknown) => statusOf(cause) === 401 || isGone(cause);
/** Ends a read whose answer no longer counts. */
const superseded = new Error("Superseded read");

function withReplies(row: CommentThreadDetail, page: ReplyPage): CommentThreadDetail {
  const items = new Map([...row.messages.items, ...page.items].map(message => [message.id, message]));
  return { ...row, messages: { ...row.messages, items: [...items.values()], nextCursor: page.nextCursor },
    permissions: { ...row.permissions, messages: { ...row.permissions.messages, ...page.permissions } } };
}

/** A discussion with all replies up to this one. The server sends the later ones in pages. */
export async function threadWith(source: Pick<DiscussionSource, "thread" | "replies">, id: string, messageId: string): Promise<CommentThreadDetail> {
  let row = await source.thread(id);
  while (row.messages.nextCursor && !row.messages.items.some(message => message.id === messageId)) {
    row = withReplies(row, await source.replies(id, row.messages.nextCursor));
  }
  return row;
}

/**
 * Keeps one reader's list of discussions and the open one up to date.
 *
 * Two kinds of read exist. An asked read (opening, filters, Refresh, Load more) draws the list anew. A quiet read
 * (polling, after a change) updates the rows in place and only counts new ones, so the list never moves under the reader.
 * One read runs at a time: an asked read replaces a quiet one, and a quiet one waits for an asked one. Any change
 * discards a read that started before the change ended, because its answer may predate the change, and repeats it.
 */
export function createDiscussionFeed(source: DiscussionSource, clock: FeedClock, viewerId: string | null) {
  const listeners = new Set<() => void>();
  let state: FeedState = { access: null, denied: false, ...empty, loading: false, busy: false, problem: null };
  let view: { scope: CommentScope; filters: ListFilters; key: string } | null = null;
  /** Present while the feed runs. */
  let page: FeedPage | null = null;

  let turn: { asked: boolean; live: boolean } | null = null;
  /** The replies the reader asked for. Once another discussion is open, nobody waits for them. */
  let replies: { id: string; live: boolean } | null = null;
  /** No read for the current filters has ended yet. */
  let untried = true;
  let waiting: "asked" | "quiet" | null = null;
  let changes = 0;
  let stopTimer = () => {};
  let startedAt = -Infinity;
  let failures = 0;
  let retryAt = 0;
  let idle = IDLE;
  let lastAnswer = "";
  let touched = false;
  /** The discussion that was open when this reader was shut out. It opens again with their access. */
  let shutOut: string | null = null;

  /** Pages shown, pages wanted, and how many pages of replies the reader opened per discussion. */
  let shown = 1;
  let wanted = 1;
  const opened = new Map<string, number>();
  const checkedAt = new Map<string, number>();

  function update(patch: Partial<FeedState>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }
  function patchRow(id: string, change: (row: CommentThreadDetail) => CommentThreadDetail) {
    update({ rows: state.rows.map(row => row.thread.id === id ? change(row) : row),
      selected: state.selected?.thread.id === id ? change(state.selected) : state.selected });
  }

  function schedule(ms: number) {
    stopTimer();
    stopTimer = page && clock.visible() ? clock.after(Math.max(0, ms), () => void read(false)) : () => {};
  }
  /** Until the rights of the reader are known there is not even a button, so the first failure is followed by a look soon after. */
  const scheduleNext = () => schedule(state.access === null && failures === 1 && !state.denied ? DENIED_RETRY : Math.max(idle, retryAt - clock.now()));

  /** Forgets the read under way and remembers to repeat it. */
  function discardRead() {
    if (!turn) return;
    waiting = turn.asked || waiting === "asked" ? "asked" : "quiet";
    turn.live = false;
    turn = null;
  }

  /** Nobody waits any more for the replies that the reader asked for. */
  function leaveReplies() {
    if (!replies) return {};
    replies.live = false;
    replies = null;
    return { busy: false };
  }

  /** The server refused this reader, so nothing of what they saw stays. */
  function deny(cause: unknown) {
    shutOut ??= state.selected?.thread.id ?? null;
    update({ access: null, denied: true, loading: false, ...empty, ...leaveReplies(), problem: { cause, from: "read" } });
  }

  /** The server knows this discussion no more. */
  function lose(id: string, cause: unknown) {
    const isOpen = state.selected?.thread.id === id;
    opened.delete(id);
    checkedAt.delete(id);
    update({ rows: state.rows.filter(row => row.thread.id !== id), gone: new Set(state.gone).add(id), ...(isOpen && { selected: null }) });
    if (isOpen) page?.selectionLost(cause);
  }

  /** What is left to say after a good read: a failed change stays until the reader acts. */
  const remaining = (awaited: boolean) => awaited || state.problem?.from === "read" ? null : state.problem;

  async function read(asked: boolean): Promise<void> {
    if (!view || !page) return;
    if (!asked && (turn || changes)) { waiting ??= "quiet"; return; }
    // Only a read the reader waits for shows that it is loading and that it failed.
    const awaited = asked || waiting === "asked" || untried;
    // Rows for these filters were never drawn, so there is nothing to keep in place.
    const drawAnew = awaited || !state.drawn;
    if (turn) turn.live = false;
    const own = turn = { asked: awaited, live: true };
    waiting = null;
    stopTimer();
    startedAt = clock.now();
    if (awaited) update({ loading: true });
    const need = async <T>(answer: Promise<T>): Promise<T> => {
      try { return await answer; }
      finally { if (!own.live) throw superseded; }
    };
    let admitted = false;
    try {
      const access = await need(source.access(view.scope));
      if (access.userId !== viewerId) { const around = page; stop(); around?.identityChanged(access.userId); return; }
      admitted = true;
      if (!access.canRead) shutOut ??= state.selected?.thread.id ?? null;
      // It may have changed meanwhile, so the server is asked for it before anything shows again.
      const wanted = shutOut, back = access.canRead && wanted !== null
        ? await need(source.thread(wanted)).catch(cause => { if (cause === superseded || !isGone(cause)) throw cause; page?.selectionLost(cause); return null; }) : null;
      update({ access, denied: false, ...(back && shutOut === wanted && { selected: back }) });
      if (access.canRead) shutOut = null;
      else {
        update({ ...empty, problem: remaining(awaited) });
        untried = false;
      }
      if (access.canRead && (clock.visible() || asked)) {
        await readList(view, access, { awaited, drawAnew }, need);
        untried = false;
      }
      failures = retryAt = 0;
    } catch (cause) {
      if (own.live) { untried = false; await readFailed(cause, awaited, admitted, own); }
    }
    if (turn !== own) return;
    turn = null;
    update({ loading: false });
    if (waiting) void read(waiting === "asked"); else scheduleNext();
  }

  async function readList(
    { scope, filters, key }: NonNullable<typeof view>, access: ReaderAccess,
    { awaited, drawAnew }: { awaited: boolean; drawAnew: boolean }, need: <T>(answer: Promise<T>) => Promise<T>,
  ) {
    const request = listRequest(scope, filters, access);
    const pages = drawAnew ? wanted : shown;
    const found = new Map<string, CommentThreadDetail>();
    let cursor: string | null = null, { total, counts } = state;
    for (let number = 0; number < pages; number++) {
      const answer: CommentPage<CommentThreadDetail> = await need(source.list(request, cursor ?? undefined));
      if (number === 0 && answer.total !== undefined) total = answer.total;
      if (number === 0 && answer.counts) counts = answer.counts;
      for (const row of answer.items) {
        if (filters.tab !== "unread" || access.userId || page?.unreadByGuest(row.thread.id)) found.set(row.thread.id, row);
      }
      cursor = answer.nextCursor;
      if (!cursor) break;
    }

    const kept = new Map<string, CommentThreadDetail>();
    const asIs = new Set<string>(), gone = new Set<string>();
    let openRow: CommentThreadDetail | undefined;
    if (!drawAnew && !filters.search) for (const old of state.rows) {
      const { id } = old.thread;
      if (found.has(id)) { checkedAt.delete(id); continue; }
      const isOpen = state.selected?.thread.id === id;
      if (!isOpen && clock.now() - (checkedAt.get(id) ?? -Infinity) < RECHECK) { kept.set(id, old); asIs.add(id); continue; }
      try {
        const row = await need(source.thread(id));
        checkedAt.set(id, clock.now());
        if (stillListed(row, scope, filters, request.everyDiscussion)) kept.set(id, row);
        else if (isOpen) openRow = row;
      } catch (cause) {
        if (cause === superseded) throw cause;
        if (isGone(cause)) gone.add(id); else { kept.set(id, old); asIs.add(id); }
      }
    }

    const openId = state.selected?.thread.id;
    let lost: unknown;
    if (openId && !openRow && !found.has(openId) && !kept.has(openId)) {
      try { openRow = await need(source.thread(openId)); }
      catch (cause) { if (cause === superseded) throw cause; if (isGone(cause)) { lost = cause; gone.add(openId); } }
    }

    // A discussion the reader opened further keeps its replies; one that vanished meanwhile leaves alone.
    async function complete(rows: Map<string, CommentThreadDetail>) {
      for (const [id, row] of rows) {
        if (asIs.has(id)) continue;
        let full = row;
        try {
          for (let number = 1; number < (opened.get(id) ?? 1) && full.messages.nextCursor; number++) {
            full = withReplies(full, await need(source.replies(id, full.messages.nextCursor)));
          }
          rows.set(id, full);
        } catch (cause) {
          if (!isGone(cause)) throw cause;
          rows.delete(id);
          gone.add(id);
          if (id === state.selected?.thread.id) lost = cause;
        }
      }
    }
    await complete(found);
    await complete(kept);
    const separate = new Map(openRow && [[openRow.thread.id, openRow]]);
    await complete(separate);

    const fresh = new Map([...kept, ...found]);
    const before = new Set(state.rows.map(row => row.thread.id));
    const open = state.selected && (fresh.get(state.selected.thread.id) ?? separate.get(state.selected.thread.id) ?? state.selected);
    const closed = lost !== undefined && open?.thread.id === openId;
    shown = wanted = pages;
    update({ total, counts, hasMore: cursor !== null, drawn: true,
      rows: drawAnew ? [...found.values()] : state.rows.flatMap(row => fresh.get(row.thread.id) ?? []),
      arrived: drawAnew ? 0 : [...found.keys()].filter(id => !before.has(id)).length,
      selected: closed ? null : open, gone: new Set([...state.gone, ...gone].filter(id => !fresh.has(id))),
      problem: remaining(awaited) });
    if (closed) page?.selectionLost(lost);

    const answer = JSON.stringify([key, access, [...found.values()], [...kept.values()], cursor]);
    idle = drawAnew || touched || answer !== lastAnswer ? IDLE : Math.min(LONGEST_IDLE, idle + IDLE);
    lastAnswer = answer;
    touched = false;
  }

  async function readFailed(cause: unknown, awaited: boolean, admitted: boolean, own: { live: boolean }) {
    retryAt = clock.now() + retryDelay(++failures);
    const refused = isRefused(cause);
    if (refused && admitted && view) {
      // The session may have ended between two requests of the same read.
      const access = await source.access(view.scope).catch(() => null);
      if (!own.live) return;
      if (access && access.userId !== viewerId) { const around = page; stop(); around?.identityChanged(access.userId); return; }
    }
    if (refused) deny(cause);
    else if (awaited) update({ problem: { cause, from: "read" } });
  }

  function beginChange() {
    changes++;
    touched = true;
    idle = IDLE;
    discardRead();
    stopTimer();
  }
  function endChange() {
    changes = Math.max(0, changes - 1);
    discardRead();
    if (changes) return;
    waiting ??= "quiet";
    schedule(0);
  }

  /** Runs one request of the reader at a time and answers whether it succeeded; a second one while it runs is ignored. */
  async function occupy(work: () => Promise<void>): Promise<boolean> {
    if (state.busy) return false;
    update({ busy: true });
    try { await work(); return true; }
    catch (cause) { report(cause); return false; }
    finally { update({ busy: false }); }
  }
  function report(cause: unknown) { update({ problem: { cause, from: "change" } }); }
  const change = (work: () => Promise<void>) => occupy(async () => {
    update({ problem: null });
    beginChange();
    try { await work(); }
    finally { endChange(); }
  });

  function stop() {
    page = null;
    stopTimer();
    if (turn) turn.live = false;
    turn = null;
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /** Shows the discussions of a scope through these filters. Setting the same ones again changes nothing. */
    show(scope: CommentScope, filters: ListFilters) {
      const key = JSON.stringify([scope, filters]);
      if (view?.key === key) return;
      view = { scope, filters, key };
      shown = wanted = 1;
      opened.clear();
      checkedAt.clear();
      untried = true;
      update({ drawn: false, arrived: 0 });
      if (turn) turn.live = false;
      turn = null;
      if (page) schedule(0);
    },
    start(around: FeedPage) {
      page = around;
      // Whether the reader may comment is worth knowing even in a background tab.
      if (view && !clock.visible()) void read(false); else schedule(0);
      return stop;
    },
    /** The tab became visible or hidden. */
    visibilityChanged() {
      if (!clock.visible()) stopTimer();
      else if (!turn) schedule(Math.max(retryAt - clock.now(), startedAt + 1000 - clock.now()));
    },
    /** The window has focus again, perhaps after signing in elsewhere. */
    focused() {
      const pause = clock.now() - startedAt;
      if (turn || changes) return;
      if (state.access === null && failures && !isGone(state.problem?.cause) && pause >= DENIED_RETRY) schedule(0);
      else if (pause >= IDLE) schedule(retryAt - clock.now());
    },
    beginChange, endChange, occupy,
    /** Shows a failed request of the reader until the next one, or until the list is drawn anew. */
    report,

    refresh: () => read(true),
    loadMore() {
      if (!state.hasMore || !state.drawn) return Promise.resolve();
      wanted = shown + 1;
      return read(true);
    },
    /** Opens a discussion, or none. That ends the wait for replies of another one, but never a change under way. */
    select(row: CommentThreadDetail | null) {
      shutOut = null;
      update({ selected: row, ...(replies?.id !== row?.thread.id && leaveReplies()) });
    },
    clearProblem() { if (state.problem) update({ problem: null }); },

    async loadReplies(): Promise<boolean> {
      const row = state.selected, cursor = row?.messages.nextCursor;
      if (state.busy || !row || !cursor) return false;
      const { id } = row.thread, own = replies = { id, live: true };
      update({ busy: true });
      try {
        const more = await source.replies(id, cursor);
        if (!own.live) return false;
        opened.set(id, (opened.get(id) ?? 1) + 1);
        patchRow(id, current => withReplies(current, more));
        if (turn) { discardRead(); schedule(0); }
        return true;
      } catch (cause) {
        // A refusal counts also after the reader has left the discussion, or the feed was stopped.
        if (isRefused(cause)) {
          // A read under way may still learn that access is gone. After a refusal it could only bring back what it saw before.
          if (statusOf(cause) === 404) lose(id, cause); else { discardRead(); deny(cause); }
          void read(false);
        } else if (own.live) update({ problem: { cause, from: "read" } });
        return false;
      } finally {
        if (own.live) update(leaveReplies());
      }
    },
    react: (row: CommentThreadDetail, message: CommentMessage, emoji: string, reacted: boolean) => change(async () => {
      const reactions = await source.react(row.thread.id, message.id, emoji, reacted);
      patchRow(row.thread.id, current => ({ ...current, messages: { ...current.messages,
        items: current.messages.items.map(item => item.id === message.id ? { ...item, reactions } : item) } }));
    }),
    /** Resolves or reopens a discussion. Answers null after a failure; `already`: someone else had done the same before. */
    async setEnded(row: CommentThreadDetail, ended: boolean): Promise<{ thread: CommentThread; already: boolean } | null> {
      const { id } = row.thread, status = ended ? "resolved" : "open";
      let done: { thread: CommentThread; already: boolean } | null = null;
      const succeeded = await change(async () => {
        try { done = { thread: await source.setStatus(row, status), already: false }; }
        catch (cause) {
          if (statusOf(cause) !== 409) throw cause;
          // The next try starts from what the reader sees now.
          const { thread } = await source.thread(id);
          patchRow(id, current => ({ ...current, thread }));
          if (thread.resolution.status !== status) throw cause;
          done = { thread, already: true };
        }
        const { thread, already } = done;
        patchRow(id, current => ({ ...current, thread }));
        update({ undo: ended && !already ? { ...row, thread } : null });
        waiting = "asked";
      });
      return succeeded ? done : null;
    },
    remove: (row: CommentThreadDetail, message: CommentMessage) => change(async () => {
      await source.remove(row, message);
      waiting = "asked";
    }),
  };
}
export type DiscussionFeed = ReturnType<typeof createDiscussionFeed>;
