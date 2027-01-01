import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DATA_RECEIPT_WINDOW_MS } from "@reslope/contracts/artifact-data";
import { dataLimits } from "@/lib/config";
import type { SiteDataPointer } from "@/lib/site-data-pointer";
import {
  DocumentEngine, DocumentEngineError, prepareDocumentAcquire, prepareDocumentBatch,
  type DocumentAcquire, type DocumentWrite, type DocumentWriteContext, type DocumentWriteResult,
} from "./engine";
import { personalLinks, recordPersonalShare, rejectPersonalWrite, withdrawPersonalShare } from "./personal-snapshot";
import { nextSnapshotMetadata, readSnapshotMetadata, snapshotDocCount, snapshotFileSize } from "./snapshot";

export { DATA_RECEIPT_WINDOW_MS };

type Idempotency = { callerId: string; key: string };

export type DataWriteRequest = DocumentWriteContext & {
  authorizeCommit?: () => Promise<void>;
  ifGeneration?: number;
  idempotency?: Idempotency;
} & (
  | { writes: readonly DocumentWrite[]; acquire?: never }
  | { acquire: DocumentAcquire; writes?: never }
);

export type DataWriteResult = { generation: number; writes: DocumentWriteResult[]; acquired?: boolean };

type PreparedOperation =
  | { writes: ReturnType<typeof prepareDocumentBatch>; acquire?: never }
  | { acquire: ReturnType<typeof prepareDocumentAcquire>; writes?: never };
export type PreparedRequest = DocumentWriteContext & PreparedOperation & {
  personal?: { action: "share"; source: string; path: string } | { action: "withdraw"; path: string } | { action: "delete" };
  receipt?: Idempotency & { fingerprint: string };
};

type Outcome = { result: DataWriteResult } | { error: DocumentEngineError };

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 256 && !value.includes("\0");
}

export function prepareRequest({ writes, acquire, updatedBy, requireVersion, idempotency }: DataWriteRequest): PreparedRequest {
  if (updatedBy !== undefined && !validIdentifier(updatedBy)) {
    throw new DocumentEngineError("invalid_argument", "Invalid data writer identity.");
  }
  if (acquire && !updatedBy) throw new DocumentEngineError("invalid_argument", "A lease requires a holder.");
  const prepared: PreparedOperation = acquire ? { acquire: prepareDocumentAcquire(acquire) } : { writes: prepareDocumentBatch(writes) };
  if (prepared.writes?.length === 0) {
    throw new DocumentEngineError("invalid_argument", "A data write requires at least one operation.");
  }
  if (!idempotency) return { ...prepared, updatedBy, requireVersion };
  const { callerId, key } = idempotency;
  if (!validIdentifier(callerId) || !validIdentifier(key)) {
    throw new DocumentEngineError("invalid_argument", "Invalid data idempotency key or caller.");
  }
  const operations = prepared.acquire
    ? [[prepared.acquire.action, prepared.acquire.key.path, prepared.acquire.ifVersion, prepared.acquire.ttlMs,
      prepared.acquire.json === undefined ? null : JSON.parse(prepared.acquire.json)]]
    : prepared.writes.map(write => [
      write.action, write.key.path, write.ifVersion,
      "json" in write ? JSON.parse(write.json) : "replacement" in write ? write.replacement : null,
    ]);
  const canonical = JSON.stringify([updatedBy, operations], (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, (value as Record<string, unknown>)[key]]))
      : value);
  const fingerprint = createHash("sha256").update(canonical).digest("hex");
  return { ...prepared, updatedBy, requireVersion, receipt: { callerId, key, fingerprint } };
}

function recordDeletions(db: DatabaseSync, request: PreparedRequest, result: DataWriteResult, now: number, withdrawn: DocumentWriteResult[]) {
  const deletes = withdrawn.length || request.writes?.some(write => write.action === "delete");
  if (deletes) db.exec(`CREATE TABLE IF NOT EXISTS data_deletions (
    path TEXT PRIMARY KEY, version INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) WITHOUT ROWID`);
  else if (!result.writes.length || !db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'data_deletions'").get()) return;
  const forget = db.prepare("DELETE FROM data_deletions WHERE path = ?");
  const record = deletes ? db.prepare(`INSERT INTO data_deletions (path, version, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET version=excluded.version, updated_at=excluded.updated_at`) : undefined;
  for (const [index, { path, version }] of result.writes.entries()) {
    if (record && request.writes?.[index].action === "delete") record.run(path, version, now);
    else forget.run(path);
  }
  for (const { path, version } of withdrawn) record?.run(path, version, now);
}

type WriteStats = { docCount: number; updatedBy: string | null; byteSize: number };

export function applyRequests(
  db: DatabaseSync, requests: readonly PreparedRequest[], current: SiteDataPointer | null,
  siteId: string, generation: number, objectKey: string,
): { outcomes: Outcome[]; stats: WriteStats | null } {
  let engine: DocumentEngine;
  try {
    engine = new DocumentEngine(db, { maxDocuments: dataLimits.maxDocs, maxBytes: dataLimits.maxBytes });
  } catch (error) {
    if (error instanceof DocumentEngineError && error.code === "quota_exceeded") {
      return { outcomes: requests.map(() => ({ error })), stats: null };
    }
    throw error;
  }
  const now = Date.now();
  const history = current ? readSnapshotMetadata(db).history : [];
  const metadata = nextSnapshotMetadata({ siteId, generation, objectKey }, current, history, now);
  const outcomes: Outcome[] = [];
  let mutated = false;
  let updatedBy: string | null = null;

  db.exec("BEGIN IMMEDIATE");
  for (const request of requests) {
    db.exec("SAVEPOINT data_request");
    try {
      const { receipt } = request;
      const saved = receipt && (current || mutated) && db.prepare(
        "SELECT fingerprint, outcome FROM write_receipts WHERE caller = ? AND key = ? AND expires_at > ?",
      ).get(receipt.callerId, receipt.key, now);
      if (saved) {
        if (saved.fingerprint !== receipt.fingerprint) {
          throw new DocumentEngineError("invalid_argument", "Idempotency key already used for a different write.");
        }
        const result = JSON.parse(saved.outcome as string) as DataWriteResult;
        db.exec("RELEASE data_request");
        outcomes.push({ result });
        continue;
      }

      const before = snapshotFileSize(db);
      if (!mutated) {
        db.exec(`CREATE TABLE IF NOT EXISTS write_receipts (
          caller TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
          expires_at INTEGER NOT NULL, outcome TEXT NOT NULL,
          PRIMARY KEY (caller, key)
        ) WITHOUT ROWID`);
        db.prepare("DELETE FROM write_receipts WHERE expires_at <= ?").run(now);
        db.prepare(`INSERT INTO meta (key, value) VALUES ('snapshot', ?)
          ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(metadata));
      }
      const links = personalLinks(db);
      const change = request.personal;
      if (!change && links) {
        for (const write of request.writes ?? [request.acquire]) {
          if (links.protected(write.key.path)) rejectPersonalWrite();
        }
      }
      if (change?.action === "share") {
        if (engine.get(change.path) || links?.target(change.source)) {
          throw new DocumentEngineError("conflict", "Withdraw the existing summary before sharing again.");
        }
        recordPersonalShare(db, change.source, change.path);
      }
      const guarded = links || change?.action === "share";
      if (guarded) db.exec("INSERT INTO meta (key, value) VALUES ('personal_writer', '1')");
      let result: DataWriteResult;
      if (request.acquire) {
        const grant = engine.applyPreparedAcquire(request.acquire, request);
        if (!grant && !receipt) {
          db.exec("ROLLBACK TO data_request; RELEASE data_request");
          outcomes.push({ result: { generation: mutated ? generation : current!.generation, acquired: false, writes: [] } });
          continue;
        }
        result = { generation, acquired: grant !== null, writes: grant ? [grant] : [] };
      } else {
        result = { generation, writes: engine.applyPreparedBatch(request.writes, request) };
      }
      if (change?.action === "withdraw") db.prepare("UPDATE personal_shares SET source=NULL WHERE target=?").run(change.path);
      // Revoke a prior approval in the very same transaction as any change to its source.
      const withdrawn: DocumentWriteResult[] = [];
      if (links) for (const { path } of result.writes) {
        const target = links.target(path);
        if (target) withdrawn.push(withdrawPersonalShare(db, engine, target, request.updatedBy));
      }
      if (guarded) db.exec("DELETE FROM meta WHERE key='personal_writer'");
      recordDeletions(db, request, result, now, withdrawn);
      if (receipt) {
        db.prepare(`INSERT INTO write_receipts (caller, key, fingerprint, expires_at, outcome)
          VALUES (?, ?, ?, ?, ?)`).run(
          receipt.callerId, receipt.key, receipt.fingerprint, now + DATA_RECEIPT_WINDOW_MS, JSON.stringify(result),
        );
      }
      const after = snapshotFileSize(db);
      if (after > dataLimits.maxBytes && after > before) {
        throw new DocumentEngineError("quota_exceeded", "Artifact SQLite file size limit exceeded.");
      }
      db.exec("RELEASE data_request");
      mutated = true;
      updatedBy = request.updatedBy ?? null;
      outcomes.push({ result });
    } catch (error) {
      if (!(error instanceof DocumentEngineError)) throw error;
      db.exec("ROLLBACK TO data_request; RELEASE data_request");
      outcomes.push({ error });
    }
  }
  const stats = mutated ? { docCount: snapshotDocCount(db), byteSize: snapshotFileSize(db), updatedBy } : null;
  db.exec("COMMIT");
  return { outcomes, stats };
}
