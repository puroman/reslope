import { KeepApp } from "./keep-app";
import { ShortcutEditor, useShortcutLabel } from "./shortcut-editor";
import { SaveTemplate } from "./template-editor";
import type { ShellPage } from "./presentation";
import { Banner, Button, ButtonLink, ConfirmProvider, Dialog, InlineMenu, LucideProvider, Menu, MenuItem, MenuLinkItem, NativeDialog, Popover, PopoverClose, Separator, useToast } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import "@reslope/ui/reader/reader.css";
import "./floating-reader.css";
import { WearableDialog } from "./wearables/dialog";
import { PersonalData, useShareReview } from "./personal-data";
import { ReaderLivePanel } from "./reader-live-panel";
import { aloneInPlay, popup as atBar, ReaderBar, type MenuPlace } from "./reader-bar";
import { menuClass, popup as atGroup, ReaderGroup } from "./reader-group";
import { coverClass, stageWrapClass, viewerClass } from "./reader-frame";
import { cloneElement, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type ComponentProps, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useLoaderData, useLocation, useNavigate, useNavigationType, useRevalidator } from "react-router";
import { ArrowLeft, ArrowRight, Bell, ChevronDown, Download, Ellipsis, History, LayoutTemplate, Link2, LockKeyhole, Minimize2, Pencil, Pin, PinOff, Radio, Share, SquareArrowOutUpRight, Trash2, Watch, X } from "lucide-react";
import SiteDeleteDialog from "@reslope/ui/reader/site-delete-action";
import { useUpload } from "@reslope/ui/upload/use-upload";
import { PREVIEW_INTERACTION_EVENT, PREVIEW_SCROLL_EVENT, type ArtifactMetadata, type ReaderVersion } from "@reslope/contracts/browser";
import CommentWorkspace, { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import type { CommentComposerRef } from "@reslope/ui/comments/comment-workspace";
import { CommentSession } from "@reslope/ui/comments/session";
import { DataFreshness } from "@reslope/ui/data-freshness";
import { useUi } from "@reslope/ui/runtime";
import { usePins } from "@reslope/ui/feed/use-pins";
import ReaderPeople from "@reslope/ui/reader/reader-people";
import { ACCESS_ICONS } from "@reslope/ui/feed/artifact-card";
import { accessFromAudience, cardAccess, tableAccessLabel } from "@reslope/ui/feed/card-access";
import { useAudienceText } from "@reslope/ui/sharing/audience-text";
import RenameDialog from "@reslope/ui/reader/rename-dialog";
import SiteVersionWatcher from "@reslope/ui/reader/site-version-watcher";
import { requestArtifactRefresh, useArtifactRefresh } from "@reslope/ui/reader/artifact-refresh";
import { useFrameMessage } from "@reslope/ui/reader/frame-message";
import PreviewNavigation from "@reslope/ui/reader/preview-navigation";
import PackageNavigation from "@reslope/ui/reader/package-navigation";
import RecentTracker from "@reslope/ui/feed/recent-tracker";
import { OFFICIAL_CHANGED, siteNow } from "@reslope/ui/reader/site-data";
import VersionHistory, { useVersions } from "@reslope/ui/reader/version-history";
import { DownloadDialog } from "@reslope/ui/reader/site-download";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { usePhone } from "@reslope/ui/use-phone";
import SharePanel from "@reslope/ui/sharing/share-panel";
import { useViewerReturnHref } from "@reslope/ui/reader/viewer-navigation";
import { lastListing } from "@reslope/ui/reader/viewer-return";

import { bindPreviewLocation, previewLocationTarget } from "./reader-preview-location";
import { loadGalleryImage } from "./raster-gallery";
import { bindArtifactHost, type SaveProtection, type SaveState } from "@reslope/artifact-host";
import { SaveNotice } from "./save-notice";
import { useMoves } from "./moves";
import { useReaderCanvas } from "./reader-canvas";
import { ReaderSidebar } from "./reader-sidebar";
import { useRuntimeDownload } from "./runtime-download";
import { useArtifactOnItsWay } from "./page-progress";
import { isPage, usePreviewArrival } from "./use-preview-arrival";
import { AppAlertControls, useAppAlerts } from "./app-alert-controls";
import { useSameViewer } from "./use-same-viewer";
import { OpenInApp } from "./open-in-app";

/* Nothing of the artifact shines through what opens at the button. */
const opaque = "[--blur:none] [--glass-strong:var(--popover)]";
const backClass = "size-(--dot-hit) sm:w-(--dot-hit) rounded-full text-foreground hover:bg-foreground/7 [&>svg]:size-(--dot-icon)!";
const noteClass = "text-note text-(--color-text-secondary) sm:text-xs/4";
const comparisonClass = "reader-comparison fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col border-0 bg-muted p-0 text-foreground open:flex";

const replaceUrl = (url: string | URL) => window.history.replaceState(window.history.state, "", url);

function VersionLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { state } = useLocation();
  return <Link to={href} state={state} {...props} />;
}

/** The library finds its place again on this way back. */
const BackLink = ({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <Link to={href} state={{ back: true }} {...props} />;

/** The menu under the desktop app's panel grows, and a press can come where an entry is about to be. That is no press beside the menu. */
function comingAt(event: Event) {
  const { clientX: x, clientY: y } = "changedTouches" in event ? (event as TouchEvent).changedTouches[0] : event as PointerEvent;
  const holds = (element: Element) => { const { left, top, right, bottom } = element.getBoundingClientRect(); return x > left && x < right && y > top && y < bottom; };
  const menu = document.querySelector<HTMLElement>(".reader-panel-menu [role=menu] > div");
  return menu && holds(menu) ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(holds) ?? menu : undefined;
}

type Surface = "personal" | "wearables" | "alerts" | "shortcut" | "template" | "menu" | "versions" | "rename" | "download" | "delete";

export function ArtifactPage(props: ArtifactPageProps) {
  return <LucideProvider><ConfirmProvider><ArtifactReader {...props} /></ConfirmProvider></LucideProvider>;
}

type ArtifactPageProps = {
  artifact: ArtifactMetadata; previewFile?: string; shareToken?: string; shareMode?: "view" | "comment" | "edit"; collection?: string;
  readerBinding?: string; protection?: SaveProtection; offlineChecks?: Set<string>;
  /** The page opened from a notification: its comment is open, and the version stays the one it was written on. */
  opened?: {
    threadId: string; notificationId: string; messageId: string;
    /** This person came to the artifact by a link and has only the discussion and its version without it. */
    byLink: boolean;
  };
};

function ArtifactReader({ artifact, previewFile, shareToken, shareMode, collection, readerBinding, opened, protection, offlineChecks }: ArtifactPageProps) {
  const { slug, title, management, permissions } = artifact;
  const page = useLoaderData<ShellPage>(), { instance } = page;
  const shortcutLaunch = page.page === "launch" && !import.meta.env.VITE_DESKTOP;
  const { t, path, request, emailDomains } = useUi();
  const basePath = path("/").replace(/\/$/, "");
  const previousHref = useViewerReturnHref(basePath);
  const location = useLocation();
  const navigate = useNavigate();
  const { requestShare, question: shareQuestion } = useShareReview();
  const { confirmDownload, downloadQuestion } = useRuntimeDownload();

  const { revalidate } = useRevalidator();
  useEffect(() => {
    const refresh = () => { void revalidate(); };
    window.addEventListener(OFFICIAL_CHANGED, refresh);
    return () => window.removeEventListener(OFFICIAL_CHANGED, refresh);
  }, [revalidate]);
  const query = new URLSearchParams(location.search);
  const rememberedVersion = opened ? artifact.version.id : query.get("version") || artifact.visit?.pinnedVersionId;
  const [frameGeneration, setFrameGeneration] = useState(0);
  const isLive = !shareToken && !rememberedVersion;
  // A fresh access decision still applies immediately. Keep only the running version while the
  // same account is working in this live app, including across title and shortcut revalidations.
  const app = isLive && artifact.discussion?.userId
    ? JSON.stringify([basePath, artifact.discussion.userId, artifact.discussion.siteId]) : undefined;
  const [work, setWork] = useState<{ app: string; version: ArtifactMetadata["version"] }>();
  if (work && work.app !== app) setWork(undefined);
  const running = work && work.app === app ? work : undefined;
  const version = running?.version ?? artifact.version;
  /** The server has closed this page while it was open. Whoever is still writing keeps their text, and the page behind it is covered. */
  const [closed, setClosed] = useState(false);
  useArtifactRefresh(reload => {
    if (closed) { void revalidate(); return; }
    if (!isLive) {
      if (reload) return;
      // The address names a version that is over, and the reader asks for the current one. A link without a version has it at the same address.
      if (!shareToken) void navigate(`/s/${encodeURIComponent(slug)}`);
      else if (!query.get("version")) void revalidate();
      return;
    }
    setWork(undefined);
    if (reload) setFrameGeneration(n => n + 1);
    void revalidate();
  }, Boolean(running) && !closed);
  const phone = usePhone();
  /** The comments and their pins are on the page. */
  const [controls, setControls] = useState(query.has("comments") || query.has("thread") || query.has("draft") || Boolean(opened));
  const liveSetup = artifact.liveSetup === true && !shareToken;
  const sharesData = artifact.uses?.includes("db") ?? true;
  const [liveOpen, setLiveOpen] = useState(() => liveSetup && query.get("panel") === "live");
  const closePanels = useCallback(() => setLiveOpen(false), []);
  /** The button has grown to its row of actions. */
  const [open, setOpen] = useState(false);
  /** The artifact has the whole window. Each one opens under the bar, and this is asked for there. */
  const [full, setFull] = useState(shortcutLaunch);
  const canSaveTemplate = instance?.features?.includes("template-library") && permissions?.canSaveTemplate
    && !shareToken && !opened?.byLink && !closed;
  const arriving = useNavigationType() === "PUSH";
  const [surface, changeSurface] = useState<Surface | undefined>(canSaveTemplate && arriving && location.state?.asTemplate ? "template" : undefined);
  /** While a version is being restored, its list stays and nothing leads away: the answer belongs there. */
  const restoring = useRef(false);
  const setSurface = useCallback<typeof changeSurface>(next => { if (!restoring.current) changeSurface(next); }, []);
  /** Versions stays a sheet or a popover while it is open, or a turned phone would lose a restore and its error. */
  const [sheet, setSheet] = useState(phone);
  if (surface !== "versions" && sheet !== phone) setSheet(phone);
  const [comparison, setComparison] = useState<readonly ReaderVersion[]>();
  const comparisonDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (comparison) comparisonDialog.current?.showModal(); }, [comparison]);
  // What an address shows once it is closed is up to the server: a page to sign in, a passcode, or that the link has ended.
  useEffect(() => { if (closed) requestArtifactRefresh(undefined, true); }, [closed]);
  const [sharing, setSharing] = useState<HTMLElement | null>(null);
  const savingShare = useRef(false);
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const [indicatorSlot, setIndicatorSlot] = useState<HTMLSpanElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  /** When Back came up. It can lie where the button was just pressed twice, so for a moment a click does not count. */
  const openedAt = useRef(0);

  /** Goes back to the button. The keyboard stays with the group. */
  const fold = useCallback(() => {
    if (document.activeElement?.closest("#reader-tools, .reader-state, .reader-menu, .reader-back")) toggle.current?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  /** Shows the comments and their pins, for example the one that a link names. */
  const reveal = useCallback(() => {
    closePanels();
    setSurface(undefined);
    setControls(true);
  }, [closePanels, setSurface]);
  const viewerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const discussion = artifact.discussion;
  const shortcutLabel = useShortcutLabel();
  const details = shareToken ? undefined : artifact.details;
  const pins = usePins(shareToken ? null : discussion?.userId ?? null, details?.pinned ? [slug] : undefined);
  const pinned = pins.isPinned(slug);
  const audienceText = useAudienceText();
  const [message, setMessage] = useState(arriving && location.state?.templateCopy ? t("Private copy created") : ""), toast = useToast();
  const togglePin = async () => {
    if (await pins.toggle(slug) === pinned) setMessage(t(pinned ? "Could not unpin. Try again." : "Could not pin. Try again."));
    else setMessage(t(pinned ? "Unpinned" : "Pinned"));
  };
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  const [history, setHistory] = useState<{ root: string; selected: string | null }>();
  const selectedVersion = history?.root === version.id && history.selected || version.id;
  function markWork() {
    if (app && (artifact.appMember || sharesData) && !running && !closed && selectedVersion === version.id) setWork({ app, version });
  }
  const saved = useEffectEvent(markWork);
  const livePanel = liveSetup && liveOpen;
  const goFull = (on: boolean) => {
    setSurface(undefined);
    setOpen(false);
    setFull(on);
    focusControls();
  };
  const focusControls = () => requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
  const closeLive = () => {
    setLiveOpen(false);
    const url = new URL(window.location.href);
    if (url.searchParams.get("panel") === "live") {
      url.searchParams.delete("panel");
      url.searchParams.delete("google_docs");
      replaceUrl(url);
    }
    focusControls();
  };
  const viewHistoryVersion = useCallback((selected: string | null) => setHistory({ root: version.id, selected }), [version.id]);
  const dataRequest = useSameViewer(discussion);
  const wearables = !shareToken && !opened?.byLink && !closed && discussion?.userId && artifact.uses?.includes("db") && artifact.uses.includes("user");
  const alerts = useAppAlerts(artifact, !shareToken && !opened?.byLink && !closed);
  const gallery = query.get("imageCache") !== "0" && !shareToken && artifact.kind === "folder";
  useEffect(() => {
    if (!gallery) return;
    const root = path("/api/preview/" + encodeURIComponent(slug));
    const receive = (event: MessageEvent) => { void loadGalleryImage(event, frameRef.current?.contentWindow ?? null, root); };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [gallery, path, slug, frameRef]);

  // A new title is no new version, so nothing announces it. Whoever comes back to the page gets it.
  const lookForTitle = useEffectEvent(() => {
    if (!shareToken) void siteNow(request, slug).then(now => { if (now && now.title !== title) void revalidate(); });
  });
  useEffect(() => {
    let asked = 0;
    const back = () => {
      // The keyboard also comes back from the artifact itself, again and again.
      if (Date.now() - asked < 10_000) return;
      asked = Date.now();
      lookForTitle();
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);

  const [binding] = useState(readerBinding);
  const commentComposer: CommentComposerRef = useRef(null);
  const servesComposer = Boolean(discussion) && selectedVersion === version.id;
  const frameKey = JSON.stringify([slug, selectedVersion, shareToken, shareMode, discussion?.userId, previewFile, frameGeneration, binding]);
  const src = previewLocationTarget(
    path(previewTarget(slug, selectedVersion, previewFile ?? "", shareToken, binding)) +
      (gallery ? "&__artifact_gallery=1" : ""), opened || page.page === "launch" ? "" : location.search, "", // a notification's address is not the artifact's business
  );
  const arrival = usePreviewArrival(frameRef, frameKey, src, previewFile);
  const lost = arrival === "missing" || arrival === "failed" ? arrival : undefined;
  const sendPreviewTheme = useReaderCanvas(frameRef, frameKey, arrival === "silent" ? isPage(previewFile) ? "page" : "file" : undefined);
  useArtifactOnItsWay(!arrival);
  /** The frame in which the document viewer shows one page at a time, as high as the frame. Any page can say so, which is harmless: it only gets a lower frame itself, and in the app no comments and no buttons beside it but Back, until the next page loads. */
  const [slideshow, setSlideshow] = useState<string>();
  useFrameMessage(frameRef, data => {
    const { event, detail } = (data.artifactDocViewer ?? {}) as { event?: unknown; detail?: unknown };
    if (event === "slideshow") setSlideshow(detail === "enter" ? frameKey : undefined);
  });
  const alone = aloneInPlay && !full && slideshow === frameKey;
  const fragmentBridge = useRef<ReturnType<typeof bindPreviewLocation>>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const bridge = bindPreviewLocation(frame, src);
    fragmentBridge.current = bridge;
    return () => { bridge.dispose(); fragmentBridge.current = null; };
  }, [frameRef, frameKey, src]);
  useLayoutEffect(() => { fragmentBridge.current?.sync(); }, [location.hash]);
  /** The menu says how old the shared data is. */
  const counts = controls || surface === "menu";
  const dataBridge = useRef<ReturnType<typeof bindArtifactHost>>(null);
  const [saveNotice, setSaveNotice] = useState<{ frame: string; state: SaveState }>();
  const localSite = isLive && !closed && selectedVersion === version.id && discussion?.userId ? discussion.siteId : undefined;
  const [dataTime, setDataTime] = useState<{ frame: string; time: number | null }>();
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || !binding) return;
    const bridge = bindArtifactHost(frame, {
      offlineChecks, local: localSite ? { protection, siteId: localSite, basePath, changed: state => setSaveNotice(state && { frame: frameKey, state }) } : undefined,
      onSaved: () => saved(), binding, slug, versionId: selectedVersion, shareToken, account: discussion?.userId,
      alerts: alerts && ((input, signal) => alerts.call(selectedVersion, input, signal)),
      requestShare: discussion?.userId && !shareToken ? requestShare : undefined,
      commentComposer: servesComposer ? commentComposer : undefined, confirmDownload }, dataRequest);
    dataBridge.current = bridge;
    return () => {
      dataBridge.current = null;
      bridge.dispose();
    };
  }, [frameRef, frameKey, binding, slug, selectedVersion, localSite, protection, offlineChecks, basePath, shareToken, discussion?.userId, servesComposer, requestShare, confirmDownload, dataRequest, alerts]);
  useLayoutEffect(() => {
    if (!counts || !sharesData) return;
    const stop = dataBridge.current?.watchFreshness(time => setDataTime(time === undefined ? undefined : { frame: frameKey, time }));
    return () => { stop?.(); setDataTime(undefined); };
  }, [counts, sharesData, frameKey, servesComposer, confirmDownload, dataRequest, alerts]);
  const freshness = counts && dataTime?.frame === frameKey &&
    <DataFreshness className={cn("reader-data-freshness inline-flex basis-full flex-wrap items-baseline gap-x-2", noteClass)} updatedAt={dataTime.time} />;
  const route = shareToken ? `/v/${encodeURIComponent(shareToken)}` : `/s/${encodeURIComponent(slug)}`;
  const preview = <iframe key={frameKey} className={cn("fs-frame", closed && "invisible")} ref={frameRef} aria-label={t("Preview of {artifact}", { artifact: title })} data-preview-src={src}
    onLoad={() => { sendPreviewTheme(); setSlideshow(undefined); }} referrerPolicy="no-referrer" allow="fullscreen" sandbox={artifact.kind === "folder"
      ? "allow-forms allow-modals allow-scripts allow-popups" : "allow-forms allow-modals allow-scripts allow-popups allow-downloads"} />;
  const directoryAction = discussion?.packagePaths && <PackageNavigation
    key={JSON.stringify([src, frameGeneration])} frameRef={frameRef}
    directoryUrl={`/api/preview/${encodeURIComponent(slug)}/?${new URLSearchParams({
      __artifact_version: selectedVersion, __artifact_listing: "1", ...(shareToken ? { __artifact_share: shareToken } : {}),
      ...(binding && { [dataRuntimeProtocol.readerBindingParam]: binding }),
    })}`} />;
  const menus = !opened?.byLink || Boolean(directoryAction);
  const exit = rememberedVersion ? route + "?" + new URLSearchParams({ version: rememberedVersion }) : route;
  /** What stands over the page and has its own way out. */
  const covered = Boolean(shareQuestion) || Boolean(sharing) || livePanel || Boolean(surface && surface !== "versions" && surface !== "menu");
  /** Folds the group. Without open comments their pins go as well. */
  const rest = () => {
    fold();
    if (!viewerRef.current?.querySelector('.comment-selection, [data-panel="open"], [data-thread], .comment-composer')) setControls(false);
  };
  useFrameMessage(frameRef, data => {
    if (data.type === PREVIEW_INTERACTION_EVENT && data.activity === true && navigator.userActivation?.hasBeenActive !== false) markWork();
    if (covered || restoring.current) return;
    if (data.type === PREVIEW_SCROLL_EVENT && data.direction === "down") {
      if (document.activeElement?.closest(".version-list")) focusControls();
      setSurface(undefined);
      fold();
    }
    if (data.type !== PREVIEW_INTERACTION_EVENT || data.dismissReader !== true) return;
    if (surface === "versions") setSurface(undefined);
    else { setSurface(undefined); rest(); }
  });
  const leave = useEffectEvent(rest);
  useEffect(() => {
    if (!controls && !full || covered || surface) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], .ds-dialog, .ds-popover, :popover-open")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (controls) leave();
      else setFull(false);
      requestAnimationFrame(() => toggle.current?.focus());
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [controls, full, covered, surface]);
  function allowVersionChange() {
    return !restoring.current && window.dispatchEvent(new Event("reslope:before-comment-scope-change", { cancelable: true }));
  }
  /** A link to another version. One that opens a tab or a window of its own leaves this page as it is. */
  function follow(event: MouseEvent) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!allowVersionChange()) event.preventDefault();
    else if (sheet) setSurface(undefined);
  }
  /** A dialog that the menu opened gives the keyboard back to the button. */
  function closeSurface() {
    setSurface(undefined);
    focusControls();
  }
  const tracker = artifact.visit && <RecentTracker {...artifact.visit} slug={slug} title={title} kind={artifact.kind}
    shareToken={shareToken} versionId={rememberedVersion} />;
  const collectionHref = collection ? path(`/c/${encodeURIComponent(collection)}`) : undefined;
  // The way back knows what was searched for there.
  const backHref = shortcutLaunch ? path("/") : collectionHref && previousHref.split("?")[0] !== collectionHref ? collectionHref : previousHref;
  const { status } = artifact;
  const list = useVersions(slug, version.id, surface === "versions" || (!isLive && !opened?.byLink && status?.selected?.role !== "latest"), shareToken);
  const latest = list.fresh?.versions.find(({ id }) => id === list.fresh?.currentVersionId);
  const older = list.fresh ? list.fresh.currentVersionId !== version.id : status?.selected?.role === "other";
  const word = older ? t("Older version") : status?.draft ? t("Draft") : status && status.lifecycle.state !== "active" ? t("Retired") : undefined;
  const moveOf = useMoves(), move = shareToken ? undefined : moveOf(slug);
  const replacement = status?.lifecycle.replacement;
  const versionHref = (id: string) => {
    const search = new URLSearchParams({ ...((shareToken || id !== list.fresh?.currentVersionId) && { version: id }), ...(collection && { collection }) });
    return search.size ? `${route}?${search}` : route;
  };
  const wayOut = older ? latest && { href: versionHref(latest.id), label: t("Open version {n}", { n: latest.number }) }
    : !status?.draft && replacement && { label: t("Open {artifact}", { artifact: replacement.title }),
      href: `/s/${encodeURIComponent(replacement.slug)}${status?.recommended?.basis === "replacement" ? `?${new URLSearchParams({ version: status.recommended.versionId })}` : ""}` };
  const independentShare = shareToken ? { path: exit, label: t(shareMode === "edit" ? "Editable share" : shareMode === "comment" ? "Can comment" : "Read-only share") } : undefined;
  const access = details?.audience ? accessFromAudience(details.audience, true)
    : cardAccess({ visibility: details?.visibility ?? management?.visibility });
  const AccessIcon = independentShare ? Link2 : access ? ACCESS_ICONS[access] : Share;
  const level = independentShare?.label ?? tableAccessLabel({ access, audience: details?.audience }, t, audienceText.label);
  const refresh = () => { void revalidate(); };
  const returnLabel = t(shortcutLaunch ? "Back to library" : collectionHref ? "Back to collection" : "Back to previous page");
  const back = <ButtonLink variant="ghost" iconOnly size={full ? undefined : "sm"} className={full ? backClass : undefined} href={backHref.slice(basePath.length)} data-viewer-return component={BackLink} aria-label={returnLabel} title={returnLabel}
    onClick={event => { if (event.detail && performance.now() - openedAt.current < 350) event.preventDefault(); }}><ArrowLeft /></ButtonLink>;
  /** For who has a library here. */
  const library = !shareToken && !opened?.byLink && !closed && (management?.viewerId || !instance?.signInEnabled) && <ReaderSidebar instance={instance} signInEnabled={Boolean(instance?.signInEnabled)} over={viewerRef} />;
  const shareName = level ? t(independentShare ? "Share. {level}" : "Share. Who can open it: {level}", { level }) : t("Share");
  /** Opens something in the place of the group, which waits for it as a button. */
  const pick = (next: Surface) => () => { fold(); setSurface(next); };
  /** What closes late takes only itself away, not what the reader opened since. */
  const show = (name: Surface) => (open: boolean) => setSurface(now => open ? name : now === name ? undefined : now);
  const menu = <>
    {(level || freshness || Boolean(details?.participants?.length)) && <div role="presentation" className={cn("reader-access flex flex-wrap items-center justify-between gap-2 pt-2 pb-1.5", full || import.meta.env.VITE_DESKTOP ? "px-3" : "px-2 sm:[&>span]:gap-2 sm:[&>span]:text-sm/5 sm:[&>span>svg]:size-4")}>
      {level && <span className="flex items-center gap-3 text-base/6 [&>svg]:size-5 [&>svg]:flex-none [&>svg]:text-muted-foreground"><AccessIcon aria-hidden="true" />{level}</span>}
      <ReaderPeople participants={details?.participants} max={5} />
      {freshness}
    </div>}
    {(level || freshness) && <Separator />}
    {move?.line}
    {!opened?.byLink && <MenuItem label={t("Versions")} icon={<History size={16} />} onClick={pick("versions")} />}
    {directoryAction}
    {!shareToken && !opened?.byLink && <>
      <MenuItem label={t(pinned ? "Unpin" : "Pin")} icon={pinned ? <PinOff size={16} /> : <Pin size={16} />} disabled={pins.pending.has(slug)} onClick={() => { fold(); setSurface(undefined); void togglePin(); }} />
      {alerts && <MenuItem label={t("App alerts")} icon={<Bell size={16} />} onClick={pick("alerts")} />}
      {wearables && <MenuItem label={t("Wearable data")} icon={<Watch size={16} />} onClick={pick("wearables")} />}
      {artifact.uses?.includes("db") && discussion?.userId && <MenuItem label={t("My data")} icon={<LockKeyhole size={16} />} onClick={pick("personal")} />}
      {shortcutLabel && discussion?.userId && <MenuItem label={shortcutLabel} icon={<SquareArrowOutUpRight size={16} />} onClick={pick("shortcut")} />}
      {discussion?.userId && <OpenInApp slug={slug} version={rememberedVersion} account={discussion.userId} />}
      <MenuItem label={t("Download")} icon={<Download size={16} />} onClick={pick("download")} />
      {canSaveTemplate && <MenuItem label={t("Save as template")} icon={<LayoutTemplate size={16} />} onClick={pick("template")} />}
      {permissions?.canRename && <MenuItem label={t("Rename")} icon={<Pencil size={16} />} onClick={pick("rename")} />}
      {permissions?.canDelete && <MenuItem label={t("Delete")} tone="danger" icon={<Trash2 size={16} />} onClick={pick("delete")} />}
    </>}
    {liveSetup && <Separator />}
    {liveSetup && <MenuItem label={t("Connections")} icon={<Radio size={16} />} onClick={() => { fold(); setSurface(undefined); setLiveOpen(true); }} />}
  </>;
  const share = (at = toggle.current) => {
    if (restoring.current) return;
    closePanels();
    setSurface(undefined);
    fold();
    setSharing(at);
    if (shareToken) refresh(); // A withdrawn link is not offered to others.
  };
  const upload = useUpload({ request, finalFocus: toggle, published(_, version) {
    // An unsent comment keeps its version open, and so does an address that names one: there the reader offers the new version.
    if (!isLive) window.dispatchEvent(new Event(OFFICIAL_CHANGED));
    else if (!requestArtifactRefresh(slug, true)) return;
    setMessage(t("Version {n} is ready", { n: version!.number }));
  } });
  const versionList = <VersionHistory slug={slug} list={list} expected={artifact.visit?.versionCount} selected={selectedVersion} href={({ id }) => versionHref(id)} Link={VersionLink}
    onChoose={follow}
    onUpload={!shareToken && permissions?.canEditContent ? place => {
      if (!allowVersionChange()) return;
      setSurface(undefined);
      upload.browse({ slug, title, kind: artifact.kind, ...place });
    } : undefined}
    uploading={upload.busy}
    mayRestore={!shareToken && permissions?.canRollback ? allowVersionChange : undefined}
    onRestoring={now => { restoring.current = now; }}
    onRestored={from => { closeSurface(); setMessage(t("Version {from} is restored", { from })); void navigate(route, { state: location.state }); }} />;
  const first = !closed && wayOut && <MenuLinkItem closeOnClick label={wayOut.label} icon={<ArrowRight size={16} />} render={<VersionLink href={wayOut.href} />} onClick={follow} />;
  const onMenu: ComponentProps<typeof InlineMenu>["onOpenChange"] = (next, { reason, event }) => {
    // A press on the group may begin a drag, so there only a click counts. The keyboard clicks without a press.
    if (reason === "trigger-press" && event instanceof window.MouseEvent && event.detail) return;
    const outside = reason === "outside-press";
    if (outside && event.target instanceof Element && event.target.closest(".reader-group, .reader-back, .reader-press")) return;
    if (outside && comingAt(event)) {
      window.addEventListener("click", click => { if (!(click.target as Element).closest("[role=menu]")) comingAt(click)?.click(); }, { once: true });
      return;
    }
    show("menu")(next);
    if (outside) rest();
  };
  /** In the group and in the app's panel the menu is a part of their surface. In the bar it hangs at its button. */
  const menuAt = ({ box, content, first, className }: MenuPlace) => {
    if (!menus && !first) return null;
    const own = { open: surface === "menu", onOpenChange: onMenu, trigger: <Button ref={box === undefined ? toggle : undefined} variant="ghost" size={full ? undefined : "sm"} iconOnly aria-label={t("More")} title={t("More")}
      onClick={event => { if (event.detail) setSurface(surface === "menu" ? undefined : "menu"); }}>
      {full && surface === "menu" ? <ChevronDown className="in-data-[half=top]:rotate-180" /> : <Ellipsis />}</Button> };
    if (box === undefined) return <Menu {...own} modal={false} align="end" className={opaque}>{first}{menu}</Menu>;
    return <InlineMenu {...own} container={box} className={className} finalFocus={() => toggle.current?.ariaExpanded === "true" /* else what the menu opened has it */}>
      <div ref={content} className="p-1.5">{first}{menu}</div>
    </InlineMenu>;
  };
  const shareButton = !opened?.byLink && <Button variant="ghost" size={full ? undefined : "sm"} iconOnly className="reader-share" aria-label={shareName} title={shareName} aria-haspopup="dialog" aria-expanded={!!sharing}
    onClick={event => share(full ? undefined : event.currentTarget)}><AccessIcon aria-hidden="true" /></Button>;
  const line = (word || move?.word) && <>
        <span className="flex-none text-(--color-text-secondary)" title={status?.lifecycle.reason}>{word}{word && move?.word && " · "}{move?.word && <span className={cn(move.word.loud && "text-warning-foreground")}>{move.word.text}</span>}</span>
        {wayOut && <VersionLink className="reader-way-out flex min-h-11 max-w-full min-w-0 items-center underline underline-offset-3" href={wayOut.href} title={wayOut.label} onClick={follow}><span className="truncate">{wayOut.label}</span></VersionLink>}
        {!wayOut && move?.word && <Button variant="ghost" size="sm" className="-me-3 min-h-11 px-3 text-[length:inherit] underline underline-offset-3" onClick={move.open}>{move.word.next}</Button>}
      </>;
  return <div className={viewerClass} ref={viewerRef} data-floating data-bar={!full && !import.meta.env.VITE_DESKTOP || undefined} data-slideshow={slideshow === frameKey || undefined} data-artifact-version={version.id} data-reader-data={livePanel || undefined}>
    {tracker}
    <PreviewNavigation frameRef={frameRef} files={closed ? undefined : { slug, versionId: selectedVersion, shareToken }} />
    {downloadQuestion}
    {localSite && saveNotice?.frame === frameKey && <SaveNotice key={frameKey + saveNotice.state} state={saveNotice.state} phone={phone} bridge={dataBridge} />}
    {!closed && !shareToken && discussion?.userId && (shareQuestion || surface === "personal") &&
      <PersonalData key={JSON.stringify([frameKey, shareQuestion?.path])} slug={slug} versionId={selectedVersion} account={discussion.userId} request={dataRequest}
        question={shareQuestion} close={closeSurface} finalFocus={toggle} />}
    {isLive && <SiteVersionWatcher key={slug} slug={slug} versionId={version.id} frameRef={frameRef} autoRefresh={permissions?.canEditContent && !running}
      availableVersion={running && artifact.version.id !== version.id ? artifact.version.id : undefined} quiet={Boolean(message)} />}
    <div className={stageWrapClass}>
      <div className="fs-stage">
        {preview}
        {closed ? <div className={cn(coverClass, "content-start justify-items-center pt-[20vh]")}>
          <Banner announce="assertive">{t("This page is no longer open to you. Copy your text before you leave.")}</Banner>
        </div> : lost && <div className={cn(coverClass, "place-items-center")}>
          {lost === "missing" && previewFile
            ? <Banner tone="danger" announce="assertive" actions={<ButtonLink component={VersionLink} href={isLive ? route : versionHref(selectedVersion)} size="sm">{t("Open the start page")}</ButtonLink>}>
                <span className="wrap-anywhere">{t("This artifact has no page {file}.", { file: previewFile })}</span></Banner>
            : <Banner again={() => setFrameGeneration(n => n + 1)}>{t("Could not load the artifact.")}</Banner>}
        </div>}
      </div>
    </div>
    {running && artifact.appMember && page.page === "artifact" && !import.meta.env.VITE_DESKTOP && shortcutLabel && !closed && !lost && !covered && !surface && !open && !controls &&
      <KeepApp key={running.app} identity={running.app} pinned={pinned} pending={pins.pending.has(slug)} pin={() => void togglePin()}
        shortcut={shortcutLabel} create={pick("shortcut")} />}
    {surface === "alerts" && alerts && <AppAlertControls store={alerts} title={title} close={closeSurface} finalFocus={toggle} />}
    {surface === "wearables" && wearables && discussion?.userId && <WearableDialog key={frameKey} basePath={basePath} slug={slug} title={title}
      account={discussion.userId} siteId={discussion.siteId} versionId={selectedVersion} request={dataRequest} close={closeSurface} finalFocus={toggle} />}
    {surface === "shortcut" && discussion?.userId && <ShortcutEditor slug={slug} viewer={{ userId: discussion.userId, siteId: discussion.siteId }} close={closeSurface} finalFocus={toggle} />}
    {surface === "template" && canSaveTemplate && <SaveTemplate slug={slug} onSaved={setMessage} close={closeSurface} finalFocus={toggle} />}
    {surface === "rename" && <RenameDialog slug={slug} title={title} onSaved={() => { refresh(); setMessage(t("Renamed")); }} onClose={closeSurface} finalFocus={toggle} />}
    {surface === "delete" && <SiteDeleteDialog slug={slug} title={title} onClose={closeSurface} onDeleted={() => {
      const listing = lastListing(basePath);
      toast.add({ title: t("Deleted"), data: { page: listing.split(/[?#]/)[0] } });
      void navigate(listing, { state: { back: true } });
    }} />}
    {surface === "download" && createPortal(<DownloadDialog slug={slug} kind={artifact.kind} request={request} versionId={selectedVersion} onClose={closeSurface} />, document.body)}
    {sheet ? <Dialog title={t("Versions")} open={surface === "versions"} onOpenChange={show("versions")} finalFocus={toggle}>{versionList}</Dialog>
      : <Popover label={t("Versions")} {...full ? atGroup : atBar} anchor={toggle} className={cn("w-85", opaque)} open={surface === "versions"} onOpenChange={show("versions")} finalFocus={toggle}>
        <div className="mb-2 flex items-center justify-between"><h2 className="m-0 ps-0.5 text-md font-semibold">{t("Versions")}</h2>
          <PopoverClose render={<Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} />}><X /></PopoverClose></div>
        {versionList}
      </Popover>}
    {livePanel && <ReaderLivePanel key={slug} slug={slug} title={title} viewerId={discussion?.userId ?? null}
      initialGoogleResult={query.get("google_docs")} initialLinearResult={query.get("__artifact_linear_oauth")} close={closeLive} />}
    {upload.view}
    <div className="sr-only">{(full || import.meta.env.VITE_DESKTOP) && <h1>{title}</h1>}
      {artifact.description && <p data-artifact-description>{artifact.description}</p>}
    </div>
    <ReaderBar full={full} onFull={() => goFull(true)} title={title} toggle={toggle} back={back} sidebar={library} comments={Boolean(discussion) && !closed} share={!closed && shareButton} menu={place => !closed && menuAt(place)} first={first}
      line={line} news={message}
      panel={{ word: older ? "older" : status?.draft ? "draft" : word ? "retired" : null, open: sharing ? "share" : covered || comparison || alone ? "dialog" : surface ? "more" : null, menu: surface === "menu",
        shares: !closed && !opened?.byLink, menus: !closed && menus, saving: savingShare,
        share: on => { if (on) share(); else setSharing(null); },
        more: on => {
          if (on) { setSharing(null); reveal(); setSurface("menu"); }
          else setSurface(undefined);
        } }} />
    {/* The artifact is a page of its own and would keep a press beside the menu to itself. */}
    {!full && !import.meta.env.VITE_DESKTOP && surface === "menu" && <div className="fixed inset-x-0 top-(--reader-top) bottom-0 z-(--layer-popover)" />}
    {full && <ReaderGroup stage={open ? surface === "menu" ? "menu" : "open" : "rest"} toggle={toggle} slot={setIndicatorSlot} back={back}
      onToggle={() => {
        if (open) { setSurface(undefined); rest(); return; }
        openedAt.current = performance.now();
        reveal();
        setOpen(true);
      }}
      onPanel={() => { setSurface(undefined); fold(); }}
      word={[word, move?.word?.text].filter(Boolean).join(" · ") || undefined} loud={move?.word?.loud} news={message} line={line}
      tools={(box, content) => <>
        {menuAt({ box, content, className: menuClass })}
        {shareButton}
        <div className="reader-engagement" ref={setActionSlot} />
        <Button variant="ghost" iconOnly aria-label={t("Exit full screen")} title={t("Exit full screen")} onClick={() => goFull(false)}><Minimize2 /></Button>
      </>} />}
    {comparison && !closed && <NativeDialog ref={comparisonDialog} className={comparisonClass} aria-label={t("Compare versions")} onClose={() => setComparison(undefined)}>
      <header className="flex h-12 flex-none items-center justify-between border-b border-input bg-card ps-4 pe-2 font-medium"><strong className="font-medium">{t("Compare versions")}</strong><Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} onClick={() => comparisonDialog.current?.close()}><X size={16} /></Button></header>
      <div className="grid min-h-0 flex-1 gap-0.5 bg-border max-sm:grid-rows-2 sm:grid-cols-2">{comparison.map(v => <section key={v.id} className="flex min-h-0 min-w-0 flex-col bg-card">
        <h2 className="m-0 px-4 py-1.5 text-note font-medium text-(--color-text-secondary) sm:text-xs/4">{t("Version {n}", { n:v.number ?? "?" })}</h2>
        {cloneElement(preview, { ref:null, className:"comparison-frame min-h-0 w-full flex-1 border-0", title:t("Version {n}", { n:v.number ?? "?" }),
          src:path(previewTarget(slug, v.id, "", shareToken)) })}</section>)}</div>
    </NativeDialog>}
    {sharing && <SharePanel slug={slug} artifactTitle={title} linkPath={exit}
      anchor={sharing} independent={independentShare} refresh={refresh} onSaving={now => { savingShare.current = now; }} onClose={() => setSharing(null)} />}
    {discussion && <CommentSession.Provider value={{ auth: { loading: false, oidcEnabled: discussion.oidcEnabled,
      user: discussion.userId ? { id: discussion.userId } : null }, replaceBrowserUrl: replaceUrl }}>
      <CommentWorkspace key={JSON.stringify([discussion.siteId, discussion.shareId, discussion.userId])}
        visible={!livePanel && controls && !sharing && !alone}
        floating={{ reveal, bar: !full, actionSlot, indicatorSlot, home: toggle, compare: setComparison }}
        slug={slug} scope={{ siteId: discussion.siteId, versionId: version.id,
          entry: discussion.shareId ? { kind: "share", shareId: discussion.shareId } : { kind: "main" } }}
        filePath={discussion.filePath} packagePaths={discussion.packagePaths} shareToken={shareToken}
        latest={!opened && !query.get("version")} onClosed={setClosed} initialThreadId={opened?.threadId} notification={opened} byLink={opened?.byLink} address={opened && exit}
        previewGeneration={frameKey} readerBinding={binding}
        frameRef={frameRef} runtimeComposer={commentComposer} onPreviewVersionChange={viewHistoryVersion} />
    </CommentSession.Provider>}
  </div>;
}
