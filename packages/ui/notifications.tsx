import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, Inbox } from "lucide-react";
import type { NotificationItem, NotificationPage } from "@reslope/contracts/notifications";
import { cn } from "./cn";
import { Avatar, Banner, Button, Dialog, Dot, EmptyState, Segmented, Tooltip, Waiting } from "./design";
import { smallText } from "./design/overlay";
import { useNextRow } from "./next-row";
import { relTime } from "./rel-time";
import { useUi } from "./runtime";

const rowClass = "min-h-30 border-b border-border px-4 py-3 wrap-anywhere";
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

/** One inbox for everything on the page that opens it. */
export function useNotifications(signedIn: boolean) {
  const unread = useUnread(signedIn);
  const [open, setOpen] = useState(false);
  const opener = useRef<Element | null>(null);
  return { signedIn, unread: signedIn && unread, open, setOpen, opener, show: () => { opener.current = document.activeElement; setOpen(true); } };
}
export type Notifications = ReturnType<typeof useNotifications>;

export default function NotificationBell({ signedIn, unread, open, setOpen, opener, show }: Notifications) {
  const { t } = useUi();
  const bell = useRef<HTMLButtonElement>(null);
  if (!signedIn) return null;
  /** A closed sidebar cannot take the keyboard back. */
  const back = () => {
    const from = opener.current;
    return from instanceof HTMLElement && from !== document.body && from.isConnected && !from.closest("[inert]") ? from : bell.current;
  };
  return <>
    <Tooltip label={t("Notifications")}>
      <Button ref={bell} className="notification-bell relative flex-none" variant="ghost" iconOnly aria-haspopup="dialog" aria-expanded={open} onClick={show}
        aria-label={t(unread ? "Notifications, some unread" : "Notifications")}>
        <Bell size={20} aria-hidden="true" />
        {unread && <span className="notification-badge absolute top-1 right-1 flex"><Dot /></span>}
      </Button>
    </Tooltip>
    <Dialog title={t("Notifications")} size="drawer" finalFocus={back} open={open} onOpenChange={setOpen}>{open && <NotificationList />}</Dialog>
  </>;
}

/** The part of the inbox that is on screen. Only the latest reading counts, so filters cannot mix. */
function useInbox() {
  const { json } = useUi();
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState<NotificationPage & { filter: Filter } | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState<{ text: string; again: () => void } | null>(null);
  const latest = useRef(0);

  const read = useCallback(async function read(filter: Filter, after: Cursor = null) {
    const turn = ++latest.current;
    const query = new URLSearchParams({ ...(filter === "unread" && { unread: "1" }), ...(after && { before: String(after.time), id: after.id }) });
    setBusy(true);
    setFailed(null);
    const answer = await json<NotificationPage>(`/api/v1/notifications?${query}`).catch(() => null);
    if (turn !== latest.current) return;
    setBusy(false);
    if (answer) return setPage(old => ({ ...answer, filter, items: [...after && old ? old.items : [], ...answer.items] }));
    setPage(old => old?.filter === filter ? old : null);
    setFailed({ text: "Could not load the notifications.", again: () => void read(filter, after) });
  }, [json]);
  useEffect(() => { void (async () => { await read("all"); })(); }, [read]);

  /** Without an id, marks everything up to the newest entry on screen. This device's clock may be wrong, so it has no say. */
  async function mark(id?: string) {
    const turn = latest.current, through = page?.items[0]?.createdAt ?? page?.nextCursor?.time ?? 0;
    const marked = (item: NotificationItem) => id ? item.id === id : item.createdAt <= through;
    setBusy(true);
    setFailed(null);
    const done = await json("/api/v1/notifications", { method: "POST", body: id ? { id } : { through } }).then(() => true, () => false);
    if (done) {
      window.dispatchEvent(new Event(MARKED));
      setPage(old => old && { ...old, items: old.items
        .map(item => marked(item) ? { ...item, readAt: item.readAt ?? Date.now() } : item)
        .filter(item => old.filter === "all" || !item.readAt) });
    }
    if (turn !== latest.current) return;
    setBusy(false);
    if (!done) setFailed({ text: "Some notifications may not be marked as read.", again: () => void mark(id) });
  }

  return {
    filter, page, busy, failed, mark,
    choose(next: Filter) { if (next !== filter) { setFilter(next); void read(next); } },
    more: page?.nextCursor ? () => void read(filter, page.nextCursor) : undefined,
  };
}

function NotificationList() {
  const { t } = useUi();
  const { filter, page, busy, mark, choose, more, failed } = useInbox();
  const remember = useNextRow(".notification-list", ".notification-row", busy);
  return <div className="flex min-h-0 flex-col">
    <div className="notification-filters flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
      <Segmented aria-label={t("Filter notifications")} value={filter} onValueChange={value => choose(value as Filter)}
        options={[{ value: "all", label: t("All") }, { value: "unread", label: t("Unread") }]} />
      <Button variant="ghost" disabled={busy || !more && !page?.items.some(item => !item.readAt)} onClick={() => void mark()}>
        <Check size={14} aria-hidden="true" /> {t("Mark all read")}
      </Button>
    </div>
    <div tabIndex={-1} className="notification-list min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" aria-busy={busy}>
      {failed && <Banner again={failed.again}>{t(failed.text)}</Banner>}
      {!page && busy && <Waiting picture className="grid gap-18 px-4 pt-3" />}
      {page && !page.items.length && !more && <div className="notification-empty grid min-h-90 place-items-center">
        <EmptyState heading="h3" icon={<Inbox size={20} />} title={t(filter === "unread" ? "No unread notifications" : "Nothing new")}>
          {t("When you follow a discussion, its replies appear here.")}
        </EmptyState>
      </div>}
      {page?.items.map(item => <div key={item.id} tabIndex={-1} className={cn("notification-row flex flex-wrap content-start items-start justify-end gap-2 hover:bg-accent data-[unread=true]:bg-muted data-[unread=true]:hover:bg-accent", rowClass)} data-unread={item.available && !item.readAt}>
        {item.available ? <Entry item={item} /> : <p className="my-1 min-w-0 flex-1 basis-44 text-base/6 text-(--color-text-secondary) sm:text-sm/5">{t("You can no longer open this discussion.")}</p>}
        <div className="notification-read min-w-20 text-end">
          {!item.readAt && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void mark(item.id)}>{t("Mark read")}</Button>}
        </div>
      </div>)}
      {more && <Button className="mx-auto my-4 flex" aria-disabled={busy || undefined} onClick={event => { if (!busy) { remember(event); more(); } }}>{t("Load more")}</Button>}
    </div>
  </div>;
}

function Entry({ item }: { item: Extract<NotificationItem, { available: true }> }) {
  const { t, locale, path } = useUi();
  const author = item.author || t("Participant"), place = item.shared ? item.shareLabel || t("Share discussion") : t("Main discussion");
  const query = new URLSearchParams({ message: item.messageId, notification: item.id });
  return <a className={cn("grid min-w-0 flex-1 basis-44 rounded-sm text-inherit no-underline", columnsClass)} href={path(`/notifications/${encodeURIComponent(item.id)}?${query}`)}>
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
