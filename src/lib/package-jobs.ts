import { names } from "@/lib/sign-in/cookies";
import { randomUUID } from "node:crypto";
import { anonIdFromRequest } from "@/lib/anon";
import type { PublicationEffects } from "@/lib/application/publication-effects";
import { publicationPlan } from "@/lib/application/publication-plan";
import { editTokenFromRequest, isAdmin } from "@/lib/auth";
import { bindBackgroundPasscode, bindBackgroundSession, bindBackgroundShare, type PasscodeAdmission } from "@/lib/background-session";
import { config, limits } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { packageJobContext } from "@/lib/package-job-context";
import type { PackageProgress } from "@/lib/package-processing";
import * as jobs from "@/lib/packages/jobs";
import { requestBase } from "@/lib/public-base";
import { currentPublishOperation, withBackgroundOperation, type ActiveOperation } from "@/lib/publish-operation";
import { forgetOperation } from "@/lib/publishing/operations";
import { resolveSession } from "@/lib/session";
import { capturePasscodeAdmission, hashToken, shareTokenFromRequest } from "@/lib/share";
import type { Session } from "@/lib/types";
import { sweepExpiredSessions, UPLOAD_SESSION_TTL_MS, type UploadSession } from "@/lib/upload-session";
import { packageTitle } from "@reslope/contracts/package-contract";
import type { PackageJobStatus } from "@reslope/contracts/package-job";

const RENEW_MS = 10_000;
const KEPT_HEADERS = ["accept-language", "user-agent", "x-real-ip", "x-management-reason", "x-management-reason-encoding"];

/**
 * The commit request as stored with its job. Jobs outlive an upgrade, so older rows must stay readable.
 * It never holds a credential: tokens are stored as hashes and compared again when the job runs.
 */
interface SavedRequest {
  generation?: string;
  operation?: ActiveOperation;
  publication?: PublicationEffects;
  url: string; body: string; headers: [string, string][]; slug: string | null;
  session: Session | null; anonId: string | null;
  operatorHash: string | null; editHash: string | null; shareHash?: string; passcode?: PasscodeAdmission;
}

const failed = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export const packageJobStatus = (versionId: string, owner: string | null) => jobs.readJob(rbacQuery, versionId, owner, Date.now());
export const listPackageJobs = async (owner: string | null) => owner ? jobs.listJobs(rbacQuery, owner, Date.now()) : [];
export const updateRecoveredPackageResult = (job: PackageJobStatus, owner: string, recovered: Record<string, unknown>) =>
  jobs.repairResult(rbacTransaction, job, owner, recovered);

/** Checks again that the caller may read what the job published. */
export async function readablePackageJob(request: Request, job: PackageJobStatus): Promise<PackageJobStatus> {
  if (!job.result) return job;
  const { readableOperationResult } = await import("@/lib/publish-operation");
  return { ...job, result: await readableOperationResult(request, JSON.stringify(job.result)) };
}

/** A request for a private start gets a yes only from a job that is known to start private. A finished one no longer says. */
export async function assertStartsPrivate(versionId: string, owner: string | null, q = rbacQuery): Promise<void> {
  const saved = await jobs.readPayload(q, versionId, owner, Date.now());
  if (saved && (!saved.url || !new URL(saved.url).searchParams.has("start"))) throw failed(409, "This upload was already submitted, and it cannot be confirmed that it starts private");
}

async function saveRequest(request: Request, upload: UploadSession, body: unknown): Promise<SavedRequest> {
  const url = new URL(request.url), base = new URL(requestBase(request));
  for (const name of ["async", "t", "share"]) url.searchParams.delete(name);
  url.protocol = base.protocol;
  url.host = base.host;
  const edit = editTokenFromRequest(request), share = shareTokenFromRequest(request);
  return {
    generation: randomUUID(), operation: currentPublishOperation(), publication: publicationPlan.getStore(),
    url: url.href, body: JSON.stringify(body), slug: upload.targetSlug ?? null,
    headers: KEPT_HEADERS.flatMap(name => {
      const value = request.headers.get(name);
      return value ? [[name, value.slice(0, 2048)] as [string, string]] : [];
    }),
    session: await resolveSession(request), anonId: anonIdFromRequest(request),
    operatorHash: isAdmin(request) ? sha256hex(config.publishApiToken) : null, editHash: edit ? sha256hex(edit) : null,
    ...(share && { shareHash: hashToken(share) }), passcode: await capturePasscodeAdmission(request, share),
  };
}

async function restoreRequest(saved: SavedRequest): Promise<Request> {
  const headers = new Headers(saved.headers);
  headers.set("content-type", "application/json");
  headers.set("origin", new URL(config.publicUrl || saved.url).origin);
  if (saved.operatorHash) {
    const token = config.publishApiToken;
    if (!token || sha256hex(token) !== saved.operatorHash) throw failed(403, "Operator credential was revoked");
    headers.set("authorization", `Bearer ${token}`);
  }
  if (saved.anonId) {
    const name = names(saved.url.startsWith("https:")).anonymous;
    headers.set("cookie", `${name}=${encodeURIComponent(saved.anonId)}`);
  }
  const site = saved.editHash && saved.slug ? await getSiteBySlug(saved.slug) : null;
  if (site && sha256hex(site.editToken) === saved.editHash) headers.set("x-edit-token", site.editToken);
  const request = new Request(saved.url, { method: "POST", headers, body: saved.body });
  bindBackgroundSession(request, saved.session);
  if (saved.passcode) bindBackgroundPasscode(request, saved.passcode);
  if (saved.shareHash) bindBackgroundShare(request, saved.shareHash);
  return request;
}

export async function enqueuePackageJob(request: Request, upload: UploadSession, body: unknown): Promise<PackageJobStatus> {
  const saved = await saveRequest(request, upload, body);
  const { versionId, ownerKey: owner } = upload, expiresAt = upload.createdAt + UPLOAD_SESSION_TTL_MS;
  await rbacTransaction(async q => {
    await jobs.queueJob(q, {
      versionId, owner, expiresAt, payload: JSON.stringify(saved),
      title: upload.title ?? upload.packageOptions?.name ?? (upload.packageOptions?.source === "folder" ? packageTitle(upload.files.map(file => file.relpath)) : null), targetSlug: saved.slug,
    }, Date.now());
    // Another commit of this upload can have been faster.
    if (new URL(saved.url).searchParams.has("start")) await assertStartsPrivate(versionId, owner, q);
    if (!saved.operation) return;
    // The operation stays reserved for the job. A repeated request must wait for it instead of publishing.
    const reserved = await q("UPDATE publish_operations SET lease_until=$1 WHERE id=$2 AND lease=$3 AND state='running' RETURNING id", [expiresAt, saved.operation.id, saved.operation.lease]);
    if (!reserved.length) throw failed(409, "Publication attempt was superseded");
  });
  const job = await packageJobStatus(versionId, owner);
  if (!job) throw failed(409, "Package upload is still in progress; retry shortly");
  return job;
}

export async function retryPackageJob(versionId: string, owner: string | null): Promise<PackageJobStatus | null> {
  await jobs.requeueJob(rbacQuery, versionId, owner, Date.now(), randomUUID());
  return packageJobStatus(versionId, owner);
}

/** Returns false when no job is waiting. */
export async function runNextPackageJob(): Promise<boolean> {
  const started = Date.now(), versionId = await jobs.nextJob(rbacQuery, started);
  if (!versionId) return false;
  const job = await jobs.takeJob(rbacQuery, versionId, randomUUID(), started);
  if (!job) return true;
  let lost = false;
  const renewal = setInterval(() => {
    void jobs.renewJob(rbacQuery, job, Date.now()).catch(() => false).then(held => { lost ||= !held; });
  }, RENEW_MS);
  renewal.unref();
  const progress: PackageProgress = async step => {
    if (lost || Date.now() - started > limits.packageJobTimeoutMs) throw failed(503, "Package processing timed out; retry the same package");
    if (!await jobs.reportProgress(rbacQuery, job, step, Date.now())) throw failed(503, "Package worker lease was lost");
  };
  try {
    const saved = JSON.parse(job.payload) as SavedRequest, request = await restoreRequest(saved);
    const context = { versionId, lease: job.lease, publicationEffects: Boolean(saved.publication) };
    if (!job.saved) {
      const { commitUpload } = await import("@/lib/application/upload-commit");
      const response = await publicationPlan.run(saved.publication ?? {}, () => withBackgroundOperation(saved.operation,
        () => packageJobContext.run(context, () => commitUpload(request, versionId, progress))));
      if (!response.ok) {
        const data = await response.json();
        throw Object.assign(failed(response.status, data.error || "Package processing failed"), { code: data.code, data });
      }
    }
    if (saved.publication) {
      const result = await jobs.savedResult(rbacQuery, job);
      if (!result || lost) throw failed(503, "Package processing lease expired");
      const { applyPublicationEffects } = await import("@/lib/application/publication-effects");
      const journal = saved.operation ? { operation: saved.operation.id } : { job: versionId };
      const applied = await applyPublicationEffects(request, result, saved.publication, { http: true }, journal);
      await rbacTransaction(q => jobs.finishJob(q, job, applied, Date.now()));
    }
  } catch (error) {
    console.error(`[package-job] ${versionId} attempt ${job.attempt}:`, error);
    await jobs.failJob(rbacQuery, job, error, Date.now());
  } finally { clearInterval(renewal); }
  return true;
}

export async function dropExpiredPackageJobs(): Promise<void> {
  const now = Date.now();
  // Most turns find none, and a transaction would hold up all other changes.
  if (!await jobs.hasExpiredJobs(rbacQuery, now)) return;
  await rbacTransaction(async q => {
    for (const operation of await jobs.dropExpiredJobs(q, now)) await forgetOperation(q, operation);
  });
}

let worker: { stop(): Promise<void> } | undefined;

export function startPackageWorker() {
  if (worker) return worker;
  let stopping = false, timer: NodeJS.Timeout | undefined, running: Promise<void>;
  async function turn() {
    try {
      await dropExpiredPackageJobs();
      await sweepExpiredSessions();
      await runNextPackageJob();
    } catch (error) { console.error("[package-worker]", error); }
    if (stopping) return;
    timer = setTimeout(() => { running = turn(); }, 1000);
    timer.unref();
  }
  running = turn();
  return worker = {
    async stop() {
      stopping = true;
      clearTimeout(timer);
      await running;
      worker = undefined;
    },
  };
}
