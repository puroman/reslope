import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseDocumentPath } from "@reslope/contracts/artifact-data";
import type { DataDocument } from "./engine";

export function exportDataSqlite(documents: Iterable<DataDocument>): Buffer<ArrayBuffer> {
  const directory = mkdtempSync(join(tmpdir(), "artifact-data-export-"));
  try {
    const file = join(directory, "data.sqlite");
    const db = new DatabaseSync(file);
    try {
      db.exec(`
        CREATE TABLE docs (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          body TEXT NOT NULL,
          version INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          updated_by TEXT,
          PRIMARY KEY (collection, id)
        ) WITHOUT ROWID;
        BEGIN;
      `);
      const insert = db.prepare("INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?, ?)");
      for (const document of documents) {
        const { collection, id } = parseDocumentPath(document.path);
        insert.run(collection, id, JSON.stringify(document.data), document.version,
          document.created_at, document.updated_at, document.updated_by);
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    return Buffer.from(readFileSync(file));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
