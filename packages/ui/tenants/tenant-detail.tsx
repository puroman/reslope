import { useState } from "react";
import { ListError, useOrganisationList } from "./use-organisation-list";
import { code } from "../account/classes";
import { Button, ButtonLink, Chip, SettingsItem, SettingsPage, SettingsRows, SettingsSection, Skeleton, Tab, TabList, TabPanel, Tabs } from "../design";
import { useUi } from "../runtime";
import DefaultSharingSettings from "../sharing/default-settings";
import TenantMembers from "./tenant-members";
import TenantViewerAccess from "./tenant-viewer-access";
import TenantSettingsDialog from "./tenant-settings-dialog";
import { manages, systemTenant, type TenantRow } from "./tenant-types";

function Identity({ tenant }: { tenant: TenantRow }) {
  const { t } = useUi();
  return <span className="inline-flex items-center gap-2"><code className={code}>{tenant.slug}</code>{tenant.disabledAt && <Chip tone="danger">{t("Disabled")}</Chip>}</span>;
}

export default function TenantDetail({ tenantId }: { tenantId: string }) {
  const { t, Link } = useUi();
  const list = useOrganisationList<{ tenants: TenantRow[] }>("/api/v1/tenants");
  const tenant = list.data?.tenants.find(row => row.id === tenantId && manages(row));
  const problem = list.error || (list.data && !tenant ? "Tenant not found" : "");
  return <SettingsPage title={tenant?.name ?? t("Tenant management")} description={tenant ? <Identity tenant={tenant} /> : problem ? undefined : "\u00a0"}
    actions={<ButtonLink component={Link} size="sm" href="/admin/tenants">{t("Back to tenants")}</ButtonLink>}>
    {problem ? <ListError error={problem} saved={list.saved} retry={list.refresh} />
      : tenant ? <OrganisationPanels key={tenantId} tenant={tenant} reading={list.reading} onSaved={list.afterSave} />
      : <Skeleton height="var(--control-lg)" />}
  </SettingsPage>;
}

export function OrganisationPanels({ tenant, account, reading, onSaved }: { tenant: TenantRow; reading: boolean; account?: boolean; onSaved: () => Promise<void> }) {
  const { t, Link } = useUi();
  const [editing, edit] = useState<"name" | "status">();
  const tenantId = tenant.id;
  return <>
    {account && <div className="tenant-detail-title"><SettingsSection title={tenant.name} description={<Identity tenant={tenant} />} /></div>}
    <Tabs defaultValue="settings">
      <TabList aria-label={t("Tenant details")}><Tab value="members">{t("Members")}</Tab><Tab value="settings">{t("Settings")}</Tab></TabList>
      <TabPanel value="members"><div className="grid gap-8 pt-4" inert={reading}>
        <TenantMembers key={tenantId} tenantId={tenantId} disabled={Boolean(tenant.disabledAt)} />
        {account && <div><ButtonLink component={Link} href="/authorization">{t("Manage authorization")}</ButtonLink></div>}
      </div></TabPanel>
      <TabPanel value="settings"><div className="grid gap-8 pt-4" inert={reading}><div className="tenant-settings-sections grid gap-8">
        <BasicSettings tenant={tenant} edit={edit} />
        <DefaultSharingSettings key={tenantId} tenant tenantId={tenantId} />
        <TenantViewerAccess key={`${tenantId}-viewers`} tenantId={tenantId} />
      </div></div></TabPanel>
    </Tabs>
    {editing && <TenantSettingsDialog tenant={tenant} mode={editing} onClose={() => edit(undefined)} onSaved={onSaved} />}
  </>;
}

function BasicSettings({ tenant, edit }: { tenant: TenantRow; edit: (what: "name" | "status") => void }) {
  const { t } = useUi();
  const { disabledAt } = tenant, system = systemTenant(tenant.id);
  // A system organisation that is disabled all the same can only be enabled again.
  const switchable = tenant.role === "platform-admin" && (!system || Boolean(disabledAt));
  return <SettingsSection title={t("Basic settings")}><SettingsRows>
    <SettingsItem title={t("Tenant name")} description={tenant.name}><Button size="sm" onClick={() => edit("name")}>{t("Rename")}</Button></SettingsItem>
    <SettingsItem title={t("English identifier")} description={<>{tenant.slug} · {t("The identifier cannot be changed.")}</>} />
    <SettingsItem title={t("Status")} description={t(system ? "System workspaces cannot be disabled" : disabledAt ? "Disabled" : "Enabled")}>
      {switchable && <Button size="sm" onClick={() => edit("status")}>{t(disabledAt ? "Enable tenant" : "Disable tenant")}</Button>}
    </SettingsItem>
  </SettingsRows></SettingsSection>;
}
