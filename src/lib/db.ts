import { config } from "@/lib/config";
import { PostgresStore } from "@/lib/db-postgres";
import { SqliteStore } from "@/lib/db-sqlite";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { AuthorizeSiteDataCommit, SiteDataPointer, UploadSiteDataSnapshot } from "@/lib/site-data-pointer";
import { traceUploadStore, uploadCount } from "@/lib/upload-timing";

/** What a database supplies. The queries, written once for both, are in the `db-*` file of their area. */
export interface Database {
  init(): Promise<void>;
  close(): Promise<void>;
  /** Joins the open `rbacTransaction` when there is one. Placeholders are `$1`, `$2`… */
  rbacQuery: RbacQuery;
  /** Sees saved values only, even inside an open transaction. SQLite, with its one connection, cannot tell them apart. */
  committedQuery: RbacQuery;
  /** One at a time across every replica. Functions called by `work` join it; a nested one throws. */
  rbacTransaction<T>(work: (q: RbacQuery) => Promise<T>): Promise<T>;
  inRbacTransaction(): boolean;
  /** Runs beside others, except those with the same `lock`. Only `q` is part of it. */
  transaction<T>(work: (q: RbacQuery) => Promise<T>, lock?: string): Promise<T>;
  /** One at a time for each site's files. */
  contentTransaction<T>(siteId: string, work: (q: RbacQuery) => Promise<T>): Promise<T>;
  /** One at a time for each site's shared data. With `skipBusy`, null instead of a wait. */
  siteDataTransaction<T>(siteId: string, work: (q: RbacQuery) => Promise<T>, skipBusy?: boolean): Promise<T | null>;
  lockAndAdvanceSiteDataPointer(siteId: string, upload: UploadSiteDataSnapshot, authorize?: AuthorizeSiteDataCommit): Promise<SiteDataPointer | null>;
}

let opening: Promise<Database> | null = null;

async function open(): Promise<Database> {
  const { dbDriver, sqliteAllowed } = config;
  if (dbDriver === "sqlite" && !sqliteAllowed) {
    throw new Error("RESLOPE_DB_DRIVER=sqlite is for the test runner only; production deployments must use Postgres: remove this variable and set RESLOPE_DATABASE_URL.");
  }
  if (dbDriver !== "postgres" && dbDriver !== "sqlite") throw new Error(`unknown RESLOPE_DB_DRIVER: ${dbDriver}`);
  const database = dbDriver === "postgres" ? new PostgresStore() : new SqliteStore();
  try {
    await database.init();
  } catch (error) {
    // A failed open never reaches closeDb. Release any connections it acquired.
    await database.close().catch(() => {});
    throw error;
  }
  return traceUploadStore<Database>(database);
}

/** Opened by the first query. A failed start is tried again by the next one. */
function database(): Promise<Database> {
  if (!opening) {
    opening = open();
    opening.catch(() => { opening = null; });
  }
  return opening;
}

export async function closeDb(): Promise<void> {
  const current = opening;
  opening = null;
  await (await current)?.close();
}

const closeHooks: (() => void)[] = [];
export function onDbCloseForTests(hook: () => void): void {
  closeHooks.push(hook);
}

export async function closeDbForTests(): Promise<void> {
  await flushAfterResponseForTests();
  for (const hook of closeHooks) hook();
  await closeDb().catch(() => {});
}

/** The current time as SQL. A time written into the text makes every request a new statement, which Bun keeps prepared for good. */
export const clockSql = () => config.dbDriver === "sqlite" ? "CAST(unixepoch('subsec')*1000 AS INTEGER)" : "CAST(EXTRACT(EPOCH FROM now())*1000 AS BIGINT)";

/** `x ${isIn(3)}` compares with a list of any length in one parameter, `JSON.stringify(list)`. With one parameter for each item, every new length would be a new statement too. */
export const isIn = (parameter: number) => config.dbDriver === "sqlite" ? `IN (SELECT value FROM json_each($${parameter}))`
  : `IN (SELECT jsonb_array_elements_text($${parameter}::text::jsonb))`;

export const rbacQuery: RbacQuery = async (...query) => {
  uploadCount("rbac", 1);
  return (await database()).rbacQuery(...query);
};
export const committedQuery: RbacQuery = async (...query) => (await database()).committedQuery(...query);
export const rbacTransaction: Database["rbacTransaction"] = async work => (await database()).rbacTransaction(work);
/** Part of the open `rbacTransaction`, or one of its own. */
export const joinTransaction: Database["rbacTransaction"] = async work => {
  const db = await database();
  return db.inRbacTransaction() ? work(db.rbacQuery) : db.rbacTransaction(work);
};
export const transaction: Database["transaction"] = async (...work) => (await database()).transaction(...work);
export const contentTransaction: Database["contentTransaction"] = async (...work) => (await database()).contentTransaction(...work);
export const siteDataTransaction: Database["siteDataTransaction"] = async (...work) => (await database()).siteDataTransaction(...work);
export const lockAndAdvanceSiteDataPointer: Database["lockAndAdvanceSiteDataPointer"] = async (...change) =>
  (await database()).lockAndAdvanceSiteDataPointer(...change);

/** The first row, or null. */
export async function first<T>(read: (row: Row) => T, sql: string, ...params: (string | number | null)[]): Promise<T | null> {
  const [row] = await rbacQuery(sql, params);
  return row ? read(row) : null;
}
