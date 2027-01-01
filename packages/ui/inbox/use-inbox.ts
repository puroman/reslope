import { useCallback, useEffect, useRef, useState } from "react";
import type { NotificationPage, ReadableNotification } from "@reslope/contracts/notifications";
import { useUi } from "../runtime";
import { MARKED } from "./badge";

export type Show = "all" | "unread";
interface Notice { id: string; text: string }
type Cursor = NotificationPage["nextCursor"];

/** The part of the inbox that is on screen, newest first. `unread` is the sign in the sidebar: when it comes on, there is something new. */
export function useInbox(show: Show, unread: boolean) {
  const { json } = useUi();
  const [page, setPage] = useState<{ items: ReadableNotification[]; next: Cursor } | null>(null);
  const [busy, setBusy] = useState(true), [failed, setFailed] = useState<{ text: string; again: () => void } | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const latest = useRef(0);

  const read = useCallback(async function read(after: Cursor = null) {
    const turn = ++latest.current, found: ReadableNotification[] = [], told: Notice[] = [];
    setBusy(true);
    setFailed(null);
    let next = after;
    // A discussion that this person can no longer open is left out, and a page may hold nothing else.
    do {
      const query = new URLSearchParams({ ...(show === "unread" && { unread: "1" }), ...(next && { before: String(next.time), id: next.id }) });
      const answer = await json<NotificationPage>(`/api/v1/notifications?${query}`).catch(() => null);
      if (turn !== latest.current) return;
      if (!answer) {
        setBusy(false);
        return setFailed({ text: "Could not load the inbox.", again: () => void read(after) });
      }
      for (const item of answer.items) {
        if (item.available) found.push(item);
        else if (item.notice && !item.readAt) told.push({ id: item.id, text: item.notice });
      }
      next = answer.nextCursor;
    } while (!found.length && next);
    setBusy(false);
    setNotices(old => [...old.filter(({ id }) => !told.some(notice => notice.id === id)), ...told]);
    setPage(old => {
      const there = new Set(found.map(({ id }) => id)), kept = old?.items.filter(({ id }) => !there.has(id)) ?? [];
      if (after) return { items: [...kept, ...found], next };
      // What came since goes on top. If it does not reach down to the list, the list starts again.
      return old && kept.length < old.items.length ? { items: [...found, ...kept].sort((a, b) => b.createdAt - a.createdAt), next: old.next } : { items: found, next };
    });
  }, [json, show]);
  useEffect(() => { void (async () => { await read(); })(); }, [read]);
  const before = useRef(unread);
  useEffect(() => {
    const news = unread && !before.current;
    before.current = unread;
    if (news) void (async () => { await read(); })();
  }, [read, unread]);

  /** Opening one is reading it. It keeps its place, also among the unread ones. */
  const markRead = useCallback((id: string) => {
    setNotices(old => old.filter(notice => notice.id !== id));
    setPage(old => old && { ...old, items: old.items.map(item => item.id === id ? { ...item, readAt: item.readAt ?? Date.now() } : item) });
    void json("/api/v1/notifications", { method: "POST", body: { id } }).then(() => window.dispatchEvent(new Event(MARKED)), () => {});
  }, [json]);
  /** Everything up to the newest one on screen. This device's clock may be wrong, so it has no say. */
  async function markAllRead() {
    const through = page?.items[0]?.createdAt;
    if (through === undefined) return;
    setBusy(true);
    setFailed(null);
    const done = await json("/api/v1/notifications", { method: "POST", body: { through } }).then(() => true, () => false);
    setBusy(false);
    if (!done) return setFailed({ text: "Some notifications may not be marked as read.", again: () => void markAllRead() });
    window.dispatchEvent(new Event(MARKED));
    setPage(old => {
      if (!old) return old;
      const items = old.items.map(item => item.createdAt <= through ? { ...item, readAt: item.readAt ?? Date.now() } : item);
      return show === "unread" ? { items: items.filter(item => !item.readAt), next: null } : { ...old, items };
    });
  }

  const items = page?.items ?? [];
  return {
    items, notices, busy, failed, markRead, loaded: page !== null,
    markAllRead: page && (page.next || items.some(item => !item.readAt)) ? () => void markAllRead() : undefined,
    more: page?.next ? () => void read(page.next) : undefined,
  };
}
