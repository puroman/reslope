import { createHash, randomBytes } from "node:crypto";
import { config } from "./config";
import { syncGuestMarkers } from "./guest-markers";
import { MIGRATIONS, type Migration } from "./migrations";
import type { RbacQuery } from "./rbac-store";

export type Dialect = "postgres" | "sqlite";
export type Migrations = readonly Migration[];

const BASELINE = "0001-reslope";

export class UnsupportedSchemaError extends Error {
  constructor(message = "Unsupported database schema. Reslope 0.1 requires a fresh database or a matching Reslope backup.", options?: ErrorOptions) {
    super(message, options);
  }
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

interface Setup {
  dialect: Dialect;
  /** The schema of 0.1, which every database starts from. */
  baseline: string;
  /** Tests bring their own. */
  migrations?: Migrations;
  /** Runs several statements in the open transaction. */
  run: (sql: string) => unknown;
}

/** Creates or upgrades the database. The caller holds the lock and the transaction, so a failure changes nothing. */
export async function initializeSchema(q: RbacQuery, { dialect, baseline, migrations = MIGRATIONS, run }: Setup) {
  await q("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)");
  const rows = await q("SELECT id,checksum FROM schema_migrations"), fresh = !rows.length;
  if (fresh) {
    await run(baseline);
    await q("INSERT INTO artifact_data_identity_secret(id,secret) VALUES('active',$1)", [randomBytes(32).toString("hex")]);
    await q("INSERT INTO schema_migrations(id,checksum,applied_at) VALUES($1,$2,$3)", [BASELINE, sha256(baseline), Date.now()]);
  } else if (rows.length !== 1 || rows[0].id !== BASELINE || rows[0].checksum !== sha256(baseline)) {
    throw new UnsupportedSchemaError();
  }
  if (config.localMode) await assertOwnLibrary(q);

  for (const id of await applyMigrations(q, dialect, migrations, run)) {
    if (!fresh) console.info(`[database] applied migration ${id}`);
  }
  await syncGuestMarkers(q, config.allowedEmailDomains);
}

/** Sessions and tokens of any other account would still open the library. Runs before the first change to a hosted database. */
async function assertOwnLibrary(q: RbacQuery) {
  const [other] = await q("SELECT id FROM users WHERE auth_provider<>'local' OR provider_subject<>'owner' LIMIT 1");
  if (other) throw new UnsupportedSchemaError("This database holds other accounts, so it belongs to a hosted server. Local mode needs a database of its own.");
}

/**
 * 0.2 refuses a second row in schema_migrations, so later changes have their own table and 0.2 can still be started again.
 * The reference stops a restore of a backup from before this table, which would keep these rows and undo the changes.
 */
async function applyMigrations(q: RbacQuery, dialect: Dialect, migrations: Migrations, run: Setup["run"]) {
  await q(`CREATE TABLE IF NOT EXISTS applied_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, breaking INTEGER NOT NULL,
    applied_at BIGINT NOT NULL, baseline TEXT NOT NULL REFERENCES schema_migrations(id))`);
  const applied = await q("SELECT id,checksum,breaking FROM applied_migrations ORDER BY id");
  const known = new Set(migrations.map(({ id }) => id)), last = migrations.at(-1)?.id ?? "";
  for (const { id, breaking } of applied as { id: string; breaking: number }[]) {
    if (!known.has(id) && config.localMode) {
      throw new UnsupportedSchemaError(`A newer version of Reslope has used this library (${id}). Open it with the newer app.`);
    }
    // A newer release was here. Its additions do no harm unless it said so, and hosted servers are upgraded one by one.
    if (!known.has(id) && (breaking || id < last)) {
      throw new UnsupportedSchemaError(`Another Reslope release changed this database (${id}), and this one cannot use it. Start the newer release or restore the backup from before the upgrade.`);
    }
  }

  const added: string[] = [];
  for (const { id, sql, breaking } of migrations) {
    const text = typeof sql === "string" ? sql : sql[dialect], checksum = sha256(text);
    const done = applied.find(row => row.id === id);
    if (done) {
      if (done.checksum !== checksum) throw new UnsupportedSchemaError(`Migration ${id} differs from the one this database was upgraded with. Start an official Reslope release.`);
      continue;
    }
    try {
      await run(text);
    } catch (cause) {
      // Driver messages can quote stored rows. The code is enough to look the problem up.
      const code = cause instanceof Error && "code" in cause ? ` (${cause.code})` : "";
      throw new UnsupportedSchemaError(`Database migration ${id} failed${code}. Nothing was changed.`, { cause });
    }
    await q("INSERT INTO applied_migrations(id,checksum,breaking,applied_at,baseline) VALUES($1,$2,$3,$4,$5)",
      [id, checksum, breaking ? 1 : 0, Date.now(), BASELINE]);
    added.push(id);
  }
  return added;
}
