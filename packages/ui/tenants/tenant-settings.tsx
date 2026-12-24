import { useState } from "react";
import { Banner, Field, Select, SettingsPage, Skeleton } from "../design";
import { useUi } from "../runtime";
import { OrganisationPanels } from "./tenant-detail";
import { manages, type TenantRow } from "./tenant-types";
import { ListError, useOrganisationList } from "./use-organisation-list";

export default function TenantSettings() {
  const { t } = useUi();
  return <SettingsPage title={t("Tenant settings")}><div className="tenant-settings grid gap-8"><ManagedTenants /></div></SettingsPage>;
}

function ManagedTenants() {
  const { t, Link } = useUi();
  const [choice, choose] = useState("");
  const list = useOrganisationList<{ tenants: TenantRow[] }>("/api/v1/tenants");
  if (list.error) return <ListError error={list.error} saved={list.saved} retry={list.refresh} />;
  if (!list.data) return <Skeleton height="var(--control-lg)" />;

  const options = list.data.tenants.filter(manages);
  if (!options.length) return <Banner>{t("Tenant settings are available to administrators.")} <Link href="/me/sharing">{t("Sharing preferences")}</Link></Banner>;
  const preferred = options.find(row => row.id === "init") ?? options[0];
  const selected = options.find(row => row.id === choice) ?? (!choice || list.saved ? preferred : undefined);
  function select(id: string) {
    choose(id);
    list.setSaved(false);
    void list.refresh();
  }

  return <>
    {(options.length > 1 || !selected) && <Field label={t("Tenant")}>
      <Select value={selected?.id ?? ""} onChange={event => select(event.target.value)}>
        {!selected && <option value="" disabled>{t("Select a tenant")}</option>}
        {options.map(row => <option key={row.id} value={row.id}>{row.name}{row.disabledAt ? ` (${t("Disabled")})` : ""}</option>)}
      </Select>
    </Field>}
    {selected ? <OrganisationPanels tenant={selected} reading={list.reading} account onSaved={list.afterSave} />
      : <Banner tone="danger" announce="assertive">{t("Tenant not found")}</Banner>}
  </>;
}
