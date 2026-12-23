import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { createId } from "@/lib/metadata-model";

export function isolatePostgres() {
  const url = process.env.RESLOPE_DB_DRIVER === "postgres" ? process.env.RESLOPE_DATABASE_URL : undefined;
  if (!url) return;

  const schema = createId("test");
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  beforeAll(async () => {
    await admin.query(`CREATE SCHEMA ${schema}`);
    const isolated = new URL(url);
    isolated.searchParams.set("options", `-c search_path=${schema}`);
    process.env.RESLOPE_DATABASE_URL = isolated.toString();
  });

  afterAll(async () => {
    try {
      await closeDbForTests();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      process.env.RESLOPE_DATABASE_URL = url;
      await admin.end();
    }
  });
}
