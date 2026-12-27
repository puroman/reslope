import { memo, useEffect, useState, type ReactNode } from "react";
import { Check, CircleCheck, ListFilter, MessageCircle, Search, X } from "lucide-react";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Translator } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Avatar, Button, Checkbox, Dot, EmptyState, Input, Popover, Pressable, Select } from "../design";
import { smallText } from "../design/overlay";
import { useNextRow } from "../next-row";
import { useLow, usePhone } from "../use-phone";
import { usePanelPlace } from "./activity-panel";
import { bodyText, headingText, quietText, touchRow } from "./classes";
import { CommentHighlight } from "./comment-highlight";
import type { DiscussionFeed, FeedState } from "./core/feed";
import type { Side } from "./core/panel";
import { hidesSome, type ListFilters } from "./core/view";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentQuote, commentText, repliesOf, timeAgo } from "./presentation";

/* A Pressable takes its text from what is around it, so the row of tabs sets size and weight. */
const tabClass = cn("relative -mb-px inline-flex min-h-9 items-center gap-1 border-b-2 border-transparent text-(--color-text-secondary) hover:text-foreground sm:min-h-8",
  "aria-pressed:border-foreground aria-pressed:text-foreground [&>span]:font-normal [&>span]:text-muted-foreground [&>span]:tabular-nums");
const chipClass = cn("min-h-8 rounded-full border-input px-3 text-(--color-text-secondary) tabular-nums sm:min-h-6.5 sm:px-2.5",
  "aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground dark:aria-pressed:bg-primary");
const optionClass = cn("grid gap-1 text-(--color-text-secondary)", smallText);
const checkClass = cn("flex cursor-pointer items-center gap-2 max-sm:min-h-9", bodyText);

export interface ListOptions {
  versions: { id: string; number: number }[];
  shares: { id: string; label: string | null; createdAt?: number; source?: string; mode?: string; versionIds?: string[]; active?: boolean }[];
}
export const noOptions: ListOptions = { versions: [], shares: [] };
export type ListView = "open" | "resolved" | "activity";

export const shareName = (share: ListOptions["shares"][number], t: Translator) => share.label
  || (share.source === "publish" ? t("Publication link") : t("Share link · {id}", { id: share.id.slice(-6) }));

const versionOf = ({ space, originalVersion }: CommentThreadDetail, { versions }: ListOptions) =>
  originalVersion?.number ?? versions.find(version => version.id === space.versionId)?.number;
function discussionOf({ space: { entry } }: CommentThreadDetail, { shares }: ListOptions, t: Translator) {
  const share = entry.kind === "share" && shares.find(item => item.id === entry.shareId);
  return entry.kind === "main" ? t("Main discussion") : share ? shareName(share, t) : t("Shared discussion");
}
/** Which version and discussion a thread belongs to. */
export function threadSource(detail: CommentThreadDetail, options: ListOptions, t: Translator) {
  const number = versionOf(detail, options);
  return [number === undefined ? t("Selected version") : t("Version {n}", { n: number }), discussionOf(detail, options, t)].join(" · ");
}

type Change = (change: Partial<ListFilters>) => void;

/** Everything that is needed now and then: order, place of the panel, pins and reading marks. */
export function ListMenu({ view, filters, change, everyDiscussion, pins, setPins, unread }: {
  view: ListView; filters: ListFilters; change: Change; everyDiscussion: boolean;
  pins: boolean; setPins: (shown: boolean) => void;
  unread: { any: boolean; markAllRead: () => void };
}) {
  const t = useT(), panel = usePanelPlace();
  return <Popover label={t("List options")} align="end" trigger={<Button variant="ghost" size="sm" iconOnly aria-label={t("List options")}><ListFilter /></Button>}>
    <div className="comment-workspace comment-list-menu grid w-62 gap-2">
      {view !== "activity" && <label className={optionClass}>{t("Sort order")}
        <Select value={filters.sort} onChange={event => change({ sort: event.target.value as ListFilters["sort"] })}>
          <option value="page">{t("Order on the page")}</option>
          <option value="activity">{t("Recent activity")}</option>
          {everyDiscussion && <>
            <option value="newest">{t("Newest first")}</option>
            <option value="oldest">{t("Oldest first")}</option>
          </>}
        </Select>
      </label>}
      {panel && <label className={optionClass}>{t("Panel position")}
        <Select value={panel.side ?? "float"} onChange={({ target: { value } }) => panel.moveTo(value === "float" ? null : value as Side)}>
          <option value="right">{t("Right side")}</option>
          <option value="left">{t("Left side")}</option>
          <option value="float">{t("Floating")}</option>
        </Select>
      </label>}
      <label className={checkClass} title={t("Shift + C")}><Checkbox checked={pins} onChange={event => setPins(event.target.checked)} />{t("Show pins on the page")}</label>
      {unread.any && <Button variant="ghost" size="sm" className="-mx-2 justify-start px-2" onClick={unread.markAllRead}>{t("Mark all read")}</Button>}
    </div>
  </Popover>;
}

const SEARCH_PAUSE = 250;
function SearchField({ search, change, close }: { search: string; change: Change; close: () => void }) {
  const t = useT();
  const [text, setText] = useState(search);
  const [applied, setApplied] = useState(search);
  // The filters were cleared elsewhere.
  if (search !== applied) { setApplied(search); if (search !== text.trim()) setText(search); }
  useEffect(() => {
    if (text.trim() === search) return;
    const timer = setTimeout(() => change({ search: text.trim() }), SEARCH_PAUSE);
    return () => clearTimeout(timer);
  }, [text, search, change]);
  const label = t("Search comments and replies");
  return <div className="relative mt-2">
    <Input className="comment-search pe-10 [&::-webkit-search-cancel-button]:appearance-none" type="search" autoFocus aria-label={label} placeholder={label} maxLength={200}
      value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }} />
    <Button variant="ghost" size="sm" iconOnly className="absolute top-0.5 right-0.5" aria-label={t("Close search")} onClick={close}><X /></Button>
  </div>;
}

/** The heading of the panel. The panel puts its own buttons at the end of the line. */
export function ListHeading({ view, searching, onSearch, add, menu }: {
  view: ListView; searching: boolean; onSearch: () => void;
  /** The button that starts a comment. */
  add?: ReactNode;
  menu: ReactNode;
}) {
  const t = useT();
  return <div className="comment-panel-heading flex min-h-10 flex-wrap items-center justify-between gap-x-2 pe-[calc(var(--panel-tools)-var(--space-3))]">
    <h2 className={cn("m-0", headingText)}>{t("Comments")}</h2>
    {/* The buttons go before the tabs below, whose touch area reaches up here. */}
    <div className={cn("ms-auto flex [&_button]:z-1", touchRow)}>
      {add}
      {view !== "activity" && <Button variant="ghost" size="sm" iconOnly className="comment-search-toggle" aria-label={t("Search")} aria-pressed={searching} onClick={onSearch}><Search /></Button>}
      {menu}
    </div>
  </div>;
}

/** The views and filters of the list. */
export function ListBar({ counts, news, view, setView, filters, change, unread, answered, searching, closeSearch }: {
  /** All comments of each status, whatever the filters leave out. */
  counts: FeedState["counts"];
  /** Something other than a comment is new. */
  news: boolean; view: ListView; setView: (view: ListView) => void; filters: ListFilters; change: Change;
  /** How many comments the reader has not read. */
  unread: number;
  /** A version answers one of the comments, or may answer one that is not loaded. */
  answered: boolean;
  searching: boolean; closeSearch: () => void;
}) {
  const t = useT();
  const listed = view !== "activity", showUnread = unread > 0 || filters.tab === "unread", showAnswered = answered || filters.tab === "answered";
  const tab = (name: ListView, label: string, count?: number, fresh = false) => <Pressable className={tabClass} aria-pressed={view === name} onClick={() => setView(name)}>
    {t(label)}{count !== undefined && <span>{count}</span>}{fresh && <Dot label={t("New")} />}
  </Pressable>;
  const chip = (name: Exclude<ListFilters["tab"], "all">, children: ReactNode) =>
    <Button variant="ghost" size="xs" className={chipClass} pressed={filters.tab === name} onClick={() => change({ tab: filters.tab === name ? "all" : name })}>{children}</Button>;
  return <>
    <div className={cn("comment-tabs -mx-4 flex flex-wrap gap-x-4 border-b border-border px-4 font-medium", bodyText)} role="group" aria-label={t("Show")}>
      {tab("open", "Open", counts?.open)}{tab("resolved", "Resolved", counts?.resolved)}{tab("activity", "Activity", undefined, news)}
    </div>
    {listed && searching && <SearchField search={filters.search} change={change} close={closeSearch} />}
    {listed && (showUnread || showAnswered) && <div className="comment-chips flex flex-wrap gap-1.5 pt-2" role="group" aria-label={t("Filters")}>
      {showUnread && chip("unread", <><Dot />{t("Unread")} {unread > 0 && unread}</>)}
      {showAnswered && chip("answered", t("Answered"))}
    </div>}
  </>;
}

/* One comment: who, where, what, and what came of it. On the selected row the details need more contrast. */
const rowClass = cn("comment-summary flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2.5 text-left group-not-data-selected/row:hover:bg-accent group-data-selected/row:bg-(--color-accent-subtle)", bodyText);
const noteClass = cn(quietText, "group-data-selected/row:text-(--color-text-secondary)");
/** The name stands level with the middle of the picture. The button that resolves takes the end of the line. */
const headClass = cn("flex min-h-8 items-center gap-1.5 sm:min-h-7 [&>.ds-dot]:ms-auto",
  "[@media(hover:none)]:group-has-[>.comment-row-resolve]/row:pe-10 [@media(hover:hover)]:group-focus-within/row:pe-8 [@media(hover:hover)]:group-hover/row:pe-8");
const resolveClass = cn("comment-row-resolve absolute top-3 right-2 max-sm:border-transparent max-sm:bg-transparent max-sm:shadow-none",
  "[@media(hover:hover)]:group-[:not(:hover,:focus-within)]/row:opacity-0");

const DiscussionRow = memo(function DiscussionRow({ detail, options, filePath, shownVersion, unread, selected, query, busy, onChoose, onResolve }: {
  detail: CommentThreadDetail; options: ListOptions; filePath: string; shownVersion: string; unread: boolean; selected: boolean; query?: string; busy: boolean;
  onChoose: (detail: CommentThreadDetail) => void; onResolve: (detail: CommentThreadDetail) => void;
}) {
  const t = useT(), locale = useLocale();
  const { thread: { id, anchor, context, resolution, resultVersionId, resultVersionNumber }, messages, permissions, searchMatch, space } = detail;
  const [first] = messages.items, last = messages.items.at(-1), number = versionOf(detail, options);
  const replies = messages.items.length > 1 || (messages.total ?? 1) > 1, name = first?.authorDisplayName || t("Participant");
  const notes = [
    replies && (last && !messages.nextCursor ? t("{replies}, last {time}", { replies: repliesOf(detail, t), time: timeAgo(last.createdAt, t, locale, true) }) : repliesOf(detail, t)),
    space.versionId !== shownVersion && number !== undefined && t("Version {n}", { n: number }),
    space.entry.kind === "share" && options.shares.length > 0 && discussionOf(detail, options, t),
    anchor.filePath !== filePath && anchor.filePath,
  ].filter(Boolean);
  return <div className="comment-row group/row relative -mx-2" data-selected={selected || undefined} data-unread={unread || undefined}>
    <Pressable className={rowClass} data-thread-id={id} aria-current={selected || undefined} onClick={() => onChoose(detail)}>
      <Avatar size="lg" decorative name={name} participantId={first?.authorUserId} src={first?.authorAvatarUrl} />
      <span className="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
        <span className={headClass}><b className="truncate font-medium">{name}</b>{first && <time className={cn("flex-none", noteClass)}>{timeAgo(first.createdAt, t, locale)}</time>}{unread && <Dot label={t("Unread")} />}</span>
        <span className={cn("truncate", noteClass)}>{anchor.kind !== "document" && context.excerpt ? `“${commentQuote(context.excerpt, 120)}”` : commentAnchorLabel(anchor, null, t, 120)}</span>
        <span className="comment-summary-body line-clamp-2 wrap-anywhere whitespace-pre-line group-data-unread/row:font-medium"><CommentHighlight query={query} text={commentText(first, t)} /></span>
        {searchMatch && <span className={cn("wrap-anywhere", noteClass)}>{t("Found")} · <CommentHighlight text={searchMatch.excerpt} query={query} /></span>}
        {resultVersionId && resolution.status === "open" && <span className={cn("comment-summary-answer mt-0.5 flex items-center gap-1 justify-self-start rounded-full bg-(--color-success-subtle) py-0.5 ps-1 pe-2 font-medium text-success", smallText)}><CircleCheck size={14} />
          {resultVersionNumber ? t("Answered in version {n}", { n: resultVersionNumber }) : t("Answered in a linked version")}</span>}
        {notes.length > 0 && <small className={noteClass}>{notes.join(" · ")}</small>}
      </span>
    </Pressable>
    {resolution.status === "open" && permissions.canResolve && <Button variant="secondary" size="xs" iconOnly className={resolveClass}
      aria-label={t("Resolve comment by {name}", { name })} title={t("Resolve")} aria-disabled={busy || undefined} onClick={() => { if (!busy) onResolve(detail); }}><Check /></Button>}
  </div>;
});

export function LoadMore({ feed, state }: { feed: DiscussionFeed; state: FeedState }) {
  const t = useT();
  const remember = useNextRow(".comment-panel-content", "[data-thread-id]", state.loading);
  // The button stays focusable while it works, so the keyboard keeps its place in the list.
  return state.hasMore && <Button className="comment-more mt-2 w-full" busy={state.loading} aria-disabled={state.loading || undefined} onClick={event => {
    if (state.loading) return;
    remember(event);
    void feed.loadMore();
  }}>{t("Load more comments")}</Button>;
}

const EMPTY = {
  unread: ["You are all caught up", "New comments and replies show up here."],
  answered: ["Nothing answered yet", "Comments that a version answers show up here."],
  all: ["No open comments", "Press C and click the page, or select some text."],
} as const;
const PHONE_HINT = "Select some text, or write about the whole page below.";

export function DiscussionList({ feed, state, counts, rows, filters, options, filePath, shownVersion, unread, selectedId, onChoose, onResolve, closed }: {
  feed: DiscussionFeed; state: FeedState; counts: FeedState["counts"]; rows: CommentThreadDetail[]; filters: ListFilters; options: ListOptions; filePath: string; shownVersion: string;
  unread: ReadonlySet<string>; selectedId?: string; onChoose: (detail: CommentThreadDetail) => void; onResolve: (detail: CommentThreadDetail) => void;
  /** What to tell a person who cannot start a comment here. */
  closed?: string;
}) {
  const t = useT(), phone = usePhone(), low = useLow();
  const { tab } = filters;
  const [title, hint] = filters.search ? ["No comments match your search.", "Try other words."]
    : tab === "all" && filters.status === "resolved" ? ["Nothing resolved yet", "Resolved comments stay here, and you can reopen them."] : EMPTY[tab];
  const all = filters.status && counts?.[filters.status];
  // The server does not count unread comments. Once all of them are here, the rows tell.
  const matching = tab !== "unread" ? state.total : state.hasMore ? null : rows.length;
  return <div className={cn("grid gap-0.5 py-2", low && !rows.length && "my-auto")}>
    {state.drawn && hidesSome(filters) && typeof all === "number" && matching !== null &&
      <p className={cn("comment-matching m-0 tabular-nums", quietText)} role="status">{t("{n} of {total}", { n: matching, total: all })}</p>}
    {rows.map(detail => <DiscussionRow key={detail.thread.id} detail={detail} options={options} filePath={filePath} shownVersion={shownVersion} query={filters.search}
      unread={unread.has(detail.thread.id)} selected={detail.thread.id === selectedId} busy={state.busy} onChoose={onChoose} onResolve={onResolve} />)}
    {!rows.length && !state.problem && state.drawn && state.access?.canRead && <div className={cn("comment-empty", low && "[&>.ds-empty]:py-0" /* so that the box to write in stays in sight */)}>
      <EmptyState heading="h3" icon={<MessageCircle size={20} />} title={t(title)}>{title !== EMPTY.all[0] ? t(hint) : closed || t(phone ? PHONE_HINT : hint)}</EmptyState>
    </div>}
    <LoadMore feed={feed} state={state} />
  </div>;
}
