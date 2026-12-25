import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { config } from "@/lib/config";
import type { Database } from "@/lib/db";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { advanceSiteDataPointer, markSiteDataUpload, type AuthorizeSiteDataCommit, type UploadSiteDataSnapshot } from "@/lib/site-data-pointer";
import { uploadMetric } from "@/lib/upload-timing";
import { createPool, type Connection, type Pool } from "./db-postgres-pool";
import { initializeSchema, type Migrations } from "./schema";
import { schema } from "./schema-postgres";

const INT8 = 20;
pg.types.setTypeParser(INT8, Number);

const rbacContext = new AsyncLocalStorage<{ store: PostgresStore; client: Connection; active: boolean }>();
const dataWriteContext = new AsyncLocalStorage<{ active: boolean }>();

export class PostgresStore implements Database {
  private pool!: Pool;
  private siteDataPool!: Pool;
  private rbacQueue: Promise<void> = Promise.resolve();

  async init(migrations?: Migrations): Promise<void> {
    if (!config.databaseUrl) throw new Error("postgres driver needs RESLOPE_DATABASE_URL");
    const dataSlots = Math.ceil(config.dbPoolSize / 4);
    this.pool = createPool(config.databaseUrl, config.dbPoolSize - dataSlots, "metadata");
    this.siteDataPool = createPool(config.databaseUrl, dataSlots, "artifact-data");
    await this.run(this.pool, async q => {
      await q("SELECT pg_advisory_xact_lock(4127713)"); // One replica at a time creates or upgrades the schema.
      await initializeSchema(q, { dialect: "postgres", baseline: schema, migrations, run: sql => q(sql) });
    });
  }

  async close(): Promise<void> {
    await Promise.all([this.pool?.end(), this.siteDataPool?.end()]);
  }

  rbacQuery: RbacQuery = async (sql, params = [], label) => {
    const open = rbacContext.getStore();
    if (open?.active && open.store === this) return (await open.client.query(sql, [...params])).rows;
    const started = performance.now(), client = await this.pool.connect(), connected = performance.now();
    let failure: Error | undefined;
    try {
      return (await client.query(sql, [...params])).rows;
    } catch (error) {
      if (error instanceof Error) failure = error;
      throw error;
    } finally {
      client.release(failure);
      const poolWait = connected - started, query = performance.now() - connected;
      uploadMetric("db_pool", poolWait);
      uploadMetric("db_query", query);
      if (config.perfLogMs > 0 && poolWait + query >= config.perfLogMs) console.info("[performance]", JSON.stringify({
        operation: "db.query", label, durationMs: Math.round(poolWait + query), poolWaitMs: Math.round(poolWait), queryMs: Math.round(query), waiting: this.pool.waitingCount,
      }));
    }
  };

  private async run<T>(pool: Pool, work: (q: RbacQuery, client: Connection) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("BEGIN");
      const result = await work(async (sql, params = []) => (await client.query(sql, [...params])).rows as Row[], client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => { broken = true; });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  async transaction<T>(work: (q: RbacQuery) => Promise<T>, lock?: string): Promise<T> {
    return this.run(this.pool, async q => {
      if (lock !== undefined) await q("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lock]);
      return work(q);
    });
  }

  async contentTransaction<T>(site: string, work: (q: RbacQuery) => Promise<T>): Promise<T> {
    return this.run(this.pool, async q => {
      await q("SELECT pg_advisory_xact_lock(4127715, hashtext($1))", [site]);
      return work(q);
    });
  }

  /** Waits its turn in this process first, so that queued changes do not use up the pool. */
  async rbacTransaction<T>(work: (q: RbacQuery) => Promise<T>): Promise<T> {
    if (rbacContext.getStore()?.active) throw new Error("Nested RBAC transactions are not supported");
    const turn = this.rbacQueue.then(() => this.run(this.pool, async (q, client) => {
      await q("SELECT pg_advisory_xact_lock(4127714)");
      const context = { store: this, client, active: true };
      try { return await rbacContext.run(context, () => work(q)); } finally { context.active = false; }
    }));
    this.rbacQueue = turn.then(() => {}, () => {});
    return turn;
  }

  inRbacTransaction = () => !!rbacContext.getStore()?.active;

  committedQuery: RbacQuery = (...query) => rbacContext.exit(() => this.rbacQuery(...query));

  /** One writer per site. Its own small pool keeps slow snapshot uploads from holding the connections pages need. */
  async siteDataTransaction<T>(siteId: string, work: (q: RbacQuery) => Promise<T>, skipBusy = false): Promise<T | null> {
    if (rbacContext.getStore()?.active || dataWriteContext.getStore()?.active) throw new Error("Site data writes cannot run inside a metadata transaction");
    const context = { active: true };
    return dataWriteContext.run(context, () => this.run(this.siteDataPool, async q => {
      await q("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      const key = "advisory_xact_lock(4127716, hashtext($1))";
      if (!skipBusy) await q(`SELECT pg_${key}`, [siteId]);
      else if (!(await q(`SELECT pg_try_${key} AS locked`, [siteId]))[0].locked) return null;
      return work(q);
    })).finally(() => { context.active = false; });
  }

  async lockAndAdvanceSiteDataPointer(siteId: string, upload: UploadSiteDataSnapshot, authorize?: AuthorizeSiteDataCommit) {
    // The mark is saved on its own connection: it must stay when the upload fails.
    const markFirstUpload = () => markSiteDataUpload(this.rbacQuery, siteId);
    return this.siteDataTransaction(siteId, q => advanceSiteDataPointer(q, "postgres", siteId, upload, { authorize, markFirstUpload }));
  }
}
