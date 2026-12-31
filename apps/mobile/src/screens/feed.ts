import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Page } from "@/data";

/** A list this old is brought up to date when the person comes back to the app. */
const old = 5 * 60_000;

export interface Feed<T> {
  /** Undefined until the first answer. */
  pinned?: T[];
  /** The sidebar can already show these, but a partial list cannot say which pins to forget. */
  partialPins?: boolean;
  /** Without the pinned ones, and each one once. */
  items: T[];
  /** The page to ask for next, if there are more. */
  next?: number;
  /** It came in more than one page. */
  long: boolean;
  /** The person asked for the list again and waits. */
  refreshing: boolean;
  /** The folder was deleted, so there will be none. */
  gone?: boolean;
  /** Why there is no list. */
  problem?: "offline" | "refused";
  /** The next page did not come. It is only asked for again when the person says so. */
  stuck: boolean;
  /** How often the person asked for the list again and got none. */
  missed: number;
  /** Goes up when the list comes and with every "Try again". Pictures that did not come are asked for again then. */
  round: number;
}

/** What the person changed after the server's answer. The list shows it at once. */
export interface Changes<T> {
  subscribe(listener: () => void): () => void;
  /** The list is asked for now. Call the answer when it is there: it has in it what was done before this. */
  asking(): () => void;
  apply(pinned: T[], items: T[]): { pinned: T[]; items: T[] };
}

/** Loads the list page by page, with never more than one request at a time. */
export function createFeed<T>(read: (page: number, signal: AbortSignal) => Promise<Page<T>>, idOf: (item: T) => string, changes?: Changes<T>) {
  let feed: Feed<T> = { items: [], long: false, refreshing: false, stuck: false, missed: 0, round: 0 };
  /** What the server said. */
  let said: { pinned: T[]; items: T[] } | undefined;
  let running: { page: number; stop: AbortController } | undefined, extra: AbortController | undefined;
  /** The end of the list came near while another request was running. */
  let wanted = false;
  let loadedAt = 0;
  let away = false;
  const listeners = new Set<() => void>();
  const set = (next: Partial<Feed<T>>) => {
    feed = { ...feed, ...next };
    for (const listener of listeners) listener();
  };
  /** The server's list with the changes, and each item once. */
  const show = (next: Partial<Feed<T>> = {}) => {
    if (!said) return;
    const { pinned, items } = changes?.apply(said.pinned, said.items) ?? said, seen = new Set(pinned.map(idOf));
    set({ ...next, pinned, items: items.filter(item => !seen.has(idOf(item)) && seen.add(idOf(item))) });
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
    const known = changes?.asking(), answer = await ask(0);
    if (!answer) return;
    if (!answer.ok) set({ refreshing: false, missed: feed.missed + Number(asked), ...(!feed.pinned && { problem: answer.reason }) });
    else if (asked || !feed.pinned || !away) {
      loadedAt = Date.now();
      said = answer;
      known?.();
      extra?.abort();
      show({ ...((answer.allPins || feed.partialPins) && { partialPins: !!answer.allPins }), next: answer.more ? 1 : undefined, gone: answer.gone, long: false, refreshing: false, problem: undefined, stuck: false, missed: feed.pinned ? feed.missed : 0, round: feed.round + 1 });
      if (answer.allPins) {
        const stop = extra = new AbortController();
        void answer.allPins(stop.signal).then(pinned => {
          if (stop.signal.aborted || !said || !pinned) return;
          said.pinned = pinned;
          show({ partialPins: false });
        });
      }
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
      if (said) said = answer.gone ? answer : { ...said, items: [...said.items, ...answer.items] };
      show({ next: answer.more ? page + 1 : undefined, gone: answer.gone, long: true });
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
    changed: () => show(),
    moreAgain() {
      set({ stuck: false, round: feed.round + 1 });
      return more();
    },
    /** Without a word if there is no answer. */
    reload: () => void load(false),
    /** Whether the person has left the top. The list then only changes if they ask for it. */
    scrolled(yes: boolean) { away = yes; },
    /** The first time, or the person came back. Says nothing if there is no answer. */
    update() {
      if (running?.page !== 0 && (!feed.pinned || (Date.now() - loadedAt >= old && !away))) void load(false);
    },
    stop() {
      extra?.abort();
      running?.stop.abort();
      running = undefined;
    },
  };
}

/** What brings each open list up to date. */
const open = new Set<() => void>();
/** The person has published something, so the lists behind it are old. */
export const reloadFeeds = () => { for (const load of open) load(); };

/** A list for as long as the page is open. Use it below the library's key: another account starts with nothing. */
export function useFeed<T>(read: (page: number, signal: AbortSignal) => Promise<Page<T>>, idOf: (item: T) => string, changes?: Changes<T>) {
  const [feed] = useState(() => createFeed(read, idOf, changes));
  useEffect(() => {
    feed.update();
    const { remove } = AppState.addEventListener("change", state => { if (state === "active") feed.update(); });
    const leave = changes?.subscribe(feed.changed);
    open.add(feed.reload);
    return () => { remove(); leave?.(); open.delete(feed.reload); feed.stop(); };
    // Those of the first time stay: they belong to the same page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed]);
  const { refresh, more, moreAgain, scrolled } = feed;
  return { ...useSyncExternalStore(feed.subscribe, feed.now), refresh, more, moreAgain, scrolled };
}
