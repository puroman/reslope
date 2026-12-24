import { Chip, ConfirmProvider, LucideProvider, Panel, Button, ButtonLink, NativeDialog } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import "@reslope/ui/reader/reader.css";
import "./floating-reader.css";
import { DataCopySettings } from "@reslope/ui/reader/fork-data-dialog";
import { ReaderLivePanel } from "./reader-live-panel";
import { ReaderIndicator } from "./reader-indicator";
import { ReaderArtifactStatus } from "./reader-artifact-status";
import { stageWrapClass, viewerClass } from "./reader-frame";
import { cloneElement, Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useRevalidator } from "react-router";
import { Link2, Ellipsis, Share, X, ArrowLeft, FileUp, Pin, Radio, Settings2 } from "lucide-react";
import SiteDeleteAction from "@reslope/ui/reader/site-delete-action";
import { useWorkspaceAccount } from "./use-workspace-account";
import { WorkspaceAccountButton } from "./workspace-layout";
import VersionUpload from "@reslope/ui/upload/version-upload";
import { PREVIEW_INTERACTION_EVENT, PREVIEW_SCROLL_EVENT, type ArtifactMetadata, type ReaderVersion } from "@reslope/contracts/browser";
import CommentWorkspace, { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import type { CommentComposerRef } from "@reslope/ui/comments/comment-workspace";
import { CommentSession } from "@reslope/ui/comments/session";
import { DataFreshness } from "@reslope/ui/data-freshness";
import { useUi } from "@reslope/ui/runtime";
import { usePins } from "@reslope/ui/feed/use-pins";
import ReaderPeople from "@reslope/ui/reader/reader-people";
import { ACCESS_ICONS } from "@reslope/ui/feed/artifact-card";
import { accessFromAudience, cardAccess, CARD_ACCESS_LABELS } from "@reslope/ui/feed/card-access";
import { useAudienceText } from "@reslope/ui/sharing/audience-text";
import { TitleEditor } from "@reslope/ui/reader/details-editor";
import SiteVersionWatcher from "@reslope/ui/reader/site-version-watcher";
import { useArtifactRefresh } from "@reslope/ui/reader/artifact-refresh";
import { useFrameMessage } from "@reslope/ui/reader/frame-message";
import PreviewNavigation from "@reslope/ui/reader/preview-navigation";
import PackageNavigation from "@reslope/ui/reader/package-navigation";
import RecentTracker from "@reslope/ui/feed/recent-tracker";
import OfficialVersion from "@reslope/ui/reader/official-version";
import { OFFICIAL_CHANGED } from "@reslope/ui/reader/site-data";
import VersionHistory from "@reslope/ui/reader/version-history";
import SiteDownload from "@reslope/ui/reader/site-download";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { usePhone } from "@reslope/ui/use-phone";
import SharePanel from "@reslope/ui/sharing/share-panel";
import ViewHistory from "@reslope/ui/sharing/view-history";
import { useViewerReturnHref } from "@reslope/ui/reader/viewer-navigation";

import { bindPreviewLocation, previewLocationTarget } from "./reader-preview-location";
import { loadGalleryImage } from "./raster-gallery";
import { bindArtifactHost } from "./artifact-host";
import { useReaderCanvas } from "./reader-canvas";
import { useRuntimeDownload } from "./runtime-download";
import { useSameViewer } from "./use-same-viewer";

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
  "[.reader-menu-group+&]:mt-1 [.reader-menu-group+&]:border-t [.reader-menu-group+&]:border-border [.reader-menu-group+&]:pt-1");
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
  const { confirmDownload, downloadQuestion } = useRuntimeDownload();
  const [dataSettings, setDataSettings] = useState<string>();

  const { revalidate } = useRevalidator();
  useEffect(() => {
    const refresh = () => { void revalidate(); };
    window.addEventListener(OFFICIAL_CHANGED, refresh);
    return () => window.removeEventListener(OFFICIAL_CHANGED, refresh);
  }, [revalidate]);
  const query = new URLSearchParams(location.search);
  const rememberedVersion = query.get("version") || artifact.visit?.pinnedVersionId;
  const [frameGeneration, setFrameGeneration] = useState(0);
  const isLive = !shareToken && !rememberedVersion;
  useArtifactRefresh(reload => {
    if (!isLive) return;
    if (reload) setFrameGeneration(n => n + 1);
    void revalidate();
  });
  const [upload, setUpload] = useState(false);
  const phone = usePhone();
  const [controls, setControls] = useState(query.has("comments") || query.has("thread") || query.has("draft"));
  const liveSetup = artifact.liveSetup === true && !shareToken;
  const [liveOpen, setLiveOpen] = useState(() => liveSetup && query.get("panel") === "live");
  const closePanels = useCallback(() => setLiveOpen(false), []);
  const [card, setCard] = useState(false);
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
    setCard(false);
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
  const livePanel = liveSetup && liveOpen;
  const restorePanelFocus = () => {
    requestAnimationFrame(() => {
      const trigger = moreTrigger.current;
      (trigger ?? toggle.current)?.focus({ preventScroll: true });
    });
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
  const liveAction = liveSetup && <Button type="button" variant="menu"
    className="reader-menu-action" data-reader-live-entry onClick={() => { setCard(false); setLiveOpen(true); }}>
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
  const frameKey = JSON.stringify([slug, selectedVersion, shareToken, shareMode, discussion?.userId, previewFile, frameGeneration, binding]);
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
  const preview = <iframe key={frameKey} className="fs-frame" ref={frameRef} title={t("Preview of {artifact}", { artifact: title })} data-preview-src={src}
    onLoad={sendPreviewTheme} referrerPolicy="no-referrer" allow="fullscreen" sandbox={artifact.kind === "folder"
      ? "allow-forms allow-modals allow-scripts allow-popups" : "allow-forms allow-modals allow-scripts allow-popups allow-downloads"} />;
  const directoryAction = discussion?.packagePaths && <PackageNavigation
    key={JSON.stringify([src, frameGeneration])} frameRef={frameRef}
    directoryUrl={`/api/preview/${encodeURIComponent(slug)}/?${new URLSearchParams({
      __artifact_version: selectedVersion, __artifact_listing: "1", ...(shareToken ? { __artifact_share: shareToken } : {}),
      ...(binding && { [dataRuntimeProtocol.readerBindingParam]: binding }),
    })}`} onNavigate={() => { setCard(false); moreTrigger.current?.focus(); }} />;
  const exit = rememberedVersion ? route + "?" + new URLSearchParams({ version: rememberedVersion }) : route;
  const covered = !controls || Boolean(sharing) || livePanel || dataSettings === slug;
  useFrameMessage(frameRef, data => {
    if (data.type === PREVIEW_SCROLL_EVENT) setTucked(data.direction === "down");
    if (data.type !== PREVIEW_INTERACTION_EVENT || data.dismissReader !== true || covered) return;
    if (card) setCard(false);
    else if (!viewerRef.current?.querySelector('.comment-selection, [data-panel="open"], [data-thread], .comment-composer')) setControls(false);
  });
  useEffect(() => {
    if (covered) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], .ds-dialog, :popover-open")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (card) setCard(false);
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
  const restoreDataFocus = () => moreTrigger.current ?? toggle.current;
  const copyAction = !shareToken && artifact.dataCopyAllowed !== undefined && <Button
    type="button" variant="menu" className="reader-menu-action"
    onClick={() => { setCard(false); setDataSettings(slug); }}>
    <Settings2 size={16} aria-hidden="true" />{t("Data settings")}
  </Button>;
  const tracker = artifact.visit && <RecentTracker {...artifact.visit} slug={slug} title={title} kind={artifact.kind}
    shareToken={shareToken} versionId={rememberedVersion} />;
  const collectionHref = collection ? path(`/c/${encodeURIComponent(collection)}`) : undefined;
  const versionMenu = <OfficialVersion key={JSON.stringify([slug, shareToken, management?.viewerId])}
    slug={slug} versionId={selectedVersion} share={shareToken} collection={collection} Link={VersionLink} />;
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
  const pinIcon = <Pin size={16} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />;
  const returnLabel = t(collectionHref ? "Back to collection" : "Back to previous page");
  const group = (...items: ReactNode[]) => items.some(Boolean)
    ? <div className={menuGroupClass}>{items.map((item, i) => <Fragment key={i}>{item}</Fragment>)}</div> : null;
  return <div className={viewerClass} ref={viewerRef} data-floating data-artifact-version={version.id} data-reader-data={livePanel || undefined}>
    {tracker}
    <PreviewNavigation frameRef={frameRef} />
    {downloadQuestion}
    {isLive && <SiteVersionWatcher key={slug} slug={slug} versionId={version.id} frameRef={frameRef} autoRefresh={permissions?.canEditContent} />}
    <div className={stageWrapClass}>
      <div className="fs-stage">
        <ReaderArtifactStatus status={artifact.status} slug={slug} versionId={selectedVersion ?? version.id} shareToken={shareToken} />
        {preview}
      </div>
    </div>
    {dataSettings === slug && artifact.dataCopyAllowed !== undefined &&
      <DataCopySettings slug={slug} title={title} allowed={artifact.dataCopyAllowed} request={request}
        onSaved={() => { setDataSettings(undefined); refresh(); setMessage(t("Data settings saved.")); }}
        onClose={() => setDataSettings(undefined)} restoreFocus={restoreDataFocus} />}
    {livePanel && <ReaderLivePanel key={slug} slug={slug} title={title} viewerId={discussion?.userId ?? null}
      initialGoogleResult={query.get("google_docs")} initialLinearResult={query.get("__artifact_linear_oauth")} close={closeLive} />}
    {upload && !shareToken && permissions?.canEditContent && <VersionUpload request={request}
      target={{ slug, title, kind: artifact.kind, canOfficial: Boolean(management) }}
      onClose={() => setUpload(false)} onPublished={refresh} />}
    <div className="sr-only"><h1>{title}</h1>
      {artifact.description && <p data-artifact-description>{artifact.description}</p>}
    </div>
    {controls ? <header id="reader-tools" className={headerClass} data-tucked={(tucked || placeCovered) && !card && !livePanel || undefined} aria-label={t("Artifact actions")}>
      <ButtonLink variant="ghost" size="sm" iconOnly href={collectionHref ?? previousHref} data-viewer-return aria-label={returnLabel}><ArrowLeft size={20} /></ButtonLink>
      <div className={headingClass}><strong className="truncate font-medium max-sm:text-[13px]/[18px] @max-[4ch]:hidden" title={title}>{title}</strong>{!phone && versionMenu}{freshness}</div>
      <ReaderPeople className="max-sm:hidden" participants={details?.participants} />
      <div className="reader-engagement" ref={setActionSlot} />
      <Button variant="primary" size="sm" compactTouch className="reader-share max-sm:min-w-0 max-sm:text-[13px]/[18px] max-sm:whitespace-normal" aria-label={t("Share")} aria-description={accessDescription}
        aria-haspopup="dialog" aria-expanded={!!sharing} onClick={event => { closePanels(); setCard(false); setSharing(event.currentTarget); }}>
        <AccessIcon size={14} aria-hidden="true" />
        {domainAccess ? <span className="truncate" title={accessDescription}>{accessLabel}</span> : accessLabel ?? t("Share")}
      </Button>
      <Button variant="ghost" size="sm" iconOnly ref={moreTrigger} aria-label={t("More")} aria-expanded={card} onClick={() => { closePanels(); setCard(!card); }}><Ellipsis size={20} /></Button>
    </header> : <ReaderIndicator toggle={toggle} slot={setIndicatorSlot} open={() => { reveal(); requestAnimationFrame(() => moreTrigger.current?.focus()); }} />}
    {comparison && <NativeDialog ref={comparisonDialog} className={comparisonClass} aria-label={t("Compare versions")} onClose={() => setComparison(undefined)}>
      <header className="flex h-12 flex-none items-center justify-between border-b border-input bg-card ps-4 pe-2 font-medium"><strong className="font-medium">{t("Compare versions")}</strong><Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} onClick={() => comparisonDialog.current?.close()}><X size={16} /></Button></header>
      <div className="grid min-h-0 flex-1 gap-0.5 bg-border max-sm:grid-rows-2 sm:grid-cols-2">{comparison.map(v => <section key={v.id} className="flex min-h-0 min-w-0 flex-col bg-card">
        <h2 className="m-0 px-4 py-1.5 text-[13px]/[18px] font-medium text-(--color-text-secondary) sm:text-xs/4">{t("Version {n}", { n:v.number ?? "?" })}</h2>
        {cloneElement(preview, { ref:null, className:"comparison-frame min-h-0 w-full flex-1 border-0", title:t("Version {n}", { n:v.number ?? "?" }),
          src:path(previewTarget(slug, v.id, "", shareToken)) })}</section>)}</div>
    </NativeDialog>}
    {card && <Panel appearance="glass" className={cardClass} aria-label={t("More")}>
      <div className="reader-card-head flex items-center gap-2 [&>:first-child]:min-w-0 [&>:first-child]:flex-1">
        {canRename ? <TitleEditor slug={slug} title={title} canEdit onSaved={saved} onError={setMessage} /> : <strong className="p-2 font-medium wrap-anywhere">{title}</strong>}
        {!shareToken && <span className="reader-account flex-none pe-1"><ReaderAccount enabled={Boolean(discussion?.oidcEnabled)} hasSession={Boolean(discussion?.userId)} /></span>}
      </div>
      {phone && <div className={menuRowClass}>{versionMenu}<ReaderPeople participants={details?.participants} max={5} /></div>}
      {!shareToken && group(permissions?.canEditContent && <Button type="button" variant="menu" className="reader-menu-action" onClick={openUpload}>
        <FileUp aria-hidden="true" />{t("Upload new version")}</Button>,
      <VersionHistory slug={slug} collection={collection} permissions={permissions} onBeforeRollback={allowVersionChange} onUpload={permissions?.canEditContent ? openUpload : undefined}
        onRolledBack={() => setMessage(t("Rolled back · A new version was created"))} />,
      <SiteDownload label={discussion?.packagePaths ? t("Download package") : undefined} slug={slug} request={request} versionId={selectedVersion} />,
      <Button variant="menu" className={pinClass} aria-pressed={pinned} aria-label={pinLabel} title={pinLabel} disabled={pins.pending.has(slug)} onClick={() => void pins.toggle(slug)}>
        {pinIcon}{pinLabel}
      </Button>)}
      {group(directoryAction)}
      {group(liveAction, copyAction, views, !shareToken && permissions?.canDelete && <SiteDeleteAction slug={slug} title={title} onDeleted={() => { void navigate("/"); }} />)}
    </Panel>}
    {sharing && <SharePanel slug={slug} artifactTitle={title} linkPath={exit} visibility={management?.visibility ?? details?.visibility ?? "private"}
      anchor={sharing} independent={independentShare} refresh={refresh} onClose={() => setSharing(null)} />}
    {discussion && <CommentSession.Provider value={{ auth: { loading: false, oidcEnabled: discussion.oidcEnabled,
      user: discussion.userId ? { id: discussion.userId } : null }, replaceBrowserUrl: replaceUrl }}>
      <CommentWorkspace key={JSON.stringify([discussion.siteId, version.id, discussion.shareId, discussion.userId])}
        visible={!livePanel && controls && !card && !sharing}
        floating={{ reveal, actionSlot, indicatorSlot, compare: setComparison, onCover: setPlaceCovered }}
        slug={slug} scope={{ siteId: discussion.siteId, versionId: version.id,
          entry: discussion.shareId ? { kind: "share", shareId: discussion.shareId } : { kind: "main" } }}
        filePath={discussion.filePath} packagePaths={discussion.packagePaths} shareToken={shareToken}
        previewGeneration={frameKey} readerBinding={binding}
        frameRef={frameRef} runtimeComposer={commentComposer} onPreviewVersionChange={viewHistoryVersion} />
    </CommentSession.Provider>}
    <div className={`toast${message ? " show" : ""}`} role="status" aria-live="polite">{message}</div>
  </div>;
}
