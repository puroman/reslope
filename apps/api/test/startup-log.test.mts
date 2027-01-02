import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { disposableDatabase, root, startApi } from "./fixture.mts";

const secret = randomBytes(16).toString("hex");
const address = (host: any) => `https://me:${secret}@${host}`;
const credentials = {
  RESLOPE_S3_ENDPOINT: address("s3.test:9443"), RESLOPE_S3_ACCESS_KEY_ID: `id-${secret}`, RESLOPE_S3_SECRET_ACCESS_KEY: secret,
  RESLOPE_OIDC_ISSUER: address("idp.test"), RESLOPE_OIDC_CLIENT_ID: secret,
  RESLOPE_OIDC_CLIENT_SECRET: secret, RESLOPE_PUBLISH_API_TOKEN: secret, RESLOPE_PREVIEW_SIGNING_SECRET: secret,
  RESLOPE_INTERNAL_URL: address("api.test:4302"), RESLOPE_INTERNAL_TOKEN: secret, RESLOPE_SITES_ASK_TOKEN: secret, RESLOPE_DNS_API_TOKEN: secret,
  RESLOPE_REPUTATION_URL: address("reputation.test"), RESLOPE_REPUTATION_KEY: secret,
  RESLOPE_GOOGLE_DOCS_CLIENT_ID: secret, RESLOPE_LINEAR_CLIENT_ID: secret,
  RESLOPE_SECRET_KEYS: `main:${secret}${secret}`, RESLOPE_GOOGLE_DOCS_CLIENT_SECRET: secret, RESLOPE_LINEAR_CLIENT_SECRET: secret,
  RESLOPE_SLACK_BOT_TOKEN: secret, RESLOPE_SLACK_SIGNING_SECRET: secret, RESLOPE_POSTHOG_KEY: `phc_${secret}`, RESLOPE_POSTHOG_HOST: address("posthog.test"),
  RESLOPE_GOTENBERG_URL: address("convert.test"), RESLOPE_THUMBNAIL_SOURCE_URL: address("pages.test"), RESLOPE_API_BASE_URL: address("api.test"), POSTGRES_PASSWORD: secret,
};
const settings = {
  ...credentials, NODE_ENV: "production", RESLOPE_API_PORT: "0", RESLOPE_PUBLIC_URL: "http://startup.test", RESLOPE_S3_BUCKET: "files-bucket",
};
const count = (log: any, line: any) => log.split("\n").filter((text: any) => text === line).length;

test("the startup fixture covers credential settings in .env.example", async () => {
  const example = await readFile(new URL(".env.example", root), "utf8");
  const names = [...example.matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name).filter(name => /KEY|SECRET|TOKEN|PASSWORD|URL|ENDPOINT|CLIENT_ID|OIDC_ISSUER|POSTHOG_HOST/.test(name));
  assert.ok(names.length > 15);
  // The database address is set in each test. The API refuses a public address with credentials.
  assert.deepEqual(names.filter(name => !(name in credentials) && !["RESLOPE_DATABASE_URL", "RESLOPE_PUBLIC_URL"].includes(name)), []);
});

test("a start names the database and the storage once, and no credential", { timeout: 60_000 }, async t => {
  const database = await disposableDatabase();
  t.after(() => database.close());
  const url = new URL(database.url);
  url.searchParams.set("application_name", secret);
  const api = await startApi({ ...settings, RESLOPE_DATABASE_URL: url.href, RESLOPE_S3_REGION: "auto", RESLOPE_OAUTH_CLIENT_HOSTS: "client.test, Other.example.test" });
  await api.stop();
  const log = api.log();
  for (const hidden of [secret, url.password, decodeURIComponent(url.password), "postgresql:", "postgres:", "https://"].filter(Boolean)) {
    assert.ok(!log.includes(hidden), "Startup log includes a credential or connection URL");
  }
  assert.equal(count(log, `[api] database: postgres ${url.pathname.slice(1)} at ${url.host}`), 1, log);
  assert.equal(count(log, "[api] files: s3 bucket files-bucket at s3.test:9443"), 1, log);
});

async function rejected(env: any) {
  try {
    const api = await startApi({ ...settings, ...env });
    await api.stop();
  } catch (error: any) {
    assert.ok(!error.message.includes(secret), "Failed startup logged a credential");
    return error.message;
  }
  assert.fail("Unexpected successful start");
}

async function expectDatabaseFailure(url: any, code: string) {
  const failure = await rejected({ RESLOPE_DATABASE_URL: url });
  assert.equal(failure.slice(failure.indexOf("\n") + 1).trim(),
    `[api] startup failed: Could not initialize PostgreSQL (${code}). Check RESLOPE_DATABASE_URL and database access.`);
}

test("an unreachable database reports only the connection error code", async () => {
  await expectDatabaseFailure(`postgres://me:${secret}%40%2F%3F%23@127.0.0.1:1/exampledb`, "ERR_POSTGRES_CONNECTION_REFUSED");
});

test("a wrong password reports only the authentication error code", { timeout: 60_000 }, async t => {
  const database = await disposableDatabase();
  t.after(() => database.close());
  const url = new URL(database.url);
  url.password = secret;
  await expectDatabaseFailure(url.href, "28P01");
});

test("an unsupported schema keeps the instructions for recovering the database", { timeout: 60_000 }, async t => {
  const database = await disposableDatabase();
  t.after(() => database.close());
  await database.pool.query("CREATE TABLE schema_migrations AS SELECT 'other' AS id, 'unknown' AS checksum");
  const failure = await rejected({ RESLOPE_DATABASE_URL: database.url });
  assert.ok(failure.includes("Unsupported database schema. Reslope 0.1 requires a fresh database or a matching Reslope backup."));
});

for (const delimiter of ["/", "?", "#"]) {
  test(`rejects ambiguous database credentials containing ${delimiter} before connecting`, async () => {
    const failure = await rejected({ RESLOPE_DATABASE_URL: `postgres://me:${secret}@127.0.0.1:1${delimiter}suffix@db.test/exampledb` });
    assert.doesNotMatch(failure, /127\.0\.0\.1|suffix|db\.test|exampledb/);
    assert.match(failure, /RESLOPE_DATABASE_URL.*percent-encode/);
  });
}

for (const key of ["RESLOPE_S3_REGION", "RESLOPE_OAUTH_CLIENT_HOSTS"]) {
  test(`rejects an address in ${key} without displaying it`, async () => {
    const failure = await rejected({ RESLOPE_DATABASE_URL: "postgres://127.0.0.1:1/db", [key]: address("example.test") });
    assert.match(failure, new RegExp(key));
  });
}
