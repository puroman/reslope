import type { DatabaseSync } from "node:sqlite";
import { dataLimits } from "@/lib/config";
import type { SiteDataPointer } from "@/lib/site-data-pointer";
import { personalLinks, rejectPersonalWrite } from "./personal-snapshot";
import { DocumentEngineError } from "./engine";
import { nextSnapshotMetadata, openImmutableSnapshot, snapshotFileSize } from "./snapshot";

export function restoreSnapshot(
  db: DatabaseSync, sourceFile: string, current: SiteDataPointer, source: SiteDataPointer,
  history: SiteDataPointer[], generation: number, objectKey: string,
  updatedBy: string, authorize: (path: string) => void,
) {
  const links = personalLinks(db);
  function check(path: string) {
    if (links?.protected(path)) rejectPersonalWrite();
    authorize(path);
  }
  const now = Date.now();
  const original = new Map(db.prepare("SELECT collection, id, lease_holder, lease_until FROM docs").all()
    .map(row => [row.collection + "/" + row.id, row]));
  for (const path of original.keys()) check(path);
  const snapshot = openImmutableSnapshot(sourceFile);
  try {
    let version = Math.max(...[db, snapshot].map(file =>
      Number(file.prepare("SELECT value FROM meta WHERE key = 'version_high_water'").get()?.value ?? 0)));
    db.exec(`BEGIN IMMEDIATE;
      DELETE FROM docs;
      CREATE TABLE IF NOT EXISTS data_deletions (
        path TEXT PRIMARY KEY, version INTEGER NOT NULL, updated_at INTEGER NOT NULL
      ) WITHOUT ROWID`);
    const insert = db.prepare(`INSERT INTO docs (collection, id, body, version, created_at, updated_at, updated_by, lease_holder, lease_until)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const forget = db.prepare("DELETE FROM data_deletions WHERE path = ?");
    for (const row of snapshot.prepare("SELECT collection, id, body, created_at FROM docs ORDER BY collection, id").iterate()) {
      const path = row.collection + "/" + row.id;
      const prior = original.get(path);
      if (!prior) check(path);
      original.delete(path);
      insert.run(row.collection, row.id, row.body, ++version, row.created_at, now, updatedBy,
        prior?.lease_holder ?? null, prior?.lease_until ?? null);
      forget.run(path);
    }
    const remove = db.prepare(`INSERT INTO data_deletions (path, version, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET version=excluded.version, updated_at=excluded.updated_at`);
    for (const path of original.keys()) remove.run(path, ++version, now);
    if (!Number.isSafeInteger(version)) throw new DocumentEngineError("quota_exceeded", "Document versions are exhausted.");
    if (source.docCount > dataLimits.maxDocs && source.docCount > current.docCount) {
      throw new DocumentEngineError("quota_exceeded", "Artifact document limit exceeded.");
    }
    const meta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value");
    meta.run("version_high_water", String(version));
    meta.run("snapshot", JSON.stringify(nextSnapshotMetadata({ siteId: current.siteId, generation, objectKey }, current, history, now)));
    const byteSize = snapshotFileSize(db);
    if (byteSize > dataLimits.maxBytes && byteSize > current.byteSize) {
      throw new DocumentEngineError("quota_exceeded", "Artifact SQLite file size limit exceeded.");
    }
    db.exec("COMMIT");
    return { docCount: source.docCount, byteSize, updatedBy };
  } finally {
    snapshot.close();
  }
}
