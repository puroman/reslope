import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposableDatabase, startApi } from "../../apps/api/test/fixture.mts";
import { startFeedOidcFixture } from "../../apps/api/test/feed-fixture.mts";
import { launchWebProcess } from "../../apps/web/test/fixtures.mts";
import { startLocalGateway } from "./local-gateway.mjs";

const basePath = process.env.RESLOPE_BASE_PATH || "";
const port = Number(process.env.PORT ?? 4310);
const stop = Promise.withResolvers();
// The terminal and Bun script runner can both send Ctrl-C while cleanup is in progress.
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop.resolve());

const resources = new AsyncDisposableStack();
try {
  const gateway = await startLocalGateway({ basePath, port });
  resources.defer(gateway.close);
  const data = await mkdtemp(join(tmpdir(), "artifact-standalone-"));
  resources.defer(() => rm(data, { recursive: true, force: true }));
  const db = await disposableDatabase();
  resources.defer(db.close);
  const oidc = await startFeedOidcFixture({ publicUrl: gateway.publicUrl });
  resources.defer(oidc.close);
  const api = await startApi({
    NODE_ENV: "production",
    RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0",
    RESLOPE_BASE_PATH: basePath, RESLOPE_PUBLIC_URL: gateway.publicUrl,
    RESLOPE_DATABASE_URL: db.url, RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: data,
    RESLOPE_CREATE_POLICY: "login", RESLOPE_DEFAULT_VISIBILITY: "private",
    RESLOPE_SIGN_IN_POLICY: "open",
    RESLOPE_ADMIN_EMAILS: process.env.RESLOPE_ADMIN_EMAILS ?? "",
    RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
    RESLOPE_OIDC_ISSUER: oidc.issuer, RESLOPE_OIDC_CLIENT_ID: oidc.clientId,
    RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
  });
  resources.defer(api.stop);
  const web = await launchWebProcess(api.base, { basePath, publicUrl: gateway.publicUrl });
  resources.defer(web.stop);
  gateway.use({ api: api.base, web: web.origin });
  console.log(`Web       ${gateway.publicUrl}/
MCP       ${gateway.publicUrl}/mcp
CLI       RESLOPE_URL=${gateway.publicUrl} reslope login

Choose a fixture account in the browser. Ctrl-C stops the stack and removes its disposable data.`);

  const exited = await Promise.race([stop.promise, api.exited.then(() => "API"), web.exited.then(() => "web")]);
  if (exited) throw new Error(`The standalone ${exited} process exited.`);
} finally {
  await resources.disposeAsync();
}
