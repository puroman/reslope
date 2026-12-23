import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";
import { ArrowRight, FileArchive } from "lucide-react";
import { useState } from "react";
import { ActionsHeading } from "../admin/actions-heading";
import { formatWhen } from "../admin/format";
import { cn } from "../cn";
import { Banner, Button, ButtonLink, Chip, Segmented, SettingsItem, SettingsRows, SettingsToolbar, Table, TableSkeleton } from "../design";
import { useUi } from "../runtime";
import { code, errorText, subLine } from "./classes";
import { jobNotice, stageLabel, taskState, unreadJob } from "./job-stages";
import type { PackageJobsModel } from "./use-package-jobs";

type Tasks = { model: PackageJobsModel };
const states = {
  completed: { tone: "success", notice: "Unread completed uploads" },
  running: { tone: "warning", notice: "Uploads in progress" },
  failed: { tone: "danger", notice: "Unread failed uploads" },
} as const;

/** A round mark in the color of the task's `data-job-state`. */
const stateDot = "before:size-1.5 before:flex-none before:rounded-full before:bg-current before:content-[''] data-[job-state=completed]:before:bg-success data-[job-state=failed]:before:bg-destructive";
const textLink = "inline-flex items-center gap-1.5 whitespace-nowrap text-foreground underline-offset-2";

export function PackageTaskBadge({ model }: Tasks) {
  const { t } = useUi();
  const attention = jobNotice(model.jobs, model.receipts);
  if (attention === null) return null;
  const text = t(states[attention].notice);
  return <span className={cn("job-badge ms-1.5 inline-flex items-center", stateDot)} data-job-state={attention} role="img" aria-label={text} title={text} />;
}

function Task({ model, job, compact }: Tasks & { job: Job; compact?: boolean }) {
  const { locale, Link, t } = useUi();
  const { title, versionId, targetSlug, expiresAt, result } = job;
  const state = taskState(job), stage = t(stageLabel(job));
  const expired = expiresAt <= model.now;
  let action, recovery;
  if (state === "failed") {
    if (!expired && job.retryable) {
      const pending = model.pending.includes(versionId);
      action = <Button size="sm" disabled={pending} onClick={() => void model.retry(job)}>{t(pending ? "Retrying…" : "Retry")}</Button>;
      recovery = t("You can retry without uploading again.");
    } else {
      action = <ButtonLink href="/" component={Link} size="sm" variant="ghost">{t("Upload again")}</ButtonLink>;
      recovery = t(expired ? "Recovery expired. Upload the file again." : "Check the details, then upload again.");
    }
  } else if (state === "completed" && typeof result?.slug === "string") {
    action = <ButtonLink href={`/s/${encodeURIComponent(result.slug)}`} component={Link} size="sm" variant="ghost">
      {t("View artifact")}<ArrowRight aria-hidden="true" />
    </ButtonLink>;
  }
  if (compact) return <>
    <span className={cn("inline-flex max-w-full min-w-0 items-center gap-2", stateDot)} data-job-state={state} role="status">
      <span className="package-upload-title max-w-[min(240px,35vw)] truncate" title={title}>{title}</span><span className="flex-none">{stage}</span>
    </span>
    {action}
  </>;

  return <tr data-job-id={versionId}>
    <th scope="row" data-wrap="">
      <span className="flex min-w-40 sm:min-w-32 items-center gap-2 wrap-anywhere"><FileArchive className="flex-none text-muted-foreground" aria-hidden="true" size={16} />{title}</span>
      <span className={subLine}>{t("Upload ID")}: <code className={code}>{versionId}</code></span>
      {state === "failed" && <span className={subLine}>{t(job.error || "Package processing failed")}</span>}
      {state !== "completed" && targetSlug && <span className={subLine}>{t("The existing version remains available.")}</span>}
    </th>
    <td data-wrap=""><div className="grid justify-items-start gap-1 py-2">
      <Chip tone={states[state].tone} className={stateDot} data-job-state={state}>{stage}</Chip>
      {recovery && <span className={subLine}>{recovery}</span>}
      {state === "running" && job.totalFiles !== null && <span className={subLine}>{t("{done} / {total} files", { total: job.totalFiles, done: job.processedFiles })}</span>}
    </div></td>
    <td>{state === "completed" ? "—" : formatWhen(expiresAt, locale)}</td>
    <td>{action}</td>
  </tr>;
}

export default function PackageJobs({ model }: Tasks) {
  const { t } = useUi();
  const [filter, select] = useState("all");
  const options = Object.entries({ all: "All", running: "Processing uploads", failed: "Failed", completed: "Completed" })
    .map(([value, text]) => ({ value, label: t(text) }));
  const columns = [t("Upload"), t("Status"), t("Available for recovery until"), <ActionsHeading key="actions" />];
  const rows = model.jobs.filter(job => filter === "all" || filter === taskState(job));
  const label = t("Upload tasks");

  function watch(body: HTMLTableSectionElement | null) {
    if (!body) return;
    const unread = new Map<Element, Job>();
    rows.forEach((job, index) => { if (unreadJob(job, model.receipts)) unread.set(body.rows[index], job); });
    if (!unread.size) return;
    const scroller = body.closest(".ds-table-scroll") ?? body;
    let observer: IntersectionObserver | undefined;
    const measure = () => {
      observer?.takeRecords();
      observer?.disconnect();
      if (document.visibilityState !== "visible" || !scroller.clientWidth) return;
      // A phone may fit only part of the table. Require half the row height at that width.
      const threshold = 0.5 * Math.min(1, scroller.clientWidth / body.getBoundingClientRect().width);
      observer = new IntersectionObserver(entries => {
        if (document.visibilityState !== "visible") return;
        const visible = entries.filter(entry => entry.isIntersecting && entry.intersectionRatio >= threshold);
        if (visible.length) model.markRead(visible.map(entry => unread.get(entry.target)!));
      }, { threshold });
      for (const row of unread.keys()) observer.observe(row);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    resize.observe(body);
    document.addEventListener("visibilitychange", measure);
    return () => {
      resize.disconnect();
      observer?.takeRecords();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", measure);
    };
  }

  let content;
  if (!model.loaded) content = <TableSkeleton label={label} columns={columns} rows={3} />;
  else if (rows.length) content = <Table aria-label={label} className="[&_tbody_th]:py-2 [&_th[scope=col]]:whitespace-normal">
    <thead><tr>{columns.map((heading, column) => <th scope="col" key={column}>{heading}</th>)}</tr></thead>
    <tbody ref={watch}>{rows.map(job => <Task key={job.versionId} job={job} model={model} />)}</tbody>
  </Table>;
  else if (!model.error) content = <SettingsItem description={t(model.jobs.length ? "No uploads match this filter." : "No recent upload tasks.")} />;
  return <>
    <SettingsToolbar><Segmented options={options} value={filter} onValueChange={select} aria-label={t("Filter upload tasks")} /></SettingsToolbar>
    {model.error && <Banner announce="assertive" tone="danger">{t(model.error)}</Banner>}
    {content && <SettingsRows>{content}</SettingsRows>}
  </>;
}

const hint = "package-upload-hint mt-2 mb-0 flex flex-wrap items-baseline gap-x-3 gap-y-2 text-base text-muted-foreground sm:gap-x-4 sm:gap-y-1.5 sm:text-sm";

export function PackageUploadHint({ versionId, model }: Tasks & { versionId: string }) {
  const { t, Link } = useUi();
  const current = model.jobs.find(job => job.versionId === versionId);
  if (!current && !model.error) return null;
  const more = <Link className={textLink} href="/account?tab=uploads">
    {t("View tasks")}<ArrowRight size={14} aria-hidden="true" />
  </Link>;
  return current ? <div className={hint}>
    <Task compact model={model} job={current} />
    {more}
    {model.error && <span role="alert" className={errorText}>{t(model.error)}</span>}
  </div> : <p className={hint} role="status">{t(model.error)} {more}</p>;
}
