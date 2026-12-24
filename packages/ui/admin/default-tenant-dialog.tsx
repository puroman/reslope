import { useState } from "react";
import type { AdminUserListItem } from "@reslope/contracts/admin";
import { Banner, Field, Input, Select } from "../design";
import { useUi } from "../runtime";
import TenantFormDialog from "../tenants/tenant-form-dialog";
import type { TenantRow } from "../tenants/tenant-types";

type Account = Pick<AdminUserListItem, "id" | "displayName" | "email" | "tenantId" | "disabledAt" | "memberships">;
type Props = { user: Account; tenants: TenantRow[]; onClose: () => void; onSaved: () => Promise<void> };

function destinations(user: Account, tenants: TenantRow[]) {
  const memberships = new Set(user.memberships.map(entry => entry.id));
  const current = tenants.find(row => row.id === user.tenantId);
  const choices = tenants.filter(row => row.id !== "anonymous" && !row.disabledAt);
  return { current, choices, memberships };
}

export default function DefaultTenantDialog({ user, tenants, onClose, onSaved }: Props) {
  const { t, json } = useUi();
  const [target, select] = useState(user.tenantId ?? "");
  const { current, choices, memberships } = destinations(user, tenants);
  const next = choices.find(row => row.id === target);
  const joined = memberships.has(target);
  const canSave = next && (next.id !== user.tenantId || !joined);
  async function save() {
    if (!canSave) return;
    await json(`/api/v1/admin/users/${encodeURIComponent(user.id)}/tenant`, { method: "PATCH", body: { tenantId: target } });
    await onSaved();
  }

  return <TenantFormDialog title={t("Change default publishing tenant")} confirmLabel={t("Save tenant changes")}
    disabled={!canSave} onSubmit={save} onClose={onClose}>
    <p>{user.displayName} · {user.email}</p>
    {user.disabledAt != null && <Banner tone="warning">{t("This account will remain disabled. Sign-in and revoked credentials will not be restored.")}</Banner>}
    <Field label={t("Current default tenant")}><Input disabled readOnly value={current?.name ?? t("Not set")} /></Field>
    <DestinationPicker current={current} choices={choices} target={target} select={select} joined={joined} />
    <Banner>{t("Previous tenant memberships, roles and historical artifacts remain unchanged.")}</Banner>
    <p>{t("New artifacts without an explicit tenant will be published here.")}</p>
    {!choices.length && <p>{t("Create or enable a tenant before changing the default.")}</p>}
  </TenantFormDialog>;
}

function DestinationPicker({ current, choices, target, select, joined }: {
  current?: TenantRow; choices: TenantRow[]; target: string; select: (id: string) => void; joined: boolean;
}) {
  const { t } = useUi();
  const name = current?.id === target ? current.name : choices.find(row => row.id === target)?.name;
  const hint = !name ? "\u00a0" : joined ? t("The existing role in the selected tenant will be preserved.")
    : t("This user will join {name} as a member.", { name });
  return <Field label={t("New default publishing tenant")} hint={hint}>
    <Select autoFocus required value={target} onChange={event => select(event.target.value)}>
      <option value="">{t("Select a tenant")}</option>
      {current?.disabledAt && <option disabled value={current.id}>{current.name} · {t("Disabled")}</option>}
      {choices.map(({ id, name, slug }) => <option key={id} value={id}>{name} · {slug}</option>)}
    </Select>
  </Field>;
}
