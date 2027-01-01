import { QuotaExceededError } from "@/lib/errors";
import { WorkspaceSnapshotError } from "@/lib/workspace-snapshot";
import { createHash, createHmac } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataLimits } from "@/lib/config";
import { type Database, lockAndAdvanceSiteDataPointer, rbacQuery } from "@/lib/db";
import { previewSecret } from "@/lib/preview-secret";
import type { RbacQuery } from "@/lib/rbac-store";
import { type SiteDataSnapshot, readSiteDataPointer, type SiteDataPointer } from "@/lib/site-data-pointer";
import { notifySiteData, type SiteDataEvent } from "@/lib/site-events";
import { getGenerations, newDataGenerationKey, type Generations } from "@/lib/storage";
import {
  DocumentEngine, DocumentEngineError, prepareDocumentBatch, type DescribeOptions, type DocumentList, type DocumentQuery,
  type DocumentReadContext, type DocumentWrite,
  type DataDocument,
} from "./engine";
import { exportDataSqlite } from "./export";
import { scheduleDataRetention } from "./retention";
import { personalLinks } from "./personal-snapshot";
import { restoreSnapshot } from "./restore-snapshot";
import { openImmutableSnapshot, readSnapshotMetadata, retainedSnapshots, sha256, SnapshotCache } from "./snapshot";
import { applyRequests, prepareRequest, type DataWriteRequest, type DataWriteResult, type PreparedRequest } from "./write-snapshot";

export { DATA_RECEIPT_WINDOW_MS, type DataWriteRequest, type DataWriteResult } from "./write-snapshot";

export class ArtifactDataUnavailableError extends Error {
  readonly code = "unavailable";

  constructor(cause?: unknown) {
    super("Artifact data is unavailable.", { cause });
    this.name = "ArtifactDataUnavailableError";
  }
}

export type DataStoreOptions = {
  pointer?: Pick<Database, "rbacQuery" | "lockAndAdvanceSiteDataPointer">;
  storage?: Pick<Generations, "readDataGeneration" | "writeDataGeneration" | "removeDataGeneration">;
  cursorKey?: Uint8Array;
  onCommit?: (event: SiteDataEvent) => void | Promise<void>;
};

type PendingWrite = {
  request: PreparedRequest;
  ifGeneration?: number;
  authorizeCommit?: DataWriteRequest["authorizeCommit"];
  resolve: (result: DataWriteResult) => void;
  reject: (error: unknown) => void;
};

type RestoreRequest = {
  generation: number;
  ifGeneration: number;
  updatedBy: string;
  canWrite: (path: string) => boolean;
  authorizeCommit?: (q: RbacQuery, paths: readonly string[], generation: number) => Promise<void>;
};

type SnapshotStats = Omit<SiteDataSnapshot, "objectKey" | "sha256">;

export class ArtifactDataStore {
  readonly #pointer;
  readonly #storage;
  readonly #cursorKey;
  readonly #onCommit;
  readonly #cardTimes = new Map<string, number | null>();
  readonly #cache = new SnapshotCache();
  readonly #pending = new Map<string, PendingWrite[]>();

  constructor(options: DataStoreOptions = {}) {
    this.#pointer = options.pointer ?? { rbacQuery, lockAndAdvanceSiteDataPointer };
    this.#storage = options.storage ?? getGenerations();
    this.#cursorKey = options.cursorKey;
    this.#onCommit = options.onCommit ?? notifySiteData;
  }

  clearCache(): void {
    this.#cardTimes.clear();
    this.#cache.clear();
  }

  get(siteId: string, documentPath: string) {
    return this.#read(siteId, engine => engine.get(documentPath));
  }

  list(siteId: string, collection: string, options?: DocumentList, context?: DocumentReadContext) {
    return this.#read(siteId, engine => engine.list(collection, options, context), true);
  }

  query(siteId: string, collection: string, options?: DocumentQuery, context?: DocumentReadContext) {
    return this.#read(siteId, engine => engine.query(collection, options, context), true);
  }

  describe(siteId: string, options?: DescribeOptions) {
    return this.#read(siteId, (engine, pointer) => {
      const description = engine.describe(options);
      if (!pointer) description.limits.max_bytes = dataLimits.maxBytes;
      if (description.total_bytes !== undefined) description.total_bytes = pointer?.byteSize ?? 0;
      return { ...description, generation: pointer?.generation ?? 0 };
    });
  }

  async cardTime(siteId: string, policy: string, canRead: (path: string) => boolean, publishedAt: number) {
    const pointer = await readSiteDataPointer(this.#pointer.rbacQuery, siteId);
    if (!pointer || pointer.updatedAt < publishedAt) return null;
    const key = createHash("sha256").update(JSON.stringify([siteId, pointer.generation, pointer.sha256, policy])).digest("hex");
    const cached = this.#cardTimes.get(key);
    if (cached !== undefined) return cached;
    return this.#read(siteId, (engine, current) => {
      let time: number | null = null;
      for (const row of engine.activity(canRead)) time = Math.max(time ?? 0, row[2]);
      if (current === pointer) {
        if (this.#cardTimes.size >= 512) this.#cardTimes.delete(this.#cardTimes.keys().next().value!);
        this.#cardTimes.set(key, time);
      }
      return time;
    }, false, pointer);
  }

  activity(siteId: string, canRead: (path: string) => boolean) {
    return this.#read(siteId, (engine, pointer) => {
      const digest = createHash("sha256");
      let updatedAt: number | null = null;
      if (pointer) for (const row of engine.activity(canRead)) {
        digest.update(JSON.stringify(row));
        updatedAt = Math.max(updatedAt ?? 0, row[2]);
      }
      return { updatedAt, digest: digest.digest("hex") };
    });
  }

  personalData(siteId: string, viewerId: string) {
    const prefix = `data/users/${viewerId}/`;
    return this.#read(siteId, (engine, pointer, db) => {
      const links = personalLinks(db);
      const sources = Array.from(engine.documents(path => path.startsWith(prefix)), document => {
        const target = links?.target(document.path);
        return { document, shared: target ? engine.get(target) : null };
      });
      return { sources, generation: pointer?.generation ?? 0 };
    });
  }

  exportCollection(siteId: string, collection: string, canRead: (path: string) => boolean) {
    return this.#read(siteId, (engine, pointer) => ({
      collection, generation: pointer?.generation ?? 0, documents: [...engine.documents(canRead, collection)],
    }));
  }

  /** `more` are documents that live elsewhere, such as the records of a site. */
  exportSqlite(siteId: string, canRead: (path: string) => boolean, more: readonly DataDocument[] = []) {
    return this.#read(siteId, engine => exportDataSqlite([...engine.documents(canRead), ...more]));
  }

  describeCopy(siteId: string, canRead: (path: string) => boolean) {
    return this.#read(siteId, (engine, pointer, db) => {
      const links = personalLinks(db);
      return {
        sourceKey: pointer?.objectKey ?? null,
        collections: engine.describe({ canRead: path => canRead(path) && !links?.protected(path) }).collections,
      };
    });
  }

  async stageCopy(sourceId: string, siteId: string, canRead: (path: string) => boolean) {
    const { sourceKey, writes } = await this.#read(sourceId, (engine, pointer, db) => {
      const links = personalLinks(db);
      return {
        sourceKey: pointer?.objectKey ?? null,
        writes: Array.from(engine.documents(path => canRead(path) && !links?.protected(path)), ({ path, data }) =>
          prepareDocumentBatch([{ action: "set", path, data }])[0]),
      };
    });
    if (!writes.length) return { sourceKey, snapshot: null };

    const workDir = mkdtempSync(path.join(tmpdir(), "artifact-data-fork-"));
    const objectKey = newDataGenerationKey(siteId, 1);
    try {
      const file = path.join(workDir, "fork.sqlite");
      const db = new DatabaseSync(file);
      let snapshot: SiteDataSnapshot;
      try {
        const { outcomes, stats } = applyRequests(db, [{ writes }], null, siteId, 1, objectKey);
        if ("error" in outcomes[0]) throw outcomes[0].error;
        if (!stats) throw new Error("Missing fork snapshot");
        db.close();
        const bytes = readFileSync(file);
        if (bytes.length !== stats.byteSize) throw new Error("Unexpected finalized SQLite file size");
        snapshot = { ...stats, objectKey, sha256: sha256(bytes) };
        try {
          await this.#storage.writeDataGeneration(siteId, objectKey, bytes);
        } catch (error) {
          await this.removeStagedCopy(siteId, snapshot).catch(() => {});
          throw error;
        }
      } finally {
        if (db.isOpen) db.close();
      }
      return { sourceKey, snapshot };
    } catch (error) {
      if (error instanceof DocumentEngineError) throw error;
      throw new ArtifactDataUnavailableError(error);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  removeStagedCopy(siteId: string, snapshot: SiteDataSnapshot) {
    return this.#storage.removeDataGeneration(siteId, snapshot.objectKey);
  }

  snapshots(siteId: string) {
    return this.#read(siteId, (_engine, pointer, db) => ({
      generation: pointer?.generation ?? 0,
      snapshots: pointer ? retainedSnapshots(pointer, readSnapshotMetadata(db).history)
        .map(({ generation, updatedAt }) => ({ generation, updated_at: updatedAt })) : [],
    }));
  }

  async restore(siteId: string, input: RestoreRequest) {
    const paths: string[] = [];
    let uploadedKey: string | undefined;
    let authorizationFailed = false;
    try {
      const pointer = await this.#pointer.lockAndAdvanceSiteDataPointer(siteId, async (current, generation) => {
        if ((current?.generation ?? 0) !== input.ifGeneration) {
          throw new DocumentEngineError("conflict", "Artifact data changed. Refresh snapshots before restoring.");
        }
        if (!current || input.generation >= current.generation) {
          throw new DocumentEngineError("invalid_argument", "Choose a retained earlier data generation.");
        }
        const snapshot = await this.#stage(siteId, current, generation, async (db, objectKey) => {
          const { history } = readSnapshotMetadata(db);
          const source = retainedSnapshots(current, history).find(entry => entry.generation === input.generation);
          if (!source) throw new DocumentEngineError("invalid_argument", "Choose a retained earlier data generation.");
          const sourceCache = new SnapshotCache();
          try {
            return await sourceCache.withFile(this.#storage, siteId, source, file =>
              restoreSnapshot(db, file, current, source, history, generation, objectKey, input.updatedBy, path => {
                if (!input.canWrite(path)) throw new DocumentEngineError("invalid_argument", "Data restore is not allowed by the write rules.");
                paths.push(path);
              }));
          } finally {
            sourceCache.clear();
          }
        });
        uploadedKey = snapshot?.objectKey;
        return snapshot;
      }, async q => {
        try {
          await input.authorizeCommit?.(q, paths, input.ifGeneration + 1);
        } catch (error) {
          authorizationFailed = true;
          throw error;
        }
      });
      if (!pointer) {
        if (uploadedKey) await this.#storage.removeDataGeneration(siteId, uploadedKey).catch(() => {});
        throw new ArtifactDataUnavailableError();
      }
      this.#committed(pointer);
      return { generation: pointer.generation, restored_from: input.generation, updated_at: pointer.updatedAt };
    } catch (error) {
      if ((authorizationFailed || error instanceof QuotaExceededError) && uploadedKey) {
        await this.#storage.removeDataGeneration(siteId, uploadedKey).catch(() => {});
      }
      if (error instanceof QuotaExceededError) {
        throw new DocumentEngineError("quota_exceeded", "The artifact owner's storage quota is exceeded.");
      }
      if (error instanceof WorkspaceSnapshotError) throw new DocumentEngineError("conflict", error.message);
      if (authorizationFailed || error instanceof DocumentEngineError || error instanceof ArtifactDataUnavailableError) throw error;
      throw new ArtifactDataUnavailableError(error);
    }
  }

  async #read<T>(siteId: string, read: (engine: DocumentEngine, pointer: SiteDataPointer | null, db: DatabaseSync) => T, paginated = false, knownPointer?: SiteDataPointer): Promise<T> {
    try {
      const pointer = knownPointer ?? await readSiteDataPointer(this.#pointer.rbacQuery, siteId);
      const key = pointer && paginated ? this.#cursorKey ?? createHmac("sha256", (await previewSecret()).secret)
        .update("artifact-data-query-cursor-v1").digest() : undefined;
      const limits = { maxDocuments: dataLimits.maxDocs, maxBytes: dataLimits.maxBytes };
      const run = (db: DatabaseSync, current: SiteDataPointer | null): T => {
        const readOnly = current !== null;
        try {
          const engine = new DocumentEngine(db, {
            ...limits, maxBytes: readOnly ? limits.maxBytes : Number.MAX_SAFE_INTEGER,
            readOnly, cursor: key && { key, scope: siteId },
          });
          return read(engine, current, db);
        } finally {
          if (db.isOpen) db.close();
        }
      };
      if (!pointer) return run(new DatabaseSync(":memory:"), null);
      let opened = false;
      const readSnapshot = (current: SiteDataPointer) => this.#cache.withFile(this.#storage, siteId, current, file => {
        const db = openImmutableSnapshot(file);
        opened = true;
        return run(db, current);
      });
      try {
        return await readSnapshot(pointer);
      } catch (error) {
        if (opened) throw error;
        const latest = await readSiteDataPointer(this.#pointer.rbacQuery, siteId);
        if (!latest || latest.generation <= pointer.generation) throw error;
        return await readSnapshot(latest);
      }
    } catch (error) {
      if (error instanceof DocumentEngineError) throw error;
      throw new ArtifactDataUnavailableError(error);
    }
  }

  async preflightWrites(siteId: string, batches: readonly (readonly DocumentWrite[])[], updatedBy: string) {
    const current = await readSiteDataPointer(this.#pointer.rbacQuery, siteId);
    const generation = current?.generation ?? 0;
    const byteSize = await this.#withWorkingDatabase(siteId, current, (db) => {
      let simulated = current;
      for (const writes of batches) {
        const nextGeneration = (simulated?.generation ?? 0) + 1;
        const objectKey = newDataGenerationKey(siteId, nextGeneration);
        const { outcomes, stats } = applyRequests(
          db, [prepareRequest({ writes, updatedBy })], simulated, siteId, nextGeneration, objectKey,
        );
        if ("error" in outcomes[0]) throw outcomes[0].error;
        if (!stats) throw new Error("Missing simulated data snapshot");
        simulated = {
          ...stats, siteId, generation: nextGeneration, objectKey, updatedAt: Date.now(),
          sha256: "0".repeat(64),
        };
      }
      return simulated?.byteSize ?? 0;
    });
    return { generation, bytesAdded: byteSize - (current?.byteSize ?? 0) };
  }

  async write(siteId: string, input: DataWriteRequest): Promise<DataWriteResult> {
    return this.#enqueue(siteId, prepareRequest(input), input);
  }

  async changePersonal(siteId: string, input: {
    updatedBy: string; ifGeneration: number; authorizeCommit: () => Promise<void>;
    change: { action: "share"; source: string; path: string; data: unknown } | { action: "withdraw"; path: string }
      | { action: "delete"; paths: string[] };
  }) {
    const { change, updatedBy } = input;
    // The server selects these paths from one generation. A whole journal can exceed the public batch limit.
    const writes = change.action === "delete"
      ? change.paths.map(path => prepareDocumentBatch([{ action: "delete", path }])[0])
      : prepareDocumentBatch([change.action === "withdraw" ? { action: "delete", path: change.path }
        : { action: "set", path: change.path, data: change.data }]);
    return this.#enqueue(siteId, { writes, updatedBy, personal: change }, input);
  }

  #enqueue(siteId: string, request: PreparedRequest, input: Pick<DataWriteRequest, "authorizeCommit" | "ifGeneration">): Promise<DataWriteResult> {
    return new Promise((resolve, reject) => {
      const entry = {
        request, resolve, reject, ifGeneration: input.ifGeneration, authorizeCommit: input.authorizeCommit,
      };
      const queue = this.#pending.get(siteId);
      if (queue) {
        queue.push(entry);
        return;
      }
      const pending = [entry];
      this.#pending.set(siteId, pending);
      setImmediate(() => void this.#drain(siteId, pending));
    });
  }

  async #drain(siteId: string, queue: PendingWrite[]): Promise<void> {
    while (queue.length) {
      const guarded = queue.findIndex(write => write.ifGeneration !== undefined);
      const count = guarded === 0 ? 1 : guarded < 0 ? queue.length : guarded;
      await this.#commit(siteId, queue.splice(0, count));
    }
    this.#pending.delete(siteId);
  }

  async #withWorkingDatabase<T>(
    siteId: string, current: SiteDataPointer | null, work: (db: DatabaseSync, file: string) => T | Promise<T>,
  ): Promise<T> {
    const workDir = mkdtempSync(path.join(tmpdir(), "artifact-data-write-"));
    try {
      const file = path.join(workDir, "working.sqlite");
      if (current) {
        await this.#cache.withFile(this.#storage, siteId, current, source => copyFileSync(source, file));
        chmodSync(file, 0o600);
      }
      const db = new DatabaseSync(file);
      try {
        db.exec("PRAGMA journal_mode = DELETE; PRAGMA trusted_schema = OFF");
        return await work(db, file);
      } finally {
        if (db.isOpen) db.close();
      }
    } finally {
      rmSync(workDir, { force: true, recursive: true });
    }
  }

  async #stage(
    siteId: string, current: SiteDataPointer | null, generation: number,
    prepare: (db: DatabaseSync, objectKey: string) => SnapshotStats | null | Promise<SnapshotStats | null>,
  ): Promise<SiteDataSnapshot | null> {
    return this.#withWorkingDatabase(siteId, current, async (db, file) => {
      const objectKey = newDataGenerationKey(siteId, generation);
      const stats = await prepare(db, objectKey);
      if (db.isOpen) db.close();
      if (!stats) return null;
      const bytes = readFileSync(file);
      if (bytes.length !== stats.byteSize) throw new Error("Unexpected finalized SQLite file size");
      const digest = sha256(bytes);
      await this.#storage.writeDataGeneration(siteId, objectKey, bytes);
      return { ...stats, objectKey, sha256: digest };
    });
  }

  async #commit(siteId: string, group: PendingWrite[]): Promise<void> {
    let processed: ReturnType<typeof applyRequests> | undefined;
    let uploadedKey: string | undefined;
    let hadCurrent = false;
    const refused = new Map<PendingWrite, unknown>();
    let stagedGeneration: number | undefined;
    const authorize = group.some(write => write.authorizeCommit) ? async () => {
      for (const [index, outcome] of processed!.outcomes.entries()) {
        if (!("result" in outcome) || outcome.result.generation !== stagedGeneration) continue;
        try {
          await group[index].authorizeCommit?.();
        } catch (error) {
          refused.set(group[index], error);
        }
      }
      if (refused.size) throw new ArtifactDataUnavailableError();
    } : undefined;
    try {
      const pointer = await this.#pointer.lockAndAdvanceSiteDataPointer(siteId, async (current, generation) => {
        hadCurrent = current !== null;
        const { ifGeneration } = group[0];
        if (ifGeneration !== undefined && (current?.generation ?? 0) !== ifGeneration) {
          processed = {
            outcomes: [{ error: new DocumentEngineError("conflict", "Artifact data changed after quota preflight.") }],
            stats: null,
          };
          return null;
        }
        const snapshot = await this.#stage(siteId, current, generation, (db, objectKey) => {
          processed = applyRequests(db, group.map(write => write.request), current, siteId, generation, objectKey);
          return processed.stats;
        });
        uploadedKey = snapshot?.objectKey;
        stagedGeneration = snapshot ? generation : undefined;
        return snapshot;
      }, authorize);

      if (!pointer && uploadedKey) {
        await this.#storage.removeDataGeneration(siteId, uploadedKey).catch(() => {});
      }
      if (!processed || (!pointer && (uploadedKey || hadCurrent))) {
        throw new ArtifactDataUnavailableError();
      }
      if (pointer && uploadedKey) this.#committed(pointer);
      processed.outcomes.forEach((outcome, index) => {
        const entry = group[index];
        if ("error" in outcome) entry.reject(outcome.error);
        else entry.resolve(outcome.result);
      });
    } catch (error) {
      if (error instanceof WorkspaceSnapshotError) {
        for (const entry of group) entry.reject(new DocumentEngineError("conflict", error.message));
        return;
      }
      if ((refused.size || error instanceof QuotaExceededError) && uploadedKey) {
        await this.#storage.removeDataGeneration(siteId, uploadedKey).catch(() => {});
      }
      if (refused.size) {
        for (const [entry, reason] of refused) entry.reject(new ArtifactDataUnavailableError(reason));
        // Nothing was saved. The others may still write.
        const others = group.filter(entry => !refused.has(entry));
        if (others.length) await this.#commit(siteId, others);
        return;
      }
      if (error instanceof QuotaExceededError && processed) {
        const quota = new DocumentEngineError("quota_exceeded", "The artifact owner's storage quota is exceeded.");
        processed.outcomes.forEach((outcome, index) => {
          if ("error" in outcome) group[index].reject(outcome.error);
          else if (outcome.result.generation === stagedGeneration) group[index].reject(quota);
          else group[index].resolve(outcome.result);
        });
        return;
      }
      const unavailable = error instanceof ArtifactDataUnavailableError ? error : new ArtifactDataUnavailableError(error);
      for (const entry of group) entry.reject(unavailable);
    }
  }

  #committed({ siteId, generation, updatedAt }: SiteDataPointer): void {
    scheduleDataRetention(siteId);
    try {
      void Promise.resolve(this.#onCommit({ siteId, generation, updatedAt })).catch(() => {});
    } catch {
      // Delivery is best effort after commit. The committed response remains valid.
    }
  }
}

let store: ArtifactDataStore | undefined;
export function getDataStore(): ArtifactDataStore {
  if (!store) {
    store = new ArtifactDataStore();
    process.once("exit", () => {
      try { store?.clearCache(); } catch { /* The cache is disposable. */ }
    });
  }
  return store;
}
