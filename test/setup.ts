// vitest setupFiles: picks sqlite and local disk before any test module loads. A developer shell
// may hold real S3 credentials, and unit tests must never write to that bucket. `??=` lets the
// shell opt in to Postgres. lib/config still refuses sqlite outside the test runner.
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll } from "vitest";

// A folder of its own, so that two runs in one checkout do not delete each other's data.
const data = ".data/test-" + process.pid;
const clear = () => rmSync(path.resolve(data), { recursive: true, force: true });
process.env.RESLOPE_DATA_DIR = data;
process.env.RESLOPE_DB_DRIVER ??= "sqlite";
process.env.RESLOPE_STORAGE_DRIVER ??= "local";
process.env.RESLOPE_DEFAULT_VISIBILITY = "public";
delete process.env.RESLOPE_PUBLISH_API_TOKEN;
delete process.env.RESLOPE_CSP_CONNECT_SRC;
clear();
afterAll(clear);
