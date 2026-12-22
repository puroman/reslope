import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Ellipsis, MessageCircle, MessageCirclePlus, X } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import type { CommentAnchor, CommentComposerTarget, CommentMessage, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { sameCommentScope } from "@reslope/contracts/discussions/permissions";
import { Button, Dot, Pressable, Select } from "../design";
import { useUi } from "../runtime";
import { usePhone } from "../use-phone";
import "./comment-workspace.css";
import "./simple-thread.css";
import { ActivityDot } from "./activity-dot";
import { ActivityFeed } from "./activity-feed";
import { ActivityPanel } from "./activity-panel";
import { commentRequest, CommentRequestError } from "./comment-client";
import { CommentDestination } from "./comment-destination";
import { CommentResult } from "./comment-result";
import CommentSignIn from "./comment-sign-in";
import { CommentToast, useCommentToast } from "./comment-toast";
import { ComposerForm } from "./composer-form";
import { ACTIVITY_FILTERS, timeline, type ActivityFilter } from "./core/activity";
import type { Target } from "./core/composer";
import { draftKey, mayResume, type Draft } from "./core/drafts";
import { noFilters, opensHere, seesEveryDiscussion, type ListFilters } from "./core/view";
import { DiscussionList, ListTools, LoadMore, noOptions, threadSource, type ListOptions } from "./discussion-list";
import { useT } from "./locale";
import { LoveButton } from "./love-button";
import { QuickComment } from "./quick-comment";
import { SavedDrafts } from "./saved-drafts";
import { useCommentSession } from "./session";
import { DeleteConfirm, ThreadView } from "./thread-view";
import { useEngagement, useSights, useUnread } from "./use-activity";
import { useComposer } from "./use-composer";
import { useDiscussionFeed } from "./use-discussion-feed";
import { useVisibleArea } from "./use-visible-area";

export type CommentComposerRef = RefObject<((target?: CommentComposerTarget) => boolean) | null>;

export interface CommentWorkspaceProps {
  visible?: boolean;
  floating: { reveal: () => void; actionSlot?: HTMLElement | null; indicatorSlot?: HTMLElement | null; compare?: (versions: ReaderVersion[]) => void };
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
  onMarkersChange?: (markers: { threadId: string; anchor: CommentAnchor; versionId?: string }[], visible: boolean) => void;
  initialThreadId?: string;
  notification?: { notificationId: string; messageId: string };
  renderThreadContext?: (detail: CommentThreadDetail) => ReactNode;
  renderThreadActions?: (detail: CommentThreadDetail, canAggregate: boolean) => ReactNode;
  locationNotice?: ReactNode;
  onRestoreCurrent?: () => void;
  historical?: boolean;
  previewVersionId?: string;
  onDismissInitialThread?: () => void;
}
/** Takes a resumed draft out of the address, so that a reload does not bring it back again. */
function forgetNamedDraft(replaceBrowserUrl: (url: string | URL) => void) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("draft")) return;
  url.searchParams.delete("draft");
  replaceBrowserUrl(url.pathname + url.search + url.hash);
}

const UNAVAILABLE = "This discussion is no longer available with your current access. Your draft is preserved.";
const refusals: Record<number, string> = {
  401: "Sign in to comment. Your draft is preserved.",
  403: UNAVAILABLE, 404: UNAVAILABLE,
  409: "This discussion changed. Refresh it before trying again. Your draft is preserved.",
  429: "Too many requests. Wait a moment and try again.",
};
function explanation(cause: unknown) {
  const { status = 0, reason } = cause instanceof CommentRequestError ? cause : {};
  if (reason) return "An attached image is unavailable. Remove it and upload it again. Your draft is preserved.";
  return refusals[status] ?? "Could not save or load comments. Try again. Your draft is preserved.";
}

/** The discussions of one artifact. Another reader or artifact starts from a clean screen. */
export function CommentWorkspace(props: CommentWorkspaceProps) {
  const { auth } = useCommentSession();
  /** Who the server says is reading, once it disagrees with the page. */
  const [found, setFound] = useState<{ id: string | null } | null>(null);
  const viewerId = found ? found.id : auth.user?.id ?? null;
  return auth.loading ? null : <Discussions key={JSON.stringify([viewerId, props.scope.siteId])} {...props} viewerUserId={viewerId}
    onIdentityChange={id => setFound({ id })} />;
}

function Discussions(props: CommentWorkspaceProps & { viewerUserId: string | null; onIdentityChange: (userId: string | null) => void }) {
  const { slug, scope, filePath, shareToken, initialThreadId, selectedAnchor, viewerUserId, onIdentityChange, onLocateThread, onMarkersChange } = props;
  const t = useT();
  const { auth, replaceBrowserUrl } = useCommentSession();
  const { path: appPath } = useUi();
  const explain = useCallback((cause: unknown) => t(explanation(cause)), [t]);
  const { floating } = props;
  const visible = props.visible ?? true;
  const { notice, setNotice } = useCommentToast();
  const [filters, setFilters] = useState(noFilters);
  const changeFilters = useCallback((change: Partial<ListFilters>) => setFilters(before => ({ ...before, ...change })), []);
  const endpoint = appPath(`/api/sites/${encodeURIComponent(slug)}/comments`);
  const unreadRef = useRef<ReadonlySet<string>>(new Set());
  const { feed, source, state } = useDiscussionFeed({ endpoint, settingsEndpoint: appPath(`/api/sites/${encodeURIComponent(slug)}/comment-settings`),
    shareToken, viewerId: viewerUserId, scope, filters,
    page: {
      unreadByGuest: id => unreadRef.current.has(id),
      identityChanged: onIdentityChange,
      selectionLost: cause => setNotice(explain(cause)),
    } });
  const { access, rows, total, selected, loading, busy } = state;
  const { composer, writing } = useComposer({ comments: endpoint, source, shareToken, viewerId: viewerUserId, scope,
    refused: () => setNotice(t("Draft could not be saved on this device. Keep this page open.")) });
  const { target } = writing;
  const error = state.problem ? explain(state.problem.cause) : "";
  const [threadTools, setThreadTools] = useState<string>();
  const [quick, setQuick] = useState(false);
  const [open, setOpen] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("All");
  const [options, setOptions] = useState(noOptions);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useVisibleArea(workspaceRef);
  const listScroll = useRef(0);
  const [markers, setMarkers] = useState(true);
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
  const resultVersions = useMemo(() => overviewAllowed && options.versions.length ? options.versions : undefined, [overviewAllowed, options.versions]);
  const showing = open && visible;
  const engaged = Boolean(viewerUserId && !shareToken);
  const { versions, press: pressLike, ...liking } = useEngagement(slug, engaged, showing);
  const likes = liking.likes.activity;
  const byOthers = useMemo(() => [...(likes ?? []).filter(like => !like.own), ...versions.filter(({ actor }) => !actor?.own)], [likes, versions]);
  const unread = useUnread({ endpoint, scope, everyDiscussion: overviewAllowed, userId: access?.userId, shareToken, news: byOthers,
    enabled: Boolean(access?.canRead) && !state.denied, open: showing });
  const happened = timeline({ rows, versions, likes: likes ?? [], since: unread.since, unread: unread.threads, seen: unread.seen });
  const fresh = happened.filter(item => item.fresh), news = fresh.filter(({ kind }) => kind !== "Comments");
  const unreadCount = unread.messages.length + news.length;
  const loaded = selected?.messages.nextCursor ? new Set(selected.messages.items.map(message => message.id)) : null;
  const unreadReplies = loaded !== null && unread.messages.some(({ threadId, id }) =>
    threadId === selected?.thread.id && !loaded.has(id));
  useSights(listRef, showing, unread.see);
  /** What was new since the panel opened stays in its place until it closes. */
  const [openedNew, setOpenedNew] = useState<ReadonlySet<string>>(new Set());
  if (showing ? fresh.some(({ id }) => !openedNew.has(id)) : openedNew.size > 0) {
    setOpenedNew(new Set(showing ? [...openedNew, ...fresh.map(({ id }) => id)] : []));
  }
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
    const asked = new URLSearchParams(window.location.search).get("comments");
    if (asked === null) return;
    queueMicrotask(() => {
      if (asked === "all") changeFilters({ version: "all" });
      setOpen(true);
    });
  }, [changeFilters]);
  const previewVersion = props.previewVersionId ?? scope.versionId;
  const selectedInPreview = selected?.space.versionId === previewVersion;
  /** What the reader may continue here, or null while that is unknown. A refused reader is offered nothing until access returns. */
  const mayOffer = (draft: Draft) => mayResume(draft, scope, { everyDiscussion: overviewAllowed, versions: Boolean(access?.canReadVersions) });
  const offered = state.denied ? [] : writing.drafts && writing.drafts.filter(mayOffer);
  const restoringDraft = writing.restoring && !state.denied;
  function dismissInitial() {
    handledInitial.current = initialThreadId || null;
    props.onDismissInitialThread?.();
  }
  function focusPanel() {
    requestAnimationFrame(() => {
      if (!listRef.current) return;
      listRef.current.scrollTop = 0;
      if (!workspaceRef.current?.contains(document.activeElement) || !document.activeElement?.matches("textarea, input")) listRef.current.focus();
    });
  }
  function choose(detail: CommentThreadDetail) {
    if (busy || writing.uploading) return;
    composer.leave();
    setDeleting(null);
    props.onCancelSelection?.();
    listScroll.current = listRef.current?.scrollTop || 0;
    dismissInitial();
    focusPanel();
    feed.select(detail);
    setOpen(true);
    if (detail.space.versionId === previewVersion) onLocateThread?.(detail);
    const url = new URL(window.location.href);
    url.hash = new URLSearchParams({ comment: detail.thread.id }).toString();
    if (overviewAllowed && detail.space.versionId !== scope.versionId) url.searchParams.set("comments", "all");
    replaceBrowserUrl(url);
  }
  const chooseRef = useRef(choose);
  useEffect(() => { chooseRef.current = choose; });
  const chooseSummary = useCallback((detail: CommentThreadDetail) => chooseRef.current(detail), []);
  function backToList() {
    if (busy || writing.uploading) return;
    setThreadTools(undefined);
    const returnThread = selected?.thread.id;
    composer.leave();
    feed.select(null);
    setDeleting(null);
    dismissInitial();
    const url = new URL(window.location.href);
    url.hash = "";
    url.searchParams.delete("thread");
    replaceBrowserUrl(url);
    requestAnimationFrame(() => {
      if (listRef.current) { listRef.current.scrollTop = listScroll.current; (returnThread ? listRef.current.querySelector<HTMLButtonElement>(`[data-thread-id="${CSS.escape(returnThread)}"]`) ?? listRef.current : listRef.current).focus({preventScroll:true}); }
    });
  }
  const acceptExternalSelection = useEffectEvent((detail: CommentThreadDetail) => {
    if (writing.uploading) return;
    floating.reveal();
    if (target && (target.kind === "create" || target.thread.thread.id !== detail.thread.id)) composer.leave();
    props.onCancelSelection?.();
    setDeleting(null);
    focusPanel();
    feed.select(detail);
    setOpen(true);
  });
  const canCreate = Boolean(access?.canCreate);
  const textSelectionChanged = props.onTextSelectionChange;
  useEffect(() => {
    textSelectionChanged?.(visible && canCreate && !composing && !busy && !props.historical, t("Add comment"));
    return () => textSelectionChanged?.(false, t("Add comment"));
  }, [visible, canCreate, composing, busy, props.historical, textSelectionChanged, t]);
  const eligibleShares = options.shares.filter(item => item.active && (item.mode === "comment" || item.mode === "edit") && item.versionIds?.includes(scope.versionId));
  /** A list filtered by one share starts comments in that share's discussion. */
  const filteredScope: CommentScope = overviewAllowed && eligibleShares.some(item => item.id === filters.share)
    ? { ...scope, entry: { kind: "share", shareId: filters.share } } : scope;
  /** The discussion for a comment whose position is being chosen. */
  const chosenScope = useRef<CommentScope | null>(null);
  const resumeDraft = useEffectEvent(async () => {
    const firstLook = writing.drafts === null;
    const params = new URLSearchParams(window.location.search), named = params.get("draft");
    const thread = new URLSearchParams(window.location.hash.slice(1)).get("comment") || params.get("thread");
    const resuming = composer.restore(draft => mayOffer(draft) && (!named || draftKey(draft) === named) && (!thread || draft.threadId === thread)
      && opensHere(draft.scope, scope, overviewAllowed) && (draft.kind !== "create" || draft.scope.versionId === scope.versionId), source, viewerUserId);
    if (firstLook && composer.getState().drafts?.some(mayOffer)) setOpen(true);
    const resumed = await resuming;
    if (!resumed) return;
    if (resumed.kind !== "create") { feed.select(resumed.thread); locateRef.current?.(resumed.thread); }
    if (composer.getState().saved) forgetNamedDraft(replaceBrowserUrl);
    setOpen(true);
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (accessKnown) void resumeDraft(); }, [accessKnown, composer]);

  const openLinked = useEffectEvent((detail: CommentThreadDetail) => {
    if (!opensHere(detail.space, scope, overviewAllowed)) {
      setOpen(true);
      setNotice(t("This comment belongs to another version or discussion. Open its original review link."));
      return;
    }
    handledInitial.current = detail.thread.id;
    const thisVersion = detail.space.versionId === scope.versionId;
    if (overviewAllowed && !thisVersion) changeFilters({ version: "all" });
    acceptExternalSelection(detail);
    if (thisVersion || detail.originalVersion?.preview) onLocateThread?.(detail);
  });
  useEffect(() => {
    if (!initialThreadId) { handledInitial.current = null; return; }
    if (!accessKnown || handledInitial.current === initialThreadId || restoringDraft) return;
    let current = true;
    source.thread(initialThreadId).then(detail => { if (current) openLinked(detail); }, cause => { if (current) setNotice(explain(cause)); });
    return () => { current = false; };
  }, [initialThreadId, restoringDraft, source, explain, accessKnown, setNotice, overviewAllowed]);
  useEffect(() => {
    onMarkersChange?.(rows.map(({ thread, space }, index) => ({ number: index + 1, threadId: thread.id, anchor: thread.anchor, versionId: space.versionId })),
      visible && (markers || selecting));
  }, [rows, markers, selecting, visible, onMarkersChange]);
  const stopSelection = props.onCancelSelection;
  useEffect(() => {
    if (!visible && selecting) stopSelection?.();
  }, [visible, selecting, stopSelection]);
  const acceptAnchor = useEffectEvent((anchor: CommentAnchor) => {
    const place = chosenScope.current ?? scope;
    if (!canCreate || props.historical || busy || !composer.open({ kind: "create", anchor, scope: place })) return;
    chosenScope.current = null;
    floating.reveal();
    const inPlace = sameCommentScope(place, scope);
    setQuick(inPlace);
    setOpen(!inPlace);
    setSelecting(false);
  });
  useEffect(() => {
    if (selectedAnchor) acceptAnchor(selectedAnchor);
  }, [selectedAnchor]);
  /** Another version or discussion is about to replace this page. */
  const beforeScopeChange = useEffectEvent((event: Event) => {
    const automatic = event instanceof CustomEvent && event.detail?.automatic === true;
    if (writing.uploading || (automatic && (!offered || offered.length > 0 || props.historical))) event.preventDefault();
    else if (!automatic && !composer.save()) { event.preventDefault(); setOpen(true); }
  });
  useEffect(() => {
    const before = (event: Event) => beforeScopeChange(event);
    window.addEventListener("reslope:before-comment-scope-change", before);
    return () => window.removeEventListener("reslope:before-comment-scope-change", before);
  }, []);
  const nothingToLose = offered?.length === 0 && !props.historical;
  useEffect(() => { if (nothingToLose) window.dispatchEvent(new Event("reslope:comment-draft-cleared")); }, [nothingToLose]);

  const focusTrigger = () => (trigger.current?.offsetParent ? trigger.current : workspaceRef.current)?.focus();
  function cancel() {
    if (busy || writing.uploading) return;
    chosenScope.current = null;
    composer.leave();
    dismissInitial();
    setSelecting(false);
    props.onCancelSelection?.();
    focusTrigger();
  }
  function discard() {
    chosenScope.current = null;
    composer.discard();
    props.onCancelSelection?.();
  }
  /** Writing may start while the discussions still catch up with an earlier change; only sending waits for them. */
  function begin(next: Target, compact = false) {
    if (!composer.open(next)) return;
    chosenScope.current = null;
    dismissInitial();
    feed.clearProblem();
    setQuick(compact);
    if (!compact) setOpen(true);
  }
  const wholeFile: CommentAnchor = { kind: "document", schemaVersion: 1, filePath };
  /** Lets the reader point at a place in the page. The text they have written so far goes there with them. */
  function choosePosition(place: CommentScope) {
    if (busy || writing.uploading || !composer.reposition()) return false;
    chosenScope.current = place;
    setSelecting(true);
    props.onStartSelection?.();
    return true;
  }
  function startSelection(place: CommentScope) {
    if (!choosePosition(place)) return;
    dismissInitial();
    feed.clearProblem();
    setOpen(false);
  }

  const openRuntimeComposer = useEffectEvent((place?: CommentComposerTarget) => {
    const filePath = props.runtimeFilePath;
    if (!filePath || !canCreate || props.historical || target || selecting || busy) return false;
    const anchor: CommentAnchor = place ? { ...place, filePath } : { schemaVersion: 1, kind: "document", filePath };
    floating.reveal();
    begin({ kind: "create", anchor, scope }, !open);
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
    await feed.occupy(async () => {
      feed.clearProblem();
      let opened: CommentThreadDetail | null | undefined;
      try { opened = await composer.send(); }
      catch (cause) {
        setOpen(true);
        setQuick(false);
        if (cause instanceof CommentRequestError && cause.status === 401) setSignedOut({ access: feed.getState().access });
        throw cause;
      }
      // Nothing was sent, or the reader has left the page meanwhile.
      if (opened === undefined || !workspaceRef.current) return;
      setSignedOut(null);
      props.onCancelSelection?.();
      setOpen(true);
      if (opened) {
        feed.select(opened);
        onLocateThread?.(opened);
      }
      // The field that had the keyboard is gone or was locked.
      requestAnimationFrame(() => { if (document.activeElement === document.body) listRef.current?.focus({ preventScroll: true }); });
      await feed.refresh();
    });
  }
  async function like() {
    const failed = t("Could not update your like. Try again.");
    try {
      const loved = await pressLike();
      if (notice.text === failed) setNotice("");
      return loved;
    } catch { setNotice(failed); return false; }
  }
  /** On a phone the quick box would cover "Add comment", so it only writes replies there. */
  const phone = usePhone();
  const compact = quick && target?.kind !== "edit" && !(phone && target?.kind === "create") && !writing.text.images.length;
  const goesTo = target?.kind === "create" && target.scope.entry.kind === "share" ? target.scope.entry.shareId : "main";
  const destinations = [{ id: "main", label: t("Main discussion") },
    ...eligibleShares.map(({ id, label, source, createdAt }) => ({ id, createdAt, label: label || t(source === "publish" ? "Publication link" : "Shared discussion") })),
    ...(goesTo === "main" || eligibleShares.some(({ id }) => id === goesTo) ? [] : [{ id: goesTo, label: t("Unavailable discussion"), disabled: true }])];
  const form = target && !compact && <ComposerForm composer={composer} writing={writing} target={target} busy={busy} endpoint={endpoint} shareToken={shareToken}
    source={target.kind === "create" ? "" : threadSource(target.thread, options, t)}
    floating={target.kind === "create" && !open} position={props.selectionPosition ?? null}
    onSend={() => void submit()} onClose={cancel} onDiscard={discard}
    onAcceptConflict={() => { composer.acceptConflict(); feed.clearProblem(); }}
    onReposition={() => { if (target.kind === "create") choosePosition(target.scope); }}
    notices={<>
      {error && <p className="comment-error" role="alert">{error}</p>}
      {needsReauthentication && auth.oidcEnabled && <CommentSignIn onRefresh={() => void feed.refresh()} busy={loading} />}
    </>}
    destination={target.kind === "create" && overviewAllowed && destinations.length > 1 &&
      <CommentDestination disabled={busy || writing.uploading} value={goesTo} options={destinations} onChange={id => {
        if (!composer.moveTo({ ...scope, entry: id === "main" ? { kind: "main" } : { kind: "share", shareId: id } })) return;
        forgetNamedDraft(replaceBrowserUrl);
        feed.clearProblem();
      }} />} />;
  const replying = open && selected;
  const simple = Boolean(replying && threadTools !== selected.thread.id);
  const recipient = selected?.messages.items[0]?.authorDisplayName;
  const writable = replying ? selected.permissions.canReply : canCreate && !props.historical;
  const pinned = target?.kind === "create" && target.anchor.kind !== "document";
  function startQuick() {
    if (target) return;
    begin(replying ? { kind: "reply", thread: selected } : { kind: "create", anchor: wholeFile, scope }, true);
  }
  function closePanel() {
    if (selected) backToList();
    else if (!target) composer.leave();
    else if (!compact) cancel();
    dismissInitial();
    setOpen(false);
  }
  /** Escape goes back one step: out of the text or the choice of a position, then the discussion's tools, then the panel. */
  function escape() {
    if (target || selecting) cancel();
    else if (replying && !simple) {
      setThreadTools(undefined);
      workspaceRef.current?.querySelector<HTMLButtonElement>(".thread-tools")?.focus();
    } else {
      closePanel();
      focusTrigger();
    }
  }
  const mayComment = access?.canRead || access?.canCreate || (access?.needsLogin && !viewerUserId && auth.oidcEnabled);
  const [discussionName, discussionNote] = overviewAllowed ? ["All authorized discussions", "Each reply stays in its original discussion."]
    : scope.entry.kind === "main" ? ["Artifact discussion", "Comments follow this artifact’s access settings."]
      : ["Independent discussion", "Comments here are separate from the artifact and other links."];
  return (
    <div ref={workspaceRef} tabIndex={-1} className="comment-workspace" hidden={!visible} data-simple={simple || undefined}
      data-thread={visible && Boolean(replying || pinned) || undefined} data-panel={visible && open ? "open" : "closed"}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || !(target || selecting || open)) return;
        event.preventDefault();
        escape();
      }}>
      {floating.indicatorSlot && createPortal(<ActivityDot items={happened} count={unreadCount} quiet={showing} />, floating.indicatorSlot)}
      {floating.actionSlot && createPortal(<>
        {mayComment && <Button variant="ghost" size="sm" ref={trigger} aria-label={t("Comments")} aria-expanded={visible && open}
          disabled={busy} onClick={() => { floating.reveal(); if (visible && open) closePanel(); else setOpen(true); }}>
          <MessageCircle size={16} /><span>{total}</span>{!!unreadCount && <Dot label={t("Unread")} />}</Button>}
        {engaged && <LoveButton {...liking} onPress={like} />}
      </>, floating.actionSlot)}
      {visible && !selecting && (!target || compact) && writable && (replying || !phone) && <QuickComment composer={composer} writing={writing} busy={busy} waiting={restoringDraft}
        replyTo={replying ? { name: recipient } : null} takesFocus={!open || target?.kind === "reply"}
        onStart={startQuick} onSelect={!replying && props.onStartSelection ? () => startSelection(scope) : undefined}
        onMore={() => { startQuick(); setQuick(false); setOpen(true); }} onSend={() => void submit()} onClose={cancel} />}
      {selecting && <div className="comment-selection" role="status">
        {t("Click an element, or drag a region on an image or PDF. Esc cancels.")}
        <Button variant="secondary" size="sm" onClick={() => {
          props.onCancelSelection?.();
          setSelecting(false);
          begin({ kind: "create", anchor: wholeFile, scope: chosenScope.current ?? filteredScope });
        }}>{t("Whole file")}</Button>
        <Pressable aria-label={t("Cancel")} onClick={cancel}><X size={16} /></Pressable>
      </div>}
      {open && <ActivityPanel anchor={props.selectionPosition} visible={visible} thread={selected?.thread.id ?? null}
        close={() => { if (!writing.uploading) { closePanel(); trigger.current?.focus(); } }}>
        <aside id="artifact-comments" className="comment-panel" data-composing={!compact && target?.kind === "create" || undefined} aria-label={t("Comments")}>
          <div className="comment-panel-header">
            <p className="comment-scope-note">{t(discussionName)}<br /><small>{t(discussionNote)}</small></p>
            <div className="comment-panel-heading">
              {selected ? <Pressable aria-label={t("All comments")} onClick={backToList}><ArrowLeft size={16} />{t("Thread")}</Pressable>
                : <h2>
                  <span className="activity-filter">
                    <Select variant="ghost" aria-label={t("Filter activity")} value={activityFilter} onChange={event => setActivityFilter(event.target.value as ActivityFilter)}>
                      {ACTIVITY_FILTERS.map(kind => <option key={kind} value={kind}>{t(kind === "All" ? "Activity" : kind)}</option>)}
                    </Select>
                  </span> <small>{total}</small>
                </h2>}
              <div className="comment-header-actions">
                {selected && <Pressable className="thread-tools" aria-label={t("Discussion actions")} aria-expanded={!simple}
                  onClick={() => setThreadTools(simple ? selected.thread.id : undefined)}><Ellipsis size={20} /></Pressable>}
              </div>
            </div>
            {!selected && activityFilter === "Comments" && (
              <ListTools scope={scope} feed={feed} state={state} filters={filters} change={changeFilters} options={options} everyDiscussion={overviewAllowed}
                markers={markers} setMarkers={setMarkers} locked={writing.uploading}
                unread={{ any: unread.any, markAllRead: () => void unread.markAllRead().catch(feed.report) }} />
            )}
            {props.historical && <div className="comment-history-banner">
              {t("Viewing the original version")}
              <Pressable onClick={props.onRestoreCurrent}>{t("Return to current version")}</Pressable>
            </div>}
          </div>
          {!target && offered && offered.length > 0 && <SavedDrafts drafts={offered} page={appPath(`/s/${encodeURIComponent(slug)}`)} scope={scope}
            onLeave={composer.save} onOpen={draft => {
              const { entry } = draft.scope;
              if (canCreate && (sameCommentScope(draft.scope, scope) || (entry.kind === "share" && eligibleShares.some(({ id }) => id === entry.shareId)))) {
                begin({ kind: "create", anchor: draft.anchor!, scope: draft.scope });
              } else setNotice(t(UNAVAILABLE));
            }} />}
          <div className="comment-panel-content" tabIndex={-1} ref={listRef}>
            {error && !form && <p className="comment-error" role="alert">
              {error}
              {!selected && <Pressable disabled={loading} onClick={() => void feed.refresh()}>{t("Retry")}</Pressable>}
            </p>}
            {state.arrived > 0 && !selected && <Pressable className="comment-updates" onClick={() => void feed.refresh()}>
              {t("{count} new discussions", { count: state.arrived })}
            </Pressable>}
            {loading && !state.drawn && rows.length === 0 && !selected && <div role="status" className="comment-loading">{t("Loading comments…")}</div>}
            {selected ? (
              <>
                <ThreadView compact={simple} detail={selected} unreadReplies={unreadReplies} source={threadSource(selected, options, t)} historical={!selectedInPreview}
                  userId={viewerUserId || undefined} busy={busy} endpoint={endpoint} shareToken={shareToken} query={filters.search}
                  notification={props.initialThreadId === selected.thread.id ? props.notification : undefined}
                  menu={<>{props.renderThreadActions?.(selected, Boolean(access?.canAggregate))}{props.renderThreadContext?.(selected)}</>}
                  actions={{
                    reply: () => begin({ kind: "reply", thread: selected }, true),
                    edit: message => begin({ kind: "edit", thread: selected, message }),
                    remove: message => setDeleting({ detail: selected, message }),
                    toggleEnded: () => { if (!writing.uploading) void feed.setEnded(selected, selected.thread.resolution.status === "open"); },
                    moreReplies: feed.loadReplies,
                    react: (message, emoji, reacted) => void feed.react(selected, message, emoji, reacted),
                    locate: onLocateThread && (selectedInPreview || selected.originalVersion?.preview) ? () => onLocateThread(selected) : undefined,
                  }} />
                {!simple && <CommentResult key={selected.thread.id} detail={selected} endpoint={endpoint} token={shareToken}
                  busy={busy} versions={resultVersions} onError={cause => {
                    if (feed.getState().selected?.thread.id === selected.thread.id) feed.report(cause);
                  }} />}
                {selectedInPreview && props.locationNotice}
                {deleting && <DeleteConfirm key={deleting.message.id} busy={busy} onCancel={() => setDeleting(null)} onDelete={async () => {
                  if (writing.uploading || !await feed.remove(deleting.detail, deleting.message)) return;
                  setDeleting(null);
                  listRef.current?.focus({ preventScroll: true });
                }} />}
                {state.undo === selected.thread.id && <div className="comment-undo">
                  <Check size={14} />{t("Ended")}
                  <Pressable aria-disabled={busy || undefined} onClick={() => { if (!writing.uploading) void feed.setEnded(selected, false); }}>{t("Undo")}</Pressable>
                </div>}
              </>
            ) : activityFilter !== "Comments" ? <>
              <ActivityFeed items={happened.map(item => openedNew.has(item.id) ? { ...item, fresh: true } : item)} filter={activityFilter} slug={slug}
                onChoose={chooseSummary} onCompare={floating.compare} />
              <LoadMore feed={feed} state={state} />
            </> : (
              <DiscussionList feed={feed} state={state} filters={filters} options={options} userId={viewerUserId || undefined}
                unread={unread.threads} onChoose={chooseSummary} />
            )}
            {access && !access.canRead && viewerUserId && <p>{t("Comments are not available with your current access.")}</p>}
          </div>
          {form}
          {!target && !selected && <div className="comment-panel-footer">
            {activityFilter === "Comments" && canCreate && !props.historical && <Button variant="secondary" size="md" className="comment-add" onClick={() => {
              if (props.onStartSelection) startSelection(filteredScope);
              else begin({ kind: "create", anchor: wholeFile, scope: filteredScope });
            }}><MessageCirclePlus size={16} />{t(overviewAllowed ? "Add comment to main discussion" : "Add comment")}</Button>}
            {access?.needsLogin && !access.isAuthenticated && auth.oidcEnabled && <CommentSignIn onRefresh={() => void feed.refresh()} busy={loading} />}
          </div>}
        </aside>
      </ActivityPanel>}
      {target?.kind === "create" && !open && form}
      <CommentToast />
    </div>
  );
}
