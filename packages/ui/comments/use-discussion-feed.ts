import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { commentRequest } from "./comment-client";
import { createDiscussionFeed, type DiscussionSource, type FeedClock, type FeedPage } from "./core/feed";
import { scopeQuery, type ListFilters } from "./core/view";

const json = (method: string, body: object): RequestInit => ({ method, body: JSON.stringify(body) });

/** The discussion API of one artifact, reached with the reader's session or share credential. */
export function discussionSource(comments: string, settings: string, shareToken?: string): DiscussionSource {
  const send = <T>(url: string, init?: RequestInit) => commentRequest<T>(url, shareToken, init);
  const thread = (id: string) => `${comments}/${encodeURIComponent(id)}`;
  return {
    access: scope => send(`${comments}/permissions?${new URLSearchParams(scopeQuery(scope))}`),
    settings: () => send(settings),
    savePolicy: mainPolicy => send(settings, json("PATCH", { mainPolicy })),
    list: ({ everyDiscussion, query }, cursor) =>
      send(`${comments}${everyDiscussion ? "/aggregate" : ""}?${new URLSearchParams({ ...query, ...(cursor && { cursor }) })}`),
    thread: id => send(thread(id)),
    replies: (id, cursor) => send(`${thread(id)}/messages?${new URLSearchParams({ cursor })}`),
    setStatus: (row, status) => send(`${thread(row.thread.id)}/status`, json("PATCH", { expectedRevision: row.thread.revision, status })),
    remove: (row, message) => send(`${thread(row.thread.id)}/messages/${message.id}`, json("DELETE", { expectedRevision: message.revision })),
    react: (id, messageId, emoji, reacted) => send(`${thread(id)}/messages/${messageId}/reactions`, json("PUT", { emoji, reacted })),
  };
}

export const browserClock: FeedClock = {
  now: () => Date.now(),
  after(ms, run) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
  visible: () => !document.hidden,
};

/** Runs the feed while the screen is mounted and connects it to the browser's clock, visibility and focus. */
export function useDiscussionFeed({ endpoint, settingsEndpoint, shareToken, viewerId, scope, filters, page }: {
  endpoint: string; settingsEndpoint: string; shareToken?: string; viewerId: string | null; scope: CommentScope; filters: ListFilters; page: FeedPage;
}) {
  const source = useMemo(() => discussionSource(endpoint, settingsEndpoint, shareToken), [endpoint, settingsEndpoint, shareToken]);
  const feed = useMemo(() => createDiscussionFeed(source, browserClock, viewerId), [source, viewerId]);

  const unreadByGuest = useEffectEvent((id: string) => page.unreadByGuest(id));
  const identityChanged = useEffectEvent((id: string | null) => page.identityChanged(id));
  const selectionLost = useEffectEvent((cause: unknown) => page.selectionLost(cause));
  useEffect(() => { feed.show(scope, filters); }, [feed, scope, filters]);
  useEffect(() => {
    const listening = new AbortController(), { signal } = listening;
    const changed = (event: Event) => {
      const { endpoint: changedEndpoint, phase } = (event as CustomEvent<{ endpoint: string; phase: string }>).detail;
      if (changedEndpoint === endpoint) { if (phase === "start") feed.beginChange(); else feed.endChange(); }
    };
    window.addEventListener("reslope:comment-mutation", changed, { signal });
    window.addEventListener("focus", feed.focused, { signal });
    document.addEventListener("visibilitychange", feed.visibilityChanged, { signal });
    const stop = feed.start({
      unreadByGuest: id => unreadByGuest(id), identityChanged: id => identityChanged(id), selectionLost: cause => selectionLost(cause),
    });
    return () => { listening.abort(); stop(); };
  }, [feed, endpoint]);
  return { feed, source, state: useSyncExternalStore(feed.subscribe, feed.getState, feed.getState) };
}
