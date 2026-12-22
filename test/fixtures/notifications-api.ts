import type { NotificationItem } from "@reslope/contracts/notifications";
import { recordedApi, type Call } from "./recorded-api";

const MINUTE = 60_000;

/** An in-memory inbox. It pages with `pageSize` and marks as the server does, never past its own clock. */
export function notificationsApi() {
  let items: NotificationItem[], pageSize: number;
  const entry = (name: string, age: number, change: object = {}): NotificationItem => ({
    id: name, createdAt: Date.now() - age, readAt: null, available: true, author: name, mentioned: false, agent: false,
    excerpt: `A reply from ${name}`, siteTitle: "Quarterly report", versionNumber: 2, shared: false, shareLabel: null,
    threadId: "thread", messageId: `message-${name}`, ...change,
  });
  function restart() {
    pageSize = 30;
    items = [
      entry("Ada", MINUTE, { mentioned: true }),
      entry("Ben", 5 * MINUTE, { agent: true, shared: true, shareLabel: "Reviewers", excerpt: "" }),
      entry("Cleo", 60 * MINUTE, { readAt: 1, shared: true, author: null }),
      { id: "gone", createdAt: Date.now() - 120 * MINUTE, readAt: 1, available: false },
    ];
  }
  function answer({ method, query, body }: Call): [number, unknown] {
    if (query.has("badge")) return [200, { hasUnread: items.some(item => !item.readAt) }];
    if (method === "POST") {
      const through = Math.min(Number(body!.through ?? Infinity), Date.now());
      items = items.map(item => !item.readAt && (body!.id ? item.id === body!.id : item.createdAt <= through) ? { ...item, readAt: Date.now() } : item);
      return [200, { ok: true }];
    }
    const rows = items.filter(item => !query.has("unread") || item.available && !item.readAt);
    const start = query.has("id") ? rows.findIndex(({ id }) => id === query.get("id")) + 1 : 0, page = rows.slice(start, start + pageSize), last = page.at(-1);
    return [200, { items: page, nextCursor: last && rows.length > start + pageSize ? { time: last.createdAt, id: last.id } : null }];
  }
  return {
    ...recordedApi(answer, restart),
    setup(change: { items?: NotificationItem[]; pageSize?: number }) {
      items = change.items ?? items;
      pageSize = change.pageSize ?? pageSize;
    },
    /** A new reply comes in now. */
    arrive(name: string) { items = [entry(name, 0), ...items]; },
    unread: () => items.filter(item => !item.readAt).map(({ id }) => id),
  };
}
