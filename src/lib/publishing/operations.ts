/** One query of the transaction the caller runs. */
type Query = (sql: string, params?: (string | number | null)[]) => Promise<Record<string, unknown>[]>;

export const OPERATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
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
};

export function assertOperationKey(key: string): void {
  if (KEY.test(key)) return;
  throw new OperationError("Idempotency-Key must contain 8–128 letters, digits, dots, underscores, colons or hyphens", "invalid_idempotency_key", 400);
}

function describe(row: Record<string, unknown>, now: number): Operation {
  const expiresAt = Number(row.expires_at);
  return {
    state: expiresAt < now ? "expired" : row.state === "completed" ? "completed" : Number(row.lease_until) > now ? "running" : "retryable",
    id: String(row.id), lease: String(row.lease),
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
  // A released attempt ended without publishing, so its key may serve another request.
  const released = row.state === "running" && Number(row.lease_until) === 0;
  if (row.fingerprint !== attempt.fingerprint && !released) throw new OperationError("This Idempotency-Key was already used with different content or parameters", "idempotency_conflict");
  const operation = describe(row, now);
  if (operation.state === "completed") return operation;
  if (operation.state === "running") throw new OperationError("Publication is still in progress; query operation status or retry the same key later", "operation_in_progress");
  const taken = await q(
    `UPDATE publish_operations SET lease=$1,lease_until=$2,fingerprint=$6,client_fingerprint=$7
      WHERE id=$3 AND lease=$4 AND state='running' AND lease_until<=$5 RETURNING id`,
    [attempt.lease, leaseUntil, attempt.id, String(row.lease), now, attempt.fingerprint, attempt.clientFingerprint],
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

/** Frees the key of an attempt that will never publish. An answer that was saved stays. */
export async function forgetOperation(q: Query, { id, lease, owner }: Attempt & { owner: string }): Promise<void> {
  await q("DELETE FROM publish_operations WHERE id=$1 AND lease=$2 AND state='running' AND owner_key=$3", [id, lease, owner]);
}

/** Lets the next retry start at once. */
export async function releaseOperation(q: Query, { id, lease }: Attempt): Promise<void> {
  await q("UPDATE publish_operations SET lease_until=0 WHERE id=$1 AND lease=$2 AND state='running'", [id, lease]);
}
