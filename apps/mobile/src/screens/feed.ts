import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Page } from "@/data";

/** A list this old is brought up to date when the person comes back to the app. */
const old = 5 * 60_000;

export interface Feed<T> {
  /** Undefined until the first answer. */
  pinned?: T[];
  /** Without the pinned ones, and each one once. */
  items: T[];
  /** The page to ask for next, if there are more. */
  next?: number;
  /** The person asked for the list again and waits. */
  refreshing: boolean;
  /** Why there is no list. */
  problem?: "offline" | "refused";
  /** The next page did not come. It is only asked for again when the person says so. */
  stuck: boolean;
  /** How often the person asked for the list again and got none. */
  missed: number;
  /** Goes up when the list comes and with every "Try again". Pictures that did not come are asked for again then. */
  round: number;
}

/** Loads the list page by page, with never more than one request at a time. */
export function createFeed<T>(read: (page: number, signal: AbortSignal) => Promise<Page<T>>, idOf: (item: T) => string) {
  let feed: Feed<T> = { items: [], refreshing: false, stuck: false, missed: 0, round: 0 };
  let running: { page: number; stop: AbortController } | undefined;
  /** The end of the list came near while another request was running. */
  let wanted = false;
  let loadedAt = 0;
  let away = false;
  const listeners = new Set<() => void>();
  const set = (next: Partial<Feed<T>>) => {
    feed = { ...feed, ...next };
    for (const listener of listeners) listener();
  };
  const once = (all: T[], pinned: T[] = []) => {
    const seen = new Set(pinned.map(idOf));
    return all.filter(item => !seen.has(idOf(item)) && seen.add(idOf(item)));
  };

  /** Undefined if another request has taken its place. */
  async function ask(page: number) {
    running?.stop.abort();
    const mine = running = { page, stop: new AbortController() };
    const answer = await read(page, mine.stop.signal);
    if (mine !== running) return;
    running = undefined;
    return answer;
  }

  /** Starts again with the first page. */
  async function load(asked: boolean) {
    wanted ||= running !== undefined && running.page > 0;
    if (asked) set({ refreshing: true });
    const answer = await ask(0);
    if (!answer) return;
    if (!answer.ok) set({ refreshing: false, ...(feed.pinned ? { missed: feed.missed + Number(asked) } : { problem: answer.reason }) });
    else if (asked || !feed.pinned || !away) {
      loadedAt = Date.now();
      const { pinned, items, more } = answer;
      set({ pinned, items: once(items, pinned), next: more ? 1 : undefined, refreshing: false, problem: undefined, stuck: false, round: feed.round + 1 });
    }
    if (wanted || !feed.items.length) void more();
  }

  async function more() {
    wanted = running?.page === 0;
    if (running || feed.next === undefined || feed.stuck) return;
    const before = feed.items.length;
    // A page can hold only artifacts that are in the list already. The list then says nothing about its end again.
    for (let page: number | undefined = feed.next; page !== undefined && feed.items.length === before; page = feed.next) {
      const answer = await ask(page);
      if (!answer) return;
      if (!answer.ok) return set({ stuck: true });
      set({ items: once([...feed.items, ...answer.items], feed.pinned), next: answer.more ? page + 1 : undefined });
    }
  }

  return {
    now: () => feed,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** The person asks for the list again. */
    refresh: () => load(true),
    more,
    moreAgain() {
      set({ stuck: false, round: feed.round + 1 });
      return more();
    },
    /** Whether the person has left the top. The list then only changes if they ask for it. */
    scrolled(yes: boolean) { away = yes; },
    /** The first time, or the person came back. Says nothing if there is no answer. */
    update() {
      if (running?.page !== 0 && (!feed.pinned || (Date.now() - loadedAt >= old && !away))) void load(false);
    },
    stop() {
      running?.stop.abort();
      running = undefined;
    },
  };
}

/** A list for as long as the page is open. Use it below the library's key: another account starts with nothing. */
export function useFeed<T>(read: (page: number, signal: AbortSignal) => Promise<Page<T>>, idOf: (item: T) => string) {
  const [feed] = useState(() => createFeed(read, idOf));
  useEffect(() => {
    feed.update();
    const { remove } = AppState.addEventListener("change", state => { if (state === "active") feed.update(); });
    return () => { remove(); feed.stop(); };
  }, [feed]);
  const { refresh, more, moreAgain, scrolled } = feed;
  return { ...useSyncExternalStore(feed.subscribe, feed.now), refresh, more, moreAgain, scrolled };
}
