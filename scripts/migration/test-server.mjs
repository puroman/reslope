// A real API with its test identity provider, sample artifacts and a database that is thrown away, for a test in another workspace.
// The test brings the public address in RESLOPE_PUBLIC_URL and forwards it here. This prints the API's own address and runs until its input ends.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedFeedFixture, startFeedOidcFixture } from "../../apps/api/test/feed-fixture.mts";
import { disposableDatabase, startApi } from "../../apps/api/test/fixture.mts";

const publicUrl = process.env.RESLOPE_PUBLIC_URL;
const ended = Promise.withResolvers();
process.stdin.on("end", ended.resolve).resume();
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, ended.resolve);

const resources = new AsyncDisposableStack();
try {
  const data = await mkdtemp(join(tmpdir(), "reslope-test-server-"));
  resources.defer(() => rm(data, { recursive: true, force: true }));
  const database = await disposableDatabase();
  resources.defer(database.close);
  const provider = await startFeedOidcFixture({ publicUrl });
  resources.defer(provider.close);
  const api = await startApi({
    RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0", RESLOPE_PUBLIC_URL: publicUrl,
    RESLOPE_DATABASE_URL: database.url, RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: data,
    RESLOPE_CREATE_POLICY: "login", RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_RATE_LIMIT: "off",
    RESLOPE_SIGN_IN_POLICY: "open", RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
    RESLOPE_OIDC_ISSUER: provider.issuer, RESLOPE_OIDC_CLIENT_ID: provider.clientId, RESLOPE_OIDC_CLIENT_SECRET: provider.clientSecret,
  });
  resources.defer(api.stop);
  await seedFeedFixture(database.pool);
  console.log(api.base);
  await ended.promise;
} finally {
  await resources.disposeAsync();
}
