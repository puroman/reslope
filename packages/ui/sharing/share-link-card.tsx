import { Check, ChevronDown, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Chip, Field, Input } from "../design";
import { relTime } from "../rel-time";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { box, disclosure, errorText, fieldset, hint, small, stack, successText } from "./classes";
import { copyText } from "./copy-text";
import { Choice, useLinkChoices } from "./link-settings";
import PeoplePicker from "./people-picker";
import { expiryChoiceOf, expiryText, shareDiscussionUrl, shareSettingsPatch, STATUS_LABEL, type ShareListItem, type ShareSettings } from "./share-model";

export function useLinkName() {
  const { t } = useUi();
  return ({ id, label, source }: Pick<ShareListItem, "id" | "label" | "source">) =>
    label?.trim() || (source === "publish" ? t("Publication link") : t("Share link · {id}", { id: id.slice(-6) }));
}

function CopyButton({ value, label, text, failure }: { value: string; label: string; text: string; failure: string }) {
  const { t } = useUi();
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return <>
    <Button size="sm" aria-label={label} onClick={() => void copyText(value).then(setCopied)}>
      {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? t("Copied") : text}
    </Button>
    {copied === false && <span className={errorText} role="status">{failure}</span>}
  </>;
}

/** One link: its address and terms, and for an active link the form that changes them. */
export default function ShareLinkCard({ share, version, note, passcode, draft, now, busy, onEdit, onDiscard, onSave, onRevoke }: {
  share: ShareListItem;
  version: number | string | null;
  note?: "created" | "saved";
  passcode?: string;
  draft: Partial<ShareSettings>;
  now: number;
  busy: boolean;
  onEdit: (change: Partial<ShareSettings>) => void;
  onDiscard: () => void;
  onSave: () => void;
  onRevoke: () => void;
}) {
  const { t, locale, path } = useUi(), { modes, policies, expiries } = useLinkChoices();
  const { url, status, mode, policy } = share;
  const name = useLinkName()(share), live = status === "live";
  const changed = Object.keys(shareSettingsPatch(share, draft, now)).length > 0;
  return <li id={`share-card-${share.id}`} className={cn("share-link gap-3 wrap-anywhere", stack, box, !live && "text-(--color-text-secondary)")}>
    {note && <p className={cn(successText, "flex items-center gap-1")} role="status">
      {note === "created" ? `${t("Link created")} · ${t("You can view and copy this link here at any time.")}` : <><Check size={14} aria-hidden="true" className="flex-none" />{t("Saved · applies to the existing link")}</>}
    </p>}
    <div className="flex items-center justify-between gap-2">
      <b className="min-w-0 flex-1 truncate font-medium">{name}</b>
      <Chip tone={live ? "success" : status === "revoked" ? "danger" : "neutral"}>{t(STATUS_LABEL[status])}</Chip>
    </div>
    {share.source && <span className={small}>{t(share.source === "publish" ? "Created during publication" : "Created separately")}</span>}
    <div className={cn("share-link-meta [&>span]:inline-block [&>span:not(:last-child)]:after:mx-1.5 [&>span:not(:last-child)]:after:content-['·']", small)}>
      <span>{policies[policy]}</span>
      <span>{modes[mode]}</span>
      <span>{version === null ? t("Follow latest version") : t("Fixed version · {version}", { version })}</span>
      <span>{expiryText(share.expiresAt, now, t)}</span>
    </div>
    {url ? <div className="copy-field flex min-w-0 flex-wrap items-center gap-2">
      <a className="min-w-0 flex-[1_1_12rem] truncate font-mono text-[13px]/5 text-foreground sm:text-xs/[18px] pointer-coarse:py-3" href={path(url)} title={url} target="_blank" rel="noopener noreferrer">{url}</a>
      <CopyButton value={url} label={t("Copy the link for {label}", { label: name })} text={t("Copy link")}
        failure={t("Copy failed. Right-click or long-press the link to copy its address.")} />
    </div> : <p className={hint}>{t("This link was created earlier. Its address was not saved by the older version and cannot be recovered. Its access rules still apply; create a new link if you have lost the address.")}</p>}
    {live && url && mode !== "view" && <p className={hint}>
      {t("This link has its own discussion. Comments from the main discussion and other links are not included.")}{" "}
      <a href={path(shareDiscussionUrl(url))} target="_blank" rel="noopener noreferrer">{t("Open discussion")}</a>
    </p>}
    {passcode && policy === "passcode" && <div className="flex flex-wrap items-center gap-2">
      <span className={cn(small, "font-medium")}>{t("Passcode")}</span>
      <code className="font-mono text-[13px]/5 sm:text-xs/[18px]">{passcode}</code>
      <CopyButton value={passcode} label={t("Copy passcode")} text={t("Copy passcode")} failure={t("Copy failed. Select the passcode to copy it manually.")} />
      <p className={cn(hint, "basis-full")}>{t("Save this passcode now. It cannot be retrieved after closing this panel.")}</p>
    </div>}
    {live && <details className="share-link-settings min-w-0">
      <summary className={disclosure}>
        <span>{t("Edit link settings")}</span>
        <span className={cn("inline-flex items-center gap-2", small)}>{changed && <span>{t("Unsaved changes")}</span>}<ChevronDown size={14} aria-hidden="true" /></span>
      </summary>
      <div className={cn("share-settings-editor gap-3 pt-2", stack)}>
        <p className={hint}>{t("Created {when}", { when: relTime(share.createdAt, t, locale, now) })}</p>
        <fieldset disabled={busy} className={cn(fieldset, "gap-3 sm:grid-cols-2")}>
          <Field className="share-name-field sm:col-span-full" label={t("Link name")}>
            <Input maxLength={60} value={draft.label ?? share.label ?? ""} placeholder={name} onChange={event => onEdit({ label: event.target.value })} />
          </Field>
          <Choice label={t("Link permissions")} value={draft.mode ?? mode} options={modes} unavailable={share.versionId ? "edit" : undefined} onChange={next => onEdit({ mode: next })} />
          <Choice label={t("Who can open")} value={draft.policy ?? policy} options={policies} onChange={next => onEdit({ policy: next })} />
          <Choice label={t("Expiry")} value={draft.expiry ?? expiryChoiceOf(share.expiresAt, now)} options={expiries} onChange={expiry => onEdit({ expiry })} />
        </fieldset>
        {(draft.policy ?? policy) === "people" && <PeoplePicker people={draft.people ?? share.grants} disabled={busy} onChange={people => onEdit({ people })} />}
        <div className="flex items-center justify-between gap-2 border-t border-border pt-3 max-sm:flex-wrap">
          <Button variant="ghost" size="sm" disabled={busy} onClick={onRevoke}>{t("Revoke")}</Button>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" disabled={busy || !changed} onClick={onDiscard}>{t("Discard changes")}</Button>
            <Button variant="primary" size="sm" disabled={busy || !changed} onClick={onSave}>{t("Save link settings")}</Button>
          </div>
        </div>
      </div>
    </details>}
  </li>;
}
