import test from "node:test";
import { disposableDatabase, exec, root } from "./fixture.mts";

const bun = process.env.RESLOPE_TEST_BUN;

test("Bun SQL preserves metadata types, conflicts and rollback", { skip: !bun }, async t => {
  const db = await disposableDatabase();
  t.after(() => db.close());
  const url = new URL(db.url);
  url.searchParams.set("uselibpqcompat", "true");
  await exec(bun!, ["-e", `
    import assert from "node:assert/strict";
    import { closeDb, rbacTransaction } from "./src/lib/db";
    import { getDeviceGrant, insertDeviceGrant } from "./src/lib/db-accounts";
    import { compareUploadSessionFiles, insertUploadSession } from "./src/lib/db-uploads";
    try {
      const now = Date.now();
      const grant = { deviceCode: "first", userCode: "shared", createdAt: now, expiresAt: now + 60000 };
      await insertDeviceGrant(grant);
      await assert.rejects(insertDeviceGrant({ ...grant, deviceCode: "second" }), { name: "UserCodeConflictError" });
      await assert.rejects(rbacTransaction(async query => {
        const rows = await query("DELETE FROM device_grants RETURNING created_at");
        assert.equal(rows[0].created_at, now);
        throw new Error("cancel transaction");
      }), /cancel transaction/);
      assert.ok(await getDeviceGrant(grant.deviceCode));

      const files = [{ relpath: "index.html", bytes: 42 }];
      await insertUploadSession({ versionId: "v", siteId: "s", ownerKey: "owner", files, createdAt: now });
      assert.equal(await compareUploadSessionFiles("v", files, []), true);
      assert.equal(await compareUploadSessionFiles("v", files, []), false);
    } finally {
      await closeDb();
    }
  `], { cwd: root, env: { ...process.env, RESLOPE_DATABASE_URL: url.href } });
});

test("overlapping Bun API stores stay within the pooled connection budget", { skip: !bun }, async t => {
  const db = await disposableDatabase();
  t.after(() => db.close());
  await exec(bun!, ["-e", `
    import assert from "node:assert/strict";
    import { PostgresStore } from "./src/lib/db-postgres";
    const stores = [new PostgresStore(), new PostgresStore()];
    try {
      for (const store of stores) await store.init();
      const ids = await Promise.all(stores.flatMap(store =>
        Array.from({ length: 14 }, (_, i) => {
          const read = async q => (await q("SELECT pg_backend_pid() AS pid, pg_sleep(0.06)"))[0].pid;
          return i < 10 ? read(store.rbacQuery) : store.siteDataTransaction(String(i), read);
        })
      ));
      assert.ok(new Set(ids).size <= 16, "pooled connections: " + new Set(ids).size);
    } finally {
      await Promise.all(stores.map(store => store.close()));
    }
  `], { cwd: root, env: { ...process.env, RESLOPE_DATABASE_URL: db.url, RESLOPE_DB_POOL_SIZE: "" } });
});
