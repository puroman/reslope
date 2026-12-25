/** One query of the transaction the caller runs. */
type Query = (sql: string, params?: (string | number | null)[]) => Promise<Record<string, unknown>[]>;

export const OPERATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// A cancelled upload has no digest until its replacement is accepted. Keep the prefix across CLI generations.
export const REOPENED = "reopened:";
const LEASE_MS = 5 * 60 * 1000;
const KEY = /^[A-Za-z0-9._:-]{8,128}$/;

export class OperationError extends Error {
  constructor(message: string, readonly code: string, readonly statusCode = 409) {
    super(message);
  }
}

/** One try at a keyed request. A later try holds another lease, so the earlier one can no longer save. */
export interface Attempt {
  id: string;
  lease: string;
}
export interface SavedAnswer {
  result: unknown;
  status: number;
}
export type Operation = SavedAnswer & Attempt & {
  state: "completed" | "running" | "retryable" | "expired";
  expiresAt: number;
  clientFingerprint: unknown;
  cancelled: boolean;
};

export function assertOperationKey(key: string): void {
  if (KEY.test(key)) return;
  throw new OperationError("Idempotency-Key must contain 8–128 letters, digits, dots, underscores, colons or hyphens", "invalid_idempotency_key", 400);
}

function describe(row: Record<string, unknown>, now: number): Operation {
  const expiresAt = Number(row.expires_at);
  return {
    state: expiresAt < now ? "expired" : row.state === "completed" ? "completed" : Number(row.lease_until) > now ? "running" : "retryable",
    id: String(row.id), lease: String(row.lease), cancelled: row.fingerprint === REOPENED,
    expiresAt, result: row.result, status: Number(row.http_status), clientFingerprint: row.client_fingerprint,
  };
}

/** Reads the clock after the row, so a slow query does not answer with a state that has passed. */
export async function findOperation(q: Query, { id, owner }: { id: string; owner: string }, clock: () => number): Promise<Operation | null> {
  const [row] = await q("SELECT * FROM publish_operations WHERE id=$1 AND owner_key=$2", [id, owner]);
  return row ? describe(row, clock()) : null;
}

/**
 * Takes the operation for this attempt, or returns the answer an earlier attempt saved.
 * The guards in the SQL hold even if two claims ever run side by side.
 */
export async function claimOperation(
  q: Query, attempt: Attempt & { owner: string; fingerprint: string; clientFingerprint: string | null }, now: number,
): Promise<SavedAnswer | null> {
  // An expired row stays, without its answer: a late retry must not publish a second time.
  await q("UPDATE publish_operations SET state='expired',result=NULL WHERE state<>'expired' AND expires_at<$1", [now]);
  const [row] = await q("SELECT * FROM publish_operations WHERE id=$1", [attempt.id]);
  const leaseUntil = now + LEASE_MS;
  if (!row) {
    const added = await q(
      `INSERT INTO publish_operations(id,owner_key,fingerprint,state,lease,lease_until,expires_at,client_fingerprint)
       VALUES($1,$2,$3,'running',$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id`,
      [attempt.id, attempt.owner, attempt.fingerprint, attempt.lease, leaseUntil, now + OPERATION_RETENTION_MS, attempt.clientFingerprint],
    );
    if (added.length) return null;
    throw new OperationError("Publication is still in progress; retry the same key", "operation_in_progress");
  }
  if (row.state === "expired") throw new OperationError("The seven-day recovery window has expired; inspect the artifact before starting a new operation", "operation_expired", 410);
  // The address in the digest changes when a cancelled upload is replaced. Bind it again on the first claim.
  const fingerprint = String(row.fingerprint).startsWith(REOPENED) ? REOPENED + attempt.fingerprint : attempt.fingerprint;
  if (row.fingerprint !== REOPENED && row.fingerprint !== fingerprint) throw new OperationError("This Idempotency-Key was already used with different content or parameters", "idempotency_conflict");
  const operation = describe(row, now);
  if (operation.state === "completed") return operation;
  if (operation.state === "running") throw new OperationError("Publication is still in progress; query operation status or retry the same key later", "operation_in_progress");
  const taken = await q(
    "UPDATE publish_operations SET lease=$1,lease_until=$2,fingerprint=$6,client_fingerprint=$7 WHERE id=$3 AND lease=$4 AND state='running' AND lease_until<=$5 RETURNING id",
    [attempt.lease, leaseUntil, attempt.id, String(row.lease), now, fingerprint, attempt.clientFingerprint],
  );
  if (taken.length) return null;
  throw new OperationError("Publication state changed; query operation status or retry the same key", "operation_in_progress");
}

/** Runs in the transaction that publishes, so an attempt that lost its lease publishes nothing. */
export async function completeOperation(q: Query, { id, lease }: Attempt, status: number, answer: unknown): Promise<void> {
  const saved = await q(
    "UPDATE publish_operations SET state='completed',result=$1,http_status=$2 WHERE id=$3 AND lease=$4 AND state='running' RETURNING id",
    [JSON.stringify(answer), status, id, lease],
  );
  if (!saved.length) throw new OperationError("Publication attempt was superseded; query its operation status", "operation_superseded");
}

/** Lets the next retry start at once. */
export async function releaseOperation(q: Query, { id, lease }: Attempt, cancelled = false): Promise<void> {
  // A late commit to the discarded ID can still arrive. Its 404 must leave the key free.
  await q(`UPDATE publish_operations SET lease_until=0,
    fingerprint=CASE WHEN $3=1 OR fingerprint LIKE $4 THEN $5 ELSE fingerprint END
    WHERE id=$1 AND lease=$2 AND state='running'`, [id, lease, cancelled ? 1 : 0, REOPENED + "%", REOPENED]);
}
