import { useState, type MouseEvent } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { code, column, rowActions } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Chip, Count, Menu, MenuItem, SearchField, Select, SettingsPage, SettingsRows, SettingsToolbar, Table, TableSkeleton } from "../design";
import { touchLink } from "../design/control-classes";
import { useUi } from "../runtime";
import TenantSettingsDialog from "../tenants/tenant-settings-dialog";
import { systemTenant, type TenantRow } from "../tenants/tenant-types";
import TenantCreateDialog from "./tenant-create-dialog";
import { useAdminData } from "./use-admin-data";
import { ActionsHeading } from "./actions-heading";

type Task = { tenant: TenantRow; mode: "name" | "status" };

export default function AdminTenantsPage({ navigate }: { navigate: (path: string) => void }) {
  const { t, Link } = useUi();
  const { data, error, reload } = useAdminData<{ tenants: TenantRow[] }>("/api/v1/tenants");
  const [search, setSearch] = useState(""), [status, setStatus] = useState("all");
  const [creating, setCreating] = useState(false), [task, setTask] = useState<Task>();
  const [done, setDone] = useState("");
  const finish = async (message: string) => { await reload(); setDone(message); };

  const found = error ? undefined : data?.tenants.filter(({ name, slug, disabledAt }) =>
    (status === "all" || status === (disabledAt ? "disabled" : "active")) && `${name} ${slug}`.toLowerCase().includes(search.toLowerCase()));
  const columns = [t("Tenant"), t("English identifier"), t("Status"), <ActionsHeading key="actions" />];

  function row(tenant: TenantRow) {
    const { id, name, slug, disabledAt } = tenant, system = systemTenant(id);
    const page = id === "anonymous" ? undefined : `/admin/tenants/${encodeURIComponent(id)}`;
    // React also reports clicks in the menu here, although the menu is outside the row on the page.
    const open = ({ target, currentTarget }: MouseEvent) => {
      if (page && currentTarget.contains(target as Node) && !(target as Element).closest("a,button")) navigate(page);
    };
    return <tr key={id} className={page && "cursor-pointer"} onClick={open}>
      <th scope="row">{page ? <Link className={touchLink} href={page}>{name}</Link> : name} {system && <Chip>{t("System tenant")}</Chip>}</th>
      <td><code className={code}>{slug}</code></td>
      <td><Chip tone={disabledAt ? "danger" : "success"}>{t(disabledAt ? "Disabled" : "Enabled")}</Chip></td>
      <td>{page && <span className={rowActions}>
        <Menu align="end" trigger={<Button size="sm" variant="ghost" iconOnly aria-label={t("Actions for {name}", { name })}><MoreHorizontal aria-hidden="true" /></Button>}>
          <MenuItem label={t("Rename")} onClick={() => setTask({ tenant, mode: "name" })} />
          {(!system || disabledAt) && <MenuItem label={t(disabledAt ? "Enable tenant" : "Disable tenant")} onClick={() => setTask({ tenant, mode: "status" })} />}
        </Menu>
      </span>}</td>
    </tr>;
  }
  return <SettingsPage wide title={t("Tenant management")} actions={<Button variant="primary" size="sm" onClick={() => setCreating(true)}><Plus aria-hidden="true" />{t("Create tenant")}</Button>}>
    <div className={cn("admin-list", column, "gap-3")}>
      <SettingsToolbar>
        <SearchField aria-label={t("Search tenants")} placeholder={t("Search tenant name or identifier")} value={search} onChange={event => setSearch(event.target.value)} />
        <Select aria-label={t("Status")} value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">{t("All statuses")}</option><option value="active">{t("Enabled")}</option><option value="disabled">{t("Disabled")}</option>
        </Select>
        <Count aria-hidden={!found || undefined}>{found ? t("{n} tenants", { n: found.length }) : "\u00a0"}</Count>
      </SettingsToolbar>
      {error && <Banner tone="danger" announce="assertive" actions={<Button size="sm" onClick={() => void reload()}>{t("Retry")}</Button>}>{t(error)}</Banner>}
      {found ? <SettingsRows><Table aria-label={t("Tenant management")}>
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
        <tbody>{found.length ? found.map(row) : <tr><td colSpan={columns.length} data-align="start">{t("No tenants match.")}</td></tr>}</tbody>
      </Table></SettingsRows> : !error && <SettingsRows><TableSkeleton label={t("Tenant management")} columns={columns} /></SettingsRows>}
      {done && <Banner tone="success" announce="polite">{done}</Banner>}
    </div>
    {creating && <TenantCreateDialog onClose={() => setCreating(false)} onCreated={() => finish(t("Tenant created"))} />}
    {task && <TenantSettingsDialog {...task} onClose={() => setTask(undefined)} onSaved={() => finish(t("Saved"))} />}
  </SettingsPage>;
}
