import { ArrowLeft, Link2, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ShareBinding } from "@reslope/contracts/share-panel";
import type { Visibility } from "@reslope/contracts/shares";
import type { SharingPolicy, SharingState } from "@reslope/contracts/sharing-policy";
import { Banner, Button, Dialog, Input, ToastProvider, ToastViewport, useConfirm, useToast } from "../design";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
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
import "./sharing-surfaces.css";
import "./unified-share.css";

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
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState<boolean | null>(null);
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
  const policy = canManageSharing ? link.data?.policy : undefined;

  const busy = link.busy || savingPeople, reasonReady = !reason || reasonDraft.trim() === reason;
  const draft = draftState && draftState.revision === link.data?.revision ? draftState.policy : null;
  const visibility = panel?.visibility ?? listedVisibility;
  const audience = independent ? undefined
    : accessAudience({ audience: policy?.audience ?? panel?.audience ?? (visibility === "unlisted" ? "anyone" : visibility) });
  const passcode = canManageSharing && audience === "passcode" ? link.data?.passcode : null;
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
    setNotice(t("Sharing settings updated"));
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
    <Dialog open={open} placement="top" size={main ? "default" : expanded ? "expanded" : "wide"} className={main ? "unified-share" : undefined} closeDisabled={busy}
      title={main ? t("Share “{title}”", { title: artifactTitle }) : t(tab === "views" ? "View history" : "Independent sharing links")}
      onOpenChange={next => { if (!next) void leave().then(left => { if (left) setOpen(false); }); }}
      onOpenChangeComplete={next => { if (next) pageToast.close(discardNotice); else onClose(); }}
      initialFocus={() => main && wideScreen() && searchRef.current ? searchRef.current : true}
      finalFocus={() => anchor.isConnected ? anchor : document.querySelector<HTMLElement>("h1[tabindex]") ?? true}
      headerActions={!main ? <ExpandButton expanded={expanded} onChange={setExpanded} />
        : (canManageSharing || panel?.canReadAudit) && <SharingMore data={canManageSharing ? link.data : null}
          disabled={busy || unready || (canManageSharing && link.unavailable)} onAction={startAction}
          onLinks={canManageSharing ? () => void show("links") : undefined} onViews={panel?.canReadAudit ? () => void show("views") : undefined} />}
      footer={main && <>
        <div className="unified-footer">
          <div className="unified-footer-status" role="status">
            {copied !== null && <span>{t(!copied ? "Automatic copy failed. Select and copy the address below." : passcode ? "Link and passcode copied." : "Link copied")}</span>}
            <span>{independent?.label ?? (audience && audienceText.hint(audience))}</span>
            {draft && <span>{t("Your unsaved link change isn't applied.")}</span>}
          </div>
          <Button className="sharing-copy-button" variant="primary" disabled={link.busy || !(independent || panel) || (canManageSharing && link.unavailable)}
            onClick={() => void copyText(linkText()).then(setCopied)}>
            <Link2 size={16} />{t(passcode ? "Copy link and passcode" : "Copy link")}
          </Button>
          {copied === false && <Input aria-label={t("Artifact link")} value={linkText()} readOnly onFocus={event => event.currentTarget.select()} />}
        </div>
        <ToastViewport className="unified-share-toasts" />
      </>}>
      <div className="share-panel-body" data-tab={tab}>
        {!main && <Button className="share-panel-back" variant="ghost" size="sm" onClick={() => void show("main")}><ArrowLeft size={14} />{t("Back to sharing")}</Button>}
        {main && <>
          {access.failed && <Banner tone="danger" announce="assertive" actions={<Button size="sm" onClick={() => void access.load()}>{t("Try again")}</Button>}>
            {t("Could not refresh access. Retry before changing settings.")}
          </Banner>}
          {panel?.requiresManagementReason && <Banner title={t("Managing as workspace administrator")} icon={<ShieldCheck />}>
            <form className="unified-reason" onSubmit={event => { event.preventDefault(); setReason(reasonDraft.trim()); }}>
              <Input value={reasonDraft} maxLength={500} disabled={busy} onChange={event => setReasonDraft(event.target.value)}
                aria-label={t("Reason for this change")} placeholder={t("Reason, recorded with each change")} />
              <Button type="submit" size="sm" disabled={busy || !reasonDraft.trim() || reasonDraft.trim() === reason}>{t("Use reason")}</Button>
            </form>
          </Banner>}
          {panel && <SharePeople panel={panel} enabled={canManageMembers && !unready && !link.busy} request={managedRequest}
            searchRef={searchRef} search={access.search} onBusy={setSavingPeople} onChange={grantChanged} onReload={() => void access.load()}
            onMore={() => { if (panel.nextCursor) void access.load(panel.nextCursor); }}
            onIndependentLink={canManageSharing ? () => void show("links", true) : undefined} />}
          <DocumentSharingSettings link={link} canManage={canManageSharing} audience={audience} independent={independent?.label}
            disabled={savingPeople || unready} action={action} onAction={setAction} draft={draft} onDraft={setDraft} onSaved={linkSaved}
            onViewerAccess={() => { setNotice(t("Sharing settings updated")); announceChange(); }} />
          <div className="sharing-status" role="status">{link.busy ? t("Updating permissions…") : notice}</div>
        </>}
        {tab === "views" && <ShareViews slug={slug} managedRequest={managedRequest} />}
        {tab === "links" && <fieldset className="sharing-subpanel" disabled={!canManageSharing}>
          <p className="sharing-description">{t("Each link has its own access and comment settings. Main link settings do not override them.")}</p>
          <ShareLinks slug={slug} visibility={visibility} managedRequest={managedRequest} initialCreating={creatingLink}
            onDirtyChange={dirty => { linksDirty.current = dirty; }}
            onRequestPrivate={async () => { if (await show("main") && link.data) setDraft(pendingAudience(link.data.policy, "private")); }} />
          {link.data && <p className="sharing-description"><Link2 size={16} /> {t("Main link access")}: {audienceText.label(accessAudience(link.data.policy))}</p>}
        </fieldset>}
      </div>
    </Dialog>
  </ToastProvider>;
}
