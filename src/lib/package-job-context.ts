import { AsyncLocalStorage } from "node:async_hooks";
import { finishJob, saveResult, type Hold } from "@/lib/packages/jobs";
import type { RbacQuery } from "@/lib/rbac-store";

/** The job a worker is running. `publicationEffects`: settings still have to be applied after the version is saved. */
export const packageJobContext = new AsyncLocalStorage<Hold & { publicationEffects: boolean }>();

/** Inside the publication transaction: a worker that lost its job must not publish. */
export async function recordPackageJobResult(q: RbacQuery, result: unknown): Promise<void> {
  const job = packageJobContext.getStore();
  if (job) await (job.publicationEffects ? saveResult : finishJob)(q, job, result, Date.now());
}
