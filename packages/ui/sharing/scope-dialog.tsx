import { useEffect, useState } from "react";
import { Check, Copy, Folder, Info, Link2, MoreHorizontal, TriangleAlert } from "lucide-react";
import type { ScopePreview, ScopeSettings, SharingPolicy } from "@reslope/contracts/sharing-policy";
import { Banner, Button, Input } from "../design";
import { cn } from "../cn";
import { overlaySurface } from "../design/overlay";
import { UiProvider, useUi } from "../runtime";
import { disclosure, hint, small, successText } from "./classes";
import { copyText } from "./copy-text";
import ImpactPreview from "./impact-preview";
import PolicyFields from "./policy-fields";
import Dialog from "./sharing-dialog";
import { failureText } from "./sharing-request";

type Props = { folderId: string | null; deleting?: boolean; onSaved(): void; onClose(): void };
const endpoint = "/api/v1/me/sharing/scopes";

function heading(folder: boolean, deleting: boolean, stopping: boolean, review: ScopePreview | null) {
  if (deleting) return ["Delete folder?", review ? "Delete folder" : "Continue"];
  if (stopping) return [folder ? "Stop folder sharing?" : "Stop library sharing?", review ? "Stop and restore" : "Continue"];
  if (!review) return [folder ? "Share folder" : "Share all sites", "Save"];
  if (review.scope.enabled) return ["Review sharing changes", "Save changes"];
  return [folder ? "Enable folder sharing?" : "Enable all-sites sharing?", "Enable sharing"];
}

export default function ScopeSharingDialog({ folderId, deleting = false, onSaved, onClose }: Props) {
  const { json, path, t, emailDomains } = useUi();
  const url = folderId ? endpoint + "?folderId=" + encodeURIComponent(folderId) : endpoint;
  const [saved, load] = useState<ScopeSettings>();
  const [draft, change] = useState<SharingPolicy>();
  const [stopping, stop] = useState(deleting);
  const [review, show] = useState<ScopePreview | null>(null);
  const [failure, fail] = useState(""), [message, announce] = useState("");
  const [visible, reveal] = useState(false), [copied, mark] = useState(false);

  useEffect(() => {
    let active = true;
    json<ScopeSettings>(url).then(
      result => { if (active) { load(result); change(undefined); } },
      error => { if (active) fail(failureText(error)); });
    return () => { active = false; };
  }, [json, url]);

  const policy = draft ?? saved?.policy;
  const editing = !review && !stopping;
  const dirty = saved && policy && (saved.policy.comments !== policy.comments || saved.policy.audience !== policy.audience);
  const invalid = policy?.audience === "tenant" && !saved?.canSelectOrganization;
  const disabled = !saved || (!stopping && invalid) || (editing && saved.enabled && !dirty);
  const [title, confirm] = heading(!!folderId, deleting, stopping, review);
  const link = saved?.url ? window.location.origin + path(saved.url) : "";
  function back() { show(null); stop(deleting); }
  async function copy() {
    if (await copyText(link)) return mark(true);
    reveal(true);
    announce(t("Copy failed. Select and copy the link."));
  }

  async function submit() {
    if (!saved || !policy) return;
    announce("");
    const body = { folderId, enabled: !stopping, policy: stopping ? saved.policy : policy, deleteFolder: deleting || undefined };
    const send = (confirmation?: string) => json<ScopePreview>(endpoint, { method: "POST", body: { ...body, confirmation } });
    const proposal = review ?? await send();
    const unchanged = saved.enabled && proposal.scope.enabled && proposal.scope.revision === saved.revision;
    if (!review && (stopping || !unchanged || proposal.requiresConfirmation)) return show(proposal);
    await send(proposal.confirmation).finally(() => show(null));
    onSaved();
    if (stopping) return onClose();
    announce(t("Sharing settings updated"));
    await json<ScopeSettings>(url).then(result => { load(result); change(undefined); }, onClose);
  }

  const actions = editing && saved?.enabled && <details className="relative">
    <summary className={cn(disclosure, "size-11 justify-center p-0 hover:bg-accent sm:size-8")} aria-label={t("More sharing options")}><MoreHorizontal size={16} className="rotate-0!" /></summary>
    <div className={cn(overlaySurface, "absolute end-0 top-full z-(--layer-popover) mt-1 grid min-w-50 p-1")}>
      <Button variant="menu" onClick={({ currentTarget }) => { reveal(true); currentTarget.closest("details")?.removeAttribute("open"); }}>{t("Show link")}</Button>
      <Button variant="menu" className="text-destructive" onClick={() => stop(true)}>{t(folderId ? "Stop folder sharing" : "Stop library sharing")}</Button>
    </div>
  </details>;
  const unchanged = t("Independent sharing links and direct grants remain unchanged.");
  const replacing = t("Existing custom settings may be replaced. New artifacts will also follow.");
  return <UiProvider emailDomains={saved?.emailDomains ?? emailDomains} path={path} t={t}>
    <Dialog onSubmit={submit} onClose={onClose} onBack={review || (stopping && !deleting) ? back : undefined} disabled={disabled}
      title={t(title)} confirmLabel={t(confirm)} danger={deleting} headerActions={actions}>
      {failure && <Banner announce="assertive" tone="danger">{t(failure)}</Banner>}
      {!failure && !saved && <p className="m-0" role="status">{t("Loading…")}</p>}
      {saved && policy && <>
        <p className={cn("scope-object flex flex-wrap items-center gap-2", hint)}>
          {folderId && <><Folder aria-hidden="true" size={16} /><strong className="text-base/6 font-medium text-foreground sm:text-sm/5">{saved.name}</strong></>}
          <span>{t("{n} artifacts", { n: saved.eligible })}{saved.enabled && <> · {t("{n} following", { n: saved.following })}</>}</span>
        </p>
        {editing && <PolicyFields includeOrganization={saved.canSelectOrganization} value={policy}
          onChange={next => { change(next); mark(false); announce(""); }} />}
        {review && <ImpactPreview preview={review} />}
        {stopping && <Banner icon={<TriangleAlert size={16} />} tone="warning">
          {saved.enabled && <>{t(folderId ? "The folder link stops working for good." : "The library link stops working for good.")} </>}
          {t("Restoring defaults does not mean private. Some documents may remain accessible.")}
        </Banner>}
        {!stopping && review && !review.scope.enabled && <Banner icon={<Info size={16} />}>{replacing}</Banner>}
        {deleting && <p className={hint}>{t("The artifacts are not deleted. They stay in your library, in no folder.")}</p>}
        {!editing ? <p className={hint}>{unchanged}</p> : <details className="scope-rules border-t border-border pt-1">
          <summary className={disclosure}><span>{t("{n} custom settings", { n: saved.custom })}</span><span className={small}>{t("View details")}</span></summary>
          <div className="grid gap-2 pb-1">
            <p className={hint}>{saved.enabled ? t("Scope changes do not override documents with custom settings.") : replacing}</p>
            {saved.excluded > 0 && <p className={hint}>{t("{n} artifacts are excluded", { n: saved.excluded })}</p>}
            <p className={hint}>{t("Folder sharing takes priority over all-sites sharing.")}</p><p className={hint}>{unchanged}</p>
          </div>
        </details>}
        {saved.enabled && editing && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="flex items-center gap-2"><Link2 size={16} />{t("Sharing link")}</span>
          <Button onClick={() => void copy()} size="sm">{copied ? <Check size={16} /> : <Copy size={16} />} {t(copied ? "Copied" : "Copy link")}</Button>
          {visible && <Input readOnly value={link} aria-label={t("Sharing link")} onFocus={({ currentTarget }) => currentTarget.select()} />}
        </div>}
        {message && <p role="status" className={successText}>{message}</p>}
        {dirty && editing && <p role="status" className={hint}>{t("Changes apply after saving.")}</p>}
      </>}
    </Dialog>
  </UiProvider>;
}
