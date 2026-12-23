import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";

export const packageStages: Record<string, string> = {
  assembling: "Assembling uploaded package", queued: "Waiting to process", validating: "Checking package",
  extracting: "Extracting package", uploading_preview_files: "Preparing preview files", publishing: "Publishing package",
  failed: "Package processing failed", completed: "Ready to preview",
};
export const taskState = ({ status }: Job) => status === "processing" || status === "queued" ? "running" : status;
export const stageLabel = (job: Job) => packageStages[job.stage] || (job.status === "processing" ? "Processing upload" : "Waiting to process");

export type JobReceipts = Record<string, string>;
const recent = (entries: [string, string][]) => Object.fromEntries(entries.slice(-100));
export function readJobReceipts(text: string | null): JobReceipts {
  try {
    const data = JSON.parse(text ?? "{}");
    return recent(Object.entries(data).filter((pair): pair is [string, string] => pair[0].startsWith("ver_") && typeof pair[1] === "string"));
  } catch { return {}; }
}

// A manual retry can reach the same status with the same attempt count.
export const jobReceipt = ({ status, attempts, generation }: Job) => [status, attempts, ...(generation ? [generation] : [])].join(":");
export const unreadJob = (job: Job, read: JobReceipts) => taskState(job) !== "running" && read[job.versionId] !== jobReceipt(job);
export function acknowledgeJobs(visible: Job[], read: JobReceipts) {
  const next = new Map(Object.entries(read));
  for (const job of visible) if (unreadJob(job, read)) next.set(job.versionId, jobReceipt(job));
  return recent([...next]);
}
export function jobNotice(jobs: Job[], read: JobReceipts) {
  let notice: "running" | "completed" | null = null;
  for (const job of jobs) {
    if (taskState(job) === "running") notice = "running";
    else if (unreadJob(job, read)) {
      if (job.status === "failed") return "failed" as const;
      notice ??= "completed";
    }
  }
  return notice;
}
