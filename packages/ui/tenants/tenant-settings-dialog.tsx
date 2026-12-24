import { useState } from "react";
import { Field, Input } from "../design";
import { useUi } from "../runtime";
import TenantFormDialog from "./tenant-form-dialog";
import type { TenantRow } from "./tenant-types";

type Props = { tenant: TenantRow; onClose: () => void; onSaved: () => Promise<unknown> };

export default function TenantSettingsDialog({ mode, ...props }: Props & { mode: "name" | "status" }) {
  return mode === "name" ? <Rename {...props} /> : <Switch {...props} />;
}

function useSave({ tenant, onSaved }: Props) {
  const { json } = useUi();
  return async (change: { name: string } | { disabled: boolean }) => {
    await json(`/api/v1/tenants/${encodeURIComponent(tenant.id)}`, { method: "PATCH", body: change });
    await onSaved();
  };
}

function Rename(props: Props) {
  const { t } = useUi(), { tenant } = props;
  const save = useSave(props);
  const [draft, setDraft] = useState(tenant.name), name = draft.trim();
  return <TenantFormDialog title={t("Rename tenant")} confirmLabel={t("Save tenant changes")} disabled={!name} onSubmit={() => save({ name })} onClose={props.onClose}>
    <Field label={t("Tenant name")}><Input autoFocus required maxLength={100} value={draft} onChange={event => setDraft(event.target.value)} /></Field>
    <Field label={t("English identifier")} hint={t("The identifier cannot be changed.")}><Input disabled readOnly value={tenant.slug} /></Field>
  </TenantFormDialog>;
}

function Switch(props: Props) {
  const { t } = useUi(), { tenant } = props;
  const save = useSave(props);
  const disabling = !tenant.disabledAt, action = t(disabling ? "Disable tenant" : "Enable tenant");
  return <TenantFormDialog title={action} confirmLabel={action} danger={disabling} onSubmit={() => save({ disabled: disabling })} onClose={props.onClose}>
    <p>{tenant.name} · {tenant.slug}</p>
    {disabling ? <>
      <p>{t("Disabling this tenant blocks access to its artifacts and publishing into it. Memberships, roles and files are retained.")}</p>
      <p>{t("Affected: {users} default publishing accounts and {sites} artifacts. Default tenants will not be changed automatically.",
        { users: tenant.defaultUserCount ?? 0, sites: tenant.siteCount ?? 0 })}</p>
    </> : <p>{t("Members will regain access to this tenant and its artifacts.")}</p>}
  </TenantFormDialog>;
}
