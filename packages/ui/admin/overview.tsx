import { AlertTriangle } from "lucide-react";
import type { AdminLogEntry, AdminOverview } from "@reslope/contracts/admin";
import { note } from "../account/classes";
import { Banner, SettingsPage, SettingsSection, SettingsStats } from "../design";
import { useUi } from "../runtime";
import ActionLog from "./action-log";
import { formatBytes, formatWhen } from "./format";
import { useAdminData } from "./use-admin-data";

type Summary = { overview: AdminOverview; recent: AdminLogEntry[]; runtime: { warnings: string[] } };

export default function AdminOverviewPage() {
  const { locale, t } = useUi();
  const { data, loadedAt, error } = useAdminData<Summary>("/api/v1/admin/overview");
  const stats = data?.overview;
  const number = new Intl.NumberFormat(locale).format;
  function tile(label: string, href: string, value?: number, count?: number, message?: string) {
    return { label: t(label), href, value: value == null ? "—" : label === "Storage" ? formatBytes(value) : number(value),
      note: count && message ? t(message, { n: number(count) }) : undefined };
  }
  return <SettingsPage title={t("Overview")}>
    {error ? <Banner tone="danger" announce="assertive">{error}</Banner> : <>
      <div className="grid gap-2" aria-busy={!data || undefined}>
        <SettingsStats items={[
          tile("Users", "/admin/users", stats?.users, stats?.disabledUsers, "{n} disabled"),
          tile("Sites", "/admin/sites", stats?.sites, stats?.takenDownSites, "{n} taken down"),
          tile("Storage", "/admin/sites", stats?.byteTotal, stats?.deletedSites, "{n} deleted, restorable"),
          tile("Anonymous sites", "/admin/sites?anonymous=1", stats?.anonymousSites),
        ]} />
        <p className={note}>{data ? t("Last updated {when}", { when: formatWhen(loadedAt, locale) }) : "\u00a0"}</p>
      </div>
      {data?.runtime.warnings.map(text => <Banner tone="warning" announce="polite" icon={<AlertTriangle />} key={text}>{text}</Banner>)}
      {data && <SettingsSection title={t("Recent administrative actions")}><ActionLog entries={data.recent} emptyText={t("Nothing yet.")} /></SettingsSection>}
    </>}
  </SettingsPage>;
}
