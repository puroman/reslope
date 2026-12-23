import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { dataLimits } from "@/lib/config";
import type { SiteDataPointer } from "@/lib/site-data-pointer";
import type { Generations } from "@/lib/storage";
import { dataGenerationFilename } from "@/lib/storage/rules/paths";

const DAY_MS = 24 * 60 * 60 * 1_000;
const SQLITE_HEADER = Buffer.from("SQLite format 3\0");

type SnapshotIdentity = Pick<SiteDataPointer, "siteId" | "generation" | "objectKey">;
type SnapshotMetadata = { identity: SnapshotIdentity; history: SiteDataPointer[] };

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function openImmutableSnapshot(file: string): DatabaseSync {
  const url = pathToFileURL(file);
  url.searchParams.set("immutable", "1");
  const db = new DatabaseSync(url, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema = OFF");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function readSnapshotMetadata(db: DatabaseSync): SnapshotMetadata {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'snapshot'").get();
  if (typeof row?.value !== "string") throw new Error("Missing SQLite snapshot metadata");
  return JSON.parse(row.value) as SnapshotMetadata;
}

export function selectRetainedSnapshots<T extends Pick<SiteDataPointer, "updatedAt">>(
  commits: readonly T[], now: number, keepGenerations: number,
): T[] {
  const days = new Set<number>();
  const day = Math.floor(now / DAY_MS);
  return commits.filter((entry, index) => {
    const entryDay = Math.floor(entry.updatedAt / DAY_MS);
    const daily = entryDay >= day - 29 && entryDay <= day && !days.has(entryDay);
    days.add(entryDay);
    return index < keepGenerations || daily;
  });
}

export function nextSnapshotMetadata(
  identity: SnapshotIdentity, current: SiteDataPointer | null, history: SiteDataPointer[], now: number,
): SnapshotMetadata {
  const commits = current ? [current, ...history] : [];
  return { identity, history: selectRetainedSnapshots(commits, now, dataLimits.keepGenerations - 1) };
}

export function retainedSnapshots(current: SiteDataPointer, history: SiteDataPointer[], now = Date.now()) {
  return selectRetainedSnapshots([current, ...history], now, dataLimits.keepGenerations);
}

export function snapshotHistory(file: string): SiteDataPointer[] {
  const db = openImmutableSnapshot(file);
  try {
    return readSnapshotMetadata(db).history;
  } finally {
    db.close();
  }
}

export function snapshotFileSize(db: DatabaseSync): number {
  return Number(db.prepare("PRAGMA page_count").get()?.page_count) *
    Number(db.prepare("PRAGMA page_size").get()?.page_size);
}

export function snapshotDocCount(db: DatabaseSync): number {
  return Number(db.prepare("SELECT count(*) AS count FROM docs").get()?.count);
}

function validatePointer(siteId: string, pointer: SiteDataPointer): void {
  if (siteId !== pointer.siteId || !Number.isSafeInteger(pointer.generation) || pointer.generation < 1 ||
      !dataGenerationFilename(siteId, pointer.objectKey).startsWith(pointer.generation + "-") ||
      !/^[a-f0-9]{64}$/.test(pointer.sha256) || !Number.isSafeInteger(pointer.byteSize) || pointer.byteSize <= 0 ||
      !Number.isSafeInteger(pointer.docCount) || pointer.docCount < 0 || !Number.isSafeInteger(pointer.updatedAt)) {
    throw new Error("Invalid SQLite snapshot pointer");
  }
}

function verifyFile(file: string, pointer: SiteDataPointer): void {
  const db = openImmutableSnapshot(file);
  try {
    const checks = db.prepare("PRAGMA quick_check(1)").all();
    const { identity, history } = readSnapshotMetadata(db);
    if (checks.length !== 1 || checks[0].quick_check !== "ok" ||
        identity.siteId !== pointer.siteId || identity.generation !== pointer.generation ||
        identity.objectKey !== pointer.objectKey || !Array.isArray(history) ||
        snapshotFileSize(db) !== pointer.byteSize || snapshotDocCount(db) !== pointer.docCount) {
      throw new Error("Invalid committed SQLite snapshot");
    }
    let upper = pointer.generation;
    for (const entry of history) {
      validatePointer(pointer.siteId, entry);
      if (entry.generation >= upper) throw new Error("Invalid SQLite generation history");
      upper = entry.generation;
    }
    db.prepare("SELECT collection, id, body, version, created_at, updated_at, updated_by, lease_holder, lease_until FROM docs LIMIT 0");
    db.prepare("SELECT caller, key, fingerprint, expires_at, outcome FROM write_receipts LIMIT 0");
  } finally {
    db.close();
  }
}

type CacheEntry = {
  dir: string;
  file: string;
  bytes: number;
  inode: number;
  changedAt: number;
};

export class SnapshotCache {
  readonly #entries = new Map<string, CacheEntry>();
  #bytes = 0;

  clear(): void {
    for (const key of this.#entries.keys()) this.#evict(key);
  }

  #evict(key: string): void {
    const entry = this.#entries.get(key)!;
    rmSync(entry.dir, { force: true, recursive: true });
    this.#entries.delete(key);
    this.#bytes -= entry.bytes;
  }

  #trim(incoming: number): void {
    for (const key of this.#entries.keys()) {
      if (this.#bytes + incoming <= dataLimits.cacheBytes) break;
      this.#evict(key);
    }
  }

  #reuse(key: string): string | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return;
    const stat = lstatSync(entry.file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size !== entry.bytes || stat.ino !== entry.inode ||
        stat.ctimeMs !== entry.changedAt) {
      this.#evict(key);
      return;
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.file;
  }

  async withFile<T>(storage: Pick<Generations, "readDataGeneration">, siteId: string, pointer: SiteDataPointer, consume: (file: string) => T): Promise<T> {
    validatePointer(siteId, pointer);
    const key = JSON.stringify([pointer.objectKey, pointer.sha256, pointer.byteSize, pointer.docCount]);
    this.#trim(0);
    const cached = this.#reuse(key);
    if (cached) return consume(cached);

    let bytes: Uint8Array | null = null;
    for (const ms of [0, 25, 100]) {
      if (ms) await delay(ms);
      bytes = await storage.readDataGeneration(siteId, pointer.objectKey);
      if (bytes) break;
    }
    if (!bytes || bytes.byteLength !== pointer.byteSize || sha256(bytes) !== pointer.sha256 ||
        !SQLITE_HEADER.equals(bytes.subarray(0, SQLITE_HEADER.length)) || bytes[18] !== 1 || bytes[19] !== 1) {
      throw new Error("Missing or invalid committed SQLite snapshot");
    }

    const reused = this.#reuse(key);
    if (reused) return consume(reused);

    const dir = mkdtempSync(path.join(tmpdir(), "artifact-data-cache-"));
    let retained = false;
    try {
      const temporary = path.join(dir, "downloading");
      const file = path.join(dir, "snapshot.sqlite");
      writeFileSync(temporary, bytes, { mode: 0o400, flag: "wx" });
      verifyFile(temporary, pointer);
      renameSync(temporary, file);
      if (pointer.byteSize <= dataLimits.cacheBytes) {
        this.#trim(pointer.byteSize);
        const stat = lstatSync(file);
        this.#entries.set(key, { dir, file, bytes: pointer.byteSize, inode: stat.ino, changedAt: stat.ctimeMs });
        this.#bytes += pointer.byteSize;
        retained = true;
      }
      return consume(file);
    } finally {
      if (!retained) rmSync(dir, { force: true, recursive: true });
    }
  }
}
