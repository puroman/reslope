import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { databaseRelay, disposableDatabase, startApi, until } from "./fixture.mts";

const digest = (secret: any) => createHash("sha256").update(secret).digest("hex");

test("the API outlives a database that vanishes under a running query", { timeout: 60_000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "artifact-api-database-"));
  let database!: Awaited<ReturnType<typeof disposableDatabase>>, relay!: Awaited<ReturnType<typeof databaseRelay>>, api!: Awaited<ReturnType<typeof startApi>>;
  t.after(async () => {
    try { await api?.stop(); }
    finally {
      await rm(dataDir, { recursive: true, force: true });
      await relay?.close();
      await database?.close();
    }
  });
  database = await disposableDatabase();
  relay = await databaseRelay(database.url);
  const { pool } = database;
  api = await startApi({
    NODE_ENV: "production", RESLOPE_STORAGE_DRIVER: "local", RESLOPE_RATE_LIMIT: "off", RESLOPE_API_PORT: "0",
    RESLOPE_PUBLIC_URL: "http://transport.test", RESLOPE_DATA_DIR: dataDir, RESLOPE_DATABASE_URL: relay.url,
  });

  const token = `ahp_${randomBytes(24).toString("base64url")}`, device = "fixture-device", now = Date.now();
  await pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, created_at, updated_at)
    VALUES ('usr_loss', 'init', 'transport-fixture', 'loss', $1, $1)`, [now]);
  await pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('init', 'usr_loss')");
  await pool.query("INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, 'usr_loss', 'Fixture', $2)", [digest(token), now]);
  await pool.query(`INSERT INTO device_grants (device_code, user_code, status, user_id, created_at, expires_at)
    VALUES ($1, 'LOSS', 'approved', 'usr_loss', $2, $3)`, [digest(device), now, now + 600_000]);

  const readAccount = () => fetch(`${api.base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  const redeemDevice = () => fetch(`${api.base}/api/v1/device/poll`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: device }),
  });
  for (const [label, request, table, mode] of [
    ["a single query", readAccount, "users", "ACCESS EXCLUSIVE"],
    ["a transaction", redeemDevice, "publish_tokens", "EXCLUSIVE"],
  ] as const) {
    await t.test(`during ${label}`, async () => {
      const blocker = await pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(`LOCK TABLE ${table} IN ${mode} MODE`);
        const response = request();
        response.catch(() => {});
        await until(async () => (await pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rowCount, "the query to block");
        relay.cut();
        assert.equal((await response).status, 500, api.log());
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
      assert.equal((await fetch(new URL("/readyz", api.base))).status, 200);
      assert.equal((await request()).status, 200);
    });
  }
});
