import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { AdminLogEntry } from "@reslope/contracts/admin";
import { code } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, SearchField, SettingsItem, SettingsItemSkeleton, SettingsPage, SettingsRows, SettingsSection, SettingsToolbar, TableSkeleton, useConfirm } from "../design";
import { useUi } from "../runtime";
import ActionLog from "./action-log";
import { useAdminData } from "./use-admin-data";

const operations = [
  ["purge-deleted", "Purge deleted sites past retention"],
  ["expire-anonymous", "Expire unclaimed anonymous sites"],
  ["prune-audit", "Prune expired audit logs"],
  ["sweep-uploads", "Sweep abandoned uploads"],
  ["backfill-text", "Index search text of existing sites"],
  ["reconcile", "Reconcile storage (dry run)", true],
  ["reconcile", "Reconcile storage (delete orphans)", false],
] as const;
type Operation = typeof operations[number];

export default function AdminSystemPage() {
  const { t, json } = useUi();
  const { confirm } = useConfirm();
  const [filter, search] = useState("");
  const [running, run] = useState<Operation>();
  const [result, report] = useState("");
  const [failure, fail] = useState("");
  const params = new URLSearchParams({ limit: "200" });
  if (filter.trim()) params.set("target", filter.trim());
  const log = useAdminData<{ entries: AdminLogEntry[] }>(`/api/v1/admin/log?${params}`);
  const overview = useAdminData<{ runtime: { lines: string[] } }>("/api/v1/admin/overview");
  const error = failure || overview.error || log.error;

  async function execute(job: Operation) {
    const [task,,dryRun] = job;
    if (dryRun === false && !await confirm({
      danger: true, title: t("Delete orphaned storage versions?"), confirmLabel: t("Delete orphans"),
      description: t("This permanently deletes orphaned versions outside the grace period. Run a dry run to preview what will be deleted."),
    })) return;
    run(job); report(""); fail("");
    try {
      let indexed = 0;
      for (let pass = 1; pass <= 40; pass++) {
        const { result } = await json<{ result: { indexed: number; remaining: number } }>("/api/v1/admin/maintenance",
          { method: "POST", body: { task, dryRun } });
        if (task !== "backfill-text") {
          report(`${task}${dryRun ? " (" + t("dry run") + ")" : ""}: ${JSON.stringify(result)}`);
          break;
        }
        indexed += result.indexed;
        report(`${task}: ${JSON.stringify({ indexed, remaining: result.remaining })}`);
        if (!result.remaining || !result.indexed) break;
      }
      log.reload();
    } catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); }
    finally { run(undefined); }
  }
  return <SettingsPage title={t("System")}>
    <SettingsSection title={t("Runtime")}>
      <SettingsRows aria-busy={!overview.data || undefined}>
        {overview.data?.runtime.lines.map(text => <SettingsItem key={text} title={<span className={cn("admin-line font-normal", code)}>{text}</span>} />)
          ?? Array.from({ length: 4 }, (_, index) => <SettingsItemSkeleton key={index} description={false} />)}
      </SettingsRows>
    </SettingsSection>
    <SettingsSection title={t("Maintenance")} description={t("These jobs also run on their own about once an hour. Run one now when you do not want to wait.")}>
      <SettingsRows>{operations.map(job => <SettingsItem title={t(job[1])} key={job[1]}>
        <Button size="sm" disabled={!!running} variant={job[2] === false ? "danger" : "secondary"} onClick={() => execute(job)}>
          {running === job && <Loader2 className="spin" aria-hidden="true" />}{t("Run")}
        </Button>
      </SettingsItem>)}</SettingsRows>
      {result && <Banner announce="polite"><code className={code}>{result}</code></Banner>}
      {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
    </SettingsSection>
    <SettingsSection title={t("Action log")}>
      <SettingsToolbar><SearchField aria-label={t("Filter the action log")} placeholder={t("Filter by user or site id")} value={filter} onChange={e => search(e.target.value)} /></SettingsToolbar>
      {log.data ? <ActionLog entries={log.data.entries} emptyText={t("Nothing yet.")} /> :
        <SettingsRows><TableSkeleton label={t("Action log")} columns={["When","Action","Target","By","Reason"].map(label => t(label))} /></SettingsRows>}
    </SettingsSection>
  </SettingsPage>;
}
