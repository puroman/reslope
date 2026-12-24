import { Link2, Loader2 } from "lucide-react";
import { useRef } from "react";
import { Banner, Button, Dialog, Field, Input } from "../design";
import { useUi } from "../runtime";
import { hint } from "./classes";
import { Choice, useLinkChoices } from "./link-settings";
import PeoplePicker from "./people-picker";
import { POLICY_HINT, type ShareSettings } from "./share-model";

export type Version = { id: string; createdAt: number; number?: number; official?: boolean };
export type NewLink = ShareSettings & { versionId: string };
export const NEW_LINK: NewLink = { label: "", mode: "view", policy: "login", expiry: "never", people: [], versionId: "" };

export default function NewLinkDialog({ link, versions, busy, error, onChange, onCreate, onClose }: {
  link: NewLink; versions: Version[]; busy: boolean; error: string | null;
  onChange: (link: NewLink) => void; onCreate: () => void; onClose: () => void;
}) {
  const { t, locale } = useUi(), { modes, policies, expiries } = useLinkChoices();
  const first = useRef<HTMLSelectElement>(null);
  const set = (change: Partial<NewLink>) => onChange({ ...link, ...change });
  const versionName = ({ number, official, createdAt }: Version, index: number) => [
    t("Version {n}", { n: number ?? versions.length - index }), official && t("Official version"), new Date(createdAt).toLocaleString(locale),
  ].filter(Boolean).join(" · ");
  return <Dialog open title={t("New share link")} size="wide" initialFocus={first} closeDisabled={busy}
    onOpenChange={next => { if (!next && !busy) onClose(); }}
    footer={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
      <Button variant="primary" disabled={busy} onClick={onCreate}>
        {busy ? <Loader2 size={16} className="spin" /> : <Link2 size={16} />} {t("Create")}
      </Button>
    </>}>
    <Choice ref={first} label={t("Link permissions")} value={link.mode} options={modes} disabled={busy}
      hint={link.mode === "edit" ? t("Editable links change this site for everyone following its latest version.") : undefined}
      onChange={mode => set({ mode, versionId: mode === "edit" ? "" : link.versionId })} />
    <Choice label={t("Shared version")} value={link.versionId} disabled={busy || link.mode === "edit"} onChange={versionId => set({ versionId })}
      options={{ "": t("Follow latest version"), ...Object.fromEntries(versions.map((version, index) => [version.id, versionName(version, index)])) }} />
    <Choice label={t("Who can open this link")} hint={t(POLICY_HINT[link.policy])} value={link.policy} options={policies} disabled={busy} onChange={policy => set({ policy })} />
    {link.policy === "people" && <PeoplePicker people={link.people} disabled={busy} onChange={people => set({ people })} />}
    {link.policy === "passcode" && <p className={hint}>
      {t("A 6-character passcode is generated on creation (without the easily confused 0/O/1/I). The passcode is")} <b>{t("shown only once")}</b>{t("; after that not even you can look it up — only its hash is stored.")}
    </p>}
    <Field label={t("Link name")}>
      <Input placeholder={t("e.g. for the client / weekly demo")} value={link.label} maxLength={60} disabled={busy} onChange={event => set({ label: event.target.value })} />
    </Field>
    <Choice label={t("Expiry")} value={link.expiry} options={expiries} disabled={busy} onChange={expiry => set({ expiry })} />
    <Banner tone="warning">{t("Nobody will be notified — you need to send the link yourself.")}</Banner>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
  </Dialog>;
}
