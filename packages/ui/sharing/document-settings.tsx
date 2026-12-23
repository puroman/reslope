import { Building2, Copy, Folder, Globe, Info, KeyRound, Lock, User } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { accessAudiences, type SharingPolicy, type SharingState, type ViewerAccessChoice, type ViewerAccessState } from "@reslope/contracts/sharing-policy";
import { Banner, Button, Checkbox, Input, Select, Skeleton, Switch } from "../design";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { copyText } from "./copy-text";
import { accessAudience, changeDiscovery, followsScope, pendingAudience, sharingChangeEffects,
  type AccessAudience, type DocumentSharingState, type SharingAction } from "./main-sharing-model";
import SharingDialog from "./sharing-dialog";
import SharingHelp from "./sharing-help";
import type { DocumentSharingController } from "./use-document-sharing";
import { viewerAccessHint, viewerAccessOptions, viewersCouldEdit } from "./viewer-access";

const icons = { private: Lock, tenant: Building2, login: User, passcode: KeyRound, anyone: Globe };
const consequences: Partial<Record<AccessAudience, string>> = {
  private: "People who rely on the main link will lose access.",
  passcode: "People using the link will need the passcode. Direct grants keep working without it.",
  anyone: "Anyone who gets the link can open it without signing in.",
};
const actionTitles: Record<SharingAction, [title: string, confirm: string]> = {
  stop: ["Close all sharing?", "Close all sharing"],
  follow: ["Resume following?", "Confirm restore"],
  "reset-passcode": ["Reset passcode?", "Reset passcode"],
};

function Toggle({ label, hint, checked, disabled, onChange }: {
  label: string; hint: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return <div className="sharing-option">
    <label className="sharing-toggle-row" htmlFor={id}><span>{label}</span>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    </label>
    <SharingHelp label={label} id={`${id}-hint`}>{hint}</SharingHelp>
  </div>;
}

function ViewerAccess({ value, audience, disabled, onChange }: {
  value: ViewerAccessState; audience: SharingPolicy["audience"]; disabled: boolean; onChange: (choice: ViewerAccessChoice) => void;
}) {
  const { t } = useUi(), id = useId(), label = t("People who open this link");
  return <div className="sharing-option">
    <div className="sharing-toggle-row"><label htmlFor={id}>{label}</label>
      <Select id={id} variant="ghost" aria-describedby={`${id}-hint`} value={value.choice} disabled={disabled}
        onChange={event => onChange(event.target.value as ViewerAccessChoice)}>
        {viewerAccessOptions(value).map(([choice, text]) => <option key={choice} value={choice}>{t(text)}</option>)}
      </Select>
    </div>
    <SharingHelp label={label} id={`${id}-hint`}>{t(viewerAccessHint(audience, value))}</SharingHelp>
  </div>;
}

function Passcode({ value, disabled, onReset }: { value: string; disabled: boolean; onReset: () => void }) {
  const { t } = useUi(), id = useId();
  const [copied, setCopied] = useState<boolean | null>(null);
  return <div className="unified-passcode">
    <label htmlFor={id}>{t("Passcode")}</label>
    <Input id={id} value={value} readOnly onFocus={event => event.currentTarget.select()} />
    <Button size="sm" disabled={!value || disabled} onClick={() => void copyText(value).then(setCopied)}><Copy size={16} />{t("Copy")}</Button>
    <Button variant="ghost" size="sm" disabled={disabled} onClick={onReset}>{t("Reset")}</Button>
    {copied !== null && <p role="status">{t(copied ? "Copied" : "Copy failed. Select the passcode to copy it manually.")}</p>}
  </div>;
}

function ActionEffects({ action, data }: { action: SharingAction; data: DocumentSharingState }) {
  const { t } = useUi(), audienceText = useAudienceText();
  if (action === "reset-passcode") return <p>{t("The old passcode will stop working. People using it will need the new passcode to regain access.")}</p>;
  if (action === "stop") return <>
    <p>{t("This will:")}</p>
    <ul className="sharing-impact-list">
      <li>{t("Restrict the main link and remove this artifact from Discover.")}</li>
      <li>{t("Remove {n} direct member grants.", { n: data.members })}</li>
      <li>{t("Revoke {n} independent sharing links.", { n: data.links })}</li>
      <li>{t("Stop following shared settings.")}</li>
    </ul>
    <p>{t("Owner and necessary administrative access remain.")}</p>
    <p className="scope-muted">{t("Sharing again requires configuring access again.")}</p>
  </>;
  const next = data.follow?.policy;
  return <>
    <p>{t("This replaces custom settings with the applicable folder, all-sites scope, or current defaults.")}</p>
    {next && <div className="sharing-change-summary">
      <div><span>{t("Current access")}</span><b>{audienceText.label(accessAudience(data.policy))}</b></div>
      <div><span>{t("After this change")}</span><b>{audienceText.label(accessAudience(next))}</b></div>
      {next.audience === "public" && <p>{t("Anyone can open this artifact directly with the link, and also see it in Discover.")}</p>}
      <div><span>{t("Allow comments")}</span><b>{t(next.comments ? "On" : "Off")}</b></div>
    </div>}
  </>;
}

/** Who can open the main link. An audience is first shown as a draft with its effects, then saved. */
export default function DocumentSharingSettings({ link, canManage, audience: known, independent, disabled, action, draft, onDraft, onAction, onSaved, onViewerAccess }: {
  link: DocumentSharingController;
  canManage: boolean;
  audience?: AccessAudience;
  independent?: string;
  disabled: boolean;
  action: SharingAction | null;
  draft: SharingPolicy | null;
  onDraft: (policy: SharingPolicy | null) => void;
  onAction: (action: SharingAction | null) => void;
  onSaved: (state: SharingState) => void;
  onViewerAccess: () => void;
}) {
  const { t } = useUi(), hintId = useId(), audienceText = useAudienceText();
  const { data, busy, failed, unavailable } = link;
  const [refused, setRefused] = useState<SharingPolicy | null>(null);
  const select = useRef<HTMLSelectElement>(null), focusAfter = useRef<Element>(null);
  const blocked = busy || disabled || unavailable;
  useEffect(() => {
    const origin = focusAfter.current;
    if (blocked || !origin) return;
    focusAfter.current = null;
    (origin instanceof HTMLElement && origin.isConnected && origin !== document.body ? origin : select.current)?.focus({ preventScroll: true });
  }, [blocked]);

  async function commit(kind: SharingAction | "custom", policy?: SharingPolicy) {
    const origin = document.activeElement;
    setRefused(null);
    const saved = await link.save(kind, policy);
    if (!saved) return;
    focusAfter.current = origin;
    onDraft(null);
    onAction(null);
    onSaved(saved);
  }
  const savePolicy = (policy: SharingPolicy) => void commit("custom", policy).catch(() => setRefused(policy));
  function chooseDraft(policy: SharingPolicy | null) {
    setRefused(null);
    onDraft(policy);
  }

  const audience = draft ? accessAudience(draft) : known;
  const Icon = icons[audience ?? "anyone"];
  const options = accessAudiences(Boolean(data?.organization?.canSelect), true);
  const effects = data && draft && sharingChangeEffects(data.policy, draft);
  const label = independent ?? (audience ? audienceText.label(audience) : failed ? t("Link access unavailable") : null);
  const hint = independent ? t("Copying shares this link's access only.") : audience && audienceText.hint(audience);
  return <section className="unified-section" aria-busy={busy}>
    <h3>{t("Link")}</h3>
    {canManage && failed && <Banner tone="danger" announce="assertive" actions={<Button size="sm" disabled={busy || disabled}
      onClick={() => { if (refused && !unavailable) savePolicy(refused); else void link.load(); }}>{t("Try again")}</Button>}>
      {t(unavailable ? "Could not refresh access. Retry before changing settings." : "Could not update permissions. Current settings remain in effect.")}
    </Banner>}
    {canManage && data && followsScope(data) && <Banner icon={<Folder />}>
      {t(data.source === "folder"
        ? "Using the sharing settings for folder “{name}”. Shared changes sync to this artifact. Changes made here apply independently."
        : "Using the creator's all-sites sharing settings. Shared changes sync to this artifact. Changes made here apply independently.", { name: data.sourceName ?? "" })}
    </Banner>}
    <div className="unified-audience">
      <span className="unified-audience-icon"><Icon aria-hidden="true" /></span>
      <div>
        {canManage && data && audience ? <Select ref={select} variant="ghost" value={audience} disabled={blocked}
          aria-label={t("Who can open the link")} aria-describedby={hintId}
          onChange={event => chooseDraft(pendingAudience(data.policy, event.target.value as AccessAudience))}>
          {!options.includes(audience) && <option value={audience} disabled>{audienceText.label(audience)}</option>}
          {options.map(value => <option value={value} key={value}>{audienceText.label(value)}</option>)}
        </Select> : label ? <b>{label}</b> : <Skeleton width="var(--space-16)" />}
        {hint && <p id={hintId} className="share-hint">{hint}</p>}
      </div>
    </div>
    {data && draft && <div className="unified-pending" data-tone={effects?.publicAccess ? "warning" : undefined} role="group" aria-label={t("Unsaved link change")}>
      <b>{audienceText.label(accessAudience(data.policy))} → {audienceText.label(accessAudience(draft))}</b>
      <p>{t(consequences[accessAudience(draft)] ?? "Direct grants stay as they are.")}</p>
      {effects?.unlist && <p>{t("This also removes the artifact from Discover. Independent sharing links and member grants remain unchanged.")}</p>}
      {effects?.publicAccess && <label className="unified-discover">
        <Checkbox checked={draft.audience === "public"} disabled={blocked} onChange={event => onDraft(changeDiscovery(draft, event.target.checked))} />
        {t("Also list in Discover")}
      </label>}
      <div className="unified-pending-actions">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { chooseDraft(null); select.current?.focus(); }}>{t("Cancel")}</Button>
        <Button size="sm" variant="primary" disabled={blocked} onClick={() => savePolicy(draft)}>{t(busy ? "Saving…" : "Save link access")}</Button>
      </div>
    </div>}
    {canManage && data && !draft && <>
      {data.policy.audience === "passcode" && <Passcode key={data.revision} value={data.passcode ?? ""} disabled={blocked} onReset={() => onAction("reset-passcode")} />}
      {data.viewerAccess && viewersCouldEdit(data.policy.audience) && <ViewerAccess value={data.viewerAccess} audience={data.policy.audience} disabled={blocked}
        onChange={choice => void link.saveViewerAccess(choice).then(saved => { if (saved) onViewerAccess(); }, () => {})} />}
      <Toggle label={t("Allow comments")} checked={data.policy.comments} disabled={blocked}
        onChange={comments => savePolicy({ ...data.policy, comments })}
        hint={t(link.keepsDiscussion ? "This existing artifact keeps its original discussion visibility."
          : data.policy.comments ? "Readers can see comments. Sign in to post." : "New comments and replies are paused. Existing discussions remain readable.")} />
      {audience === "anyone" && <Toggle label={t("List in Discover")} checked={data.policy.audience === "public"} disabled={blocked}
        onChange={listed => savePolicy(changeDiscovery(data.policy, listed))}
        hint={t("When enabled, this artifact can appear in Discover on the home page, and anyone can access it.")} />}
    </>}
    {data && data.links > 0 && <p className="sharing-independent-hint share-hint"><Info size={14} />{t("Independent sharing links still use their own settings.")}</p>}
    {action && data && <SharingDialog title={t(actionTitles[action][0])} confirmLabel={t(actionTitles[action][1])} danger={action === "stop"}
      disabled={blocked} onClose={() => onAction(null)} onSubmit={() => commit(action)}>
      <ActionEffects action={action} data={data} />
    </SharingDialog>}
  </section>;
}
