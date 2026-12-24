import { Chip, ConfirmProvider, LucideProvider, Panel, Button, ButtonLink, NativeDialog } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import "@reslope/ui/reader/reader.css";
import "./floating-reader.css";
import { DataCopySettings, ForkDataDialog, requestFork, type ForkResult } from "@reslope/ui/reader/fork-data-dialog";
import { ReaderDataPanel } from "./reader-data-panel";
import { ReaderLivePanel } from "./reader-live-panel";
import { ReaderIndicator } from "./reader-indicator";
import { ReaderLibrary } from "./reader-library";
import { ReaderArtifactStatus } from "./reader-artifact-status";
import { stageWrapClass, viewerClass } from "./reader-frame";
import { cloneElement, Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useRevalidator } from "react-router";
import { Database, Link as LinkIcon, Link2, Ellipsis, Share, X, Library, ArrowLeft, House, Maximize, Copy, ExternalLink, FileUp, Loader2, Minimize2, PanelTopClose, Pencil, Pin, Radio, Settings2 } from "lucide-react";
import { createPortal } from "react-dom";
import LoginGate, { LockedAction, type GateAction } from "@reslope/ui/reader/login-gate";
import SiteDeleteAction from "@reslope/ui/reader/site-delete-action";
import { rememberEditToken } from "@reslope/ui/editor/edit-token";
import { useWorkspaceAccount } from "./use-workspace-account";
import { WorkspaceAccountButton } from "./workspace-layout";
import VersionUpload from "@reslope/ui/upload/version-upload";
import { PREVIEW_INTERACTION_EVENT, PREVIEW_SCROLL_EVENT, type ArtifactMetadata, type ReaderVersion } from "@reslope/contracts/browser";
import CommentWorkspace, { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import type { CommentComposerRef } from "@reslope/ui/comments/comment-workspace";
import { CommentSession } from "@reslope/ui/comments/session";
import { DataFreshness } from "@reslope/ui/data-freshness";
import { useUi } from "@reslope/ui/runtime";
import { DeviceSwitch, type Device } from "@reslope/ui/reader/device-switch";
import { usePins } from "@reslope/ui/feed/use-pins";
import ReaderPeople from "@reslope/ui/reader/reader-people";
import { ACCESS_ICONS } from "@reslope/ui/feed/artifact-card";
import { accessFromAudience, cardAccess, CARD_ACCESS_LABELS } from "@reslope/ui/feed/card-access";
import { useAudienceText } from "@reslope/ui/sharing/audience-text";
import { TagEditor } from "@reslope/ui/reader/tag-editor";
import { DescriptionEditor, TitleEditor } from "@reslope/ui/reader/details-editor";
import SiteVersionWatcher from "@reslope/ui/reader/site-version-watcher";
import { useArtifactRefresh } from "@reslope/ui/reader/artifact-refresh";
import { useFrameMessage } from "@reslope/ui/reader/frame-message";
import PreviewNavigation from "@reslope/ui/reader/preview-navigation";
import PackageNavigation from "@reslope/ui/reader/package-navigation";
import RecentTracker from "@reslope/ui/feed/recent-tracker";
import ImmersivePreview from "@reslope/ui/reader/immersive-preview";
import OfficialVersion from "@reslope/ui/reader/official-version";
import { OFFICIAL_CHANGED } from "@reslope/ui/reader/site-data";
import VersionHistory from "@reslope/ui/reader/version-history";
import AdminActivity from "@reslope/ui/reader/admin-activity";
import SiteDownload from "@reslope/ui/reader/site-download";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { usePhone } from "@reslope/ui/use-phone";
import SharePanel from "@reslope/ui/sharing/share-panel";
import ViewHistory from "@reslope/ui/sharing/view-history";
import { useViewerReturnHref } from "@reslope/ui/reader/viewer-navigation";
import { prepareViewerNavigation } from "@reslope/ui/reader/viewer-return";

import { bindPreviewLocation, previewLocationTarget } from "./reader-preview-location";
import { loadGalleryImage } from "./raster-gallery";
import { bindArtifactHost } from "./artifact-host";
import { useReaderCanvas } from "./reader-canvas";
import { useRuntimeDownload } from "./runtime-download";
import { useSameViewer } from "./use-same-viewer";

const stageClass = cn("fs-stage transition-[max-width] duration-(--duration-base) ease-(--ease-out)",
  "in-data-[device=mobile]:max-w-[400px] in-data-[device=mobile]:shadow-(--shadow-md) in-data-[device=tablet]:max-w-[834px] in-data-[device=tablet]:shadow-(--shadow-md)",
  "has-[.reader-artifact-status]:flex has-[.reader-artifact-status]:flex-col",
  "in-[.fs-viewer:has(.reader-header:not([data-tucked]))]:has-[.reader-artifact-status]:pt-(--header-height)");
/* Over a white artifact the dark glass is as light as the usual hover fill, so the fills on it are one step stronger. */
const darkFills = "dark:[--accent:var(--color-bg-active)]";
const headerClass = cn("reader-header", darkFills, "transition-[translate,opacity] duration-(--duration-base) ease-(--ease-out) starting:-translate-y-2 starting:opacity-0",
  "data-tucked:not-has-focus-visible:pointer-events-none data-tucked:not-has-focus-visible:-translate-y-full data-tucked:not-has-focus-visible:opacity-0",
  "max-sm:has-[.reader-data-freshness]:pb-5");
/* When the other controls leave no room for even a few letters, the title goes before it turns into a lone ellipsis. */
const headingClass = cn("reader-heading flex min-w-0 flex-1 items-center gap-2 max-sm:@container max-sm:[&_.official-bar]:hidden");
const freshnessClass = cn("reader-data-freshness inline-flex flex-wrap items-baseline gap-x-2 text-[13px]/[18px] text-(--color-text-secondary) sm:border-s sm:border-input sm:ps-2 sm:text-xs/4",
  "max-sm:absolute max-sm:inset-x-[calc(var(--reader-left)+var(--dot-hit))_var(--reader-right)] max-sm:bottom-1");
const cardClass = cn(darkFills, "reader-card fixed top-[calc(var(--header-height)+var(--space-1-5))] right-(--reader-right) z-(--layer-popover) w-[min(320px,calc(100%-var(--reader-right)-var(--reader-left)))] overflow-auto overscroll-contain bg-(--glass-strong) p-1.5",
  "max-h-[calc(100dvh-var(--header-height)-var(--space-6)-env(safe-area-inset-bottom))]",
  "origin-top-right transition-[opacity,scale,translate] duration-(--duration-base) ease-(--ease-out) starting:-translate-y-1 starting:scale-98 starting:opacity-0",
  "[&_.reader-menu-action>svg]:size-4");
const menuGroupClass = cn("reader-menu-group grid",
  "[:is(.reader-preview-tools,.reader-menu-group)+&]:mt-1 [:is(.reader-preview-tools,.reader-menu-group)+&]:border-t [:is(.reader-preview-tools,.reader-menu-group)+&]:border-border [:is(.reader-preview-tools,.reader-menu-group)+&]:pt-1");
/* Teal as a text color is mixed with the text, which keeps it readable on a light surface. */
const pinClass = cn("reader-menu-action reader-pin aria-pressed:bg-(--color-accent-subtle) dark:aria-pressed:bg-(--color-accent-subtle)",
  "aria-pressed:text-[color-mix(in_oklab,var(--ring)_60%,var(--foreground))] aria-pressed:[&>svg]:text-inherit");
const menuRowClass = "flex flex-wrap items-center gap-2 px-2 py-1";
const comparisonClass = "reader-comparison fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col border-0 bg-muted p-0 text-foreground open:flex";

const replaceUrl = (url: string | URL) => window.history.replaceState(window.history.state, "", url);

function VersionLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { state } = useLocation();
  return <Link to={href} state={state} {...props} />;
}

function ReaderAccount({ enabled, hasSession }: { enabled: boolean; hasSession: boolean }) {
  const { account, refreshAuth } = useWorkspaceAccount(enabled);
  return <WorkspaceAccountButton account={account} hasSessionHint={hasSession} refreshAuth={refreshAuth} />;
}

export function ArtifactPage(props: ArtifactPageProps) {
  return <LucideProvider><ConfirmProvider><ArtifactReader {...props} /></ConfirmProvider></LucideProvider>;
}

type ArtifactPageProps = {
  artifact: ArtifactMetadata; previewFile?: string; shareToken?: string; shareMode?: "view" | "comment" | "edit"; collection?: string;
  readerBinding?: string;
};

function ArtifactReader({ artifact, previewFile, shareToken, shareMode, collection, readerBinding }: ArtifactPageProps) {
  const { slug, version, title, management, permissions } = artifact;
  const { t, path, request, emailDomains } = useUi();
  const basePath = path("/").replace(/\/$/, "");
  const previousHref = useViewerReturnHref(basePath);
  const location = useLocation();
  const navigate = useNavigate();
  const [gate, setGate] = useState<GateAction | null>(null);
  const { confirmDownload, downloadQuestion } = useRuntimeDownload();
  const [forking, setForking] = useState(false);
  const [dataDialog, setDataDialog] = useState<{ kind: "fork" | "settings"; slug: string; versionId: string }>();

  const { revalidate } = useRevalidator();
  useEffect(() => {
    const refresh = () => { void revalidate(); };
    window.addEventListener(OFFICIAL_CHANGED, refresh);
    return () => window.removeEventListener(OFFICIAL_CHANGED, refresh);
  }, [revalidate]);
  const query = new URLSearchParams(location.search);
  const rememberedVersion = query.get("version") || artifact.visit?.pinnedVersionId;
  const [frameGeneration, setFrameGeneration] = useState(0);
  const presenting = query.get("presentation") === "1";
  const isLive = !shareToken && !rememberedVersion && !presenting;
  useArtifactRefresh(reload => {
    if (!isLive) return;
    if (reload) setFrameGeneration(n => n + 1);
    void revalidate();
  });
  const [upload, setUpload] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  const phone = usePhone();
  const [controls, setControls] = useState(query.has("comments") || query.has("thread") || query.has("draft"));
  const [librarySearch, searchLibrary] = useState("");
  const [dataScope, setDataScope] = useState<string>();

  const liveSetup = artifact.liveSetup === true && !shareToken && !presenting;
  const [liveOpen, setLiveOpen] = useState(() => liveSetup && query.get("panel") === "live");
  const closePanels = useCallback(() => { setDataScope(undefined); setLiveOpen(false); }, []);
  const [card, setCard] = useState<"library" | "more" | null>(null);
  const [comparison, setComparison] = useState<readonly ReaderVersion[]>();
  const comparisonDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (comparison) comparisonDialog.current?.showModal(); }, [comparison]);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const [sharing, setSharing] = useState<HTMLElement | null>(null);
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const [indicatorSlot, setIndicatorSlot] = useState<HTMLSpanElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  const [tucked, setTucked] = useState(false);
  /** The open comment is about something under the header. */
  const [placeCovered, setPlaceCovered] = useState(false);

  const reveal = useCallback(() => {
    closePanels();
    setCard(null);
    setTucked(false);
    setControls(true);
  }, [closePanels, setCard, setControls, setTucked]);
  const viewerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const discussion = artifact.discussion;
  const details = shareToken ? undefined : artifact.details;
  const canRename = !shareToken && permissions?.canRename === true;
  const pins = usePins(shareToken ? null : discussion?.userId ?? null, details?.pinned ? [slug] : undefined);
  const pinned = pins.isPinned(slug);
  const pinLabel = t(pinned ? "Unpin artifact" : "Pin artifact");
  const audienceText = useAudienceText();
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  const [history, setHistory] = useState<{ root: string; selected: string | null }>();
  const selectedVersion = history?.root === version.id && history.selected || version.id;
  const dataLevel = !shareToken && !presenting && selectedVersion === version.id ? artifact.dataLevel : undefined;
  const dataKey = JSON.stringify([slug, selectedVersion, discussion?.userId, dataLevel]);
  if (dataScope && dataScope !== dataKey) setDataScope(undefined);
  const dataOpen = Boolean(dataLevel && dataScope === dataKey);
  const livePanel = liveSetup && liveOpen && !dataOpen;
  const panelOpen = dataOpen || livePanel;
  const restorePanelFocus = () => {
    requestAnimationFrame(() => {
      const trigger = moreTrigger.current;
      (trigger ?? toggle.current)?.focus({ preventScroll: true });
    });
  };
  const closeData = () => {
    setDataScope(undefined);
    restorePanelFocus();
  };
  const closeLive = () => {
    setLiveOpen(false);
    const url = new URL(window.location.href);
    if (url.searchParams.get("panel") === "live") {
      url.searchParams.delete("panel");
      url.searchParams.delete("google_docs");
      replaceUrl(url);
    }
    restorePanelFocus();
  };
  const dataAction = dataLevel && <Button type="button" variant="menu"
    className="reader-menu-action" data-reader-data-entry onClick={() => { setCard(null); setLiveOpen(false); setDataScope(dataKey); }}>
    <Database size={16} aria-hidden="true" />{t("Data (Beta)")}
  </Button>;
  const liveAction = liveSetup && <Button type="button" variant="menu"
    className="reader-menu-action" data-reader-live-entry onClick={() => { setCard(null); setDataScope(undefined); setLiveOpen(true); }}>
    <Radio size={16} aria-hidden="true" />{t("Live (Beta)")}
  </Button>;
  const viewHistoryVersion = useCallback((selected: string | null) => setHistory({ root: version.id, selected }), [version.id]);
  useSameViewer(discussion);
  const gallery = query.get("imageCache") !== "0" && !shareToken && artifact.kind === "folder";
  useEffect(() => {
    if (!gallery) return;
    const root = path("/api/preview/" + encodeURIComponent(slug));
    const receive = (event: MessageEvent) => { void loadGalleryImage(event, frameRef.current?.contentWindow ?? null, root); };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [gallery, path, slug, frameRef]);

  const [binding] = useState(readerBinding);
  const commentComposer: CommentComposerRef = useRef(null);
  const servesComposer = Boolean(discussion) && selectedVersion === version.id;
  const frameKey = JSON.stringify([slug, selectedVersion, shareToken, shareMode, discussion?.userId, previewFile, frameGeneration, presenting, binding]);
  const sendPreviewTheme = useReaderCanvas(frameRef, frameKey);
  const src = previewLocationTarget(
    path(previewTarget(slug, selectedVersion, previewFile ?? "", shareToken, binding)) +
      (gallery ? "&__artifact_gallery=1" : ""), location.search, "",
  );
  const fragmentBridge = useRef<ReturnType<typeof bindPreviewLocation>>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const bridge = bindPreviewLocation(frame, src);
    fragmentBridge.current = bridge;
    return () => { bridge.dispose(); fragmentBridge.current = null; };
  }, [frameRef, frameKey, src]);
  useLayoutEffect(() => { fragmentBridge.current?.sync(); }, [location.hash]);
  const dataBridge = useRef<ReturnType<typeof bindArtifactHost>>(null);
  const [dataTime, setDataTime] = useState<{ frame: string; time: number | null }>();
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || !binding) return;
    const bridge = bindArtifactHost(frame, { binding, slug, versionId: selectedVersion, shareToken,
      commentComposer: servesComposer ? commentComposer : undefined, confirmDownload }, request);
    dataBridge.current = bridge;
    return () => {
      dataBridge.current = null;
      bridge.dispose();
    };
  }, [frameRef, frameKey, binding, slug, selectedVersion, shareToken, servesComposer, confirmDownload, request]);
  useLayoutEffect(() => {
    if (!controls) return;
    const stop = dataBridge.current?.watchFreshness(time => setDataTime(time === undefined ? undefined : { frame: frameKey, time }));
    return () => { stop?.(); setDataTime(undefined); };
  }, [controls, frameKey, servesComposer, confirmDownload, request]);
  const freshness = controls && dataTime?.frame === frameKey &&
    <DataFreshness className={freshnessClass} updatedAt={dataTime.time} />;
  const route = shareToken ? `/v/${encodeURIComponent(shareToken)}` : `/s/${encodeURIComponent(slug)}`;
  const snapshotPresentation = route + "?" + new URLSearchParams({ version: selectedVersion, presentation: "1" });
  const menuVersion = shareToken ? selectedVersion : (history?.root === version.id ? history.selected : null) || rememberedVersion;
  const menuPresentation = route + "?" + new URLSearchParams({ presentation: "1", ...(menuVersion ? { version: menuVersion } : {}) });
  const preview = <iframe key={frameKey} className="fs-frame in-[.fs-stage:has(.reader-artifact-status)]:h-auto in-[.fs-stage:has(.reader-artifact-status)]:min-h-0 in-[.fs-stage:has(.reader-artifact-status)]:flex-1" ref={frameRef} title={presenting ? title : t("Preview of {artifact}", { artifact: title })} data-preview-src={src}
    onLoad={sendPreviewTheme} referrerPolicy="no-referrer" allow="fullscreen" sandbox={artifact.kind === "folder"
      ? "allow-forms allow-modals allow-scripts allow-popups" : "allow-forms allow-modals allow-scripts allow-popups allow-downloads"} />;
  const directoryAction = discussion?.packagePaths && <PackageNavigation
    key={JSON.stringify([src, frameGeneration])} frameRef={frameRef}
    directoryUrl={`/api/preview/${encodeURIComponent(slug)}/?${new URLSearchParams({
      __artifact_version: selectedVersion, __artifact_listing: "1", ...(shareToken ? { __artifact_share: shareToken } : {}),
      ...(binding && { [dataRuntimeProtocol.readerBindingParam]: binding }),
    })}`} onNavigate={() => { setCard(null); moreTrigger.current?.focus(); }} />;
  const exit = rememberedVersion ? route + "?" + new URLSearchParams({ version: rememberedVersion }) : route;
  const covered = !controls || Boolean(sharing) || panelOpen || dataDialog?.slug === slug;
  useFrameMessage(frameRef, data => {
    if (data.type === PREVIEW_SCROLL_EVENT) setTucked(data.direction === "down");
    if (data.type !== PREVIEW_INTERACTION_EVENT || data.dismissReader !== true || covered) return;
    if (card) setCard(null);
    else if (!viewerRef.current?.querySelector('.comment-selection, [data-panel="open"], [data-thread], .comment-composer')) setControls(false);
  });
  useEffect(() => {
    if (covered) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], .ds-dialog, :popover-open")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (card) setCard(null);
      else setControls(false);
      requestAnimationFrame(() => (card ? moreTrigger : toggle).current?.focus());
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [covered, card]);
  function allowVersionChange() {
    return window.dispatchEvent(new Event("reslope:before-comment-scope-change", { cancelable: true }));
  }
  function openUpload() {
    if (allowVersionChange()) setUpload(true);
  }
  const canFork = artifact.canFork !== false;
  const restoreDataFocus = () => moreTrigger.current ?? toggle.current;
  const forkCreated = ({ slug: copy, editToken }: ForkResult) => {
    setDataDialog(undefined);
    if (editToken) rememberEditToken(copy, editToken);
    const copyPath = "/s/" + encodeURIComponent(copy);
    prepareViewerNavigation(path(copyPath), false, basePath);
    void navigate(copyPath);
  };
  function openDataDialog(kind: "fork" | "settings") {
    setCard(null);
    setDataDialog({ kind, slug, versionId: selectedVersion });
  }
  async function forkSite() {
    if (forking || !canFork) return;
    if (artifact.forkNeedsLogin) { setGate("fork"); return; }
    if (artifact.forkData) { openDataDialog("fork"); return; }
    setForking(true);
    try {
      forkCreated(await requestFork(request, slug, undefined, selectedVersion, shareToken));
    } catch (error) {
      setMessage(error instanceof Error && error.message ? error.message : t("Save as new site failed"));
    } finally { setForking(false); }
  }
  const forkAction = canFork && <Button
    type="button" variant="menu" className="reader-menu-action" onClick={() => void forkSite()}
    disabled={forking} title={t("Copy into a separate new site")}>
    {forking ? <Loader2 size={14} className="spin" /> : <Copy size={14} aria-hidden="true" />}
    {t("Save as new site")}
  </Button>;
  const dataSettings = !shareToken && artifact.dataCopyAllowed !== undefined && <Button
    type="button" variant="menu" className="reader-menu-action"
    onClick={() => openDataDialog("settings")}>
    <Settings2 size={16} aria-hidden="true" />{t("Data settings")}
  </Button>;
  const tracker = artifact.visit && <RecentTracker {...artifact.visit} slug={slug} title={title} kind={artifact.kind}
    shareToken={shareToken} versionId={rememberedVersion} />;
  const collectionHref = collection ? path(`/c/${encodeURIComponent(collection)}`) : undefined;
  const versionMenu = <OfficialVersion key={JSON.stringify([slug, shareToken, management?.viewerId])}
    slug={slug} versionId={selectedVersion} share={shareToken} collection={collection} Link={VersionLink} />;
  const external = <ButtonLink variant="menu" className={shareToken ? "reader-menu-action reader-share-external" : "reader-menu-action"}
    aria-label={shareToken ? t("Open in a new tab") : undefined} href={path(menuPresentation)} target="_blank" rel="noreferrer"
    title={t(shareToken ? "Open in a new tab" : "Open presentation mode. Access stays unchanged.")}><ExternalLink size={14} aria-hidden="true" />
    <span>{shareToken ? t("Open in a new tab") : t("Open in new window")}</span></ButtonLink>;
  const independentShare = shareToken ? { path: exit, label: t(shareMode === "edit" ? "Editable share" : shareMode === "comment" ? "Can comment" : "Read-only share") } : undefined;
  const access = details?.audience ? accessFromAudience(details.audience, true)
    : cardAccess({ visibility: details?.visibility ?? management?.visibility });
  const AccessIcon = independentShare ? Link2 : access ? ACCESS_ICONS[access] : Share;
  const domainAccess = details?.audience === "login" && emailDomains.length > 0;
  const accessLabel = domainAccess
    ? emailDomains.length === 1 ? `@${emailDomains[0]}` : t("{count} domains", { count: emailDomains.length })
    : independentShare?.label ?? (access && t(CARD_ACCESS_LABELS[access]));
  const accessDescription = domainAccess ? audienceText.label("login") : accessLabel;
  const views = management && !shareToken && <ViewHistory slug={slug} />;
  const refresh = () => { void revalidate(); };
  const saved = (note: string) => { setMessage(note); refresh(); };
  const tags = details && <TagEditor slug={slug} initialTags={details.tags} groups={details.tagGroups} canEdit={canRename} onSaved={refresh} onError={setMessage} />;
  const description = <DescriptionEditor slug={slug} description={artifact.description} canEdit={canRename}
    onSaved={saved} onError={setMessage} />;
  const pinIcon = <Pin size={16} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />;
  const copyLink = <Button variant="menu" className="reader-menu-action" onClick={() => {
    void Promise.resolve().then(() => navigator.clipboard.writeText(window.location.href))
      .then(() => setMessage(t("Link copied")), () => setMessage(t("Could not copy the link. Copy it from the address bar.")));
  }}><LinkIcon aria-hidden="true" />{t("Copy link")}</Button>;
  const fullscreenAction = <Button variant="menu" className="reader-menu-action" onClick={async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setCard(null);
    } catch { setMessage(t("Fullscreen is unavailable in this browser.")); }
  }}><Maximize aria-hidden="true" />{t("Toggle fullscreen")}</Button>;
  const hideAction = <Button variant="menu" className="reader-menu-action reader-close" onClick={() => {
    closePanels(); setCard(null); setControls(false);
    requestAnimationFrame(() => toggle.current?.focus());
  }}><PanelTopClose aria-hidden="true" />{t("Hide controls")}</Button>;
  const returnLabel = t(collectionHref ? "Back to collection" : "Back to previous page");
  const group = (...items: ReactNode[]) => items.some(Boolean)
    ? <div className={menuGroupClass}>{items.map((item, i) => <Fragment key={i}>{item}</Fragment>)}</div> : null;
  return <div className={cn(viewerClass, presenting && "viewer-presentation")} ref={viewerRef} data-device={device} data-floating data-artifact-version={version.id} data-reader-data={panelOpen || undefined}>
    {tracker}
    <PreviewNavigation frameRef={frameRef} />
    {downloadQuestion}
    {isLive && <SiteVersionWatcher key={slug} slug={slug} versionId={version.id} frameRef={frameRef} autoRefresh={permissions?.canEditContent} />}
    <div className={stageWrapClass}>
      <div className={stageClass}>
        <ReaderArtifactStatus status={artifact.status} slug={slug} versionId={selectedVersion ?? version.id} shareToken={shareToken} />
        {preview}
      </div>
    </div>
    {dataDialog?.slug === slug && dataDialog.kind === "fork" && <ForkDataDialog slug={slug} title={title}
      versionId={dataDialog.versionId} request={request} onCreated={forkCreated} onClose={() => setDataDialog(undefined)}
      restoreFocus={restoreDataFocus} />}
    {dataDialog?.slug === slug && dataDialog.kind === "settings" && artifact.dataCopyAllowed !== undefined &&
      <DataCopySettings slug={slug} title={title} allowed={artifact.dataCopyAllowed} request={request}
        onSaved={() => { setDataDialog(undefined); refresh(); setMessage(t("Data settings saved.")); }}
        onClose={() => setDataDialog(undefined)} restoreFocus={restoreDataFocus} />}
    {dataOpen && dataLevel && <ReaderDataPanel key={dataKey} scope={{ slug, versionId: selectedVersion, level: dataLevel }} close={closeData} />}
    {livePanel && <ReaderLivePanel key={slug} slug={slug} title={title} viewerId={discussion?.userId ?? null}
      initialGoogleResult={query.get("google_docs")} initialLinearResult={query.get("__artifact_linear_oauth")} close={closeLive} />}
    {upload && !shareToken && permissions?.canEditContent && <VersionUpload request={request}
      target={{ slug, title, kind: artifact.kind, canOfficial: Boolean(management) }}
      onClose={() => setUpload(false)} onPublished={refresh} />}
    <div className="sr-only"><h1>{title}</h1>
      {artifact.description && <p data-artifact-description>{artifact.description}</p>}
    </div>
    {controls ? <header id="reader-tools" className={headerClass} data-tucked={(tucked || placeCovered) && !card && !panelOpen || undefined} aria-label={t("Artifact actions")}>
      <ButtonLink variant="ghost" size="sm" iconOnly href={collectionHref ?? previousHref} data-viewer-return aria-label={returnLabel}><ArrowLeft size={20} /></ButtonLink>
      <div className={headingClass}><strong className="truncate font-medium max-sm:text-[13px]/[18px] @max-[4ch]:hidden" title={title}>{title}</strong>{!phone && versionMenu}{freshness}</div>
      <ReaderPeople className="max-sm:hidden" participants={details?.participants} />
      <div className="reader-engagement" ref={setActionSlot} />
      <Button variant="primary" size="sm" compactTouch className="reader-share max-sm:min-w-0 max-sm:text-[13px]/[18px] max-sm:whitespace-normal" aria-label={t("Share")} aria-description={accessDescription}
        aria-haspopup="dialog" aria-expanded={!!sharing} onClick={event => { closePanels(); setCard(null); setSharing(event.currentTarget); }}>
        <AccessIcon size={14} aria-hidden="true" />
        {domainAccess ? <span className="truncate" title={accessDescription}>{accessLabel}</span> : accessLabel ?? t("Share")}
      </Button>
      <Button variant="ghost" size="sm" iconOnly ref={moreTrigger} aria-label={t("More")} aria-expanded={card === "more" || card === "library"} onClick={() => { closePanels(); setCard(card === "more" ? null : "more"); }}><Ellipsis size={20} /></Button>
    </header> : <ReaderIndicator toggle={toggle} slot={setIndicatorSlot} open={() => { reveal(); requestAnimationFrame(() => moreTrigger.current?.focus()); }} />}
    {comparison && <NativeDialog ref={comparisonDialog} className={comparisonClass} aria-label={t("Compare versions")} onClose={() => setComparison(undefined)}>
      <header className="flex h-12 flex-none items-center justify-between border-b border-input bg-card ps-4 pe-2 font-medium"><strong className="font-medium">{t("Compare versions")}</strong><Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} onClick={() => comparisonDialog.current?.close()}><X size={16} /></Button></header>
      <div className="grid min-h-0 flex-1 gap-0.5 bg-border max-sm:grid-rows-2 sm:grid-cols-2">{comparison.map(v => <section key={v.id} className="flex min-h-0 min-w-0 flex-col bg-card">
        <h2 className="m-0 px-4 py-1.5 text-[13px]/[18px] font-medium text-(--color-text-secondary) sm:text-xs/4">{t("Version {n}", { n:v.number ?? "?" })}</h2>
        {cloneElement(preview, { ref:null, className:"comparison-frame min-h-0 w-full flex-1 border-0", title:t("Version {n}", { n:v.number ?? "?" }),
          src:path(previewTarget(slug, v.id, "", shareToken)) })}</section>)}</div>
    </NativeDialog>}
    {card && <Panel key={card} appearance="glass" className={cardClass} aria-label={t(card === "library" ? "Library" : "More")}>
      {card === "library" && !shareToken ? <ReaderLibrary slug={slug} signedIn={Boolean(discussion?.userId)}
        query={librarySearch} search={searchLibrary} back={() => setCard("more")} /> : <div className="reader-card-head flex items-center gap-2 [&>:first-child]:min-w-0 [&>:first-child]:flex-1">
        {canRename && !presenting ? <TitleEditor slug={slug} title={title} canEdit
          onSaved={saved} onError={setMessage} /> : <strong className="p-2 font-medium wrap-anywhere">{title}</strong>}
        {!presenting && !shareToken && <span className="reader-account flex-none pe-1"><ReaderAccount enabled={Boolean(discussion?.oidcEnabled)} hasSession={Boolean(discussion?.userId)} /></span>}
      </div>}
      {card === "more" && <>
        {!presenting && <div className={menuRowClass}>
          <Chip>{t(artifact.kind === "single" ? "Single file" : artifact.kind === "document" ? "Document" : "Folder")}</Chip>
          {shareToken && independentShare?.label}
          {phone && versionMenu}
          {phone && <ReaderPeople participants={details?.participants} max={5} />}
          {tags}
        </div>}
        {presenting ? artifact.description && <p className="m-0 px-2 pb-2 wrap-anywhere text-(--color-text-secondary)">{artifact.description}</p> : description}
        {!presenting && !shareToken && <div className={`reader-preview-tools ${menuRowClass}`}>
          <DeviceSwitch device={device} setDevice={setDevice} />
          <ImmersivePreview href={snapshotPresentation} />
        </div>}
        {presenting && group(<ButtonLink component={VersionLink} variant="menu" className="reader-menu-action presentation-exit" href={exit}><Minimize2 aria-hidden="true" />{t("Exit presentation")}</ButtonLink>)}
        {!presenting && (shareToken ? group(shareMode === "edit" && discussion?.packagePaths === false &&
          <ButtonLink component={VersionLink} variant="menu" className="reader-menu-action reader-share-edit" aria-label={t("Edit")} href={`/s/${encodeURIComponent(slug)}/edit?${new URLSearchParams({ share: shareToken })}`}>
            <Pencil aria-hidden="true" />{t("Edit")}
          </ButtonLink>, forkAction, copyLink) : group(
          artifact.editorAction && <ButtonLink variant="menu" className="reader-menu-action" href={path(`/s/${encodeURIComponent(slug)}/edit` +
            (new URLSearchParams(location.search).has("version") ? "?version=" + encodeURIComponent(version.id) : ""))}>
            <Pencil aria-hidden="true" />{t(artifact.editorAction === "new-version" ? "Create a new version" : "Edit")}</ButtonLink>,
          !artifact.editorAction && permissions?.needsLogin && artifact.kind !== "document" && <LockedAction
            label={t("Edit")} icon={<Pencil />} onOpen={() => setGate("edit")} />,
          permissions?.canEditContent && <Button type="button" variant="menu" className="reader-menu-action" onClick={openUpload}>
            <FileUp aria-hidden="true" />{t("Upload new version")}</Button>,
          <VersionHistory slug={slug} collection={collection} permissions={permissions} onBeforeRollback={allowVersionChange} onUpload={permissions?.canEditContent ? openUpload : undefined}
            onRolledBack={() => setMessage(t("Rolled back · A new version was created"))} />,
          <SiteDownload label={discussion?.packagePaths ? t("Download package") : undefined} slug={slug} request={request} versionId={selectedVersion} />,
          forkAction, copyLink,
          <Button variant="menu" className={pinClass}
            aria-pressed={pinned} aria-label={pinLabel} title={pinLabel} disabled={pins.pending.has(slug)} onClick={() => void pins.toggle(slug)}>
            {pinIcon}{pinLabel}
          </Button>,
        ))}
        {presenting && group(forkAction, copyLink)}
        {group(!presenting && external, fullscreenAction, hideAction)}
        {group(!shareToken && <Button variant="menu" className="reader-menu-action" data-reader-library onClick={() => setCard("library")}><Library aria-hidden="true" />{t("Library")}</Button>,
          !shareToken && discussion?.userId && <ButtonLink variant="menu" className="reader-menu-action reader-home" href={path("/")}>
            <House aria-hidden="true" />{t("Home")}
          </ButtonLink>, directoryAction)}
        {group(dataAction, liveAction, !presenting && dataSettings)}
        {!presenting && !shareToken && group(views, permissions?.canReadAudit && <AdminActivity slug={slug} />,
          permissions?.canDelete && <SiteDeleteAction slug={slug} title={title} onDeleted={() => { void navigate("/"); }} />)}
      </>}
    </Panel>}
    {sharing && <SharePanel slug={slug} artifactTitle={title} linkPath={exit} visibility={management?.visibility ?? details?.visibility ?? "private"}
      anchor={sharing} independent={independentShare} refresh={refresh} onClose={() => setSharing(null)} />}
    {discussion && <CommentSession.Provider value={{ auth: { loading: false, oidcEnabled: discussion.oidcEnabled,
      user: discussion.userId ? { id: discussion.userId } : null }, replaceBrowserUrl: replaceUrl }}>
      <CommentWorkspace key={JSON.stringify([discussion.siteId, version.id, discussion.shareId, discussion.userId])}
        visible={!panelOpen && controls && !card && !sharing}
        floating={{ reveal, actionSlot, indicatorSlot, compare: setComparison, onCover: setPlaceCovered }}
        slug={slug} scope={{ siteId: discussion.siteId, versionId: version.id,
          entry: discussion.shareId ? { kind: "share", shareId: discussion.shareId } : { kind: "main" } }}
        filePath={discussion.filePath} packagePaths={discussion.packagePaths} shareToken={shareToken}
        previewGeneration={frameKey} readerBinding={binding}
        frameRef={frameRef} runtimeComposer={commentComposer} onPreviewVersionChange={viewHistoryVersion} />
    </CommentSession.Provider>}
    {gate && createPortal(<LoginGate action={gate} returnTo={gate === "fork" ? location.pathname + location.search : gate === "edit" ? route + "/edit" : route}
      onClose={() => setGate(null)} />, document.body)}
    <div className={`toast${message ? " show" : ""}`} role="status" aria-live="polite">{message}</div>
  </div>;
}
