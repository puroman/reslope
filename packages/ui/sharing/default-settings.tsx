import { CheckCircle2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { Banner, Button, SettingsItem, SettingsItemSkeleton, SettingsRows, SettingsSection } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { hint } from "./classes";
import PolicyFields, { PolicySummary } from "./policy-fields";
import { failureText } from "./sharing-request";

/** The sharing that new artifacts of an organization start with, unless their author chose something else. */
export default function DefaultSharingSettings({ tenantId }: { tenantId: string }) {
  const { t, json } = useUi();
  const [draft, setDraft] = useState<SharingPolicy | null>(null);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  const endpoint = `/api/v1/tenants/${encodeURIComponent(tenantId)}/sharing-defaults`;
  useEffect(() => {
    let current = true;
    json<{ policy: SharingPolicy }>(endpoint).then(({ policy }) => { if (current) setDraft(policy); }, failure => { if (current) setError(failureText(failure)); });
    return () => { current = false; };
  }, [endpoint, json]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setDraft((await json<{ policy: SharingPolicy }>(endpoint, { method: "PUT", body: draft })).policy);
      setSaved(true);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <div>
    <SettingsSection title={t("Default sharing settings")} description={t("Only new documents use these defaults. Existing documents remain unchanged.")}>
      {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
      {!draft && !error && <SettingsRows aria-busy="true"><SettingsItemSkeleton /><SettingsItemSkeleton /></SettingsRows>}
      {draft && <form className="sharing-defaults-form grid min-w-0 gap-4" onSubmit={event => void save(event)}>
        <SettingsRows><PolicyFields layout="rows" value={draft} onChange={policy => { setDraft(policy); setSaved(false); }} disabled={busy} /></SettingsRows>
        <Banner tone="success" icon={<CheckCircle2 />} title={<>{t("Effective settings")}: <PolicySummary policy={draft} /></>}>
          {t("Applies to newly created documents")}
        </Banner>
        <p className={cn(hint, "text-muted-foreground")}>{t("Leaving a sharing scope restores the defaults effective at that time.")}</p>
        <div className="sharing-defaults-actions flex flex-wrap justify-end gap-2">
          <Button type="submit" variant="primary" disabled={busy}>{t(busy ? "Saving…" : "Save settings")}</Button>
        </div>
        {saved && <Banner tone="success" announce="polite">{t("Sharing preferences saved")}</Banner>}
      </form>}
    </SettingsSection>
  </div>;
}
