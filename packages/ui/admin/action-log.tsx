import { code } from "../account/classes";
import { SettingsItem, SettingsRows, Table } from "../design";
import { useUi } from "../runtime";
import { formatWhen } from "./format";
import type { AdminLogEntry } from "@reslope/contracts/admin";

const ACTION_LABELS: Record<AdminLogEntry["action"], string> = {
  "user.disable": "Disabled account",
  "user.enable": "Re-enabled account",
  "site.assign_owner": "Assigned site owner",
  "site.take_down": "Took site down",
  "site.restore": "Restored site",
  "site.delete": "Deleted site",
  "site.undelete": "Restored deleted site",
  "site.download": "Downloaded site",
  "site.access_view": "Looked at who can open a site",
  "site.access_change": "Changed who can open a site",
  "site.view": "Opened a non-public site",
  "maintenance.purge_deleted": "Purged deleted sites",
  "maintenance.sweep_uploads": "Swept upload sessions",
  "maintenance.reconcile": "Reconciled storage",
  "maintenance.expire_anonymous": "Expired anonymous sites",
  "maintenance.prune_audit": "Pruned expired audit logs",
  "maintenance.backfill_text": "Backfilled search text",
  "settings.update": "Changed settings",
  "tags.group_create": "Added a tag group",
  "tags.group_remove": "Removed a tag group",
};

export default function ActionLog({ entries, emptyText }: { entries: AdminLogEntry[]; emptyText: string }) {
  const { t, locale } = useUi();
  const headings = ["When", "Action", "Target", "By", "Reason"];
  const actors = { token: t("API token"), system: t("Automatic") };
  return <SettingsRows>{entries.length ? <Table aria-label={t("Action log")}>
    <thead><tr>{headings.map(name =>
      <th key={name} scope="col" data-align={name === "Reason" ? "start" : undefined}>{t(name)}</th>)}</tr></thead>
    <tbody>{entries.map(({ id, createdAt, targetId, actorKind, actorUserId, reason, action }) =>
      <tr key={id}>
        <td data-numeric="">{formatWhen(createdAt, locale)}</td>
        <td>{t(ACTION_LABELS[action] ?? action)}</td>
        <td><code className={code}>{targetId}</code></td>
        <td>{actorKind === "user" ? <code className={code}>{actorUserId}</code> : actors[actorKind]}</td>
        <td data-align="start" data-wrap="">{reason ?? "—"}</td>
      </tr>)}</tbody>
  </Table> : <SettingsItem description={emptyText} />}</SettingsRows>;
}
