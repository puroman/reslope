import { ArrowLeft, Link2, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ShareBinding } from "@reslope/contracts/share-panel";
import type { Visibility } from "@reslope/contracts/shares";
import type { SharingPolicy, SharingState } from "@reslope/contracts/sharing-policy";
import { Banner, Button, Dialog, Input, ToastProvider, ToastViewport, useConfirm, useToast } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { fieldset, hint, small, stack } from "./classes";
import { copyText } from "./copy-text";
import DocumentSharingSettings from "./document-settings";
import { accessAudience, pendingAudience, type SharingAction } from "./main-sharing-model";
import ShareLinks from "./share-links";
import SharePeople from "./share-people";
import ShareViews from "./share-views";
import SharingMore from "./sharing-more";
import { withReason } from "./sharing-request";
import { rosterAfterChange, shareClipboardText } from "./unified-share-model";
import { useDocumentSharing } from "./use-document-sharing";
import { useSharePanelData } from "./use-share-panel";
import { ExpandButton } from "./view-history";

type Tab = "main" | "links" | "views";
const wideScreen = () => window.matchMedia("(min-width: 721px)").matches;

/** The dialog for one artifact: its people, its main link, its independent links and its visits. */
export default function SharePanel({ slug, artifactTitle, visibility: listedVisibility, anchor, onClose, independent, linkPath, refresh }: {
  slug: string;
  artifactTitle: string;
  visibility: Visibility;
  anchor: HTMLElement;
  onClose: () => void;
  independent?: { path: string; label: string };
  linkPath?: string;
  refresh: () => void;
}) {
  const { t, path, request } = useUi();
  const audienceText = useAudienceText();
  const pageToast = useToast(), { confirm } = useConfirm();
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("main");
  const [expanded, setExpanded] = useState(false);
  const [creatingLink, setCreatingLink] = useState(false);
  const [action, setAction] = useState<SharingAction | null>(null);
  const [draftState, setDraftState] = useState<{ policy: SharingPolicy; revision: number } | null>(null);
  const [copied, setCopied] = useState<"link" | "passcode" | false | null>(null);
  const [reason, setReason] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [savingPeople, setSavingPeople] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const linksDirty = useRef(false), asking = useRef(false);

  const managedRequest = useMemo(() => withReason(request, reason), [reason, request]);
  const { data: panel, ...access } = useSharePanelData(slug, open && !independent, managedRequest);
  const mayManage = !panel?.requiresManagementReason || reason !== "";
  const canManageSharing = Boolean(panel?.canManageSharing && mayManage), canManageMembers = Boolean(panel?.canManageMembers && mayManage);
  const link = useDocumentSharing(slug, open && canManageSharing, managedRequest);
  const policy = canManageSharing ? link.data?.policy : panel;
  const refreshFailed = canManageSharing && link.unavailable && link.failed;
  const audience = !independent && policy && !refreshFailed ? accessAudience(policy) : undefined;
  const busy = link.busy || savingPeople, reasonReady = !reason || reasonDraft.trim() === reason;
  const draft = audience && draftState && draftState.revision === link.data?.revision ? draftState.policy : null;
  const visibility = panel?.visibility ?? listedVisibility;
  const needsPasscode = canManageSharing && (policy ?? panel)?.audience === "passcode";
  const passcode = needsPasscode && !link.unavailable ? link.data?.passcode : null;
  const copyDisabled = link.busy || (needsPasscode && !passcode);
  const linkText = () => shareClipboardText(
    new URL(path(independent?.path ?? linkPath ?? `/s/${encodeURIComponent(slug)}`), window.location.origin).href, passcode, t("Passcode"));
  const discardNotice = `share-discard-${slug}`;

  const setDraft = (next: SharingPolicy | null) => setDraftState(next && link.data && { policy: next, revision: link.data.revision });
  function discardDraft() {
    if (!draft) return;
    setDraft(null);
    pageToast.add({ id: discardNotice, title: t("Link access unchanged.") });
  }
  /** Asks before unsaved link settings are lost. False means to stay. */
  async function leave() {
    if (busy || asking.current) return false;
    asking.current = true;
    const agreed = !linksDirty.current || await confirm({ title: t("Discard unsaved sharing changes? Saved settings will stay unchanged.") });
    asking.current = false;
    if (!agreed) return false;
    linksDirty.current = false;
    discardDraft();
    return true;
  }
  async function show(next: Tab, startLink = false) {
    if (!await leave()) return false;
    setCreatingLink(startLink);
    setTab(next);
    setAction(null);
    setCopied(null);
    if (next === "main") {
      void access.load();
      if (canManageSharing && !link.data) void link.load();
    }
    return true;
  }
  function startAction(next: SharingAction) {
    discardDraft();
    setAction(next);
  }

  function announceChange() {
    refresh();
    window.dispatchEvent(new CustomEvent("reslope:shares-changed", { detail: { slug } }));
  }
  function linkSaved({ policy: { audience: saved } }: SharingState) {
    setCopied(null);
    access.setData(shown => shown && { ...shown, audience: saved });
    void access.load();
    announceChange();
  }
  function grantChanged(before: ShareBinding | null, after: ShareBinding | null) {
    access.setData(shown => shown && rosterAfterChange(shown, before, after));
    announceChange();
  }

  const settling = access.loading || link.loading;
  useEffect(() => {
    if (!open || tab !== "main" || !canManageMembers || settling || !wideScreen()) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === document.body || active?.matches(".unified-share, .unified-share .ds-dialog-head button[aria-label]")) searchRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, tab, canManageMembers, settling]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const main = tab === "main";
  const unready = access.loading || !reasonReady;
  return <ToastProvider>
    <Dialog open={open} placement="top" size={main ? "default" : expanded ? "expanded" : "wide"} className={main ? "unified-share sm:w-[min(30rem,100%)] [&_.ds-dialog-title]:truncate" : undefined} closeDisabled={busy}
      title={main ? t("Share “{title}”", { title: artifactTitle }) : t(tab === "views" ? "Who opened it" : "Independent sharing links")}
      onOpenChange={next => { if (!next) void leave().then(left => { if (left) setOpen(false); }); }}
      onOpenChangeComplete={next => { if (next) pageToast.close(discardNotice); else onClose(); }}
      initialFocus={() => main && wideScreen() && searchRef.current ? searchRef.current : true}
      finalFocus={() => anchor.isConnected ? anchor : document.querySelector<HTMLElement>("h1[tabindex]") ?? true}
      headerActions={!main ? <ExpandButton expanded={expanded} onChange={setExpanded} />
        : (canManageSharing || panel?.canReadAudit) && <SharingMore data={canManageSharing ? link.data : null}
          disabled={busy || unready || (canManageSharing && link.unavailable)} onAction={startAction}
          onLinks={canManageSharing ? () => void show("links") : undefined} onViews={panel?.canReadAudit ? () => void show("views") : undefined} />}
      footer={main && <>
        <div className="flex w-full flex-wrap items-center gap-2">
          <div className={cn("unified-footer-status min-w-0 flex-1 wrap-anywhere max-sm:basis-full [&>span]:block", small)} role="status">
            {copied !== null && <span>{t(!copied ? "Automatic copy failed. Select and copy the address below." : copied === "passcode" ? "Link and passcode copied." : "Link copied")}</span>}
            <span>{independent?.label ?? (audience && audienceText.hint(audience))}</span>
            {draft && <span>{t("Your unsaved link change isn't applied.")}</span>}
          </div>
          <Button className="sharing-copy-button max-sm:grow" variant="primary" disabled={copyDisabled}
            onClick={() => void copyText(linkText()).then(ok => setCopied(ok && (passcode ? "passcode" : "link")))}>
            <Link2 size={16} />{t(passcode ? "Copy link and passcode" : "Copy link")}
          </Button>
          {copied === false && !copyDisabled && <Input aria-label={t("Artifact link")} value={linkText()} readOnly onFocus={event => event.currentTarget.select()} />}
        </div>
        <ToastViewport className="unified-share-toasts max-sm:top-[max(1rem,env(safe-area-inset-top,0px))] max-sm:bottom-auto" />
      </>}>
      <div className={cn(stack, main ? "gap-4" : "gap-3")} data-tab={tab}>
        {!main && <Button className="-ms-2 justify-self-start" variant="ghost" size="sm" onClick={() => void show("main")}><ArrowLeft size={14} />{t("Back to sharing")}</Button>}
        {main && <>
          {access.failed && <Banner tone="danger" announce="assertive" actions={<Button size="sm" onClick={() => void access.load()}>{t("Try again")}</Button>}>
            {t("Could not refresh access. Retry before changing settings.")}
          </Banner>}
          {panel?.requiresManagementReason && <Banner title={t("Managing as workspace administrator")} icon={<ShieldCheck />}>
            <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); setReason(reasonDraft.trim()); }}>
              <Input value={reasonDraft} maxLength={500} disabled={busy} onChange={event => setReasonDraft(event.target.value)}
                aria-label={t("Reason for this change")} placeholder={t("Reason, recorded with each change")} />
              <Button type="submit" size="sm" disabled={busy || !reasonDraft.trim() || reasonDraft.trim() === reason}>{t("Use reason")}</Button>
            </form>
          </Banner>}
          {panel && <SharePeople panel={panel} enabled={canManageMembers && !unready && !link.busy} request={managedRequest}
            searchRef={searchRef} search={access.search} onBusy={setSavingPeople} onChange={grantChanged} onReload={() => void access.load()}
            onMore={() => { if (panel.nextCursor) void access.load(panel.nextCursor); }}
            onIndependentLink={canManageSharing ? () => void show("links", true) : undefined} />}
          <DocumentSharingSettings link={link} canManage={canManageSharing} audience={audience} accessFailed={access.failed} independent={independent?.label}
            disabled={savingPeople || unready} action={action} onAction={setAction} draft={draft} onDraft={setDraft} onSaved={linkSaved}
            onSettingSaved={announceChange} />
          <div className={cn("flex min-h-8 items-center gap-2 empty:hidden sm:min-h-7", small)} role="status">
            {link.busy ? t("Updating permissions…") : link.saved && !link.failed && !access.failed && t("Sharing settings updated")}
          </div>
        </>}
        {tab === "views" && <ShareViews slug={slug} managedRequest={managedRequest} />}
        {tab === "links" && <fieldset className={cn(fieldset, "gap-4")} disabled={!canManageSharing}>
          <p className={hint}>{t("Each link has its own access and comment settings. Main link settings do not override them.")}</p>
          <ShareLinks slug={slug} visibility={visibility} managedRequest={managedRequest} initialCreating={creatingLink}
            onDirtyChange={dirty => { linksDirty.current = dirty; }}
            onRequestPrivate={async () => { if (await show("main") && link.data) setDraft(pendingAudience(link.data.policy, "private")); }} />
          {link.data && <p className={cn(hint, "flex items-center gap-2")}><Link2 size={16} aria-hidden="true" className="flex-none" /><span>{t("Main link access")}: {audienceText.label(accessAudience(link.data.policy))}</span></p>}
        </fieldset>}
      </div>
    </Dialog>
  </ToastProvider>;
}
