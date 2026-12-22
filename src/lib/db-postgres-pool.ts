import pg from "pg";
import { uploadCount } from "@/lib/upload-timing";

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: pg.QueryResultRow[]; rowCount: number | null }>;
export interface Connection {
  query: Query;
  release(discard?: Error | boolean): void;
}
export interface Pool {
  query: Query;
  connect(): Promise<Connection>;
  end(): Promise<void>;
  readonly waitingCount?: number;
}

interface Sql {
  unsafe(sql: string, params: unknown[]): Promise<pg.QueryResultRow[] & { count?: number }>;
  close(): Promise<void>;
}
interface BunPool extends Sql {
  reserve(): Promise<Sql & { release(): void }>;
}
declare const Bun: { SQL: new (url: string, options: { max: number; bigint: boolean }) => BunPool };

function bunQuery(client: Sql): Query {
  return async (sql, params = []) => {
    try {
      uploadCount("bunSql", 1);
      const rows = await client.unsafe(sql, params);
      // Match the pg int8 parser for timestamps, sequence IDs and counts.
      for (const row of rows) {
        for (const key in row) if (typeof row[key] === "bigint") row[key] = Number(row[key]);
      }
      return { rows, rowCount: rows.count ?? null };
    } catch (error) {
      // Conflict handlers use pg's SQLSTATE and constraint fields.
      if (error instanceof Error && "errno" in error && typeof error.errno === "string" && /^[0-9A-Z]{5}$/.test(error.errno)) {
        Object.assign(error, { code: error.errno });
      }
      throw error;
    }
  };
}

export function createPool(connectionString: string, max: number, label: string): Pool {
  if (typeof Bun === "undefined") {
    const pool = new pg.Pool({ connectionString, max });
    pool.on("error", () => console.warn("[postgres] idle pool connection lost", label));
    // pg-pool stops listening while a client is checked out, and an unheard "error" ends the process.
    // The query in flight already rejects, and the pool drops the client on release.
    pool.on("connect", client => client.on("error", () => {}));
    return pool;
  }
  // pg consumes this option locally. Bun forwards it as a PostgreSQL setting.
  const url = new URL(connectionString);
  url.searchParams.delete("uselibpqcompat");
  const pool = new Bun.SQL(url.href, { max, bigint: true });
  return {
    query: bunQuery(pool),
    end: () => pool.close(),
    async connect() {
      const client = await pool.reserve();
      return {
        query: bunQuery(client),
        release(discard) {
          if (discard) void client.close().catch(() => console.warn("[postgres] failed to discard connection", label));
          else client.release();
        },
      };
    },
  };
}
