import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enterLocalMode } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { closeDbForTests } from "@/lib/db";
import { PostgresStore } from "@/lib/db-postgres";
import { SqliteStore } from "@/lib/db-sqlite";
import { MIGRATIONS, type Migration } from "@/lib/migrations";
import { UnsupportedSchemaError } from "@/lib/schema";
import { routes } from "../apps/api/src/http/listener";

const postgres = process.env.RESLOPE_DB_DRIVER === "postgres";
const Store = postgres ? PostgresStore : SqliteStore;
type Database = InstanceType<typeof Store>;

let cleanUp: () => Promise<void>;
let log: ReturnType<typeof vi.spyOn>;

// Each test gets its own database: a file for SQLite, a namespace for PostgreSQL.
beforeEach(async () => {
  log = vi.spyOn(console, "info").mockImplementation(() => {});
  if (!postgres) {
    const root = mkdtempSync(join(tmpdir(), "reslope-migrations-"));
    vi.stubEnv("RESLOPE_DATA_DIR", root);
    cleanUp = async () => rmSync(root, { recursive: true, force: true });
    return;
  }
  const original = process.env.RESLOPE_DATABASE_URL!, name = `migrations_${randomUUID().replaceAll("-", "")}`;
  const { default: pg } = await import("pg");
  const admin = new pg.Client({ connectionString: original });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${name}`);
  const url = new URL(original);
  url.searchParams.set("search_path", name);
  vi.stubEnv("RESLOPE_DATABASE_URL", url.href);
  cleanUp = async () => {
    await admin.query(`DROP SCHEMA ${name} CASCADE`);
    await admin.end();
  };
});
afterEach(async () => {
  enterLocalMode(false);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await cleanUp();
});

async function open<T>(migrations: readonly Migration[], work: (db: Database) => Promise<T>): Promise<T> {
  const db = new Store();
  try {
    await db.init(migrations);
    return await work(db);
  } finally { await db.close(); }
}
const start = (migrations: readonly Migration[] = MIGRATIONS) => open(migrations, async () => {});
const ids = (migrations: readonly Migration[] = MIGRATIONS) =>
  open(migrations, async db => (await db.rbacQuery("SELECT id FROM applied_migrations ORDER BY id")).map(row => row.id));
const released = MIGRATIONS.map(({ id }) => id);
const color: Migration = { id: "9001-color", sql: "ALTER TABLE sites ADD COLUMN color TEXT; UPDATE sites SET color='green';" };
const site = (id: string) => `INSERT INTO sites(id,slug,title,kind,created_at,updated_at) VALUES('${id}','${id}','Kept','single',1,1)`;

/** What 0.2.2 left behind: the baseline, and two tables and some grants it added on every start. */
async function databaseOf022() {
  await open([], async db => {
    await db.rbacQuery("DROP TABLE applied_migrations");
    await db.rbacQuery(site("old"));
    await db.rbacQuery(`CREATE TABLE site_viewer_access (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
      access TEXT NOT NULL CHECK (access IN ('edit','view')), updated_by TEXT, updated_at BIGINT NOT NULL)`);
    await db.rbacQuery("INSERT INTO site_viewer_access VALUES('old','view',NULL,1)");
    await db.rbacQuery("INSERT INTO role_permissions(role_id,permission_code) VALUES('editor','site.rename')");
  });
}

it("has migrations in order, each with its own number", () => {
  const numbers = released.map(id => /^(\d{4})-[a-z0-9-]+$/.exec(id)?.[1]);
  expect(numbers).not.toContain(undefined);
  expect(numbers).toEqual([...new Set(numbers)].sort());
  expect(Number(numbers[0])).toBe(2);
});

it("upgrades a new database quietly and once", async () => {
  expect(await ids()).toEqual(released);
  expect(await ids()).toEqual(released);
  expect(log).not.toHaveBeenCalled();
});

it("upgrades a database of 0.2.2, keeps what is in it and says what it did", async () => {
  await databaseOf022();
  await open([...MIGRATIONS, color], async db => {
    expect(await db.rbacQuery("SELECT s.title,s.color,a.access FROM sites s JOIN site_viewer_access a ON a.site_id=s.id"))
      .toEqual([{ title: "Kept", color: "green", access: "view" }]);
    const grants = await db.rbacQuery("SELECT permission_code FROM role_permissions WHERE role_id='editor' AND permission_code LIKE 'site.%.manage'");
    expect(grants).toHaveLength(4);
  });
  expect(log.mock.calls.flat()).toEqual([...released, color.id].map(id => `[database] applied migration ${id}`));
});

it("keeps a token of 0.3.3 working, without powers and without an end", async () => {
  await open(MIGRATIONS.filter(({ id }) => id < "0005"), async db => {
    await db.rbacQuery(account("ada", "oidc", null));
    await db.rbacQuery("INSERT INTO publish_tokens(id,user_id,name,created_at) VALUES($1,'usr_ada','Laptop',1)", [sha256hex("ahp_old")]);
    await db.rbacQuery("INSERT INTO device_grants(device_code,user_code,created_at,expires_at) VALUES('d','ABCD-EFGH',1,2)");
  });
  try {
    const answer = await routes("", new AbortController().signal).request("http://x/api/v1/auth/me", { headers: { authorization: "Bearer ahp_old" } });
    expect(await answer.json()).toMatchObject({ user: { id: "usr_ada" }, token: { name: "Laptop", scopes: [], expiresAt: null } });
  } finally { await closeDbForTests(); }
  await open(MIGRATIONS, async db => {
    expect(await db.rbacQuery("SELECT name,scopes,token_expires_at FROM device_grants")).toEqual([{ name: null, scopes: null, token_expires_at: null }]);
  });
});

it("leaves the 0.1 tracking table as 0.2 expects it, so 0.2 starts again after an upgrade", async () => {
  await open(MIGRATIONS, async db => {
    expect(await db.rbacQuery("SELECT id FROM schema_migrations")).toEqual([{ id: "0001-reslope" }]);
  });
});

it("applies every change or none", async () => {
  await start();
  const broken: Migration = { id: "9002-broken", sql: "UPDATE no_such_table SET a=1;" };
  const failure = await start([...MIGRATIONS, color, broken]).catch(error => error);
  expect(failure).toBeInstanceOf(UnsupportedSchemaError);
  expect(failure.message).toMatch(/^Database migration 9002-broken failed( \(\w+\))?\. Nothing was changed\.$/);
  await open(MIGRATIONS, async db => { await expect(db.rbacQuery("SELECT color FROM sites")).rejects.toThrow(); });
  expect(await ids([...MIGRATIONS, color])).toEqual([...released, color.id]);
});

it("starts on a database that a newer release only added to", async () => {
  await start([...MIGRATIONS, color]);
  await open(MIGRATIONS, async db => { await db.rbacQuery(site("later")); });
  expect(await ids([...MIGRATIONS, color])).toEqual([...released, color.id]);
});

it("refuses a database that a newer release changed for good", async () => {
  await start([...MIGRATIONS, { ...color, breaking: true }]);
  await expect(start()).rejects.toThrow("(9001-color), and this one cannot use it");
});

it("refuses a history that is not its own", async () => {
  await start([...MIGRATIONS, color]);
  await expect(start([...MIGRATIONS, { ...color, sql: "SELECT 1" }])).rejects.toThrow("9001-color differs");
  await expect(start([...MIGRATIONS, { id: "9002-other", sql: "SELECT 1" }])).rejects.toThrow("Another Reslope release");
});

it("does not let a restore of an older backup replace the baseline under recorded changes", async () => {
  await open(MIGRATIONS, async db => { await expect(db.rbacQuery("DROP TABLE schema_migrations")).rejects.toThrow(); });
});

it("runs the statements written for this database", async () => {
  const table = (name: string) => `CREATE TABLE ${name} (id TEXT)`;
  await open([{ id: "9001-split", sql: { postgres: table("for_postgres"), sqlite: table("for_sqlite") } }], async db => {
    expect(await db.rbacQuery(`SELECT * FROM ${postgres ? "for_postgres" : "for_sqlite"}`)).toEqual([]);
  });
});

/** Every row and column, read past the store, because opening a store may upgrade the database. */
async function everything() {
  let query: (sql: string) => unknown[] | Promise<unknown[]>, close: () => unknown;
  if (postgres) {
    const { default: pg } = await import("pg");
    const url = new URL(process.env.RESLOPE_DATABASE_URL!);
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    await client.query(`SET search_path TO ${url.searchParams.get("search_path")}`); // Only Bun's driver reads it from the address.
    query = async sql => (await client.query(sql)).rows;
    close = () => client.end();
  } else {
    const { DatabaseSync } = await import("node:sqlite");
    const file = new DatabaseSync(join(process.env.RESLOPE_DATA_DIR!, "sites.sqlite"));
    query = sql => file.prepare(sql).all();
    close = () => file.close();
  }
  try {
    const tables = await query(postgres ? "SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema() ORDER BY 1"
      : "SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY 1") as { name: string }[];
    const content: Record<string, string[]> = {};
    for (const { name } of tables) content[name] = (await query(`SELECT * FROM "${name}"`)).map(row => JSON.stringify(row)).sort();
    return content;
  } finally { await close(); }
}
const account = (subject: string, provider: string, guestSince: number | null) =>
  `INSERT INTO users(id,auth_provider,provider_subject,email_verified,guest_since,created_at,updated_at)
   VALUES('usr_${subject}','${provider}','${subject}',${postgres ? "false" : 0},${guestSince},1,1)`;

it("changes nothing in a hosted database that local mode refuses", async () => {
  await open(MIGRATIONS, async db => {
    await db.rbacQuery(account("guest", "oidc", 5));
    await db.rbacQuery(account("member", "oidc", null));
    await db.rbacQuery(site("theirs"));
  });
  const before = await everything();
  expect(before.users).toHaveLength(2);
  expect(before.users.join()).toContain('"guest_since":5');
  expect(before.applied_migrations).toHaveLength(released.length);
  enterLocalMode();
  await expect(start([...MIGRATIONS, color])).rejects.toThrow("other accounts");
  expect(await everything()).toEqual(before);
});

it("creates and upgrades a local owner's database", async () => {
  enterLocalMode();
  await open(MIGRATIONS, async db => {
    await db.rbacQuery(account("owner", "local", null));
    await db.rbacQuery(site("mine"));
  });
  await open([...MIGRATIONS, color], async db => {
    expect(await db.rbacQuery("SELECT color FROM sites")).toEqual([{ color: "green" }]);
  });
  expect(await ids([...MIGRATIONS, color])).toEqual([...released, color.id]);
});

it("changes nothing in a local owner's database that a newer release has used", async () => {
  enterLocalMode();
  await open([...MIGRATIONS, color], async db => {
    await db.rbacQuery(account("owner", "local", 5));
    await db.rbacQuery(site("mine"));
  });
  const before = await everything();
  await expect(start()).rejects.toThrow("Open it with the newer app");
  expect(await everything()).toEqual(before);
});

it("leaves the document format and illustrated cover binding optional for previous writers", async () => {
  await open(MIGRATIONS.filter(({ id }) => id < "0008"), async db => {
    await db.rbacQuery(site("before"));
    await db.rbacQuery("INSERT INTO versions(id,site_id,entry,file_count,byte_size,source,created_at) VALUES('v','before','index.html',1,20,'upload',1)");
    await db.rbacQuery("INSERT INTO site_previews(site_id,source,body,revision,updated_at) VALUES('before','card','{}',1,1)");
  });
  await open(MIGRATIONS, async db => {
    expect(await db.rbacQuery("SELECT document_format FROM versions WHERE id='v'")).toEqual([{ document_format: null }]);
    expect(await db.rbacQuery("SELECT cover_version_id FROM site_previews WHERE site_id='before'")).toEqual([{ cover_version_id: null }]);
  });
});
