import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { cn } from "../cn";
import { Button, ButtonLink, SettingsItem, SettingsRows } from "../design";
import { PageSection } from "../page-section";
import { useUi } from "../runtime";
import { errorText } from "./classes";
import { stageLabel, taskState } from "./job-stages";
import { usePackageJobs, type PackageJobsModel } from "./use-package-jobs";

type Task = { model: PackageJobsModel; job: Job };
const canRetry = ({ model, job }: Task) => job.retryable && job.expiresAt > model.now;

/** What a person can do about one upload in its present state. */
function TaskAction({ model, job, onRetry }: Task & { onRetry?: () => void }) {
  const { Link, t } = useUi();
  if (taskState(job) === "failed") {
    if (!canRetry({ model, job })) return <ButtonLink href="/" component={Link} size="sm">{t("Upload again")}</ButtonLink>;
    const pending = model.pending.includes(job.versionId);
    return <Button size="sm" disabled={pending} onClick={() => { onRetry?.(); void model.retry(job); }}>{t(pending ? "Retrying…" : "Try again")}</Button>;
  }
  if (job.status !== "completed" || typeof job.result?.slug !== "string") return null;
  return <ButtonLink href={`/s/${encodeURIComponent(job.result.slug)}`} component={Link} size="sm" variant="ghost">
    {t("View artifact")}<ArrowRight aria-hidden="true" />
  </ButtonLink>;
}

/** Uploads that failed on the server. One that is tried again stays in the list, so its result shows here. */
export function FailedUploads({ accountId, opened }: { accountId: string | null; opened?: boolean }) {
  const { t } = useUi();
  const model = usePackageJobs(accountId);
  const [retried, setRetried] = useState<string[]>([]);
  const jobs = model.jobs.filter(job => taskState(job) === "failed" || retried.includes(job.versionId));
  if (!jobs.length && !model.error) return null;

  function details(job: Job) {
    if (taskState(job) !== "failed") return t(stageLabel(job));
    return [t(job.error || "Package processing failed").replace(/\.?$/, "."), job.targetSlug && t("The existing version remains available."),
      canRetry({ model, job }) && t("You can try again without choosing the file.")].filter(Boolean).join(" ");
  }
  return <PageSection id="uploads" title={t("Failed uploads")} opened={opened}>
    <SettingsRows>
      {model.error && <SettingsItem inline title={<span role="alert">{t(model.error)}</span>}>
        <Button size="sm" onClick={() => void model.refresh()}>{t("Try again")}</Button>
      </SettingsItem>}
      {jobs.map(job => <div key={job.versionId} data-job-id={job.versionId} className="[&+&]:border-t [&+&]:border-border">
        <SettingsItem inline title={job.title} description={details(job)}>
          <TaskAction model={model} job={job} onRetry={() => setRetried(ids => [...ids, job.versionId])} />
        </SettingsItem>
      </div>)}
    </SettingsRows>
  </PageSection>;
}

/** A round mark in the color of the task's `data-job-state`. */
const stateDot = "before:size-1.5 before:flex-none before:rounded-full before:bg-current before:content-[''] data-[job-state=completed]:before:bg-success data-[job-state=failed]:before:bg-destructive";
const hint = "package-upload-hint mt-2 mb-0 flex flex-wrap items-baseline gap-x-3 gap-y-2 text-base text-muted-foreground sm:gap-x-4 sm:gap-y-1.5 sm:text-sm";

/** The progress of the upload that was just sent. */
export function PackageUploadHint({ versionId, model }: { model: PackageJobsModel; versionId: string }) {
  const { t } = useUi();
  const job = model.jobs.find(({ versionId: id }) => id === versionId);
  if (!job) return model.error ? <p className={hint} role="status">{t(model.error)}</p> : null;
  return <div className={hint}>
    <span className={cn("inline-flex max-w-full min-w-0 items-center gap-2", stateDot)} data-job-state={taskState(job)} role="status">
      <span className="package-upload-title max-w-[min(240px,35vw)] truncate" title={job.title}>{job.title}</span><span className="flex-none">{t(stageLabel(job))}</span>
    </span>
    <TaskAction model={model} job={job} />
    {model.error && <span role="alert" className={errorText}>{t(model.error)}</span>}
  </div>;
}
