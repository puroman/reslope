import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MessageCircle, MessageSquarePlus, X } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import type { CommentAnchor, CommentComposerTarget, CommentMessage, CommentScope, CommentThreadDetail, PreviewKey } from "@reslope/contracts/discussions/contracts";
import { sameCommentScope } from "@reslope/contracts/discussions/permissions";
import { cn } from "../cn";
import { Banner, Button, Dot, Waiting } from "../design";
import { overlaySurface } from "../design/overlay";
import { requestArtifactRefresh } from "../reader/artifact-refresh";
import { useUi } from "../runtime";
import { useLow, useSheet } from "../use-phone";
import { ActivityDot, NewsBadge } from "./activity-dot";
import { ActivityFeed } from "./activity-feed";
import { ActivityPanel } from "./activity-panel";
import { AgentHandoff } from "./agent-handoff";
import { barButton, bodyText, cardSurface, errorText, givesWay, quietText, sheetPlace } from "./classes";
import { commentRequest, CommentRequestError } from "./comment-client";
import { CommentDestination } from "./comment-destination";
import { CommentPins } from "./comment-pins";
import CommentSignIn from "./comment-sign-in";
import { CommentToast, useCommentToast } from "./comment-toast";
import { ComposerForm, type ComposerFormProps } from "./composer-form";
import { timeline } from "./core/activity";
import type { CommentMarker } from "./core/preview";
import { keyOf, type Target } from "./core/composer";
import { draftKey, goesOnHere, hasContent, mayResume, type Draft } from "./core/drafts";
import { isGone, isRefused, statusOf } from "./core/feed";
import { allPins, drawnPins, leftOut, type Pin, type PlacedDraft } from "./core/overview";
import { isRoomy } from "./core/panel";
import { DRAFT_PLACE } from "./core/pins";
import { alongPage, hidesSome, openOnes, pageOrder, opensHere, seesEveryDiscussion, type ListFilters } from "./core/view";
import { DiscussionList, ListBar, ListHeading, ListMenu, LoadMore, noOptions, threadSource, type ListOptions, type ListView } from "./discussion-list";
import { Exit } from "./exit";
import FollowDiscussion from "./follow-discussion";
import { useT } from "./locale";
import { ReaderActions } from "./reader-actions";
import { PlaceCard } from "./place-card";
import { SavedDrafts } from "./saved-drafts";
import { useCommentSession } from "./session";
import { DeleteConfirm, ThreadHeader, ThreadView } from "./thread-view";
import { useEngagement, useOverview, useSights, useUnread } from "./use-activity";
import { useBackStep, withoutComment } from "./use-back-step";
import type { CommentPlaces } from "./use-comment-preview";
import { useComposer } from "./use-composer";
import { useDiscussionFeed } from "./use-discussion-feed";
import { useRoomToWrite } from "./use-room-to-write";
import { useVisibleArea } from "./use-visible-area";

/* What the reader is asked or told over the preview. A docked panel leaves it the middle of the rest. */
const bannerClass = cn("fixed top-[calc(var(--reader-top,--spacing(0))+var(--space-3))] left-1/2 z-(--layer-popover) transition-[top,left,opacity,scale] duration-(--duration-base) ease-(--ease-out) starting:scale-98 starting:opacity-0 in-data-leaving:scale-98 in-data-leaving:opacity-0 in-data-leaving:duration-(--duration-fast) flex w-max max-w-[calc(100vw-var(--space-6))] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 ps-4 pe-2", overlaySurface, bodyText,
  "in-data-dock:max-w-[calc(100vw-var(--activity-dock)-var(--space-6))] in-data-[dock=left]:left-[calc((100vw+var(--activity-dock))/2)] in-data-[dock=right]:left-[calc((100vw-var(--activity-dock))/2)]");

export type CommentComposerRef = RefObject<((target?: CommentComposerTarget) => boolean) | null>;

export type ShortcutsRef = RefObject<((key: PreviewKey) => void) | null>;

export interface CommentWorkspaceProps {
  visible?: boolean;
  panelDismissed?: boolean;
  onPanelDismissedChange?: (dismissed: boolean) => void;
  floating: { reveal: () => void; actionSlot?: HTMLElement | null;
    /** The button that shows the news while the actions are folded into it. It gets the keyboard when the comments close. */
    indicatorSlot?: HTMLElement | null; home?: RefObject<HTMLElement | null>;
    /** The reader has a bar, which shows the comments and the heart itself. */
    bar?: boolean; compare?: (versions: ReaderVersion[]) => void };
  slug: string;
  scope: CommentScope;
  filePath: string;
  shareToken?: string;
  onStartSelection?: () => void;
  onTextSelectionChange?: (enabled: boolean, label: string) => void;
  selectionPosition?: {x:number;y:number} | null;
  selectedAnchor?: CommentAnchor | null;
  selectionActive?: boolean;
  runtimeComposer?: CommentComposerRef;
  runtimeFilePath?: string | null;
  onCancelSelection?: () => void;
  onLocateThread?: (detail: CommentThreadDetail) => void;
  /** Scrolls the page in the preview to a place that it shows. */
  onRevealPlace?: (marker: CommentMarker) => void;
  /** Opens the version that a comment was written on. */
  onOpenOriginal?: (detail: CommentThreadDetail) => void;
  /** Where the comments are in the page. Without them the threads open in a corner and no pins show. */
  places?: CommentPlaces;
  /** Receives the shortcuts pressed in the page. */
  shortcuts?: ShortcutsRef;
  onMarkersChange?: (markers: { threadId: string; anchor: CommentAnchor; versionId?: string }[], visible: boolean) => void;
  initialThreadId?: string;
  notification?: { notificationId: string; messageId: string };
  /** This person has only the discussion, so nothing asks for the likes and versions of the artifact. */
  byLink?: boolean;
  renderThreadActions?: (detail: CommentThreadDetail, canAggregate: boolean) => ReactNode;
  locationNotice?: ReactNode;
  onRestoreCurrent?: () => void;
  historical?: boolean;
  previewVersionId?: string;
  onDismissInitialThread?: () => void;
  /** The address shows whatever version is the latest, so a newer one takes the place of this one. */
  latest?: boolean;
  /** Whether the server has closed this page to the reader while they have it open. */
  onClosed?: (closed: boolean) => void;
}
/** Takes a resumed draft out of the address, so that a reload does not bring it back again. */
function forgetNamedDraft(replaceBrowserUrl: (url: string | URL) => void) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("draft")) return;
  url.searchParams.delete("draft");
  replaceBrowserUrl(url.pathname + url.search + url.hash);
}

const GONE = "This discussion is no longer available with your current access.", KEPT = "Your draft is preserved.";
const refusals: Record<number, string> = {
  401: "Sign in to comment.",
  403: GONE, 404: GONE,
  409: "This discussion changed meanwhile. You now see its latest state. Try again.",
  429: "Too many requests. Wait a moment and try again.",
};
function explanation(cause: unknown, reading: boolean) {
  const { status = 0, reason } = cause instanceof CommentRequestError ? cause : {};
  if (reason) return "An attached image is unavailable. Remove it and upload it again.";
  if (!status && !navigator.onLine) return "You are offline. Try again once you are connected.";
  if (status === 401 && !reading && import.meta.env.VITE_DESKTOP) return "Your comment was not sent. Try again.";
  if (refusals[status]) return refusals[status];
  if (reading) return "Could not load the comments.";
  return [0, 502, 504].includes(status) ? "No answer from the server. The change may have been saved." : "Could not save the change.";
}
/** Whether the same request may work a moment later. */
const mayPass = (cause: unknown) => !(cause instanceof CommentRequestError) || cause.status >= 500 || cause.status === 429;

const NEWER = "There is a new version of this page.", MOVES = "Your text goes on there as a comment on the whole page.";
/** Names the draft that was being written when the reader went to another version of the artifact. It is the one that goes on there. A link loads its page anew for that, so the name is kept where the drafts are. */
const UNDERWAY = "reslope:draft-underway:";
function setUnderway(siteId: string, key: string | null) {
  try { if (key) sessionStorage.setItem(UNDERWAY + siteId, key); else sessionStorage.removeItem(UNDERWAY + siteId); } catch { /* Then the drafts are not kept either. */ }
}
function takeUnderway(siteId: string) {
  try { return sessionStorage.getItem(UNDERWAY + siteId); } catch { return null; } finally { setUnderway(siteId, null); }
}

const CLOSED = "The comments on this page are not open to your account.";
/** Browsers hold under this name that they have said so once. */
const TOLD_KEY = "reslope:comments-closed-told";

/** The discussions of one artifact. Another reader or artifact starts from a clean screen. */
export function CommentWorkspace(props: CommentWorkspaceProps) {
  const { auth } = useCommentSession();
  /** Who the server says is reading, once it disagrees with the page. */
  const [found, setFound] = useState<{ id: string | null } | null>(null);
  const viewerId = found ? found.id : auth.user?.id ?? null;
  return auth.loading ? null : <Discussions key={JSON.stringify([viewerId, props.scope.siteId])} {...props} viewerUserId={viewerId}
    onIdentityChange={id => setFound({ id })} />;
}

const KEYS: Record<string, PreviewKey | "resolve"> = { c: "comment", n: "next", p: "previous", r: "reply", e: "resolve" };
/** Which shortcut a key press means here, or null when it belongs to a field, a menu or a dialog. */
function shortcutOf(event: KeyboardEvent): PreviewKey | "resolve" | null {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return null;
  if (document.querySelector("dialog[open], .ds-dialog, .ds-popover, .comment-emoji-menu, :popover-open")) return null;
  if (event.key === "Escape") return "close";
  if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey) return key === "c" ? "pins" : null;
  return KEYS[key] ?? null;
}

const nowhere: Pick<CommentPlaces, "subscribe" | "getState"> = { subscribe: () => () => {}, getState: () => [] };
/** The comments in the order of the page. Scrolling moves them all and keeps the order, so it draws nothing anew. */
function usePageOrder(places: CommentPlaces | undefined) {
  const { subscribe, getState } = places ?? nowhere;
  const order = () => JSON.stringify([...getState()].sort((a, b) => a.y - b.y || a.x - b.x).map(({ threadId }) => threadId));
  const placed = useSyncExternalStore(subscribe, order, order);
  return useMemo(() => JSON.parse(placed) as string[], [placed]);
}

function Discussions(props: CommentWorkspaceProps & { viewerUserId: string | null; onIdentityChange: (userId: string | null) => void }) {
  const { slug, scope, filePath, shareToken, initialThreadId, selectedAnchor, viewerUserId, onIdentityChange, onLocateThread, onMarkersChange, places, floating } = props;
  const t = useT(), sheet = useSheet(), low = useLow();
  const { auth, replaceBrowserUrl } = useCommentSession();
  const { path: appPath } = useUi();
  /** `kept`: a text that was not sent is safe. */
  const explain = useCallback((cause: unknown, kept = false, reading = false) => t(explanation(cause, reading)) + (kept ? " " + t(KEPT) : ""), [t]);
  const visible = props.visible ?? true;
  const { notice, setNotice, showSuccess } = useCommentToast();
  const [view, setView] = useState<ListView>("open");
  const [listFilters, setListFilters] = useState(openOnes);
  const [searching, setSearching] = useState(false);
  const changeFilters = useCallback((change: Partial<ListFilters>) => setListFilters(before => ({ ...before, ...change })), []);
  /** Activity tells about every comment, whatever the list leaves out. */
  const filters = useMemo<ListFilters>(() => view === "activity" ? { ...openOnes, status: "" } : { ...listFilters, status: view }, [view, listFilters]);
  const endpoint = appPath(`/api/v1/artifacts/${encodeURIComponent(slug)}/comments`);
  const unreadRef = useRef<ReadonlySet<string>>(new Set());
  const { feed, source, state } = useDiscussionFeed({ endpoint, shareToken, viewerId: viewerUserId, scope, filters,
    page: {
      unreadByGuest: id => unreadRef.current.has(id),
      identityChanged: onIdentityChange,
      selectionLost: cause => setNotice(explain(cause, written, true)),
    } });
  const { access, rows, total, selected, loading, busy } = state;
  const { composer, writing } = useComposer({ comments: endpoint, source, shareToken, viewerId: viewerUserId, scope,
    refused: () => setNotice(t("Your draft is not saved on this device. Leave this page open.")) });
  const { target } = writing;
  const written = target !== null && hasContent({ body: writing.text.body, attachments: writing.text.images });
  /** An edit that says the same as the comment is on no draft shelf, and nothing is lost without it. */
  const started = written || writing.uploads.length > 0, drafted = target?.kind !== "edit" || writing.uploads.length > 0 || Boolean(writing.drafts?.some(draft => draftKey(draft) === keyOf(target)));
  /** The reader is still writing for a discussion that the server no longer shows them. The field stays, and nothing else. */
  const outlasting = state.denied && target !== null && drafted;
  const orphan = (outlasting || access?.canRead === false) && target && target.kind !== "create" ? target : null;
  const edited = target?.kind === "edit" ? selected?.messages.items.find(({ id }) => id === target.message.id) : undefined;
  /** What this address shows now, once the server has refused the reader here. Undefined before the server has told. */
  const [page, setPage] = useState<"open" | "closed" | { newer: string }>();
  const refusal = state.problem?.cause, refused = state.denied || (isGone(refusal) && !access?.canReadVersions);
  if (!refused && page) setPage(undefined);
  const closedNow = page === "closed", newer = typeof page === "object" ? page.newer : null;
  const { onClosed, latest: followsLatest = true } = props;
  useEffect(() => { onClosed?.(closedNow); }, [closedNow, onClosed]);
  useEffect(() => {
    if (!refused || !isGone(refusal)) return;
    let current = true;
    // A link is asked for itself: its reader may have another way to the artifact. One that has ended answers without a version.
    const shown = (versionId = "") => commentRequest<{ version?: { id: string } }>(appPath(shareToken
      ? `/api/v1/shares/${encodeURIComponent(shareToken)}${versionId && `?${new URLSearchParams({ version: versionId })}`}`
      : `/api/v1/artifacts/${encodeURIComponent(slug)}?${new URLSearchParams({ view: "metadata", ...(versionId && { version_id: versionId }) })}`), shareToken).then(({ version }) => version?.id ?? null);
    const refusedToo = (cause: unknown) => { if (isRefused(cause) || statusOf(cause) === 410) return null; throw cause; };
    // A refusal may only mean that this version is not the current one any more.
    const look = async () => {
      if (await shown(scope.versionId).catch(refusedToo)) return "open";
      const id = followsLatest ? await shown().catch(refusedToo) : null;
      return id ? { newer: id } : "closed";
    };
    // Without an answer everything stays as it was: what was closed is not shown again.
    look().catch(() => null).then(answer => { if (current) setPage(before => answer ?? before ?? "open"); });
    return () => { current = false; };
  }, [refused, refusal, appPath, slug, scope.versionId, shareToken, followsLatest]);
  /** Why the text cannot be sent. It stays to be copied. */
  const held = !started || state.denied || !access ? null
    : edited?.content.state === "deleted" ? "This comment was deleted."
    : (target?.kind === "create" ? !access.canCreate && sameCommentScope(target.scope, scope)
      : target?.kind === "reply" ? !access.canRead || selected?.permissions.canReply === false
      : !access.canRead || (edited && !selected?.permissions.messages[edited.id]?.canEdit)) ? "You can no longer write here." : null;
  const error = state.problem && !(refused && isGone(refusal) && !page) ? closedNow && written ? `${t(GONE)} ${t("Copy your text before you leave.")}` : explain(refusal, written, state.problem.from === "read") : "";
  /** The text goes on in the newer version. One that may have been posted already stays a draft, so that nobody posts it twice. */
  const moves = target?.kind === "create" && Boolean(writing.text.body.trim()) && !writing.drafts?.some(draft => draft.requestId && draftKey(draft) === keyOf(target));
  /** What to say about the version that replaced this one, and what becomes of the text. A reply can still be sent to its thread. */
  const replaced = newer ? t(NEWER) + (written ? " " + t(moves ? MOVES : KEPT) : "") : "";
  const showNewer = () => { if (newer) requestArtifactRefresh(newer); };
  /** Why the text was not sent, for as long as that is the last thing that went wrong. */
  const [unsentCause, setUnsentCause] = useState<unknown>(null);
  const [dropping, setDropping] = useState(false);
  /** The panel is on screen. An open thread shows inside it, and beside its place while the panel is closed. */
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState(noOptions);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** How far the list was scrolled, for the way back from a thread. */
  const listTop = useRef(0);
  const threadRef = useRef<HTMLDivElement>(null);
  const keyboard = useVisibleArea(workspaceRef);
  const [pins, setPins] = useState(true);
  /** The access known when the server asked this reader to sign in again. A later answer may show that they did. */
  const [signedOut, setSignedOut] = useState<{ access: typeof access } | null>(null);
  const needsReauthentication = signedOut !== null && (signedOut.access === access || !access?.isAuthenticated);
  const [internalSelecting, setSelecting] = useState(false);
  const selecting = props.selectionActive ?? internalSelecting;
  const [deleting, setDeleting] = useState<{ detail: CommentThreadDetail; message: CommentMessage } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const handledInitial = useRef<string | null>(null);
  const locateRef = useRef(onLocateThread);
  useEffect(() => { locateRef.current = onLocateThread; });
  const overviewAllowed = seesEveryDiscussion(scope, access);
  const thread = selected ?? orphan?.thread ?? null;
  /** The thread stands in the panel instead of the list. */
  const inside = thread !== null && (sheet || open), panel = open || inside;
  const showing = visible && (open || selected !== null);
  const engaged = Boolean(viewerUserId && !shareToken && !props.byLink);
  const { versions, press: pressLike, ...liking } = useEngagement(slug, engaged, showing);
  const likes = liking.likes.activity;
  const byOthers = useMemo(() => [...(likes ?? []).filter(like => !like.own), ...versions.filter(({ actor }) => !actor?.own)], [likes, versions]);
  const unread = useUnread({ endpoint, scope, everyDiscussion: overviewAllowed, userId: access?.userId, shareToken, news: byOthers,
    enabled: Boolean(access?.canRead) && !state.denied, open: showing });
  const overview = useOverview({ endpoint, scope, everyDiscussion: overviewAllowed, shareToken, userId: access?.userId,
    enabled: Boolean(access?.canRead) && !state.denied, open: showing });
  /** How many comments there are, whatever the list leaves out. */
  const counts = overview?.counts ?? state.counts;
  const happened = timeline({ rows, versions, likes: likes ?? [], since: unread.since, unread: unread.threads, seen: unread.seen });
  const fresh = happened.filter(item => item.fresh), news = fresh.filter(({ kind }) => kind !== "Comments");
  const unreadCount = unread.messages.length + news.length;
  const loaded = selected?.messages.nextCursor ? new Set(selected.messages.items.map(message => message.id)) : null;
  const unreadReplies = loaded !== null && unread.messages.some(({ threadId, id }) =>
    threadId === selected?.thread.id && !loaded.has(id));
  useSights(listRef, visible && open && !inside, unread.see);
  useLayoutEffect(() => { if (open && !inside && listRef.current) listRef.current.scrollTop = listTop.current; }, [open, inside]);
  useSights(threadRef, visible && selected !== null, unread.see);
  /** What was new since the panel opened stays in its place until it closes. */
  const [openedNew, setOpenedNew] = useState<ReadonlySet<string>>(new Set());
  if (showing ? fresh.some(({ id }) => !openedNew.has(id)) : openedNew.size > 0) {
    setOpenedNew(new Set(showing ? [...openedNew, ...fresh.map(({ id }) => id)] : []));
  }
  const placed = usePageOrder(places);
  /** The list as it is shown, which is also the way through the comments with Next and Previous. */
  const listed = useMemo(() => {
    // A comment that was just resolved leaves before the server lists the others again.
    const left = rows.filter(({ thread }) => !filters.status || thread.resolution.status === filters.status);
    return filters.sort === "page" ? alongPage(left, placed) : left;
  }, [rows, filters.status, filters.sort, placed]);
  const filtered = hidesSome(filters);
  /** The comments with a pin: those in the list, and every open one that the list has not loaded or leaves out. */
  const everyPin = useMemo(() => {
    const ended = new Set([...state.gone, ...rows.filter(({ thread }) => thread.resolution.status === "resolved").map(({ thread }) => thread.id)]);
    if (state.undo) ended.add(state.undo.thread.id);
    return allPins(listed, view === "resolved" ? null : overview, ended);
  }, [rows, listed, view, overview, state.gone, state.undo]);
  /** Whether some comment may be answered. The overview knows every open one, up to its limit; of the resolved ones only the loaded are known.
   *  Until the first rows of a view are here, `hasMore` is about the view before. */
  const answered = everyPin.some(pin => pin.answered)
    || state.hasMore && listed.length > 0 && (view === "resolved" || !overview || overview.items.length < overview.counts.open);
  /** The way through the comments with Next and Previous: along the page it knows all of them, else those in the list. */
  const way = useMemo(() => view === "open" && !filtered && filters.sort === "page"
    ? pageOrder(everyPin, placed).map(({ id }) => id) : listed.map(({ thread }) => thread.id), [view, filtered, filters.sort, everyPin, placed, listed]);
  /** What an agent may be asked to do, as the list shows it. */
  const handedOver = useMemo(() => viewerUserId && !shareToken && view === "open"
    ? pageOrder(filtered ? allPins(listed, null, new Set()) : everyPin, placed).filter(({ canAssociateResult }) => canAssociateResult) : [], [viewerUserId, shareToken, view, filtered, listed, everyPin, placed]);
  const at = selected ? way.indexOf(selected.thread.id) : -1;
  const accessKnown = access !== null;

  useEffect(() => () => onMarkersChange?.([], false), [onMarkersChange]);
  useEffect(() => { unreadRef.current = unread.threads; }, [unread.threads]);
  const composing = target !== null;
  useEffect(() => {
    if (!overviewAllowed) return;
    const watching = new AbortController(), { signal } = watching;
    let latest = 0;
    const load = async () => {
      const turn = ++latest;
      const next = await commentRequest<ListOptions>(`${endpoint}/options`).catch(() => null);
      if (next && turn === latest && !signal.aborted) setOptions(next);
    };
    void load();
    window.addEventListener("focus", load, { signal });
    window.addEventListener("reslope:shares-changed", event => { if ((event as CustomEvent<{ slug?: string } | null>).detail?.slug === slug) void load(); }, { signal });
    return () => watching.abort();
  }, [overviewAllowed, endpoint, slug, open, composing]);
  useEffect(() => {
    if (!props.panelDismissed && new URLSearchParams(window.location.search).has("comments")) queueMicrotask(() => setOpen(true));
  }, [props.panelDismissed]);
  // Without this, somebody who may read the page but not its comments only sees that the button is missing.
  const shutOut = visible && viewerUserId !== null && scope.entry.kind === "main" && access !== null && !access.canRead;
  useEffect(() => {
    if (!shutOut) return;
    try {
      if (localStorage.getItem(TOLD_KEY)) return;
      localStorage.setItem(TOLD_KEY, "yes");
    } catch { return; }
    setNotice(t(CLOSED));
  }, [shutOut, setNotice, t]);
  const previewVersion = props.previewVersionId ?? scope.versionId;
  /** What the reader may continue here, or null while that is unknown. A refused reader is offered nothing until access returns. */
  const mayOffer = (draft: Draft) => mayResume(draft, scope, overviewAllowed);
  const movesHere = (draft: Draft) => goesOnHere(draft, scope, Boolean(access?.canReadVersions));
  const offered = state.denied ? [] : writing.drafts && writing.drafts.filter(mayOffer);
  /** Whether the text can go on in place. A draft for another version or discussion opens through its link. */
  const mayContinue = ({ scope: from }: Draft) => Boolean(access?.canCreate) && !props.historical
    && (sameCommentScope(from, scope) || (from.entry.kind === "share" && eligibleShares.some(({ id }) => id === (from.entry as { shareId: string }).shareId)));
  const restoringDraft = writing.restoring && !state.denied;
  /** A change is under way, so nothing may leave the screen. Asks for the latest state, because it is also used after waiting. */
  const changing = () => feed.getState().busy;
  /** An image on its way holds back everything but closing its text, which the reader does on purpose. */
  const occupied = () => changing() || composer.getState().uploading;
  function dismissInitial() {
    handledInitial.current = initialThreadId || null;
    props.onDismissInitialThread?.();
  }
  // The controls may be folded into one button, or gone while the panel is open. Only the next frame shows them again.
  const focusTrigger = () => requestAnimationFrame(() => {
    const home = floating.home?.current;
    (floating.bar ? trigger.current ?? home : home?.ariaExpanded === "false" ? home : trigger.current?.offsetParent ? trigger.current : workspaceRef.current)?.focus({ preventScroll: true });
  });
  function focusThread() {
    requestAnimationFrame(() => {
      const box = threadRef.current;
      if (box && !(document.activeElement?.matches("textarea") && workspaceRef.current?.contains(document.activeElement))) box.focus({ preventScroll: true });
    });
  }
  function nameInAddress(detail: CommentThreadDetail | null) {
    const url = detail ? new URL(window.location.href) : withoutComment(window.location.href);
    if (detail) url.hash = new URLSearchParams({ comment: detail.thread.id }).toString();
    if (detail && overviewAllowed && detail.space.versionId !== scope.versionId) url.searchParams.set("comments", "all");
    replaceBrowserUrl(url);
  }
  /** Shows a thread. A reply that was begun there continues. */
  function show(detail: CommentThreadDetail) {
    props.onCancelSelection?.();
    setSelecting(false);
    setDeleting(null);
    if (listRef.current) listTop.current = listRef.current.scrollTop;
    feed.select(detail);
    focusThread();
    const { id } = detail.thread;
    if (!composer.getState().target && detail.permissions.canReply && composer.getState().drafts?.some(draft => draft.kind === "reply" && draft.threadId === id)) {
      composer.open({ kind: "reply", thread: detail });
    }
  }
  function choose(detail: CommentThreadDetail) {
    if (occupied()) return;
    wantedId.current = null;
    composer.leave();
    dismissInitial();
    show(detail);
    onLocateThread?.(detail);
    nameInAddress(detail);
  }
  function closeThread() {
    if (orphan) cancel();
    if (!selected || changing()) return;
    const { id } = selected.thread;
    if (composer.getState().target?.kind !== "create") composer.leave();
    // What failed in the thread goes with it. A list that never loaded still has to say so.
    if (state.drawn) feed.clearProblem();
    feed.select(null);
    setDeleting(null);
    dismissInitial();
    nameInAddress(null);
    requestAnimationFrame(() => {
      const name = CSS.escape(id);
      const back = workspaceRef.current?.querySelector<HTMLElement>(`.comment-summary[data-thread-id="${name}"]:not([data-leaving] *)`) ?? document.querySelector<HTMLElement>(`[data-pin="${name}"]`);
      if (back) back.focus({ preventScroll: true }); else focusTrigger();
    });
  }
  /** The latest comment that was asked for. An answer that comes after the reader moved on does not count. */
  const wantedId = useRef<string | null>(null);
  /** Opens a comment that the list may not have loaded. */
  async function chooseById(id: string) {
    if (occupied()) return;
    wantedId.current = id;
    const loaded = listed.find(({ thread }) => thread.id === id);
    if (loaded) { choose(loaded); return; }
    try {
      const detail = await source.thread(id);
      if (wantedId.current === id) choose(detail);
    } catch (cause) { if (wantedId.current === id) setNotice(explain(cause, false, true)); }
  }
  async function toggleResolved(detail: CommentThreadDetail) {
    if (occupied()) return;
    const { id, resolution } = detail.thread, resolving = resolution.status === "open", here = selected?.thread.id === id;
    const row = listed.findIndex(({ thread }) => thread.id === id), below = row < 0 ? undefined : listed[row + 1]?.thread.id;
    const place = way.indexOf(id), next = place < 0 ? undefined : way[place + 1] ?? way[place - 1];
    const done = await feed.setEnded(detail, resolving);
    if (!done) return;
    if (done.already) {
      const by = done.thread.resolution.status === "resolved" && done.thread.resolution.resolvedByDisplayName;
      showSuccess(!resolving ? t("Already reopened") : by ? t("Already resolved by {name}", { name: by }) : t("Already resolved"));
    } else if (resolving) showSuccess(t("Comment resolved"), { label: t("Undo"), run: () => void undoResolve(here) });
    // Nothing is left to undo.
    else if (notice.action) setNotice("");
    if (!resolving) return;
    if (!here) {
      // The row took the keyboard with it.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        (below && listRef.current?.querySelector<HTMLElement>(`.comment-summary[data-thread-id="${CSS.escape(below)}"]`) || listRef.current)?.focus({ preventScroll: true });
      });
      return;
    }
    if (feed.getState().selected?.thread.id !== id) return;
    if (next) await chooseById(next); else closeThread();
  }
  async function undoResolve(show: boolean) {
    const resolved = feed.getState().undo;
    if (!resolved || occupied()) return;
    if (show) choose(resolved);
    await feed.setEnded(resolved, false);
  }
  // The rows keep the same handlers, so that a list of many comments is not drawn anew with every key.
  const latest = useRef({ choose, toggleResolved });
  useEffect(() => { latest.current = { choose, toggleResolved }; });
  const chooseRow = useCallback((detail: CommentThreadDetail) => latest.current.choose(detail), []);
  const resolveRow = useCallback((detail: CommentThreadDetail) => void latest.current.toggleResolved(detail), []);
  function step(by: 1 | -1) {
    const next = selected ? at < 0 ? undefined : way[at + by] : way[0];
    if (next) void chooseById(next);
  }

  const canCreate = Boolean(access?.canCreate) && !props.historical;
  const textSelectionChanged = props.onTextSelectionChange;
  useEffect(() => {
    textSelectionChanged?.(visible && canCreate && !writing.uploading && !busy, t("Add comment"));
    return () => textSelectionChanged?.(false, t("Add comment"));
  }, [visible, canCreate, writing.uploading, busy, textSelectionChanged, t]);
  const eligibleShares = options.shares.filter(item => item.active && (item.mode === "comment" || item.mode === "edit") && item.versionIds?.includes(scope.versionId));
  /** The discussion for a comment whose position is being chosen. */
  const chosenScope = useRef<CommentScope | null>(null);
  /** The window has no room for a card beside the panel, so only one of them is open. */
  const crowded = () => sheet || !isRoomy(window.innerWidth);
  /** Shows where the text is being written: beside its place, in its thread, or at the foot of the list. */
  function showWriting(next: Target) {
    if (next.kind !== "create") { feed.select(next.thread); return; }
    const wholePage = next.anchor.kind === "document";
    feed.select(null);
    if (wholePage) setOpen(true); else if (crowded()) setOpen(false);
  }
  const resumeDraft = useEffectEvent(async () => {
    const firstLook = writing.drafts === null, carried = takeUnderway(scope.siteId);
    const params = new URLSearchParams(window.location.search), named = params.get("draft");
    const thread = new URLSearchParams(window.location.hash.slice(1)).get("comment") || params.get("thread");
    // Always list the drafts. After a deliberate close only an explicit request can bring one back.
    const automatic = !props.panelDismissed || !!(named || carried || thread);
    const resuming = composer.restore(draft => automatic && mayOffer(draft) && (!(named ?? carried) || draftKey(draft) === (named ?? carried)) && (!thread || draft.threadId === thread)
      && opensHere(draft.scope, scope, overviewAllowed) && (draft.kind !== "create" || draft.scope.versionId === scope.versionId), source, viewerUserId);
    if (firstLook && automatic && composer.getState().drafts?.some(mayOffer)) setOpen(true);
    const resumed = await resuming;
    if (!resumed) {
      const left = composer.getState().drafts?.find(draft => draftKey(draft) === carried);
      // A reply becomes a comment for everybody here only when its writer asks for it.
      if (left?.kind === "create" && !left.requestId && left.body.trim() && movesHere(left)) goOn(left);
      return;
    }
    showWriting(resumed);
    if (resumed.kind !== "create") locateRef.current?.(resumed.thread);
    if (composer.getState().saved) forgetNamedDraft(replaceBrowserUrl);
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (accessKnown) void resumeDraft(); }, [accessKnown, composer]);

  const openLinked = useEffectEvent((detail: CommentThreadDetail) => {
    if (!opensHere(detail.space, scope, overviewAllowed)) {
      setOpen(true);
      setNotice(t("This comment belongs to another version or link. Open the link it was written on."));
      return;
    }
    handledInitial.current = detail.thread.id;
    if (composer.getState().uploading) return;
    floating.reveal();
    if (target && (target.kind === "create" || target.thread.thread.id !== detail.thread.id)) composer.leave();
    show(detail);
    onLocateThread?.(detail);
  });
  useEffect(() => {
    if (!initialThreadId) { handledInitial.current = null; return; }
    if (!accessKnown || handledInitial.current === initialThreadId || restoringDraft) return;
    let current = true;
    source.thread(initialThreadId).then(detail => { if (current) openLinked(detail); }, cause => { if (current) setNotice(explain(cause, written, true)); });
    return () => { current = false; };
  }, [initialThreadId, restoringDraft, source, explain, accessKnown, setNotice, overviewAllowed]);

  /** A discussion that goes away by itself takes the keyboard along. It comes to the list. */
  const reading = useRef(false);
  useEffect(() => {
    const left = reading.current && !selected;
    reading.current = Boolean(selected);
    if (!left) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected]);

  // Whoever followed a link to a discussion waits for it, so a failed look says so and offers to try again.
  const lostOnTheWay = Boolean(initialThreadId) && !accessKnown && !state.denied && state.problem?.from === "read";
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (lostOnTheWay) setOpen(true); }, [lostOnTheWay]);

  /** A new comment about a place stands beside it. Every other text has a box in the panel or in its thread. */
  const pinned = target?.kind === "create" && target.anchor.kind !== "document" ? target.anchor : null;
  const writingKey = target?.kind === "create" ? draftKey(target) : null;
  /** The texts for a place in this version that wait to be finished. Their list is new with every change, so it is compared by what it says. */
  const waiting = `[${(offered || []).filter(draft => draft.kind === "create" && draft.anchor && draft.anchor.kind !== "document"
    && draft.scope.versionId === scope.versionId && mayContinue(draft) && draftKey(draft) !== writingKey).map(draft => JSON.stringify(draft)).join()}]`;
  const allShown = useMemo(() => drawnPins(everyPin, selected, JSON.parse(waiting) as PlacedDraft[]), [selected, everyPin, waiting]);
  useEffect(() => {
    // The first ones matter most, because the page only takes so many.
    onMarkersChange?.([...pinned ? [{ threadId: DRAFT_PLACE, anchor: pinned }] : [],
      ...allShown.map(({ id, anchor, versionId }) => ({ threadId: id, anchor, versionId }))], visible);
  }, [allShown, pinned, visible, onMarkersChange]);
  /** While the reader looks at a filtered list, the pins it leaves out step back. With more to load, nobody knows which. */
  const faint = useMemo(() => leftOut(open && filtered && state.drawn && !state.hasMore ? everyPin : [], listed), [open, filtered, state.drawn, state.hasMore, everyPin, listed]);
  const stopSelection = props.onCancelSelection;
  useEffect(() => {
    if (!visible && selecting) stopSelection?.();
  }, [visible, selecting, stopSelection]);
  const stopChoosing = useEffectEvent(() => { cancel(); setNotice(t(state.denied ? GONE : "New comments are off here.")); });
  const pointless = selecting && !canCreate && (state.denied || accessKnown);
  useEffect(() => { if (pointless) stopChoosing(); }, [pointless]);
  /** Writing may start while the discussions still catch up with an earlier change; only sending waits for them. */
  function begin(next: Target, from?: Draft) {
    if (!composer.open(next, from)) return false;
    chosenScope.current = null;
    dismissInitial();
    feed.clearProblem();
    setSelecting(false);
    showWriting(next);
    return true;
  }
  const acceptAnchor = useEffectEvent((anchor: CommentAnchor) => {
    if (!canCreate || busy || !begin({ kind: "create", anchor, scope: chosenScope.current ?? scope })) return;
    floating.reveal();
  });
  useEffect(() => {
    if (selectedAnchor) acceptAnchor(selectedAnchor);
  }, [selectedAnchor]);
  /** Another version or discussion is about to replace this page. */
  const beforeScopeChange = useEffectEvent((event: Event) => {
    const automatic = event instanceof CustomEvent && event.detail?.automatic === true;
    if (writing.uploading || (automatic && !nothingToLose)) event.preventDefault();
    else if (!automatic && !composer.save()) { event.preventDefault(); setOpen(true); }
    else setUnderway(scope.siteId, written ? keyOf(target) : null);
  });
  useEffect(() => {
    const before = (event: Event) => beforeScopeChange(event);
    window.addEventListener("reslope:before-comment-scope-change", before);
    return () => window.removeEventListener("reslope:before-comment-scope-change", before);
  }, []);
  // A refused reader is offered no drafts, but may still be writing.
  const nothingToLose = offered?.length === 0 && (!props.historical || closedNow) && writing.uploads.length === 0 && !(outlasting && started) && !selecting && !pinned;
  useEffect(() => { if (nothingToLose) window.dispatchEvent(new Event("reslope:comment-draft-cleared")); }, [nothingToLose]);

  /** Stops writing or choosing a place. The text stays as a draft. */
  function cancel() {
    if (changing()) return;
    chosenScope.current = null;
    composer.leave();
    if (orphan) feed.select(null);
    dismissInitial();
    setSelecting(false);
    props.onCancelSelection?.();
    if (selected) focusThread(); else focusTrigger();
  }
  function discard() {
    chosenScope.current = null;
    composer.discard();
    props.onCancelSelection?.();
    if (selected) focusThread(); else focusTrigger();
  }
  const wholePage: CommentAnchor = { kind: "document", schemaVersion: 1, filePath };
  /** Lets the reader point at a place in the page. `moving`: the text written so far goes there with them. */
  function choosePlace(place: CommentScope, moving = false) {
    if (changing() || (!moving && occupied()) || !(moving ? composer.reposition() : composer.leave())) return;
    if (!moving) { dismissInitial(); feed.clearProblem(); feed.select(null); }
    chosenScope.current = place;
    if (crowded()) setOpen(false);
    setSelecting(true);
    props.onStartSelection?.();
  }
  function startComment() {
    if (!canCreate) return;
    if (props.onStartSelection) choosePlace(scope);
    else begin({ kind: "create", anchor: wholePage, scope });
  }

  const openRuntimeComposer = useEffectEvent((place?: CommentComposerTarget) => {
    const filePath = props.runtimeFilePath;
    if (!filePath || !canCreate || target || selecting || busy) return false;
    const anchor: CommentAnchor = place ? { ...place, filePath } : { schemaVersion: 1, kind: "document", filePath };
    floating.reveal();
    begin({ kind: "create", anchor, scope });
    return true;
  });
  const { runtimeComposer: runtimeComposerRef } = props;
  useEffect(() => {
    if (!runtimeComposerRef) return;
    const open = (target?: CommentComposerTarget) => openRuntimeComposer(target);
    runtimeComposerRef.current = open;
    return () => { if (runtimeComposerRef.current === open) runtimeComposerRef.current = null; };
  }, [runtimeComposerRef]);

  async function submit() {
    // The text is for a version that is over. The reader looks at the new one before it is sent there.
    if (newer && moves) { showNewer(); return; }
    if (held || closedNow) return;
    let shown = false;
    await feed.occupy(async () => {
      feed.clearProblem();
      setUnsentCause(null);
      const unsent = composer.getState().uploads.length;
      let opened: CommentThreadDetail | null | undefined;
      try { opened = await composer.send(); }
      catch (cause) {
        if (!import.meta.env.VITE_DESKTOP && cause instanceof CommentRequestError && cause.status === 401) setSignedOut({ access: feed.getState().access });
        setUnsentCause(cause);
        // The comment is there after all, and the text has become an edit of it.
        const { target: now } = composer.getState();
        if (now?.kind === "edit" && target?.kind !== "edit") { props.onCancelSelection?.(); feed.select(now.thread); }
        throw cause;
      }
      // Nothing was sent, or the reader has left the page meanwhile.
      if (opened === undefined || !workspaceRef.current) return;
      setSignedOut(null);
      props.onCancelSelection?.();
      if (unsent) setNotice(t(unsent === 1 ? "Sent without the image that could not be uploaded." : "Sent without {count} images that could not be uploaded.", { count: unsent }));
      if (opened) {
        if (view === "resolved") setView("open");
        feed.select(opened);
        onLocateThread?.(opened);
      }
      // The field that had the keyboard is gone or was locked.
      requestAnimationFrame(() => { if (document.activeElement === document.body) (threadRef.current ?? listRef.current)?.focus({ preventScroll: true }); });
      shown = true;
    });
    // The comment is there, so nobody waits for the list before they go on or close it.
    if (shown) await feed.refresh();
  }
  async function like() {
    const failed = t("Could not confirm your like. Try again.");
    try {
      const loved = await pressLike();
      if (notice.text === failed) setNotice("");
      return loved;
    } catch { setNotice(failed); return false; }
  }

  function closePanel() {
    if (changing()) return;
    // An open thread gives the keyboard back to its pin.
    if (inside) closeThread(); else focusTrigger();
    if (target?.kind === "create" && !pinned) composer.leave();
    dismissInitial();
    props.onPanelDismissedChange?.(true);
    setOpen(false);
  }
  function openPanel() {
    if ((pinned || selecting) && crowded()) cancel();
    props.onPanelDismissedChange?.(false);
    setOpen(true);
  }
  /** Something stands over the page. In a sheet that includes the list, a new comment and the choice of its place. */
  useBackStep(thread !== null || (sheet && (open || selecting || pinned !== null)), () => {
    if (changing()) return false;
    if (sheet && (selecting || pinned)) cancel(); else if (sheet) closePanel(); else closeThread();
    // Nobody saw it, so the reader means to leave.
    if (!visible) window.history.back();
    return true;
  });
  /** Goes back one step: out of the choice of a place or the text, then the thread, then the panel. Answers whether there was one. */
  function goBack() {
    if (selecting || (target && target.kind !== "reply")) cancel();
    else if (thread) closeThread();
    else if (open) closePanel();
    else return false;
    return true;
  }
  /** Answers whether the shortcut meant something here. */
  const press = useEffectEvent((key: PreviewKey | "resolve"): boolean => {
    if (!visible) return false;
    if (key === "close") return goBack();
    if (key === "comment") { if (!canCreate) return false; startComment(); }
    else if (key === "pins") setPins(!pins);
    else if (key === "next") step(1);
    else if (key === "previous") step(-1);
    else if (!selected) return false;
    else if (key === "reply") { if (selected.permissions.canReply) begin({ kind: "reply", thread: selected }); }
    else if (selected.permissions.canResolve && selected.thread.resolution.status === "open") void toggleResolved(selected);
    return true;
  });
  const { shortcuts: shortcutsRef } = props;
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const key = shortcutOf(event);
      if (key && press(key)) event.preventDefault();
    };
    const pressedInPage = (key: PreviewKey) => void press(key);
    document.addEventListener("keydown", down);
    if (shortcutsRef) shortcutsRef.current = pressedInPage;
    return () => {
      document.removeEventListener("keydown", down);
      if (shortcutsRef?.current === pressedInPage) shortcutsRef.current = null;
    };
  }, [shortcutsRef]);

  const mayComment = access?.canRead || access?.canCreate || (access?.needsLogin && !viewerUserId && auth.oidcEnabled);
  const signIn = access?.needsLogin && !access.isAuthenticated && auth.oidcEnabled && <CommentSignIn onRefresh={() => void feed.refresh()} busy={loading} draft={written || Boolean(offered?.length)} />;
  /** Why this person cannot write here, in words that tell no more than the missing box does. */
  const closed = !access || canCreate || signIn || props.historical ? null
    : t(scope.entry.kind === "share" ? "Comments are off for this link." : access.canRead ? "New comments are off here." : CLOSED);
  const goesTo = target?.kind === "create" && target.scope.entry.kind === "share" ? target.scope.entry.shareId : "main";
  const destinations = [{ id: "main", label: t("Main discussion") },
    ...eligibleShares.map(({ id, label, source, createdAt }) => ({ id, createdAt, label: label || t(source === "publish" ? "Publication link" : "Shared discussion") })),
    ...(goesTo === "main" || eligibleShares.some(({ id }) => id === goesTo) ? [] : [{ id: goesTo, label: t("Unavailable discussion"), disabled: true }])];
  /** What the boxes have in common. */
  const box: Omit<ComposerFormProps, "kind" | "target" | "placeholder"> = {
    composer, writing, busy, dropping, refused: state.denied, held: held !== null || closedNow, waiting: restoringDraft, endpoint, shareToken,
    onSend: () => void submit(), onClose: cancel, onDiscard: discard,
    onAcceptConflict() { composer.acceptConflict(); feed.clearProblem(); },
    onReposition: props.onStartSelection && target?.kind === "create" ? () => choosePlace(target.scope, true) : undefined,
    notices: <>
      {replaced ? <p className={cn("comment-newer m-0 flex flex-wrap items-center justify-between gap-2", bodyText)} role="status">
        <span className="min-w-0 flex-[1_1_12rem]">{replaced}</span><Button variant="secondary" size="sm" onClick={showNewer}>{t("Show new version")}</Button>
      </p> : held ? <p className={cn("comment-held", errorText)} role="alert">{t(held) + " " + t(KEPT)}</p>
        : error && <p className={cn("comment-error", errorText)} role="alert">{error}{state.problem?.cause === unsentCause && mayPass(unsentCause) &&
        <> <Button variant="secondary" size="xs" className="comment-send-again ms-1" aria-disabled={busy || undefined} onClick={() => { if (!busy) void submit(); }}>{t("Try again")}</Button></>}</p>}
      {needsReauthentication && auth.oidcEnabled && <CommentSignIn onRefresh={() => void feed.refresh()} busy={loading} draft={written || Boolean(offered?.length)} />}
    </>,
    destination: target?.kind === "create" && overviewAllowed && destinations.length > 1 &&
      <CommentDestination disabled={busy || writing.uploading} value={goesTo} options={destinations} onChange={id => {
        if (!composer.moveTo({ ...scope, entry: id === "main" ? { kind: "main" } : { kind: "share", shareId: id } })) return;
        forgetNamedDraft(replaceBrowserUrl);
        feed.clearProblem();
      }} />,
  };

  const inThread = target && target.kind !== "create" && target.thread.thread.id === thread?.thread.id ? target : null;
  /** A comment on the whole page, written under the list. */
  const onPage = target?.kind === "create" && !pinned && !low;
  /** A reply or a new comment is written in a sheet above the keyboard. */
  const typing = visible && sheet && keyboard && (pinned !== null || inThread?.kind === "reply" || onPage);
  useRoomToWrite(typing, () => {
    const marker = pinned ? { threadId: DRAFT_PLACE, anchor: pinned } : selected && { threadId: selected.thread.id, anchor: selected.thread.anchor };
    if (marker && places?.getState().some(({ threadId }) => threadId === marker.threadId)) props.onRevealPlace?.(marker);
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  });
  const editing = inThread?.kind === "edit" ? inThread.message.id : null;
  const [before, after] = selected ? [selected.space.versionId, selected.thread.resultVersionId].map(id => versions.find(version => version.id === id)) : [];
  const askedAuthor = selected?.messages.items[0]?.authorDisplayName;
  const conversation = thread && <>
    {selected ? <>
    <ThreadHeader detail={selected} source={threadSource(selected, options, t)} at={at} count={way.length} busy={busy} onStep={step}
      onBack={inside ? () => { closeThread(); setOpen(true); } : undefined} onOpenPanel={() => { setOpen(true); focusThread(); }} onClose={closeThread}
      onToggleResolved={() => void toggleResolved(selected)} menu={<>
        {viewerUserId && <FollowDiscussion key={selected.thread.id} endpoint={`${endpoint}/${selected.thread.id}`} shareToken={shareToken} />}
        {props.renderThreadActions?.(selected, Boolean(access?.canAggregate))}
      </>} />
    <div className={cn("thread-scroll min-h-0 flex-auto in-data-[detent=typing]:max-h-28 overflow-auto overscroll-contain px-3 pt-3 pb-1 focus-visible:outline-0", givesWay)} ref={threadRef} tabIndex={-1}>
      {error && !target && <p className={cn("comment-error mb-3", errorText)} role="alert">{error}</p>}
      <ThreadView key={selected.thread.id} detail={selected} unreadReplies={unreadReplies} elsewhere={selected.space.versionId !== previewVersion}
        userId={viewerUserId || undefined} busy={busy} endpoint={endpoint} shareToken={shareToken} query={filters.search}
        notification={props.initialThreadId === selected.thread.id ? props.notification : undefined}
        notices={props.locationNotice} editing={editing ? { messageId: editing, form: <ComposerForm {...box} kind="edit" target={target} placeholder={t("Edit comment")} /> } : undefined}
        actions={{
          edit: message => begin({ kind: "edit", thread: selected, message }),
          remove: message => setDeleting({ detail: selected, message }),
          toggleResolved: () => void toggleResolved(selected),
          moreReplies: feed.loadReplies,
          react: (message, emoji, reacted) => void feed.react(selected, message, emoji, reacted),
          locate: onLocateThread && (() => onLocateThread(selected)),
          openOriginal: props.onOpenOriginal && selected.originalVersion?.preview ? () => props.onOpenOriginal!(selected) : undefined,
          compare: floating.compare && before && after && before !== after ? () => floating.compare!([before, after]) : undefined,
        }} />
      {deleting && <DeleteConfirm key={deleting.message.id} busy={busy} onCancel={() => {
        setDeleting(null);
        threadRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(deleting.message.id)}"] .comment-message-menu`)?.focus();
      }} onDelete={async () => {
        if (writing.uploading || !await feed.remove(deleting.detail, deleting.message)) return;
        setDeleting(null);
        threadRef.current?.focus({ preventScroll: true });
      }} />}
    </div>
    </> : <div className={cn("flex items-center justify-between ps-4 pe-2 pt-2 font-medium", bodyText)}>{t(orphan?.kind === "edit" ? "Edit comment" : "Reply")}
      <Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} onClick={cancel}><X /></Button></div>}
    {editing && !selected && <div className="flex-none p-2"><ComposerForm {...box} kind="edit" target={target} placeholder={t("Edit comment")} /></div>}
    {!editing && (thread.permissions.canReply || (held && inThread)
      ? <ComposerForm {...box} key={thread.thread.id} kind="reply" target={inThread} placeholder={askedAuthor ? t("Reply to {name}…", { name: askedAuthor }) : t("Reply…")}
        onStart={() => begin({ kind: "reply", thread })} />
      : signIn)}
  </>;

  function goOn(draft: Draft) {
    if (mayContinue(draft)) begin({ kind: "create", anchor: draft.anchor!, scope: draft.scope });
    else if (canCreate && movesHere(draft)) {
      const waits = offered?.some(other => draftKey(other) === draftKey({ kind: "create", anchor: wholePage, scope }));
      if (!begin({ kind: "create", anchor: wholePage, scope }, draft)) return;
      if (waits) setNotice(t("Send or discard this comment first. Your other draft is kept."));
      else if (draft.kind === "reply") setNotice(t("Your reply is now a comment on the whole page."));
      else if (draft.attachments?.length) setNotice(t("Your images stayed with the earlier version. Add them again."));
    } else setNotice(t(GONE) + " " + t(KEPT));
  }
  const pressPin = ({ id, draft }: Pin) => { if (draft) goOn(draft); else void chooseById(id); };
  const closeSearch = () => {
    setSearching(false);
    changeFilters({ search: "" });
    // The field goes away, so the keyboard returns to the button that opened it.
    workspaceRef.current?.querySelector<HTMLElement>(".comment-search-toggle")?.focus();
  };
  const bar = <ListBar counts={counts} news={news.length > 0} view={view} setView={next => { setView(next); listTop.current = 0; listRef.current?.scrollTo({ top: 0 }); }}
    filters={filters} change={changeFilters} unread={unread.threads.size} answered={answered} searching={searching} closeSearch={closeSearch} />;
  const saved = !target && offered && offered.length > 0 && <SavedDrafts drafts={offered} page={appPath(`/s/${encodeURIComponent(slug)}`)} scope={scope}
    here={draft => movesHere(draft) || (draft.kind === "create" && draft.scope.versionId === scope.versionId)} onLeave={composer.save} onOpen={goOn} />;
  const footer = <div className={cn("comment-panel-footer grid flex-none grid-cols-[minmax(0,1fr)] gap-2 border-t border-border p-3 empty:hidden max-sm:pb-[max(var(--space-3),env(safe-area-inset-bottom))]", low && "-mx-4 mt-auto -mb-2", low && (target?.kind === "create" || import.meta.env.VITE_DESKTOP) && !pinned && "sticky -bottom-2 z-1 bg-card")}>
    {!sheet && handedOver.length > 0 && <AgentHandoff pins={handedOver} slug={slug} address={window.location.origin + appPath(`/s/${encodeURIComponent(slug)}`)} />}
    {canCreate || ((outlasting || held) && target?.kind === "create" && !pinned) ? <ComposerForm {...box} kind="create" target={target?.kind === "create" && !pinned ? target : null} placeholder={t("Comment on the whole page…")}
      onStart={() => begin({ kind: "create", anchor: wholePage, scope })} />
      : signIn || (closed && access?.canRead && rows.length > 0 && <p className={cn("comment-closed m-0", quietText)}>{closed}</p>)}
  </div>;
  const list = <>
    <div className="comment-panel-header flex-none touch-none px-4 pt-0.5 in-data-[mode=float]:cursor-grab">
      <ListHeading view={view} searching={searching} onSearch={() => { if (searching) closeSearch(); else setSearching(true); }}
        add={canCreate && <Button variant="ghost" size="sm" iconOnly className="comment-start" aria-label={t("Add comment")} aria-pressed={selecting} title={t("Add comment (C)")}
          onClick={() => { if (selecting) cancel(); else startComment(); }}><MessageSquarePlus /></Button>}
        menu={<ListMenu view={view} filters={filters} change={changeFilters} everyDiscussion={overviewAllowed}
          pins={pins} setPins={setPins} unread={{ any: unread.any, markAllRead: () => void unread.markAllRead().catch(feed.report) }} />} />
      {!low && !typing && bar}
    </div>
    {!low && !typing && saved}
    <div className={cn("comment-panel-content min-h-0 flex-1 overflow-auto overscroll-contain px-4 pb-2 focus-visible:outline-0", givesWay, low && "flex flex-col *:flex-none", typing && !low && "hidden")} tabIndex={-1} ref={listRef}
      onScroll={event => { listTop.current = event.currentTarget.scrollTop; }}>
      {low && <>{bar}{saved}</>}
      {scope.entry.kind === "share" && <p className={cn("mt-2 mb-0", quietText)}>{t("This link has its own comments. Readers of other links do not see them.")}</p>}
      {error && (!target || (state.denied && !outlasting)) && !selected && <div className="comment-error my-3">
        {replaced ? <Banner actions={<Button variant="secondary" size="sm" onClick={showNewer}>{t("Show new version")}</Button>}>{replaced}</Banner> : <Banner tone="danger" announce="assertive" again={state.problem?.from === "read" && mayPass(state.problem.cause) && !loading ? () => void feed.refresh() : undefined}>{error}</Banner>}
      </div>}
      {state.arrived > 0 && <Button variant="ghost" size="sm" className="comment-updates mt-2 w-full bg-(--color-accent-subtle)" onClick={() => void feed.refresh()}>
        {t(state.arrived === 1 ? "1 new comment" : "{count} new comments", { count: state.arrived })}
      </Button>}
      {loading && !state.drawn && rows.length === 0 && <Waiting picture className="grid gap-4 pt-3" />}
      {view === "activity" ? <>
        <ActivityFeed items={happened.map(item => openedNew.has(item.id) ? { ...item, fresh: true } : item)} slug={slug}
          onChoose={chooseRow} />
        <LoadMore feed={feed} state={state} />
      </> : <DiscussionList feed={feed} state={state} counts={counts} rows={listed} filters={filters} options={options} filePath={filePath} shownVersion={previewVersion}
        unread={unread.threads} selectedId={selected?.thread.id} onChoose={chooseRow} onResolve={resolveRow}
        closed={closed ?? (signIn ? t("Sign in to write the first one.") : undefined)} />}
      {closed && !access?.canRead && <p className={cn("comment-closed my-3 text-(--color-text-secondary)", bodyText)}>{closed}</p>}
      {low && footer}
    </div>
    {!low && footer}
  </>;

  /** Files dropped anywhere on the comments go to the text being written, or start one in what is open. */
  const mayAttach = !busy && !restoringDraft && Boolean(target || (selected ? selected.permissions.canReply : panel && canCreate));
  function attach(files: File[]) {
    if (target || begin(selected ? { kind: "reply", thread: selected } : { kind: "create", anchor: wholePage, scope })) composer.addImages(files);
  }
  const newComment = <ComposerForm {...box} kind="create" target={target} placeholder={t("Add a comment…")} />;
  return (
    <div ref={workspaceRef} tabIndex={-1} className="comment-workspace"
      data-thread={visible && Boolean(thread || pinned) || undefined} data-panel={visible && panel ? "open" : "closed"}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files") || !mayAttach) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropping(false); }}
      onDrop={event => {
        setDropping(false);
        const files = [...event.dataTransfer.files];
        if (!files.length || !mayAttach) return;
        // Otherwise the browser would leave the page and show the file.
        event.preventDefault();
        attach(files);
      }}>
      {floating.indicatorSlot && createPortal(<ActivityDot items={happened} count={unreadCount} total={unread.hasMore ? null : unread.threads.size + news.length} quiet={showing} />, floating.indicatorSlot)}
      <ReaderActions slot={floating.actionSlot} folded={Boolean(floating.home)} bar={floating.bar} trigger={trigger} like={engaged ? { ...liking, onPress: like } : undefined}
        comments={mayComment || (visible && panel) ? { shown: visible && panel, open: counts?.open ?? null, total, unread: unreadCount, news: unread.threads.size > 0,
          press: () => { floating.reveal(); if (visible && panel) closePanel(); else openPanel(); } } : accessKnown ? null : undefined} />
      {places && visible && <CommentPins places={places} pins={allShown} faint={faint} selectedId={selected?.thread.id} shownVersion={previewVersion} unread={unread.threads}
        shown={pins} passive={selecting} onChoose={pressPin} />}
      <Exit hidden={!visible}>{selecting ? <div className={cn("comment-selection", bannerClass)} role="status">
        {t(sheet ? "Tap the part you want to comment on." : "Click the part you want to comment on, or drag over an image. Esc cancels.")}
        <Button variant="secondary" size="sm" onClick={() => {
          props.onCancelSelection?.();
          begin({ kind: "create", anchor: wholePage, scope: chosenScope.current ?? scope });
        }}>{t("Whole page")}</Button>
        <Button variant="ghost" size="sm" iconOnly aria-label={t("Cancel")} onClick={cancel}><X /></Button>
      </div> : props.historical && <div className={cn("comment-selection comment-history-banner [:root:has(.activity-panel[data-mode=sheet][data-detent=full])_&]:hidden", bannerClass)} role="status">
        {t("This is the version of the comment")}
        <Button variant="secondary" size="sm" className="max-w-full whitespace-normal" onClick={props.onRestoreCurrent}>{t("Return to current version")}</Button>
      </div>}</Exit>
      <Exit hidden={!visible}>{panel && <ActivityPanel typing={typing} thread={inside ? thread.thread.id : null} close={closePanel}>
        <aside id="artifact-comments" className="comment-panel flex min-h-0 flex-1 in-data-[mode=sheet]:basis-auto flex-col overflow-hidden overscroll-contain" aria-label={t("Comments")}>{inside ? conversation : list}</aside>
      </ActivityPanel>}</Exit>
      <Exit hidden={!visible}>{thread && !inside && !pinned && <PlaceCard places={places} id={thread.thread.id} label={t("Comment thread")} stays={inThread !== null}
        onReturn={onLocateThread && (() => onLocateThread(thread))}>{conversation}</PlaceCard>}</Exit>
      <Exit hidden={!visible}>{pinned && (sheet ? <div className={cn("comment-composer-sheet transition-[translate] duration-(--duration-base) ease-(--ease-out) starting:[translate:0_100%] in-data-leaving:[translate:0_100%] in-data-leaving:duration-(--duration-fast) z-[calc(var(--layer-overlay)+1)] pt-3 ps-[max(var(--space-3),env(safe-area-inset-left))] pe-[max(var(--space-3),env(safe-area-inset-right))] pb-[calc(var(--space-3)+env(safe-area-inset-bottom))]", cardSurface, sheetPlace)}>{newComment}</div>
        : <PlaceCard places={places} id={DRAFT_PLACE} position={props.selectionPosition} label={t("New comment")} stays>{newComment}</PlaceCard>)}</Exit>
      <CommentToast />
    </div>
  );
}
