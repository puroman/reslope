import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Bell, Check, Inbox } from "lucide-react";
import type { NotificationItem, NotificationPage } from "@reslope/contracts/notifications";
import { cn } from "./cn";
import { Avatar, Banner, Button, ButtonLink, Dialog, Dot, EmptyState, Segmented, Skeleton, Tooltip } from "./design";
import { smallText } from "./design/overlay";
import { relTime } from "./rel-time";
import { useUi } from "./runtime";
import "./notifications.css";

/* A placeholder takes the room of a row, so the list does not jump when it arrives. */
const rowClass = "grid min-h-30 items-start border-b border-border px-4 py-3 wrap-anywhere";
const columnsClass = "grid-cols-[auto_minmax(0,1fr)_auto] justify-items-start gap-3";
const detailClass = cn("text-muted-foreground", smallText);

/** Sent on the window whenever something was marked as read, also by the discussion view. */
const MARKED = "reslope:notifications-read";
const CHECK_EVERY_MS = 60_000;

type Filter = "all" | "unread";
type Cursor = NotificationPage["nextCursor"];

/** Asks once a minute whether anything is unread. A failed check says nothing and waits for the next one. */
function useUnread(signedIn: boolean) {
  const { json } = useUi();
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let latest = 0, asking = false;
    const ask = async () => {
      if (document.hidden) return;
      const turn = ++latest;
      asking = true;
      const answer = await json<{ hasUnread: boolean }>("/api/v1/notifications?badge=1").catch(() => null);
      if (turn !== latest) return; // asked again since, so this answer may be out of date
      asking = false;
      if (answer) setUnread(answer.hasUnread);
    };
    void ask();
    const timer = window.setInterval(() => { if (!asking) void ask(); }, CHECK_EVERY_MS);
    window.addEventListener(MARKED, ask);
    return () => {
      latest = -1;
      window.clearInterval(timer);
      window.removeEventListener(MARKED, ask);
    };
  }, [signedIn, json]);
  return unread;
}

export default function NotificationBell({ signedIn }: { signedIn: boolean }) {
  const { t, path } = useUi();
  const unread = useUnread(signedIn);
  const bell = useRef<HTMLButtonElement>(null);
  const returnFocus = () => bell.current?.getClientRects().length ? bell.current
    : bell.current?.closest(".app-account, header")?.querySelector<HTMLElement>(".account-trigger .avatar") ?? true;
  const [open, setOpen] = useState(false);
  if (!signedIn) return null;
  const all = <ButtonLink variant="ghost" href={path("/notifications")}>{t("View all notifications")} <ArrowRight size={16} aria-hidden="true" /></ButtonLink>;
  return <>
    <Tooltip label={t("Notifications")}>
      <Button ref={bell} className="notification-bell relative flex-none max-sm:in-[.site-header:has(.account-trigger_.avatar)]:hidden" variant="ghost" iconOnly aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        aria-label={t(unread ? "Notifications · unread updates" : "Notifications")}>
        <Bell size={20} aria-hidden="true" />
        {unread && <span className="notification-badge absolute top-1 right-1 flex"><Dot /></span>}
      </Button>
    </Tooltip>
    <Dialog title={t("Notifications")} size="drawer" finalFocus={returnFocus} open={open} onOpenChange={setOpen} footer={all}>{open && <NotificationList />}</Dialog>
  </>;
}

export function NotificationsPage() {
  const { t } = useUi();
  return <section className="mx-auto w-[min(47.5rem,100%)] px-4 py-8 text-foreground">
    <header><h1 className="m-0 text-lg/6.5 font-semibold">{t("Notification center")}</h1><p className="mt-2 mb-5 text-base/6 text-(--color-text-secondary) sm:text-sm/5">{t("Replies and mentions, all in one place.")}</p></header>
    <div className="notifications-inbox overflow-clip rounded-xl border border-border bg-card"><NotificationList /></div>
  </section>;
}

/** The part of the inbox that is on screen. Only the latest reading counts, so filters cannot mix. */
function useInbox() {
  const { json } = useUi();
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState<NotificationPage & { filter: Filter } | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState<{ filter: Filter; after: Cursor } | null>(null);
  const latest = useRef(0);

  const read = useCallback(async (filter: Filter, after: Cursor = null) => {
    const turn = ++latest.current;
    const query = new URLSearchParams({ ...(filter === "unread" && { unread: "1" }), ...(after && { before: String(after.time), id: after.id }) });
    setBusy(true);
    setFailed(null);
    const answer = await json<NotificationPage>(`/api/v1/notifications?${query}`).catch(() => null);
    if (turn !== latest.current) return;
    setBusy(false);
    if (answer) return setPage(old => ({ ...answer, filter, items: [...after && old ? old.items : [], ...answer.items] }));
    setPage(old => old?.filter === filter ? old : null);
    setFailed({ filter, after });
  }, [json]);
  useEffect(() => { void (async () => { await read("all"); })(); }, [read]);

  /** Without an id, marks everything up to the newest entry on screen. This device's clock may be wrong, so it has no say. */
  async function mark(id?: string) {
    const turn = latest.current, through = page?.items[0]?.createdAt ?? page?.nextCursor?.time ?? 0;
    const marked = (item: NotificationItem) => id ? item.id === id : item.createdAt <= through;
    setBusy(true);
    const done = await json("/api/v1/notifications", { method: "POST", body: id ? { id } : { through } }).then(() => true, () => false);
    if (done) {
      window.dispatchEvent(new Event(MARKED));
      setPage(old => old && { ...old, items: old.items
        .map(item => marked(item) ? { ...item, readAt: item.readAt ?? Date.now() } : item)
        .filter(item => old.filter === "all" || !item.readAt) });
    }
    if (turn !== latest.current) return;
    setBusy(false);
    if (!done) setFailed({ filter, after: null });
  }

  return {
    filter, page, busy, mark,
    choose(next: Filter) { if (next !== filter) { setFilter(next); void read(next); } },
    more: page?.nextCursor ? () => void read(filter, page.nextCursor) : undefined,
    retry: failed ? () => void read(failed.filter, failed.after) : undefined,
  };
}

export function NotificationList() {
  const { t } = useUi();
  const { filter, page, busy, mark, choose, more, retry } = useInbox();
  return <div className="flex min-h-0 flex-col">
    <div className="notification-filters flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
      <Segmented aria-label={t("Filter notifications")} value={filter} onValueChange={value => choose(value as Filter)}
        options={[{ value: "all", label: t("All") }, { value: "unread", label: t("Unread") }]} />
      <Button variant="ghost" disabled={busy || !more && !page?.items.some(item => !item.readAt)} onClick={() => void mark()}>
        <Check size={14} aria-hidden="true" /> {t("Mark all read")}
      </Button>
    </div>
    <div className="notification-list min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" aria-busy={busy}>
      {retry && <Banner tone="danger" announce="assertive" actions={<Button size="sm" onClick={retry}>{t("Retry")}</Button>}>{t("Could not load notifications.")}</Banner>}
      {!page && busy && <div role="status" aria-label={t("Loading…")}>{[0, 1, 2].map(row => <Placeholder key={row} />)}</div>}
      {page && !page.items.length && !more && <div className="notification-empty grid min-h-90 place-items-center">
        <EmptyState heading="h3" icon={<Inbox size={20} />} title={t(filter === "unread" ? "No unread notifications" : "You're all caught up")}>
          {t("Follow a discussion to receive new replies here.")}
        </EmptyState>
      </div>}
      {page?.items.map(item => <div key={item.id} className={cn("notification-row grid-cols-[minmax(0,1fr)_auto] gap-2 hover:bg-accent data-[unread=true]:bg-muted data-[unread=true]:hover:bg-accent", rowClass)} data-unread={item.available && !item.readAt}>
        {item.available ? <Entry item={item} /> : <p className="my-1 text-base/6 text-(--color-text-secondary) sm:text-sm/5">{t("This discussion is no longer available. No content is shown.")}</p>}
        <div className="notification-read min-w-20 text-end">
          {!item.readAt && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void mark(item.id)}>{t("Mark read")}</Button>}
        </div>
      </div>)}
      {more && <Button className="mx-auto my-4 flex" disabled={busy} onClick={more}>{t("Load more")}</Button>}
    </div>
  </div>;
}

function Entry({ item }: { item: Extract<NotificationItem, { available: true }> }) {
  const { t, locale, path } = useUi();
  const author = item.author || t("Participant"), place = item.shared ? item.shareLabel || t("Share discussion") : t("Main discussion");
  const query = new URLSearchParams({ message: item.messageId, notification: item.id });
  return <a className={cn("grid rounded-sm text-inherit no-underline", columnsClass)} href={path(`/notifications/${encodeURIComponent(item.id)}?${query}`)}>
    <Avatar name={author} size="md" decorative />
    <div className="notification-content">
      <strong className="text-base/6 font-medium sm:text-sm/5">{author} {item.agent && <small className={detailClass}>{t("Agent")}</small>} ·{" "}{t(item.mentioned ? "mentioned you in a comment" : "replied to a discussion you follow")}</strong>
      <p className="my-1 line-clamp-2 text-base/6 text-(--color-text-secondary) sm:text-sm/5">{item.excerpt || t("Image attachment")}</p>
      <small className={cn("block", detailClass)}>{item.siteTitle} · v{item.versionNumber} ·{" "}{place}</small>
      <time className={cn("block", detailClass)} dateTime={new Date(item.createdAt).toISOString()}>{relTime(item.createdAt, t, locale)}</time>
    </div>
    <span className="flex min-w-2 pt-2">{!item.readAt && <Dot />}</span>
  </a>;
}

function Placeholder() {
  return <div className={cn(rowClass, columnsClass)}>
    <Skeleton width="var(--control-md)" height="var(--control-md)" />
    <div className="grid w-full gap-2">{["80%", "55%", "35%"].map(width => <Skeleton key={width} width={width} />)}</div>
  </div>;
}
