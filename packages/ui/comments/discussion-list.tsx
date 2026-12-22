import { memo, useEffect, useState } from "react";
import { Check, Eye, EyeOff, MessageCircle, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import type { CommentScope, CommentThreadDetail, MainCommentPolicy } from "@reslope/contracts/discussions/contracts";
import type { Translator } from "@reslope/contracts/i18n";
import { Button, Input, Pressable, Select } from "../design";
import { CommentAuthor } from "./comment-author";
import { CommentHighlight } from "./comment-highlight";
import type { DiscussionFeed, DiscussionSettings, FeedState } from "./core/feed";
import { hidesSome, noFilters, type ListFilters } from "./core/view";
import { commentTextParts } from "./format";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import "./discussion-list.css";

export interface ListOptions {
  versions: { id: string; entry: string; createdAt: number; number: number }[];
  shares: { id: string; label: string | null; createdAt?: number; source?: string; mode?: string; versionIds?: string[]; active?: boolean }[];
  authors: { id: string; label: string | null }[];
}
export const noOptions: ListOptions = { versions: [], shares: [], authors: [] };

export const shareName = (share: ListOptions["shares"][number], t: Translator) => share.label
  || (share.source === "publish" ? t("Publication link") : t("Share link · {id}", { id: share.id.slice(-6) }));

/** Which version and discussion a thread belongs to. */
export function threadSource({ space, originalVersion }: CommentThreadDetail, { versions, shares }: ListOptions, t: Translator) {
  const { entry, versionId } = space;
  const share = entry.kind === "share" && shares.find(item => item.id === entry.shareId);
  const number = originalVersion?.number ?? versions.find(version => version.id === versionId)?.number;
  return [number === undefined ? t("Selected version") : t("Version {n}", { n: number }),
    entry.kind === "main" ? t("Main discussion") : share ? shareName(share, t) : t("Shared discussion")].join(" · ");
}

type Change = (change: Partial<ListFilters>) => void;
type Labelled = { filters: ListFilters; options: ListOptions; t: Translator };

function activeFilters({ filters, options, t }: Labelled): string[] {
  const { search, status, author, share, version, mainOnly, sort, tab } = filters;
  return [
    search && t("Search: {query}", { query: search }),
    status && t(status === "open" ? "In progress" : "Ended"),
    author && (options.authors.find(item => item.id === author)?.label || t("Participant")),
    share && (options.shares.find(item => item.id === share)?.label || t("Shared discussion")),
    version === "current" ? t("Current version")
      : version !== "all" && t("Version {n}", { n: options.versions.find(item => item.id === version)?.number ?? "?" }),
    mainOnly && t("Main discussion"),
    sort !== "activity" && t(sort === "newest" ? "Newest first" : "Oldest first"),
    tab === "mine" && t("I participated"),
    tab === "unread" && t("Unread"),
  ].filter(text => typeof text === "string" && text !== "") as string[];
}

function FilterDrawer({ filters, options, everyDiscussion, change }: Omit<Labelled, "t"> & { everyDiscussion: boolean; change: Change }) {
  const t = useT();
  return <div className="comment-filter-drawer">
    <label>{t("Discussion status")}
      <Select value={filters.status} onChange={event => change({ status: event.target.value as ListFilters["status"] })}>
        <option value="">{t("All discussions")}</option>
        <option value="open">{t("In progress")}</option>
        <option value="resolved">{t("Ended")}</option>
      </Select>
    </label>
    {everyDiscussion && <>
      <label>{t("Discussion source")}
        <Select disabled={filters.mainOnly} value={filters.share} onChange={event => change({ share: event.target.value })}>
          <option value="">{t("All discussions")}</option>
          {options.shares.map(share => <option key={share.id} value={share.id}>{shareName(share, t)}</option>)}
        </Select>
      </label>
      <label>{t("Sort order")}
        <Select value={filters.sort} onChange={event => change({ sort: event.target.value as ListFilters["sort"] })}>
          <option value="activity">{t("Recent activity")}</option>
          <option value="newest">{t("Newest first")}</option>
          <option value="oldest">{t("Oldest first")}</option>
        </Select>
      </label>
      <label>{t("Author")}
        <Select value={filters.author} onChange={event => change({ author: event.target.value })}>
          <option value="">{t("All authors")}</option>
          {options.authors.map(author => <option key={author.id} value={author.id}>{author.label || t("Participant")}</option>)}
        </Select>
      </label>
    </>}
  </div>;
}

function MainLinkPolicy({ settings, busy, save }: { settings: DiscussionSettings; busy: boolean; save: (policy: MainCommentPolicy) => void }) {
  const t = useT();
  return <details className="comment-settings">
    <summary>{t("Comment permissions")}</summary>
    <label>{t("Who can comment on the main link?")}
      <Select value={settings.mainPolicy} disabled={busy} onChange={event => save(event.target.value as MainCommentPolicy)}>
        <option value="login">{t("Signed-in readers")}</option>
        {!settings.readerAccess && <option value="members">{t("Site members")}</option>}
        <option value="off">{t(settings.readerAccess ? "Pause new comments" : "Off")}</option>
      </Select>
    </label>
  </details>;
}

const SEARCH_PAUSE = 250;
function SearchField({ text, setText, search, change }: { text: string; setText: (text: string) => void; search: string; change: Change }) {
  const t = useT();
  useEffect(() => {
    if (text.trim() === search) return;
    const timer = setTimeout(() => change({ search: text.trim() }), SEARCH_PAUSE);
    return () => clearTimeout(timer);
  }, [text, search, change]);
  const label = t("Search comments and replies");
  return <div className="comment-search-field">
    <Input className="comment-search" type="search" aria-label={label} placeholder={label} maxLength={200}
      value={text} onChange={event => setText(event.target.value)} />
    {text && <Pressable aria-label={t("Clear search")} onClick={event => {
      setText(""); change({ search: "" });
      event.currentTarget.parentElement?.querySelector("input")?.focus();
    }}><X size={16} /></Pressable>}
  </div>;
}

/** Everything above the list that narrows, orders or refreshes it. */
export function ListTools({ scope, feed, state, filters, change, options, everyDiscussion, markers, setMarkers, locked, unread }: {
  scope: CommentScope; feed: DiscussionFeed; state: FeedState; filters: ListFilters; change: Change; options: ListOptions; everyDiscussion: boolean;
  markers: boolean; setMarkers: (shown: boolean) => void;
  /** An image is still uploading, so nothing may replace the draft. */
  locked: boolean;
  unread: { any: boolean; markAllRead: () => void };
}) {
  const t = useT(), locale = useLocale();
  const [drawer, setDrawer] = useState(false);
  const [text, setText] = useState(filters.search);
  const active = activeFilters({ filters, options, t });
  const shares = scope.entry.kind === "share";
  const tab = (name: ListFilters["tab"]) => ({ "aria-pressed": filters.tab === name, onClick: () => change({ tab: name }) });
  return <>
    <p className="comment-scope">{t(shares ? "Only this share link · Selected version" : "Replies stay in their original discussion.")}</p>
    <div className="comment-toolbar">
      <Pressable aria-label={t("Refresh comments")} aria-disabled={state.loading || undefined} onClick={() => { if (!state.loading) void feed.refresh(); }}>
        <RefreshCw size={16} />
      </Pressable>
      <Pressable aria-label={t(markers ? "Hide comment markers" : "Show comment markers")} aria-pressed={markers} onClick={() => setMarkers(!markers)}>
        {markers ? <Eye size={16} /> : <EyeOff size={16} />}
      </Pressable>
      {everyDiscussion && <>
        <Select aria-label={t("Version")} value={filters.version} onChange={event => change({ version: event.target.value })}>
          <option value="current">{t("Current version")}</option>
          <option value="all">{t("All versions")}</option>
          {options.versions.map(version => <option key={version.id} value={version.id}>
            v{version.number} · {new Date(version.createdAt).toLocaleDateString(locale)}
          </option>)}
        </Select>
        <label className="comment-source-filter">
          <Select aria-label={t("Discussion")} value={filters.mainOnly ? "main" : "all"} onChange={event => change({ mainOnly: event.target.value === "main", share: "" })}>
            <option value="all">{t("All discussions")}</option>
            <option value="main">{t("Main discussion")}</option>
          </Select>
        </label>
      </>}
      <Pressable aria-label={t("Filters")} aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><SlidersHorizontal size={16} /> {t("Filters")}</Pressable>
    </div>
    {drawer && <FilterDrawer filters={filters} options={options} everyDiscussion={everyDiscussion} change={change} />}
    {!shares && state.access?.canManageSettings && state.settings &&
      <MainLinkPolicy settings={state.settings} busy={state.busy} save={policy => { if (!locked) void feed.savePolicy(policy); }} />}
    <SearchField text={text} setText={setText} search={filters.search} change={change} />
    {active.length > 0 && <div className="comment-filter-summary">
      <span>{active.join(" · ")}</span>
      <Pressable onClick={event => {
        event.currentTarget.closest(".comment-panel-header")?.querySelector<HTMLInputElement>(".comment-search")?.focus();
        setText("");
        change(noFilters);
      }}>{t("Clear filters")}</Pressable>
    </div>}
    <div className="comment-tabs" role="group" aria-label={t("Comments")}>
      <Pressable {...tab("all")}>{t("All")}</Pressable>
      <Pressable {...tab("unread")}>{t("Unread")} {unread.any && <span className="comment-unread-dot" />}</Pressable>
      {state.access?.userId && <Pressable {...tab("mine")}>{t("I participated")}</Pressable>}
      {unread.any && <Pressable onClick={unread.markAllRead}>{t("Mark all read")}</Pressable>}
    </div>
  </>;
}

/** What a comment says without its formatting marks. */
function plainText(row: CommentThreadDetail, t: Translator) {
  const content = row.messages.items[0]?.content;
  if (content?.state !== "visible") return t("This comment was deleted.");
  if (!content.body) return t("Image attachment");
  return content.format === "lightweight" ? commentTextParts(content.body).map(part => part.text).join("") : content.body;
}

export const DiscussionRow = memo(function DiscussionRow({ detail, source, userId, unread, query, onChoose }: {
  detail: CommentThreadDetail; source: string; userId?: string; unread?: boolean; query?: string; onChoose: (detail: CommentThreadDetail) => void;
}) {
  const t = useT();
  const { thread: { id, anchor, context, resolution }, messages, searchMatch } = detail;
  const [first] = messages.items;
  const place = commentAnchorSource(anchor, t);
  return <Pressable className="comment-summary" data-thread-id={id} onClick={() => onChoose(detail)}>
    {first && <CommentAuthor message={first} userId={userId} />}
    {unread && <span className="comment-unread-dot" role="img" aria-label={t("Unread")} />}
    <span className="comment-summary-body"><CommentHighlight query={query} text={plainText(detail, t)} /></span>
    {searchMatch && <span className="comment-search-match">{t("Matching comment or reply")} · <CommentHighlight text={searchMatch.excerpt} query={query} /></span>}
    {first?.reactions?.length ? <span className="comment-summary-reactions">
      {first.reactions.map(({ emoji, count, reacted }) => <span key={emoji} data-selected={reacted}>{emoji} {count}</span>)}
    </span> : null}
    {(context.excerpt || anchor.kind === "document") && <span className="comment-summary-quote">{commentAnchorLabel(anchor, context.excerpt, t)}</span>}
    <span className="comment-file-source" title={`${t("View location")} · ${place}`}>{place}</span>
    <span className="comment-summary-meta">
      {source}
      <span><MessageCircle size={14} />{Math.max(0, messages.items.length - 1)}{messages.nextCursor && "+"} {t("Replies")}</span>
      {resolution.status === "resolved" && <Check size={14} />}
    </span>
  </Pressable>;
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

export function DiscussionList({ feed, state, filters, options, userId, unread, onChoose }: {
  feed: DiscussionFeed; state: FeedState; filters: ListFilters; options: ListOptions; userId?: string;
  unread: ReadonlySet<string>; onChoose: (detail: CommentThreadDetail) => void;
}) {
  const t = useT();
  const narrowed = hidesSome(filters);
  return <div className="comment-threads">
    {state.rows.map(detail => <DiscussionRow key={detail.thread.id} detail={detail} source={threadSource(detail, options, t)} userId={userId}
      query={filters.search} unread={unread.has(detail.thread.id)} onChoose={onChoose} />)}
    {!state.rows.length && !state.problem && state.drawn && state.access?.canRead && <div className="comment-empty">
      <MessageCircle size={20} />
      <h3>{t(filters.tab === "unread" ? "No unread comments" : narrowed ? "No discussions match these filters." : "Start a conversation")}</h3>
      <p>{t(narrowed ? "Try another keyword or clear the filters." : "Keep feedback with the artifact.")}</p>
    </div>}
    <LoadMore feed={feed} state={state} waitingLabel />
  </div>;
}
