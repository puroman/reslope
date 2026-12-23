import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { SqliteStore } from "@/lib/db-sqlite";
import { schema as postgresSchema } from "@/lib/schema-postgres";
import { schema as sqliteSchema } from "@/lib/schema-sqlite";

it("still opens databases created by 0.1, which must carry these exact checksums", () => {
  const checksum = (schema: string) => createHash("sha256").update(schema).digest("hex");
  expect(checksum(postgresSchema)).toBe("d2fdb7004d7a292fbc92b2a97450bfe45fd0e4f47ca044350dfe3ff4f20362bc");
  expect(checksum(sqliteSchema)).toBe("81ea360fcb3f1201cc2fbdf45624b8ea21f385c16c51344735b281719d0cbbec");
});

it("creates independent databases and preserves identity across restarts", async () => {
  const root = mkdtempSync(join(tmpdir(), "reslope-schema-"));
  const open = async (dir: string, tamper = false) => {
    vi.stubEnv("RESLOPE_DATA_DIR", join(root, dir));
    const store = new SqliteStore();
    try {
      await store.init();
      const rows = await store.rbacQuery("SELECT secret FROM artifact_data_identity_secret");
      expect(rows).toHaveLength(1);
      if (tamper) await store.rbacQuery("UPDATE schema_migrations SET checksum='invalid'");
      return rows[0].secret;
    } finally { await store.close(); }
  };
  try {
    const first = await open("a");
    expect(await open("a")).toBe(first);
    expect(await open("b", true)).not.toBe(first);
    await expect(open("b")).rejects.toThrow("Unsupported database schema");
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
