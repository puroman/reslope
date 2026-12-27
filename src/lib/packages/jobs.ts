import { BadRequestError } from "@/lib/errors";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { PackageJobStatus } from "@reslope/contracts/package-job";

/** A worker holds a job for this long. One that stops renewing it has crashed, and another takes over. */
const LEASE_MS = 45_000;
const ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;
const HELD = "version_id=$1 AND lease=$2 AND state='processing'";
const HELD_NOW = `${HELD} AND lease_until>$3`;

export interface Hold { versionId: string; lease: string }
export interface TakenJob extends Hold { payload: string; attempt: number; saved: boolean }
export interface Progress { stage: string; processed: number; total?: number }
type Failure = NonNullable<PackageJobStatus["failure"]>;

const expired = () => Object.assign(new Error("Package processing lease expired"), { statusCode: 409 });

/** Older jobs stored their error as plain text. */
function storedFailure(error: unknown): Failure | undefined {
  try {
    const failure = JSON.parse(String(error)) as Partial<Failure> | null;
    return failure?.status && failure.body ? failure as Failure : undefined;
  } catch { return undefined; }
}

function describe(row: Row): PackageJobStatus {
  const { generation } = JSON.parse(String(row.payload)) as { generation?: string };
  const failure = storedFailure(row.error);
  return {
    ...(generation && { generation }), ...(failure && { failure }),
    title: String(row.title || "Files"), targetSlug: row.target_slug == null ? null : String(row.target_slug), versionId: String(row.version_id),
    status: row.state as PackageJobStatus["status"], stage: String(row.stage),
    processedFiles: Number(row.processed), totalFiles: row.total == null ? null : Number(row.total),
    attempts: Number(row.attempts), retryable: Boolean(row.retryable),
    ...(row.error ? { error: String(failure ? failure.body.error : row.error) } : {}),
    ...(row.state === "completed" && row.result ? { result: JSON.parse(String(row.result)) } : {}),
    expiresAt: Number(row.expires_at),
  };
}

async function find(q: RbacQuery, versionId: string, owner: string | null, now: number): Promise<Row | undefined> {
  return (await q("SELECT * FROM package_jobs WHERE version_id=$1 AND owner_key=$2 AND expires_at>$3", [versionId, owner, now]))[0];
}

export async function readJob(q: RbacQuery, versionId: string, owner: string | null, now: number): Promise<PackageJobStatus | null> {
  const row = await find(q, versionId, owner, now);
  return row ? describe(row) : null;
}

export async function listJobs(q: RbacQuery, owner: string, now: number): Promise<PackageJobStatus[]> {
  return (await q("SELECT * FROM package_jobs WHERE owner_key=$1 AND expires_at>$2 ORDER BY created_at DESC LIMIT 50", [owner, now])).map(describe);
}

/** What a finished job was asked for is gone: then this is an empty object. */
export async function readPayload(q: RbacQuery, versionId: string, owner: string | null, now: number): Promise<{ url?: string } | null> {
  const row = await find(q, versionId, owner, now);
  return row ? JSON.parse(String(row.payload)) : null;
}

export interface NewJob { versionId: string; owner: string; payload: string; expiresAt: number; title: string | null; targetSlug: string | null }

/** Adds nothing when the upload is gone, a commit holds it, or it has a job already. */
export async function queueJob(q: RbacQuery, job: NewJob, now: number): Promise<void> {
  await q(`INSERT INTO package_jobs(version_id,owner_key,payload,state,stage,available_at,created_at,expires_at,title,target_slug)
    SELECT $1,$2,$3,'queued','queued',$4,$4,$5,$6,$7 FROM upload_sessions WHERE version_id=$1 AND (package_lease IS NULL OR package_lease_until<$4)
    ON CONFLICT(version_id) DO NOTHING`, [job.versionId, job.owner, job.payload, now, job.expiresAt, job.title, job.targetSlug]);
}

/** A new generation tells a client that the next failure is not the one it has already seen. */
export async function requeueJob(q: RbacQuery, versionId: string, owner: string | null, now: number, generation: string): Promise<void> {
  const row = await find(q, versionId, owner, now);
  if (row?.state !== "failed") return;
  if (!row.retryable) throw new BadRequestError("This package cannot be retried; correct the reported problem and upload again");
  const payload = JSON.stringify({ ...JSON.parse(String(row.payload)), generation });
  await q(`UPDATE package_jobs SET state='queued',stage='queued',attempts=0,error=NULL,available_at=$1,payload=$4
    WHERE version_id=$2 AND owner_key=$3 AND state='failed' AND expires_at>$1 AND payload=$5`, [now, versionId, owner, payload, String(row.payload)]);
}

/** A retry that already read this job finds no row to requeue. */
export async function giveUpFailedJob(q: RbacQuery, versionId: string, owner: string) {
  const [job] = await q("DELETE FROM package_jobs WHERE version_id=$1 AND owner_key=$2 AND state='failed' RETURNING payload", [versionId, owner]);
  if (!job) return;
  const { operation } = JSON.parse(String(job.payload)) as { operation?: { id: string; lease: string } };
  return operation;
}

/** The oldest job that can start. An upload whose lease still runs may belong to a crashed worker that is not dead yet. */
export async function nextJob(q: RbacQuery, now: number): Promise<string | null> {
  const [row] = await q(`SELECT version_id FROM package_jobs WHERE expires_at>$1 AND available_at<=$1
    AND NOT EXISTS (SELECT 1 FROM upload_sessions u WHERE u.version_id=package_jobs.version_id AND u.package_lease_until>$1)
    AND (state='queued' OR (state='processing' AND lease_until<$1)) ORDER BY created_at LIMIT 1`, [now]);
  return row ? String(row.version_id) : null;
}

/** Null when another worker was faster. */
export async function takeJob(q: RbacQuery, versionId: string, lease: string, now: number): Promise<TakenJob | null> {
  const [row] = await q(`UPDATE package_jobs SET state='processing',lease=$1,lease_until=$2,attempts=attempts+1,error=NULL
    WHERE version_id=$3 AND (state='queued' OR (state='processing' AND lease_until<$4)) RETURNING *`, [lease, now + LEASE_MS, versionId, now]);
  return row ? { versionId, lease, payload: String(row.payload), attempt: Number(row.attempts), saved: Boolean(row.result) } : null;
}

export async function renewJob(q: RbacQuery, { versionId, lease }: Hold, now: number): Promise<boolean> {
  return (await q(`UPDATE package_jobs SET lease_until=$3 WHERE ${HELD} RETURNING version_id`, [versionId, lease, now + LEASE_MS])).length > 0;
}

/** Files finish out of order, so a late report must not count backwards. */
export async function reportProgress(q: RbacQuery, { versionId, lease }: Hold, { stage, processed, total }: Progress, now: number): Promise<boolean> {
  const rows = await q(`UPDATE package_jobs SET stage=$4,processed=CASE WHEN stage=$4 AND processed>$5 THEN processed ELSE $5 END,total=$6
    WHERE ${HELD_NOW} RETURNING version_id`, [versionId, lease, now, stage, processed, total ?? null]);
  return rows.length > 0;
}

/** Keeps the published result, so that a worker that takes over only applies the settings that came with it. */
export async function saveResult(q: RbacQuery, { versionId, lease }: Hold, result: unknown, now: number): Promise<void> {
  const rows = await q(`UPDATE package_jobs SET result=$4,stage='applying_metadata' WHERE ${HELD_NOW} AND expires_at>$3 RETURNING version_id`, [versionId, lease, now, JSON.stringify(result)]);
  if (!rows.length) throw expired();
}

export async function savedResult(q: RbacQuery, { versionId, lease }: Hold): Promise<Record<string, unknown> | null> {
  const [row] = await q(`SELECT result FROM package_jobs WHERE ${HELD}`, [versionId, lease]);
  return row?.result ? JSON.parse(String(row.result)) : null;
}

export async function finishJob(q: RbacQuery, { versionId, lease }: Hold, result: unknown, now: number): Promise<void> {
  const rows = await q(`UPDATE package_jobs SET state='completed',stage='completed',retryable=0,error=NULL,result=$4,payload='{}',lease=NULL,lease_until=0
    WHERE ${HELD_NOW} AND expires_at>$3 RETURNING version_id`, [versionId, lease, now, JSON.stringify(result)]);
  if (!rows.length) throw expired();
}

/** A failure of ours is worth another try, and so is a conflict, unless someone published a newer version. */
export async function failJob(q: RbacQuery, { versionId, lease, attempt }: TakenJob, error: unknown, now: number): Promise<void> {
  const { statusCode, code, data, message } = error as { statusCode?: number; code?: string; data?: Failure["body"]; message: string };
  const status = Number(statusCode || 500), ours = status >= 500;
  const retryable = ours || (status === 409 && code !== "version_conflict" && code !== "access_changed");
  const failure: Failure = { status, body: ours ? { error: "Package processing could not finish. Retry shortly." } : data ?? { error: message } };
  await q(`UPDATE package_jobs SET state=$3,stage=$3,error=$4,retryable=$5,available_at=$6,lease=NULL,lease_until=0 WHERE ${HELD}`,
    [versionId, lease, retryable && attempt < ATTEMPTS ? "queued" : "failed", JSON.stringify(failure), retryable ? 1 : 0, now + attempt * RETRY_DELAY_MS]);
}

const EXPIRED = "expires_at<$1 AND (lease IS NULL OR lease_until<$1)";

export async function hasExpiredJobs(q: RbacQuery, now: number): Promise<boolean> {
  return (await q(`SELECT 1 FROM package_jobs WHERE ${EXPIRED} LIMIT 1`, [now])).length > 0;
}

/** Returns the operations that waited for these jobs. */
export async function dropExpiredJobs(q: RbacQuery, now: number) {
  const dropped = await q(`DELETE FROM package_jobs WHERE ${EXPIRED} RETURNING owner_key,payload`, [now]);
  return dropped.flatMap(row => {
    const { operation } = JSON.parse(String(row.payload)) as { operation?: { id: string; lease: string } };
    return operation ? [{ ...operation, owner: String(row.owner_key) }] : [];
  });
}

const PARTIAL = ["tagsError", "visibilityError", "descriptionError", "previewError"];
const lost = (before: Record<string, unknown>, after: Record<string, unknown>) => PARTIAL.some(name => name in before && !(name in after));

/** A replay applied a setting that failed before. Clients that poll the job must see that too. */
export async function repairResult(transaction: <T>(work: (q: RbacQuery) => Promise<T>) => Promise<T>, job: PackageJobStatus, owner: string, recovered: Record<string, unknown>): Promise<void> {
  if (!job.result || !lost(job.result, recovered)) return;
  await transaction(async q => {
    const [row] = await q("SELECT result FROM package_jobs WHERE version_id=$1 AND owner_key=$2 AND state='completed'", [job.versionId, owner]);
    const current: Record<string, unknown> | null = row?.result ? JSON.parse(String(row.result)) : null;
    // A slower replay must never bring back an error that another request has repaired.
    if (!current || lost(recovered, current) || !lost(current, recovered)) return;
    const repaired: Record<string, unknown> = { ...recovered, url: current.url };
    delete repaired.dataNextSteps; // Worked out again on every read.
    await q("UPDATE package_jobs SET result=$1 WHERE version_id=$2", [JSON.stringify(repaired), job.versionId]);
  });
}
