import { useEffect, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import type { AdminUserListItem as Row } from "@reslope/contracts/admin";
import { code, column, inlineLabel, pager, subLine } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Checkbox, Chip, Count, Label, Menu, MenuItem, SearchField, Select, SettingsPage, SettingsRows, SettingsToolbar, Table, TableSkeleton } from "../design";
import type { TenantRow } from "../tenants/tenant-types";
import { useUi } from "../runtime";
import { formatBytes, formatWhen } from "./format";
import { useAdminData } from "./use-admin-data";
import DefaultTenantDialog from "./default-tenant-dialog";
import ReasonDialog from "./reason-dialog";
import { ActionsHeading } from "./actions-heading";

type Accounts = { users: Row[]; total: number; quota: { sites: number; bytes: number } };
const size = 50;
function usage(value: number, limit: number, display: (n: number) => string = String) {
  return <td data-numeric="" data-cap={limit && value >= limit ? "" : undefined}>
    {display(value)}{limit ? " / " + display(limit) : ""}
  </td>;
}

export default function AdminUsersPage() {
  const { json, locale, t } = useUi();
  const [input, type] = useState("");
  const [q, search] = useState("");
  const [sort, order] = useState("recent");
  const [disabled, filter] = useState(false);
  const [offset, page] = useState(0);
  const [editing, edit] = useState<Row>();
  const [account, select] = useState<Row>();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => search(input), 300);
    return () => clearTimeout(timer);
  }, [input]);
  const params = new URLSearchParams({ q, sort, limit: String(size), offset: String(offset) });
  if (disabled) params.append("disabled", "1");
  const { data, error, reload } = useAdminData<Accounts>(`/api/v1/admin/users?${params}`);
  const directory = useAdminData<{ tenants: TenantRow[] }>("/api/v1/tenants");
  const tenants = directory.data?.tenants ?? [];
  const columns = [...["User","Default publishing tenant","Sites","Storage","Last sign-in","Status"].map(label => t(label)),
    <ActionsHeading key="actions" />];
  const who = account?.email ?? account?.displayName ?? "";
  const enabling = !!account?.disabledAt;
  const action = (row: Row) => row.disabledAt ? t("Re-enable") : t("Disable");
  function render(row: Row) {
    const tenant = tenants.find(item => item.id === row.tenantId);
    const name = row.email ?? row.displayName ?? "";
    const { sites, bytes } = data!.quota;
    return <tr key={row.id}>
      <th scope="row"><span className="grid min-w-0">
        <span>{row.displayName ?? "—"}{row.isAdmin && <> <Chip title={t("Listed in RESLOPE_ADMIN_EMAILS; remove the address there first.")}>{t("Administrator")}</Chip></>}</span>
        <span className={subLine}><code className={code}>{row.email ?? "—"}</code>{row.email && !row.emailVerified && <> · {t("unverified")}</>}</span>
      </span></th>
      <td>{tenant?.name ?? "—"}{tenant?.disabledAt && <> <Chip tone="danger">{t("Disabled")}</Chip></>}</td>
      {usage(row.siteCount, sites)}{usage(row.byteTotal, bytes, formatBytes)}
      <td data-numeric="">{formatWhen(row.lastLoginAt, locale)}</td>
      <td>{!row.disabledAt ? <Chip tone="success">{t("Active account")}</Chip> :
        <span className="grid min-w-0"><span><Chip tone="danger">{t("Disabled")}</Chip></span>
          {row.disabledReason && <span title={row.disabledReason} className={cn(subLine, "max-w-48 truncate")}>{row.disabledReason}</span>}</span>}</td>
      <td><Menu align="end" trigger={<Button iconOnly variant="ghost" size="sm" aria-label={t("Actions for {name}", { name })}><MoreHorizontal aria-hidden="true" /></Button>}>
        <MenuItem label={t("Change default tenant")} disabled={!tenants.length} onClick={() => { edit(row); setSaved(false); }} />
        {!row.isAdmin && <MenuItem label={action(row)} onClick={() => select(row)} tone={row.disabledAt ? undefined : "danger"} />}
      </Menu></td>
    </tr>;
  }
  return <SettingsPage wide title={t("Users")}>
    <div className={cn("admin-list", column, "gap-3")}>
      <SettingsToolbar>
        <SearchField aria-label={t("Search users")} placeholder={t("Search e-mail or name")} value={input} onChange={e => { page(0); type(e.target.value); }} />
        <Label className={inlineLabel}>{t("Sort")}<Select value={sort} onChange={e => { page(0); order(e.target.value); }}>
          <option value="recent">{t("Recently active")}</option><option value="storage">{t("Most storage")}</option><option value="sites">{t("Most sites")}</option>
        </Select></Label>
        <Label className={inlineLabel}><Checkbox checked={disabled} onChange={e => { page(0); filter(e.target.checked); }} /> {t("Disabled only")}</Label>
        <Count aria-hidden={!data || undefined}>{data ? t("{n} accounts", { n: String(data.total) }) : "\u00a0"}</Count>
      </SettingsToolbar>
      {(error || directory.error) && <Banner tone="danger" announce="assertive">{t(error || directory.error)}</Banner>}
      {data ? <SettingsRows><Table aria-label={t("Users")} className="[&_td[data-cap]]:text-destructive">
        <thead><tr>{columns.map((name,index) => <th key={index} scope="col">{name}</th>)}</tr></thead>
        <tbody>{data.users.length ? data.users.map(render) : <tr><td data-align="start" colSpan={columns.length}>{t("No accounts match.")}</td></tr>}</tbody>
      </Table></SettingsRows> : !error && <SettingsRows><TableSkeleton label={t("Users")} columns={columns} /></SettingsRows>}
      {data && data.total > size && <div className={pager}>
        <Button size="sm" disabled={!offset} onClick={() => page(offset - size)}>{t("Previous")}</Button>
        <span>{offset + 1}–{Math.min(data.total, offset + size)} / {data.total}</span>
        <Button size="sm" disabled={offset + size >= data.total} onClick={() => page(offset + size)}>{t("Next")}</Button>
      </div>}
      {saved && <Banner tone="success" announce="polite">{t("Default publishing tenant updated")}</Banner>}
    </div>
    {editing && <DefaultTenantDialog user={editing} tenants={tenants} onClose={() => edit(undefined)} onSaved={async () => { reload(); setSaved(true); }} />}
    <ReasonDialog open={!!account} title={enabling ? t("Re-enable {who}?", { who }) : t("Disable {who}?", { who })}
      body={enabling ? t("They will be able to sign in again. Their sites were never affected.")
        : t("Sign-in will be refused from now on and every session and agent token is revoked immediately. Their sites stay online; take them down separately if the content is the problem. The reason is shown to them on their next sign-in attempt.")}
      reasonHint={t("e.g. Publishing spam sites")} danger={!enabling} reasonRequired={!enabling} confirmLabel={account ? action(account) : t("Disable")}
      onClose={() => select(undefined)} onConfirm={async reason => {
        if (!account) return;
        await json("/api/v1/admin/users/" + encodeURIComponent(account.id), { method: "PATCH", body: { disabled: !enabling, reason: reason || undefined } });
        reload();
      }} />
  </SettingsPage>;
}
