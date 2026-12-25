import type { PackageJobStatus as Job } from "@reslope/contracts/package-job";

export const packageStages: Record<string, string> = {
  assembling: "Assembling uploaded package", queued: "Waiting to process", validating: "Checking package",
  extracting: "Extracting package", uploading_preview_files: "Preparing preview files", publishing: "Publishing package",
  failed: "Package processing failed", completed: "Ready to preview",
};
export const taskState = ({ status }: Job) => status === "processing" || status === "queued" ? "running" : status;
export const stageLabel = (job: Job) => packageStages[job.stage] || (job.status === "processing" ? "Processing upload" : "Waiting to process");
