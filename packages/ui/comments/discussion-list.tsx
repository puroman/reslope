import { memo, useEffect, useState, type ReactNode } from "react";
import { Check, CircleCheck, ListFilter, MessageCircle, Search, X } from "lucide-react";
import type { CommentThreadDetail, MainCommentPolicy } from "@reslope/contracts/discussions/contracts";
import type { Translator } from "@reslope/contracts/i18n";
import { Avatar, Button, Checkbox, Dot, Input, Popover, Pressable, Select } from "../design";
import { relTime } from "../rel-time";
import { CommentHighlight } from "./comment-highlight";
import type { DiscussionFeed, DiscussionSettings, FeedState } from "./core/feed";
import { hidesSome, openOnes, type ListFilters } from "./core/view";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentQuote, commentText, repliesOf } from "./presentation";
import "./discussion-list.css";

export interface ListOptions {
  versions: { id: string; entry: string; createdAt: number; number: number }[];
  shares: { id: string; label: string | null; createdAt?: number; source?: string; mode?: string; versionIds?: string[]; active?: boolean }[];
  authors: { id: string; label: string | null }[];
}
export const noOptions: ListOptions = { versions: [], shares: [], authors: [] };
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

/** The filters that no other control in the panel shows. */
function hiddenFilters({ author, share, version, mainOnly, mine }: ListFilters, options: ListOptions, t: Translator): string[] {
  return [
    author && (options.authors.find(item => item.id === author)?.label || t("Participant")),
    share && (options.shares.find(item => item.id === share)?.label || t("Shared discussion")),
    version === "current" ? t("Current version")
      : version !== "all" && t("Version {n}", { n: options.versions.find(item => item.id === version)?.number ?? "?" }),
    mainOnly && t("Main discussion"),
    mine && t("Comments I wrote in"),
  ].filter(text => typeof text === "string" && text !== "") as string[];
}

function MainLinkPolicy({ settings, busy, save }: { settings: DiscussionSettings; busy: boolean; save: (policy: MainCommentPolicy) => void }) {
  const t = useT();
  return <label>{t("Who can comment on the main link?")}
    <Select value={settings.mainPolicy} disabled={busy} onChange={event => save(event.target.value as MainCommentPolicy)}>
      <option value="login">{t("Signed-in readers")}</option>
      {!settings.readerAccess && <option value="members">{t("Site members")}</option>}
      <option value="off">{t(settings.readerAccess ? "Pause new comments" : "Off")}</option>
    </Select>
  </label>;
}

/** Everything that is needed now and then: order, rare filters, pins and reading marks. */
export function ListMenu({ feed, state, view, filters, change, options, everyDiscussion, pins, setPins, locked, unread }: {
  feed: DiscussionFeed; state: FeedState; view: ListView; filters: ListFilters; change: Change; options: ListOptions; everyDiscussion: boolean;
  pins: boolean; setPins: (shown: boolean) => void;
  /** An image is still uploading, so nothing may replace the draft. */
  locked: boolean;
  unread: { any: boolean; markAllRead: () => void };
}) {
  const t = useT(), locale = useLocale();
  const { access, settings } = state;
  // The Share dialog decides who may comment, except on artifacts that still have the older setting.
  const ownPolicy = access?.canManageSettings && settings && (!settings.readerAccess || settings.mainPolicy === "members") ? settings : null;
  return <Popover label={t("List options")} align="end" trigger={<Button variant="ghost" size="sm" iconOnly aria-label={t("List options")}><ListFilter /></Button>}>
    <div className="comment-workspace comment-list-menu">
      {view !== "activity" && <>
        <label>{t("Sort order")}
          <Select value={filters.sort} onChange={event => change({ sort: event.target.value as ListFilters["sort"] })}>
            <option value="page">{t("Order on the page")}</option>
            <option value="activity">{t("Recent activity")}</option>
            {everyDiscussion && <>
              <option value="newest">{t("Newest first")}</option>
              <option value="oldest">{t("Oldest first")}</option>
            </>}
          </Select>
        </label>
        {everyDiscussion && <>
          <label>{t("Version")}
            <Select value={filters.version} onChange={event => change({ version: event.target.value })}>
              <option value="all">{t("All versions")}</option>
              <option value="current">{t("Current version")}</option>
              {options.versions.map(version => <option key={version.id} value={version.id}>
                v{version.number} · {new Date(version.createdAt).toLocaleDateString(locale)}
              </option>)}
            </Select>
          </label>
          <label>{t("Discussion")}
            <Select value={filters.mainOnly ? "main" : filters.share} onChange={({ target: { value } }) => change({ mainOnly: value === "main", share: value === "main" ? "" : value })}>
              <option value="">{t("All discussions")}</option>
              <option value="main">{t("Main discussion")}</option>
              {options.shares.map(share => <option key={share.id} value={share.id}>{shareName(share, t)}</option>)}
            </Select>
          </label>
          <label>{t("Author")}
            <Select value={filters.author} onChange={event => change({ author: event.target.value })}>
              <option value="">{t("All authors")}</option>
              {options.authors.map(author => <option key={author.id} value={author.id}>{author.label || t("Participant")}</option>)}
            </Select>
          </label>
        </>}
        {access?.userId && <label data-check><Checkbox checked={filters.mine} onChange={event => change({ mine: event.target.checked })} />{t("Comments I wrote in")}</label>}
      </>}
      <label data-check title={t("Shift + C")}><Checkbox checked={pins} onChange={event => setPins(event.target.checked)} />{t("Show pins on the page")}</label>
      {ownPolicy && <MainLinkPolicy settings={ownPolicy} busy={state.busy} save={policy => { if (!locked) void feed.savePolicy(policy); }} />}
      <div className="comment-list-actions">
        <Button variant="ghost" size="sm" aria-disabled={state.loading || undefined} onClick={() => { if (!state.loading) void feed.refresh(); }}>{t("Refresh")}</Button>
        {unread.any && <Button variant="ghost" size="sm" onClick={unread.markAllRead}>{t("Mark all read")}</Button>}
      </div>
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
  return <div className="comment-search-field">
    <Input className="comment-search" type="search" autoFocus aria-label={label} placeholder={label} maxLength={200}
      value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }} />
    <Pressable aria-label={t("Close search")} onClick={close}><X size={16} /></Pressable>
  </div>;
}

/** The heading of the panel with the views and filters of the list. */
export function ListHeader({ state, view, setView, filters, change, options, unread, menu }: {
  state: FeedState; view: ListView; setView: (view: ListView) => void; filters: ListFilters; change: Change; options: ListOptions;
  /** How many comments the reader has not read. */
  unread: number;
  menu: ReactNode;
}) {
  const t = useT();
  const [searching, setSearching] = useState(filters.search !== "");
  const { counts } = state, listed = view !== "activity", hidden = hiddenFilters(filters, options, t);
  const tab = (name: ListView, label: string, count?: number) => <Pressable aria-pressed={view === name} onClick={() => setView(name)}>
    {t(label)}{count !== undefined && <span>{count}</span>}
  </Pressable>;
  const chip = (name: Exclude<ListFilters["tab"], "all">, children: ReactNode) =>
    <Pressable aria-pressed={filters.tab === name} onClick={() => change({ tab: filters.tab === name ? "all" : name })}>{children}</Pressable>;
  const closeSearch = () => { setSearching(false); change({ search: "" }); };
  return <>
    <div className="comment-panel-heading">
      <h2>{t("Comments")}</h2>
      <div className="comment-header-actions">
        {listed && <Button variant="ghost" size="sm" iconOnly aria-label={t("Search")} aria-pressed={searching} onClick={() => { if (searching) closeSearch(); else setSearching(true); }}><Search /></Button>}
        {menu}
      </div>
    </div>
    <div className="comment-tabs" role="group" aria-label={t("Show")}>
      {tab("open", "Open", counts?.open)}{tab("resolved", "Resolved", counts?.resolved)}{tab("activity", "Activity")}
    </div>
    {listed && searching && <SearchField search={filters.search} change={change} close={closeSearch} />}
    {listed && <div className="comment-chips" role="group" aria-label={t("Filters")}>
      {(unread > 0 || filters.tab === "unread") && chip("unread", <><Dot />{t("Unread")} {unread > 0 && unread}</>)}
      {state.access?.userId && chip("mentions", t("Mentions"))}
      {chip("answered", t("Answered"))}
    </div>}
    {listed && hidden.length > 0 && <div className="comment-filter-summary">
      <span>{hidden.join(" · ")}</span>
      <Pressable onClick={event => {
        // This button goes away, so the keyboard moves on to the view it belongs to.
        event.currentTarget.closest(".comment-panel-header")?.querySelector<HTMLElement>('.comment-tabs [aria-pressed="true"]')?.focus();
        change({ ...openOnes, status: filters.status, sort: filters.sort });
      }}>{t("Clear filters")}</Pressable>
    </div>}
  </>;
}

const DiscussionRow = memo(function DiscussionRow({ detail, options, filePath, shownVersion, unread, selected, query, busy, onChoose, onResolve }: {
  detail: CommentThreadDetail; options: ListOptions; filePath: string; shownVersion: string; unread: boolean; selected: boolean; query?: string; busy: boolean;
  onChoose: (detail: CommentThreadDetail) => void; onResolve: (detail: CommentThreadDetail) => void;
}) {
  const t = useT(), locale = useLocale();
  const { thread: { id, anchor, context, resolution, resultVersionId, resultVersionNumber }, messages, permissions, searchMatch, space } = detail;
  const [first] = messages.items, last = messages.items.at(-1), number = versionOf(detail, options);
  const replies = messages.items.length > 1 || (messages.total ?? 1) > 1, name = first?.authorDisplayName || t("Participant");
  const notes = [
    replies && (last && !messages.nextCursor ? t("{replies}, last {time}", { replies: repliesOf(detail, t), time: relTime(last.createdAt, t, locale) }) : repliesOf(detail, t)),
    space.versionId !== shownVersion && number !== undefined && t("Version {n}", { n: number }),
    space.entry.kind === "share" && options.shares.length > 0 && discussionOf(detail, options, t),
    anchor.filePath !== filePath && anchor.filePath,
  ].filter(Boolean);
  return <div className="comment-row" data-selected={selected || undefined} data-unread={unread || undefined}>
    <Pressable className="comment-summary" data-thread-id={id} aria-current={selected || undefined} onClick={() => onChoose(detail)}>
      <Avatar size="lg" decorative name={name} participantId={first?.authorUserId} src={first?.authorAvatarUrl} />
      <span className="comment-summary-text">
        <span className="comment-summary-head"><b>{name}</b>{first && <time>{relTime(first.createdAt, t, locale)}</time>}{unread && <Dot label={t("Unread")} />}</span>
        <span className="comment-summary-quote">{anchor.kind === "document" ? t("Whole page") : context.excerpt ? `“${commentQuote(context.excerpt, 120)}”` : commentAnchorLabel(anchor, null, t)}</span>
        <span className="comment-summary-body"><CommentHighlight query={query} text={commentText(first, t)} /></span>
        {searchMatch && <span className="comment-search-match">{t("Matching comment or reply")} · <CommentHighlight text={searchMatch.excerpt} query={query} /></span>}
        {resultVersionId && resolution.status === "open" && <span className="comment-summary-answer"><CircleCheck size={14} />
          {resultVersionNumber ? t("Answered in version {n}", { n: resultVersionNumber }) : t("Answered in a linked version")}</span>}
        {notes.length > 0 && <small>{notes.join(" · ")}</small>}
      </span>
    </Pressable>
    {resolution.status === "open" && permissions.canResolve && <Button variant="secondary" size="xs" iconOnly className="comment-row-resolve"
      aria-label={t("Resolve comment by {name}", { name })} title={t("Resolve")} aria-disabled={busy || undefined} onClick={() => { if (!busy) onResolve(detail); }}><Check /></Button>}
  </div>;
});

export function LoadMore({ feed, state, waitingLabel }: { feed: DiscussionFeed; state: FeedState; waitingLabel?: boolean }) {
  const t = useT();
  // The button stays focusable while it works, so the keyboard keeps its place in the list.
  return state.hasMore && <Button className="comment-more" aria-disabled={state.loading || undefined} onClick={async event => {
    if (state.loading) return;
    const list = event.currentTarget.closest<HTMLElement>(".comment-panel-content");
    await feed.loadMore();
    if (!feed.getState().hasMore) list?.focus({ preventScroll: true });
  }}>{t(waitingLabel && state.loading ? "Loading comments…" : "Load more comments")}</Button>;
}

const EMPTY = {
  unread: ["You are all caught up", "New comments and replies show up here."],
  mentions: ["Nobody mentioned you here", "Comments that name you show up here."],
  answered: ["Nothing answered yet", "Comments that a newer version answers show up here."],
  all: ["No open comments", "Press C and click the page, or select some text."],
} as const;

export function DiscussionList({ feed, state, rows, filters, options, filePath, shownVersion, unread, selectedId, onChoose, onResolve }: {
  feed: DiscussionFeed; state: FeedState; rows: CommentThreadDetail[]; filters: ListFilters; options: ListOptions; filePath: string; shownVersion: string;
  unread: ReadonlySet<string>; selectedId?: string; onChoose: (detail: CommentThreadDetail) => void; onResolve: (detail: CommentThreadDetail) => void;
}) {
  const t = useT();
  const { tab, ...others } = filters;
  const [title, hint] = hidesSome({ ...others, tab: "all" }) ? ["No comments match these filters.", "Try another keyword or clear the filters."]
    : tab === "all" && filters.status === "resolved" ? ["Nothing resolved yet", "Resolved comments stay here, and you can reopen them."] : EMPTY[tab];
  return <div className="comment-threads">
    {rows.map(detail => <DiscussionRow key={detail.thread.id} detail={detail} options={options} filePath={filePath} shownVersion={shownVersion} query={filters.search}
      unread={unread.has(detail.thread.id)} selected={detail.thread.id === selectedId} busy={state.busy} onChoose={onChoose} onResolve={onResolve} />)}
    {!rows.length && !state.problem && state.drawn && state.access?.canRead && <div className="comment-empty">
      <MessageCircle size={20} />
      <h3>{t(title)}</h3>
      <p>{t(hint)}</p>
    </div>}
    <LoadMore feed={feed} state={state} waitingLabel />
  </div>;
}
