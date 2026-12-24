import { CheckCircle2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { Banner, Button, ChoiceGroup, ChoiceItem, SettingsItem, SettingsItemSkeleton, SettingsPage, SettingsRows, SettingsSection, Skeleton } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { hint } from "./classes";
import PolicyFields, { PolicySummary } from "./policy-fields";
import { failureText } from "./sharing-request";

type Defaults = { policy: SharingPolicy; tenantPolicy: SharingPolicy; inherited: boolean };
type Tenant = { id: string; name: string; disabledAt: number | null };
const PREFERENCES = "/api/v1/me/sharing/preferences";

/** The sharing that new artifacts start with: for an organization, or for one person in it. */
export default function DefaultSharingSettings({ tenantId, tenant = false }: { tenantId: string; tenant?: boolean }) {
  const { t, json } = useUi(), id = encodeURIComponent(tenantId);
  const [data, setData] = useState<Defaults | null>(null);
  const [draft, setDraft] = useState<Defaults | null>(null);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  const endpoint = tenant ? `/api/v1/tenants/${id}/sharing-defaults` : `${PREFERENCES}?tenantId=${id}`;
  useEffect(() => {
    let current = true;
    json<Defaults>(endpoint).then(next => { if (current) { setData(next); setDraft(next); } }, failure => { if (current) setError(failureText(failure)); });
    return () => { current = false; };
  }, [endpoint, json]);

  const inherit = !tenant && Boolean(draft?.inherited);
  function edit(change: Partial<Defaults>) {
    setDraft(before => before && { ...before, ...change });
    setSaved(false);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const next = await json<Defaults>(endpoint, { method: "PUT", body: tenant ? draft.policy : { tenantId, policy: inherit ? null : draft.policy } });
      setData(next);
      setDraft({ ...next, inherited: draft.inherited });
      setSaved(true);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <div>
    <SettingsSection title={t(tenant ? "Default sharing settings" : "Sharing settings")} description={t("Only new documents use these defaults. Existing documents remain unchanged.")}>
      {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
      {!data && !error && <SettingsRows aria-busy="true"><SettingsItemSkeleton /><SettingsItemSkeleton /></SettingsRows>}
      {data && draft && <form className="sharing-defaults-form grid min-w-0 gap-4" onSubmit={event => void save(event)}>
        {!tenant && <ChoiceGroup aria-label={t("Default sharing settings")} name="sharing-inheritance" disabled={busy}
          value={inherit ? "inherit" : "custom"} onValueChange={value => edit({ inherited: value === "inherit" })}>
          <ChoiceItem value="inherit" title={t("Inherit tenant settings")} description={t("Use the tenant's default sharing settings.")} />
          <ChoiceItem value="custom" title={t("Custom settings")} description={t("Set your own defaults for new documents in this tenant.")} />
        </ChoiceGroup>}
        {!inherit && <SettingsRows><PolicyFields layout="rows" value={draft.policy} onChange={policy => edit({ policy })} disabled={busy} /></SettingsRows>}
        <Banner tone="success" icon={<CheckCircle2 />} title={<>{t("Effective settings")}: <PolicySummary policy={inherit ? data.tenantPolicy : draft.policy} /></>}>
          {t(inherit ? "Source: tenant defaults" : "Applies to newly created documents")}
        </Banner>
        <p className={cn(hint, "text-muted-foreground")}>{t("Leaving a sharing scope restores the defaults effective at that time.")}</p>
        <div className="sharing-defaults-actions flex flex-wrap justify-end gap-2">
          {!tenant && !inherit && <Button variant="ghost" onClick={() => edit({ inherited: true })}>{t("Restore inheritance")}</Button>}
          <Button type="submit" variant="primary" disabled={busy}>{t(busy ? "Saving…" : "Save settings")}</Button>
        </div>
        {saved && <Banner tone="success" announce="polite">{t("Sharing preferences saved")}</Banner>}
      </form>}
    </SettingsSection>
  </div>;
}

export function PersonalSharingPreferences() {
  const { t, json } = useUi();
  const [tenant, setTenant] = useState<Tenant | null | undefined>(undefined), [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    json<{ defaultTenant: Tenant | null }>(PREFERENCES).then(answer => { if (current) setTenant(answer.defaultTenant); }, failure => { if (current) setError(failureText(failure)); });
    return () => { current = false; };
  }, [json]);
  const label = t("Default publishing tenant");
  return <SettingsPage title={t("Sharing preferences")} description={t("Set the default sharing for new documents in your default publishing tenant.")}>
    {error ? <Banner tone="danger" announce="assertive">{t(error)}</Banner>
      : tenant === undefined && <SettingsRows aria-busy="true"><SettingsItem title={label}><Skeleton width="calc(var(--space-16) + var(--space-8))" /></SettingsItem></SettingsRows>}
    {tenant && <SettingsRows><SettingsItem title={label}><strong>{tenant.name}</strong></SettingsItem></SettingsRows>}
    {tenant && tenant.disabledAt === null ? <DefaultSharingSettings key={tenant.id} tenantId={tenant.id} />
      : tenant !== undefined && <Banner announce="polite">{t("Your default publishing tenant is unavailable. Contact an administrator.")}</Banner>}
  </SettingsPage>;
}
