import type { DatabaseSync } from "node:sqlite";
import { DocumentEngineError, type DocumentEngine } from "./engine";

/** Live in the same SQLite snapshot as the documents. A withdrawn target stays reserved even after a rollback. */
export function personalLinks(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='personal_shares'").get()) return;
  const target = db.prepare("SELECT target FROM personal_shares WHERE source=?");
  const source = db.prepare("SELECT source FROM personal_shares WHERE target=?");
  return {
    target: (path: string) => target.get(path)?.target as string | undefined,
    protected: (path: string) => Boolean(source.get(path)),
  };
}

export function recordPersonalShare(db: DatabaseSync, source: string, target: string) {
  db.exec("CREATE TABLE IF NOT EXISTS personal_shares (target TEXT PRIMARY KEY, source TEXT UNIQUE) WITHOUT ROWID");
  // A previous server version can still open this snapshot. Do not let its
  // writer or bulk restore alter a source or revive a reserved score. Only
  // the current writer sets the marker inside its transaction and savepoint.
  for (const event of ["INSERT", "UPDATE", "DELETE"]) {
    const row = event === "INSERT" ? "NEW" : "OLD";
    db.exec(`CREATE TRIGGER IF NOT EXISTS personal_guard_${event} BEFORE ${event} ON docs
      WHEN NOT EXISTS (SELECT 1 FROM meta WHERE key='personal_writer')
        AND EXISTS (SELECT 1 FROM personal_shares
          WHERE target=${row}.collection || '/' || ${row}.id OR source=${row}.collection || '/' || ${row}.id)
      BEGIN SELECT RAISE(ABORT, 'Personal data requires a compatible server'); END;`);
  }
  db.prepare("INSERT INTO personal_shares(target, source) VALUES (?, ?) ON CONFLICT(target) DO UPDATE SET source=excluded.source")
    .run(target, source);
}

export function withdrawPersonalShare(db: DatabaseSync, engine: DocumentEngine, path: string, updatedBy?: string) {
  const result = engine.delete(path, { updatedBy });
  db.prepare("UPDATE personal_shares SET source=NULL WHERE target=?").run(path);
  return result;
}

export function rejectPersonalWrite() {
  throw new DocumentEngineError("invalid_argument", "Shared summaries require personal approval.");
}
