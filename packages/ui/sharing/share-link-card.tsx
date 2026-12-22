import { Check, ChevronDown, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Chip, Field, Input } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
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
    {copied === false && <span className="share-copy-error" role="status">{failure}</span>}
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
  return <li id={`share-card-${share.id}`} className={`share-link is-${status}`}>
    {note && <p className="share-save-status" role="status">
      {note === "created" ? `${t("Link created")} · ${t("You can view and copy this link here at any time.")}` : <><Check size={14} />{t("Saved · applies to the existing link")}</>}
    </p>}
    <div className="share-link-head">
      <b>{name}</b>
      <Chip tone={live ? "success" : status === "revoked" ? "danger" : "neutral"}>{t(STATUS_LABEL[status])}</Chip>
    </div>
    {share.source && <span className="share-created">{t(share.source === "publish" ? "Created during publication" : "Created separately")}</span>}
    <div className="share-link-meta">
      <span>{policies[policy]}</span>
      <span>{modes[mode]}</span>
      <span>{version === null ? t("Follow latest version") : t("Fixed version · {version}", { version })}</span>
      <span>{expiryText(share.expiresAt, now, t)}</span>
    </div>
    {url ? <div className="copy-field">
      <a className="copy-field-value" href={path(url)} title={url} target="_blank" rel="noopener noreferrer">{url}</a>
      <CopyButton value={url} label={t("Copy the link for {label}", { label: name })} text={t("Copy link")}
        failure={t("Copy failed. Right-click or long-press the link to copy its address.")} />
    </div> : <p className="share-hint">{t("This link was created earlier. Its address was not saved by the older version and cannot be recovered. Its access rules still apply; create a new link if you have lost the address.")}</p>}
    {live && url && mode !== "view" && <p className="share-hint">
      {t("This link has its own discussion. Comments from the main discussion and other links are not included.")}{" "}
      <a href={path(shareDiscussionUrl(url))} target="_blank" rel="noopener noreferrer">{t("Open discussion")}</a>
    </p>}
    {passcode && policy === "passcode" && <div className="share-minted-code">
      <span className="share-minted-label">{t("Passcode")}</span>
      <code>{passcode}</code>
      <CopyButton value={passcode} label={t("Copy passcode")} text={t("Copy passcode")} failure={t("Copy failed. Select the passcode to copy it manually.")} />
      <p className="share-hint">{t("Save this passcode now. It cannot be retrieved after closing this panel.")}</p>
    </div>}
    {live && <details className="share-link-settings">
      <summary>
        <span>{t("Edit link settings")}</span>
        <span className="share-settings-summary">{changed && <span>{t("Unsaved changes")}</span>}<ChevronDown size={14} aria-hidden="true" /></span>
      </summary>
      <div className="share-settings-editor">
        <p className="share-created">{t("Created {when}", { when: relTime(share.createdAt, t, locale, now) })}</p>
        <fieldset disabled={busy} className="share-link-controls">
          <Field className="share-name-field" label={t("Link name")}>
            <Input maxLength={60} value={draft.label ?? share.label ?? ""} placeholder={name} onChange={event => onEdit({ label: event.target.value })} />
          </Field>
          <Choice label={t("Link permissions")} value={draft.mode ?? mode} options={modes} unavailable={share.versionId ? "edit" : undefined} onChange={next => onEdit({ mode: next })} />
          <Choice label={t("Who can open")} value={draft.policy ?? policy} options={policies} onChange={next => onEdit({ policy: next })} />
          <Choice label={t("Expiry")} value={draft.expiry ?? expiryChoiceOf(share.expiresAt, now)} options={expiries} onChange={expiry => onEdit({ expiry })} />
        </fieldset>
        {(draft.policy ?? policy) === "people" && <PeoplePicker people={draft.people ?? share.grants} disabled={busy} onChange={people => onEdit({ people })} />}
        <div className="share-settings-footer">
          <Button variant="ghost" size="sm" disabled={busy} onClick={onRevoke}>{t("Revoke")}</Button>
          <div className="share-link-actions">
            <Button size="sm" disabled={busy || !changed} onClick={onDiscard}>{t("Discard changes")}</Button>
            <Button variant="primary" size="sm" disabled={busy || !changed} onClick={onSave}>{t("Save link settings")}</Button>
          </div>
        </div>
      </div>
    </details>}
  </li>;
}
