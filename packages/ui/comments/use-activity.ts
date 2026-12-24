import { useEffect, useEffectEvent, useMemo, useSyncExternalStore, type RefObject } from "react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import type { CommentOverview, CommentScope } from "@reslope/contracts/discussions/contracts";
import { useUi } from "../runtime";
import { commentRequest } from "./comment-client";
import { createVersions, type VersionStamp } from "./core/activity";
import { createLikes, type Likes } from "./core/likes";
import { createOverview } from "./core/overview";
import type { Poll } from "./core/poll";
import { createUnread, nothingUnread, parseProgress, type ProgressStore, type Sight, type Unread } from "./core/unread";
import { browserClock } from "./use-discussion-feed";

export type ActivityVersion = ReaderVersion & VersionStamp;

/** Runs a poll while the screen is mounted and connects it to the page. `open`: the reader looks at its answers. */
function usePoll(poll: Pick<Poll, "start" | "watched" | "visibilityChanged" | "focused">, enabled: boolean, open: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const listening = new AbortController(), { signal } = listening;
    window.addEventListener("focus", poll.focused, { signal });
    document.addEventListener("visibilitychange", poll.visibilityChanged, { signal });
    const stop = poll.start();
    return () => { listening.abort(); stop(); };
  }, [poll, enabled]);
  useEffect(() => { poll.watched(open); }, [poll, open]);
}
const useFollowed = <T>({ subscribe, getState }: { subscribe: (listener: () => void) => () => void; getState: () => T }) =>
  useSyncExternalStore(subscribe, getState, getState);

/** A guest's progress in this browser. Reading works without it. */
const browserProgress = (key: string): ProgressStore => ({
  load() { try { return parseProgress(localStorage.getItem(key)); } catch { return null; } },
  save(progress) { try { localStorage.setItem(key, JSON.stringify(progress)); } catch { /* The page remembers it while it is open. */ } },
});

export function useUnread({ endpoint, scope, everyDiscussion, userId, shareToken, news, enabled, open }: {
  endpoint: string; scope: CommentScope; everyDiscussion: boolean; userId?: string | null; shareToken?: string;
  /** Likes and versions by others. */
  news: Sight[]; enabled: boolean; open: boolean;
}) {
  const { versionId, entry } = scope, shareId = entry.kind === "share" ? entry.shareId : undefined;
  const history = !shareId && !everyDiscussion;
  const place = everyDiscussion ? "aggregate" : history ? "main-history" : versionId;
  // Browsers hold progress under this name.
  const key = "reslope:comment-read:" + JSON.stringify([endpoint, place, shareId ?? "main", userId ?? "guest"]);
  const unread = useMemo(() => {
    const about = { readerId: userId, versionId, shareId, aggregate: everyDiscussion, history };
    return createUnread({
      read: since => commentRequest<Unread>(`${endpoint}/unread?${new URLSearchParams({ versionId, aggregate: String(everyDiscussion),
        ...(shareId && { shareId }), ...(history && { history: "true" }), ...(since && { since: String(since) }) })}`, shareToken),
      mark: read => commentRequest<Unread>(`${endpoint}/unread`, shareToken, { method: "POST", body: JSON.stringify({ ...about, ...read }) }),
    }, browserClock, userId ? null : browserProgress(key));
  }, [endpoint, versionId, shareId, everyDiscussion, history, shareToken, userId, key]);
  usePoll(unread.poll, enabled, open);
  useEffect(() => { unread.tell(news); }, [unread, news]);
  useEffect(() => {
    if (!enabled) return;
    const listening = new AbortController(), { signal } = listening;
    heedChanges(endpoint, unread.poll, signal);
    window.addEventListener("storage", event => { if (!userId && event.key === key && event.newValue) unread.progressChanged(); }, { signal });
    return () => listening.abort();
  }, [unread, enabled, endpoint, key, userId]);
  const known = useFollowed(unread), state = enabled ? known : nothingUnread;
  const threads = useMemo<ReadonlySet<string>>(() => new Set(state.messages.map(({ threadId }) => threadId)), [state]);
  return { ...state, threads, any: state.messages.length > 0 || state.hasMore, markAllRead: unread.markAllRead, see: unread.see };
}

/** Tells a poll when a change to the comments of this artifact starts and ends. */
function heedChanges(endpoint: string, poll: Poll, signal: AbortSignal) {
  window.addEventListener("reslope:comment-mutation", event => {
    const { endpoint: changed, phase } = (event as CustomEvent<{ endpoint: string; phase: string }>).detail;
    if (changed !== endpoint) return;
    poll.discard();
    if (phase === "end") poll.soon();
  }, { signal });
}

/** Where every open comment is, and the totals. Null until the server has told. */
export function useOverview({ endpoint, scope, everyDiscussion, shareToken, userId, enabled, open }: {
  endpoint: string; scope: CommentScope; everyDiscussion: boolean; shareToken?: string; userId?: string | null; enabled: boolean; open: boolean;
}) {
  const { versionId, entry } = scope, shareId = entry.kind === "share" ? entry.shareId : undefined;
  const overview = useMemo(() => {
    const query = new URLSearchParams({ versionId, ...(shareId ? { shareId } : everyDiscussion ? { aggregate: "true" } : { history: "true" }) });
    return createOverview(() => commentRequest<CommentOverview>(`${endpoint}/overview?${query}`, shareToken), browserClock);
    // Another account may see other discussions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, versionId, shareId, everyDiscussion, shareToken, userId]);
  usePoll(overview.poll, enabled, open);
  useEffect(() => {
    if (!enabled) return;
    const listening = new AbortController();
    heedChanges(endpoint, overview.poll, listening.signal);
    return () => listening.abort();
  }, [overview, enabled, endpoint]);
  const known = useFollowed(overview);
  return enabled ? known : null;
}

const LOOK = 400, STRIP = 80;
/** Whether half of a thing, or a strip of a long one, shows inside the box with nothing over it, such as a dialog or the reply box. */
function isInSight(thing: Element, box: DOMRect) {
  const { top, bottom, left, width, height } = thing.getBoundingClientRect(), needed = Math.min(height / 2, STRIP);
  const from = Math.max(0, box.top, top), to = Math.min(window.innerHeight, box.bottom, bottom);
  return height > 0 && to - from >= needed
    && [1, needed / 2, needed - 1].every(down => thing.contains(document.elementFromPoint(left + width / 2, from + down)));
}
/**
 * Reports what the reader sees in a scrolling box: whatever carries `data-sight` with its ids and is in sight at two
 * looks in a row. Scrolling past quickly does not count, nor does a tab in the background.
 */
export function useSights(box: RefObject<HTMLElement | null>, enabled: boolean, see: (ids: string[]) => void) {
  const report = useEffectEvent(see);
  useEffect(() => {
    if (!enabled) return;
    let before: Element[] = [];
    const timer = setInterval(() => {
      const frame = document.hidden ? null : box.current, inside = frame?.getBoundingClientRect();
      const now = frame && inside ? [...frame.querySelectorAll("[data-sight]")].filter(thing => isInSight(thing, inside)) : [];
      const ids = now.filter(thing => before.includes(thing)).flatMap(thing => thing.getAttribute("data-sight")!.split(" "));
      before = now;
      if (ids.length) report(ids);
    }, LOOK);
    return () => clearInterval(timer);
  }, [box, enabled]);
}

/** Likes and versions, for readers who are signed in on the artifact's own page. */
export function useEngagement(slug: string, enabled: boolean, open: boolean) {
  const { path } = useUi();
  const site = path(`/api/v1/artifacts/${encodeURIComponent(slug)}`);
  const likes = useMemo(() => createLikes({
    read: () => commentRequest<Likes>(site + "/likes?activity"),
    save: liked => commentRequest<Likes>(site + "/likes", undefined, { method: "PUT", body: JSON.stringify({ liked, activity: true }) }),
  }, browserClock), [site]);
  const versions = useMemo(() => createVersions(async () =>
    (await commentRequest<{ versions: ActivityVersion[] }>(site + "/versions?activity")).versions, browserClock), [site]);
  usePoll(likes.poll, enabled, open);
  usePoll(versions.poll, enabled, open);
  return { ...useFollowed(likes), versions: useFollowed(versions), press: likes.press };
}
