import { expect, it, vi } from "vitest";
import { PostgresStore } from "@/lib/db-postgres";

function connection() {
  const db = new PostgresStore();
  const client = { release: vi.fn(), query: vi.fn() };
  const connect = vi.fn().mockResolvedValue(client);
  Object.assign(db, { pool: { connect } });
  return { db, ...client };
}

it("returns rows and releases the borrowed client once", async () => {
  const { db, query, release } = connection();
  query.mockResolvedValue({ rows: [{ n: 1 }] });
  expect(await db.rbacQuery("SELECT 1 AS n")).toEqual([{ n: 1 }]);
  expect(release).toHaveBeenCalledExactlyOnceWith(undefined);
});

it("hands the caller and the pool the same query failure", async () => {
  const { db, query, release } = connection();
  const lost = new Error("connection terminated");
  query.mockRejectedValue(lost);
  await expect(db.rbacQuery("SELECT 1")).rejects.toBe(lost);
  expect(release).toHaveBeenCalledExactlyOnceWith(lost);
});
