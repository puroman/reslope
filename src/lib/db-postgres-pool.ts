import type pg from "pg";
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
declare const Bun: { SQL: new (url: string, options: { max: number; bigint: boolean; onconnect: (error: Error | null) => void; onclose: () => void }) => BunPool };

function bunQuery(client: Sql): Query {
  return async (sql, params = []) => {
    try {
      uploadCount("bunSql", 1);
      const rows = await client.unsafe(sql, params);
      // Match the pg int8 parser for timestamps, sequence IDs and counts.
      for (const row of rows) {
        for (const key in row) if (typeof row[key] === "bigint") row[key] = Number(row[key]);
      }
      // Bun adds fields such as count to the array. Callers get plain rows.
      return { rows: Array.from(rows), rowCount: rows.count ?? null };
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
  // pg consumes this option locally. Bun forwards it as a PostgreSQL setting.
  const url = new URL(connectionString);
  url.searchParams.delete("uselibpqcompat");
  // Bun also reports a close for connections that never opened and for closes this process asked for.
  let opened = 0, closing = 0;
  const close = (client: Sql) => {
    closing++;
    return client.close().finally(() => { closing--; });
  };
  const pool = new Bun.SQL(url.href, {
    max, bigint: true,
    onconnect(error) { if (!error) opened++; },
    onclose() {
      if (!opened) return;
      opened--;
      if (!closing) console.warn("[postgres] pool connection lost", label);
    },
  });
  return {
    query: bunQuery(pool),
    end: () => close(pool),
    async connect() {
      const client = await pool.reserve();
      return {
        query: bunQuery(client),
        release(discard) {
          if (discard) void close(client).catch(() => console.warn("[postgres] failed to discard connection", label));
          else client.release();
        },
      };
    },
  };
}
