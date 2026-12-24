import { Building2, Copy, Folder, Globe, Info, KeyRound, Link2, Lock, User } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { MainCommentPolicy } from "@reslope/contracts/discussions/contracts";
import { countText } from "@reslope/contracts/i18n";
import { accessAudiences, type SharingPolicy, type SharingState, type ViewerAccessChoice, type ViewerAccessState } from "@reslope/contracts/sharing-policy";
import { Banner, Button, Checkbox, Input, Select, Skeleton, Switch } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { box, hint as hintText, pair, sectionHeading } from "./classes";
import { copyText } from "./copy-text";
import { accessAudience, changeDiscovery, followsScope, keepsDiscussion, pendingAudience, sharingChangeEffects,
  type AccessAudience, type DocumentSharingState, type MainDiscussion, type SharingAction } from "./main-sharing-model";
import SharingDialog from "./sharing-dialog";
import SharingHelp from "./sharing-help";
import type { DocumentSharingController } from "./use-document-sharing";
import { viewerAccessHint, viewerAccessOptions, viewersCouldEdit } from "./viewer-access";

const option = "flex items-center gap-2", row = "flex flex-1 items-center justify-between gap-2";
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
  return <div className={option}>
    <label className={row} htmlFor={id}><span>{label}</span>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    </label>
    <SharingHelp label={label} id={`${id}-hint`}>{hint}</SharingHelp>
  </div>;
}

function Commenters({ value, disabled, onChange }: { value: MainDiscussion["mainPolicy"]; disabled: boolean; onChange: (policy: MainCommentPolicy) => void }) {
  const { t } = useUi(), id = useId(), label = t("Who can comment");
  return <div className={option}>
    <div className={row}><label htmlFor={id}>{label}</label>
      <Select id={id} variant="ghost" aria-describedby={`${id}-hint`} value={value} disabled={disabled}
        onChange={event => onChange(event.target.value as MainCommentPolicy)}>
        {value === "off" && <option value="off" disabled>{t("Off")}</option>}
        <option value="login">{t("Signed-in readers")}</option>
        <option value="members">{t("Site members")}</option>
      </Select>
    </div>
    <SharingHelp label={label} id={`${id}-hint`} className="block max-w-72">{t("Signed-in readers: anyone who can open the link and signs in, except guest accounts. Site members: only people added by name who can at least comment. Others who open the link can't read the comments either.")}</SharingHelp>
  </div>;
}

function ViewerAccess({ value, audience, disabled, onChange }: {
  value: ViewerAccessState; audience: SharingPolicy["audience"]; disabled: boolean; onChange: (choice: ViewerAccessChoice) => void;
}) {
  const { t } = useUi(), id = useId(), label = t("People who open this link");
  return <div className={option}>
    <div className={row}><label htmlFor={id}>{label}</label>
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
  return <div className="unified-passcode flex flex-wrap items-center gap-2 [&>p]:m-0">
    <label htmlFor={id}>{t("Passcode")}</label>
    <Input id={id} className="min-w-16 flex-1" value={value} readOnly onFocus={event => event.currentTarget.select()} />
    <Button size="sm" disabled={!value || disabled} onClick={() => void copyText(value).then(setCopied)}><Copy size={16} />{t("Copy")}</Button>
    <Button variant="ghost" size="sm" disabled={disabled} onClick={onReset}>{t("Reset")}</Button>
    {copied !== null && <p role="status">{t(copied ? "Copied" : "Copy failed. Select the passcode to copy it manually.")}</p>}
  </div>;
}

function ActionEffects({ action, data }: { action: SharingAction; data: DocumentSharingState }) {
  const { t } = useUi(), audienceText = useAudienceText();
  if (action === "reset-passcode") return <p className="m-0">{t("The old passcode will stop working. People using it will need the new passcode to regain access.")}</p>;
  if (action === "stop") return <>
    <p className="m-0">{t("This will:")}</p>
    <ul className="m-0 grid gap-1 ps-5">
      <li>{t("Restrict the main link and remove this artifact from Discover.")}</li>
      <li>{t("Turn off comments.")}</li>
      <li>{countText(t, data.members, "Remove access for {n} added person or group.", "Remove access for {n} added people or groups.")}</li>
      <li>{countText(t, data.links, "Revoke {n} share link for good.", "Revoke {n} share links for good.")}</li>
      <li>{t("Stop following shared settings.")}</li>
    </ul>
    <p className="m-0">{t("Owner and necessary administrative access remain.")}</p>
    <p className={hintText}>{t("Sharing again requires configuring access again.")}</p>
  </>;
  const next = data.follow?.policy;
  return <>
    <p className="m-0">{t("This replaces custom settings with the applicable folder, all-sites scope, or current defaults.")}</p>
    {next && <div className={cn(box, "grid gap-2 [&_b]:font-medium")}>
      <div className={pair}><span>{t("Current access")}</span><b>{audienceText.label(accessAudience(data.policy))}</b></div>
      <div className={pair}><span>{t("After this change")}</span><b>{audienceText.label(accessAudience(next))}</b></div>
      {next.audience === "public" && <p className="m-0">{t("Anyone can open this artifact directly with the link, and also see it in Discover.")}</p>}
      <div className={pair}><span>{t("Allow comments")}</span><b>{t(next.comments ? "On" : "Off")}</b></div>
    </div>}
  </>;
}

type SettingChange = { mainPolicy: MainCommentPolicy } | { viewerAccess: ViewerAccessChoice };

/** Who can open the main link. An audience is first shown as a draft with its effects, then saved. */
export default function DocumentSharingSettings({ link, canManage, audience: known, accessFailed, independent, disabled, action, draft, onDraft, onAction, onSaved, onSettingSaved }: {
  link: DocumentSharingController;
  canManage: boolean;
  audience?: AccessAudience;
  accessFailed: boolean;
  independent?: string;
  disabled: boolean;
  action: SharingAction | null;
  draft: SharingPolicy | null;
  onDraft: (policy: SharingPolicy | null) => void;
  onAction: (action: SharingAction | null) => void;
  onSaved: (state: SharingState) => void;
  onSettingSaved: () => void;
}) {
  const { t } = useUi(), hintId = useId(), audienceText = useAudienceText();
  const { data, discussion, busy, failed, unavailable } = link;
  const [refused, setRefused] = useState<SharingPolicy | SettingChange | "draft" | null>(null);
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
  const savePolicy = (policy: SharingPolicy) => void commit("custom", policy).catch(() => setRefused(draft ? "draft" : policy));
  async function saveSetting(change: SettingChange) {
    const origin = document.activeElement;
    setRefused(null);
    try {
      const saved = "mainPolicy" in change ? await link.saveCommenters(change.mainPolicy) : await link.saveViewerAccess(change.viewerAccess);
      if (!saved) return;
      focusAfter.current = origin;
      onSettingSaved();
    } catch { setRefused(change); }
  }
  function retry() {
    const change = refused === "draft" ? draft : refused;
    if (!change || unavailable) void link.load();
    else if ("audience" in change) savePolicy(change);
    else void saveSetting(change);
  }
  function chooseDraft(policy: SharingPolicy | null) {
    setRefused(null);
    onDraft(policy);
  }

  const audience = draft ? accessAudience(draft) : known;
  const Icon = audience ? icons[audience] : Link2;
  const options = accessAudiences(Boolean(data?.organization?.canSelect), true);
  const effects = data && draft && sharingChangeEffects(data.policy, draft);
  const label = independent ?? (audience ? audienceText.label(audience) : accessFailed || failed ? t("Link access unavailable") : null);
  const hint = independent ? t("Copying shares this link's access only.") : audience && audienceText.hint(audience);
  return <section className="grid min-w-0 gap-2" aria-busy={busy}>
    <h3 className={sectionHeading}>{t("Link")}</h3>
    {canManage && failed && <Banner tone="danger" announce="assertive" actions={<Button size="sm" disabled={busy || disabled}
      onClick={retry}>{t("Try again")}</Button>}>
      {t(unavailable ? "Could not refresh access. Retry before changing settings." : "Could not update permissions. Current settings remain in effect.")}
    </Banner>}
    {canManage && data && followsScope(data) && <Banner icon={<Folder />}>
      {t(data.source === "folder"
        ? "Using the sharing settings for folder “{name}”. Shared changes sync to this artifact. Changes made here apply independently."
        : "Using the creator's all-sites sharing settings. Shared changes sync to this artifact. Changes made here apply independently.", { name: data.sourceName ?? "" })}
    </Banner>}
    <div className="unified-audience flex items-center gap-2">
      <span className="grid size-9 flex-none place-items-center rounded-full bg-muted text-(--color-text-secondary) sm:size-8"><Icon aria-hidden="true" /></span>
      <div className="min-w-0">
        {canManage && data && audience ? <Select ref={select} variant="ghost" className="-ms-[7px] max-w-full" value={audience} disabled={blocked}
          aria-label={t("Who can open the link")} aria-describedby={hintId}
          onChange={event => chooseDraft(pendingAudience(data.policy, event.target.value as AccessAudience))}>
          {!options.includes(audience) && <option value={audience} disabled>{audienceText.label(audience)}</option>}
          {options.map(value => <option value={value} key={value}>{audienceText.label(value)}</option>)}
        </Select> : label ? <b className="font-medium">{label}</b> : <Skeleton width="var(--space-16)" />}
        {hint && <p id={hintId} className={hintText}>{hint}</p>}
      </div>
    </div>
    {data && draft && <div className={cn("unified-pending grid gap-2 data-[tone=warning]:bg-warning/12 dark:data-[tone=warning]:bg-warning/16", box)} data-tone={effects?.publicAccess ? "warning" : undefined} role="group" aria-label={t("Unsaved link change")}>
      <b className="font-medium">{audienceText.label(accessAudience(data.policy))} → {audienceText.label(accessAudience(draft))}</b>
      <p className={hintText}>{t(consequences[accessAudience(draft)] ?? "Direct grants stay as they are.")}</p>
      {effects?.unlist && <p className={hintText}>{t("This also removes the artifact from Discover. Independent sharing links and member grants remain unchanged.")}</p>}
      {effects?.publicAccess && <label className="unified-discover flex items-center gap-2">
        <Checkbox checked={draft.audience === "public"} disabled={blocked} onChange={event => chooseDraft(changeDiscovery(draft, event.target.checked))} />
        {t("Also list in Discover")}
      </label>}
      <div className="unified-pending-actions flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { chooseDraft(null); select.current?.focus(); }}>{t("Cancel")}</Button>
        <Button size="sm" variant="primary" disabled={blocked} onClick={() => savePolicy(draft)}>{t(busy ? "Saving…" : "Save link access")}</Button>
      </div>
    </div>}
    {canManage && data && !draft && <>
      {data.policy.audience === "passcode" && <Passcode key={data.revision} value={data.passcode ?? ""} disabled={blocked} onReset={() => onAction("reset-passcode")} />}
      {data.viewerAccess && viewersCouldEdit(data.policy.audience) && <ViewerAccess value={data.viewerAccess} audience={data.policy.audience} disabled={blocked}
        onChange={viewerAccess => void saveSetting({ viewerAccess })} />}
      <Toggle label={t("Allow comments")} checked={data.policy.comments} disabled={blocked}
        onChange={comments => savePolicy({ ...data.policy, comments })}
        hint={t(!discussion || keepsDiscussion(discussion) ? "This existing artifact keeps its original discussion visibility."
          : data.policy.comments ? "Readers can see comments. Sign in to post." : "New comments and replies are paused. Existing discussions remain readable.")} />
      {discussion && keepsDiscussion(discussion) && <Commenters value={discussion.mainPolicy} disabled={blocked} onChange={mainPolicy => void saveSetting({ mainPolicy })} />}
      {audience === "anyone" && <Toggle label={t("List in Discover")} checked={data.policy.audience === "public"} disabled={blocked}
        onChange={listed => savePolicy(changeDiscovery(data.policy, listed))}
        hint={t("When enabled, this artifact can appear in Discover on the home page, and anyone can access it.")} />}
    </>}
    {data && data.links > 0 && <p className={cn(hintText, "flex items-center gap-2")}><Info size={14} className="flex-none" />{t("Independent sharing links still use their own settings.")}</p>}
    {action && data && <SharingDialog title={t(actionTitles[action][0])} confirmLabel={t(actionTitles[action][1])} danger={action === "stop"}
      disabled={blocked} onClose={() => onAction(null)} onSubmit={() => commit(action)}>
      <ActionEffects action={action} data={data} />
    </SharingDialog>}
  </section>;
}
