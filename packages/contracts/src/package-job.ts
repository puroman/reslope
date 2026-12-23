export interface PackageJobStatus {
  versionId: string;
  title: string;
  targetSlug: string | null;
  status: "queued" | "processing" | "completed" | "failed";
  stage: string;
  processedFiles: number;
  totalFiles: number | null;
  attempts: number;
  /** Changes when someone retries the job by hand. */
  generation?: string;
  retryable: boolean;
  error?: string;
  /** The answer that the same request would have got without a job. */
  failure?: { status: number; body: Record<string, unknown> };
  result?: Record<string, unknown>;
  expiresAt: number;
}
