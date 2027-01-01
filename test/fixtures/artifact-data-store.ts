import { rbacQuery } from "@/lib/db";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, vi } from "vitest";
import { ArtifactDataStore, type DataStoreOptions } from "@/lib/data/store";
import { getGenerations } from "@/lib/storage";
import { readSiteDataPointer } from "@/lib/site-data-pointer";

export function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export function dataStoreFixture(options: Pick<DataStoreOptions, "pointer" | "onCommit" | "cursorKey"> = {}) {
  const objects = getGenerations();
  const storage = {
    readDataGeneration: vi.fn(objects.readDataGeneration.bind(objects)),
    writeDataGeneration: vi.fn(objects.writeDataGeneration.bind(objects)),
    removeDataGeneration: vi.fn(objects.removeDataGeneration.bind(objects)),
  };
  const onCommit = vi.fn(options.onCommit);
  const store = new ArtifactDataStore({ cursorKey: Buffer.alloc(32, 12), ...options, storage, onCommit });

  async function inspect(siteId: string, checkCopy?: (db: DatabaseSync) => void) {
    const pointer = await readSiteDataPointer(options.pointer?.rbacQuery ?? rbacQuery, siteId);
    expect(pointer).not.toBeNull();
    const bytes = (await objects.readDataGeneration(siteId, pointer!.objectKey))!;
    const dir = mkdtempSync(path.join(tmpdir(), "artifact-data-test-"));
    const file = path.join(dir, "snapshot.sqlite");
    try {
      writeFileSync(file, bytes);
      const db = new DatabaseSync(file, { readOnly: !checkCopy });
      try {
        checkCopy?.(db);
        const meta = db.prepare("SELECT value FROM meta WHERE key = ?").get("snapshot");
        return {
          bytes,
          metadata: JSON.parse(meta!.value as string),
          journalMode: db.prepare("PRAGMA journal_mode").get()?.journal_mode,
          docs: db.prepare("SELECT collection, id, body FROM docs ORDER BY collection, id").all(),
          deletions: db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'data_deletions'").get()
            ? db.prepare("SELECT path, version, updated_at FROM data_deletions ORDER BY path").all() : [],
          receipts: db.prepare("SELECT * FROM write_receipts ORDER BY caller, key").all(),
        };
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  }

  return { objects, storage, onCommit, store, inspect };
}
