import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Data, Library, Notice, NoticesAfter } from "@/data";
import { createFeed, type Feed } from "@/screens/feed";
import { withMarks } from "@/screens/marked";

/** After this the list shows what is there, and the slower servers come into it later. */
const patience = 2_000;
/** So many pages in a row may hold nothing that can be shown. Then the person decides whether to look further. */
const emptyPages = 5;

export interface Row {
  key: string;
  library: Library;
  notice: Notice;
  /** It is the first one of today, or of all days before. */
  begins?: "today" | "earlier";
}

interface Inbox extends Feed<Row> {
  /** The accounts whose newest notices did not come when they were last asked for. */
  silent: { library: Library; reason: "offline" | "refused"; again: () => void }[];
}

interface Account { library: Library; feed: ReturnType<typeof createFeed<Notice>>; silent?: "offline" | "refused"; leave?: () => void }

/** One list from several accounts, the newest first. Each account has a list of its own, and nothing of one is asked from another. */
export function createInbox(read: Data["readNotices"]) {
  const accounts = new Map<string, Account>();
  let inbox: Inbox = { items: [], long: false, refreshing: false, stuck: false, missed: 0, round: 0, silent: [] };
  let waited = false, timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const feeds = () => [...accounts.values()].map(({ feed }) => feed);
  /** How far down an account's list is known: nothing newer than this is still to come from it. */
  const depth = ({ next, items }: Feed<Notice>) => next === undefined ? -Infinity : items.at(-1)?.createdAt ?? Infinity;
  /** The one that keeps the list from going on. */
  const shortest = () => feeds().filter(feed => feed.now().next !== undefined).sort((a, b) => depth(b.now()) - depth(a.now()))[0];

  function show() {
    const all = [...accounts.values()].map(account => ({ ...account, now: account.feed.now() })), here = all.filter(({ now }) => now.pinned);
    const waits = all.some(({ now }) => !now.pinned && !now.problem), next = shortest();
    // Below this an account could still bring something in between. One that has shown nothing yet does not hold the others back.
    const end = Math.max(-Infinity, ...here.map(({ now }) => depth(now)).filter(Number.isFinite)), today = new Date().setHours(0, 0, 0, 0);
    const items = here.flatMap(({ library, now }) => now.items.filter(({ createdAt }) => createdAt >= end).map((notice): Row => ({ key: `${library.id} ${notice.id}`, library, notice })))
      .sort((a, b) => b.notice.createdAt - a.notice.createdAt);
    const earlier = items.findIndex(({ notice }) => notice.createdAt < today);
    if (items[0]) items[0].begins = "today";
    if (items[earlier]) items[earlier].begins = "earlier";
    inbox = {
      ...inbox, items, pinned: here.length && (waited || !waits) ? [] : undefined, next: next || waits ? 1 : undefined, stuck: next?.now().stuck ?? false,
      long: here.some(({ now }) => now.long), refreshing: all.some(({ now }) => now.refreshing), problem: here.length || waits ? undefined : all[0]?.now.problem,
      silent: all.flatMap(({ library, feed, silent }) => silent ? { library, reason: silent, again: () => void feed.refresh() } : []),
    };
    for (const listener of listeners) listener();
  }

  function add(library: Library) {
    /** Where each page of this account begins. */
    const starts: (NoticesAfter | undefined)[] = [], marks = withMarks(library.id);
    const account: Account = { library, feed: createFeed(async (page, signal) => {
      for (let left = page ? emptyPages : 1; ; left--) {
        const answer = await read(library, starts[page], signal);
        if (!page && !signal.aborted) account.silent = answer.ok ? undefined : answer.reason;
        if (!answer.ok) return answer;
        if (answer.items.length || !answer.next || !page) {
          starts[page + 1] = answer.next;
          return { ok: true, pinned: [], items: answer.items, more: answer.next !== undefined };
        }
        starts[page] = answer.next;
        if (left === 1) return { ok: false, reason: "refused" };
      }
    }, ({ id }) => id, marks) };
    account.leave = marks.subscribe(account.feed.changed);
    account.feed.subscribe(show);
    accounts.set(library.id, account);
  }

  function drop(id: string) {
    const { feed, leave } = accounts.get(id)!;
    leave!();
    feed.stop();
    accounts.delete(id);
  }

  return {
    now: () => inbox,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** The accounts that can be asked now. What another one had is gone at once, also what is still on its way. */
    follow(libraries: Library[]) {
      timer ??= setTimeout(() => { waited = true; show(); }, patience);
      for (const id of accounts.keys()) if (!libraries.some(library => library.id === id)) drop(id);
      for (const library of libraries) {
        const known = accounts.get(library.id);
        if (known) known.library = library;
        else add(library);
      }
      show();
      for (const feed of feeds()) feed.update();
    },
    update: () => feeds().forEach(feed => feed.update()),
    refresh: async () => void await Promise.all(feeds().map(feed => feed.refresh())),
    more: async () => shortest()?.more(),
    moreAgain: async () => shortest()?.moreAgain(),
    scrolled: (yes: boolean) => feeds().forEach(feed => feed.scrolled(yes)),
    stop() {
      clearTimeout(timer);
      timer = undefined;
      for (const id of accounts.keys()) drop(id);
    },
  };
}

/** For as long as the page is open. */
export function useInbox(read: Data["readNotices"], libraries: Library[]) {
  const [inbox] = useState(() => createInbox(read));
  // Before the next picture, so that nobody sees the notices of an account that is signed out.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => inbox.follow(libraries), [inbox, libraries.map(({ id, name }) => `${id} ${name}`).join("\n")]);
  useLayoutEffect(() => {
    const { remove } = AppState.addEventListener("change", state => { if (state === "active") inbox.update(); });
    return () => { remove(); inbox.stop(); };
  }, [inbox]);
  const { refresh, more, moreAgain, scrolled } = inbox;
  return { ...useSyncExternalStore(inbox.subscribe, inbox.now), refresh, more, moreAgain, scrolled };
}
