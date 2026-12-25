import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataPath } from "@/lib/config";
import type { Database } from "@/lib/db";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { advanceSiteDataPointer, markSiteDataUpload, type AuthorizeSiteDataCommit, type UploadSiteDataSnapshot } from "@/lib/site-data-pointer";
import { initializeSchema, type Migrations } from "./schema";
import { schema } from "./schema-sqlite";

/** The test suite's database: one connection, so every query and transaction takes its turn. */
export class SqliteStore implements Database {
  private db!: DatabaseSync;
  private turns = new AsyncLocalStorage<{ active: boolean }>();
  private lastTurn: Promise<unknown> = Promise.resolve();

  /** Work started inside a turn belongs to it. */
  private async inTurn<T>(work: () => T | Promise<T>): Promise<T> {
    if (this.turns.getStore()?.active) return work();
    const turn = this.lastTurn.then(() => {
      const context = { active: true };
      return this.turns.run(context, async () => {
        try { return await work(); } finally { context.active = false; }
      });
    });
    this.lastTurn = turn.catch(() => {});
    return turn;
  }

  async init(migrations?: Migrations): Promise<void> {
    const file = dataPath("sites.sqlite");
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON");
    // SQLite's own lower() stops at ASCII; PostgreSQL's does not. Only test runs use SQLite, so no saved index predates this.
    this.db.function("lower", { deterministic: true }, value => typeof value === "string" ? value.toLowerCase() : value);
    await this.rbacTransaction(q => initializeSchema(q, {
      dialect: "sqlite", baseline: schema, migrations, run: sql => this.db.exec(sql),
    }));
  }

  close(): Promise<void> {
    return this.inTurn(() => this.db?.close());
  }

  rbacQuery: RbacQuery = (sql, params = []) => this.inTurn(() => {
    const values: (typeof params)[number][] = [];
    const query = sql.replace(/\$(\d+)(?:::\w+)*/g, (_, n: string) => { values.push(params[Number(n) - 1]); return "?"; });
    return this.db.prepare(query).all(...values) as Row[];
  });

  committedQuery = this.rbacQuery;

  rbacTransaction<T>(work: (q: RbacQuery) => Promise<T>): Promise<T> {
    return this.inTurn(async () => {
      this.db.exec("BEGIN IMMEDIATE"); // Outside the try: a refused nested one must not undo the open one.
      try {
        const result = await work(this.rbacQuery);
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  inRbacTransaction = () => !!this.turns.getStore()?.active && this.db.isTransaction;

  transaction<T>(work: (q: RbacQuery) => Promise<T>): Promise<T> {
    return this.rbacTransaction(work);
  }

  contentTransaction<T>(_siteId: string, work: (q: RbacQuery) => Promise<T>): Promise<T> {
    return this.rbacTransaction(work);
  }

  siteDataTransaction<T>(_siteId: string, work: (q: RbacQuery) => Promise<T>): Promise<T> {
    return this.rbacTransaction(work);
  }

  lockAndAdvanceSiteDataPointer(siteId: string, upload: UploadSiteDataSnapshot, authorize?: AuthorizeSiteDataCommit) {
    return this.inTurn(async () => {
      if (this.db.isTransaction) throw new Error("Site data writes cannot run inside a metadata transaction");
      await markSiteDataUpload(this.rbacQuery, siteId);
      return this.siteDataTransaction(siteId, q => advanceSiteDataPointer(q, "sqlite", siteId, upload, { authorize }));
    });
  }
}
