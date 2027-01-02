import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { MANAGER_PREFIX } from "@reslope/contracts/site-operations";
import { secret, sha256hex } from "@/lib/crypto";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { insertManager } from "@/lib/hosted-sites/managers";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { isolatePostgres } from "./isolated-postgres";
import { routes } from "./page-routes";
import { siteConfig } from "@reslope/contracts/hosted-sites";
import { draftPreviews } from "@/lib/application/hosted-sites/previews";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { internalSites } from "../../apps/api/src/http/internal-sites";
import { siteHandler } from "../../apps/web/src/hosted-sites";

export const origin = "https://app.example.org";
isolatePostgres();
let dir = "";
/** A server with Sites on, as an operator would configure it, with nothing in it yet. */
export function sitesOn(env: Record<string, string> = {}) {
  dir = mkdtempSync(join(tmpdir(), "sites-"));
  for (const [name, value] of Object.entries({
    RESLOPE_DATA_DIR: dir, RESLOPE_SITES: "on", RESLOPE_DOMAIN: "app.example.org", RESLOPE_PUBLIC_URL: origin, RESLOPE_INTERNAL_TOKEN: "internal", RESLOPE_SITES_ASK_TOKEN: "ask", ...env,
  })) vi.stubEnv(name, value);
}

/** PostgreSQL keeps its rows between tests, where SQLite starts with a new file. */
async function emptyPostgres() {
  const names = (await rbacQuery("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND schemaname LIKE 'test_%' AND (tablename LIKE 'hosted_sites_%' OR tablename IN ('users','sites','sessions','settings','audit_log','rbac_audit'))")).map(row => String(row.tablename));
  if (names.length) await rbacQuery(`TRUNCATE ${names.join(",")} CASCADE`);
  await rbacQuery("DELETE FROM tenants WHERE id NOT IN ('init','anonymous')");
}
export async function sitesOff() {
  if (process.env.RESLOPE_DB_DRIVER === "postgres") await emptyPostgres();
  await closeDbForTests();
  __resetRateLimitForTests();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
}

export async function account(name = "person") {
  const email = `${createId(name)}@work.example`;
  const user = await upsertUser({ authProvider: "oidc", providerSubject: createId("sub"), email, emailVerified: true });
  return { id: user.id, email, cookie: (await mintSession(new Request(origin), user.id)).cookie.split(";")[0] };
}
export type Account = Awaited<ReturnType<typeof account>>;
/** An artifact that is open to everybody and has an official version, but is on no host name. */
export async function artifact(owner: Account, html = "<h1>Site</h1>") {
  const { site, version } = await createSite({ mode: "paste", html }, { ownerId: owner.id });
  await rbacQuery("UPDATE sites SET visibility='public',draft=FALSE,official_version_id=$2,official_revision=1 WHERE id=$1", [site.id, version.id]);
  return { id: site.id, slug: site.slug, version: version.id };
}
/** The management credential, as `reslope-server grants bootstrap` or the sign-in provider gives it. */
export async function manager(of: Account) {
  const credential = MANAGER_PREFIX + secret(32), now = Date.now();
  await insertManager(rbacQuery, { id: sha256hex(credential), userId: of.id, origin: "oidc", createdAt: now, expiresAt: now + 86_400_000 });
  return credential;
}
/** Puts an artifact on a host name directly, for tests that are not about domains. */
export async function onHost(site: { id: string; version: string }, owner: Account, host: string) {
  const now = Date.now(), domain = createId("sdm");
  await rbacQuery("INSERT INTO hosted_sites_domains(id,pattern,trust,challenge,added_at,verified_at) VALUES($1,$2,'verified','x',$3,$3)", [domain, host, now]);
  await rbacQuery(`INSERT INTO hosted_sites_bindings(host,domain_id,site_id,bound_by,bound_at,state,activated_by,activated_at,approved_version,approved_revision)
    SELECT $1,$2,id,owner_id,$3,'on',owner_id,$3,official_version_id,official_revision FROM sites WHERE id=$4`, [host, domain, now, site.id]);
}

/** The web process in front of the private listener of the API, without the network between them. */
function webProcess() {
  const config = siteConfig(process.env)!, api = internalSites(config, "internal", "ask", hostedSiteReader, draftPreviews), asked: string[] = [];
  return { asked, web: siteHandler(config, "internal", "http://api:4302", (url, options) => { asked.push(url.pathname.split("/").pop()!); return api(new Request(url, options)); }, async () => ({ type: "image/x-icon", body: "the icon of this server" })) };
}
/** The web server in front with a certificate of its own, which visitors and the checks of the API can reach. */
export async function webServer(names: string[]) {
  const folder = mkdtempSync(join(tmpdir(), "sites-tls-")), key = join(folder, "key.pem"), cert = join(folder, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=" + names[0], "-addext", "subjectAltName=" + names.map(name => "DNS:" + name).join(","), "-keyout", key, "-out", cert], { stdio: "ignore" });
  const { web } = webProcess(), server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (request, reply) => {
    const answer = await web({ method: request.method!, url: request.url!, headers: request.headers, signal: AbortSignal.timeout(30_000) });
    reply.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
  });
  rmSync(folder, { recursive: true });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { address: "127.0.0.1:" + (server.address() as AddressInfo).port, close: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

/** A visitor of a host name. */
export function visitor() {
  const { web, asked } = webProcess();
  return Object.assign(async (address: string, headers: Record<string, string> = {}, method = "GET") => {
    const url = new URL("https://" + address), answer = await web({ method, url: address.slice(address.indexOf("/")), headers: { host: url.host, ...headers }, signal: new AbortController().signal });
    return { status: answer.status, headers: answer.headers, text: await answer.text() };
  }, { asked });
}

type By = Account | string | null;
const app = () => routes("", new AbortController().signal);
/** One request as a page of the app (with an account), with a token (with a string) or without anything. */
export async function call(by: By, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await app().fetch(new Request(origin + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin, ...(body !== undefined && { "content-type": "application/json" }), ...(typeof by === "string" ? { authorization: "Bearer " + by } : by && { cookie: by.cookie }), ...headers },
  }));
  const text = await response.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* Not JSON. */ }
  return { status: response.status, headers: response.headers, text, json };
}
export async function grant(managing: string, terms: Record<string, unknown>) {
  const answer = await call(managing, "POST", "/api/v1/me/agent-grants", { name: "Agent", scopes: ["sites:write"], ...terms });
  if (answer.status !== 200) throw new Error(answer.text);
  return answer.json as { grant: { id: string; expiresAt: number }; token: string };
}
export const notices = async (of: Account) => (await rbacQuery("SELECT message FROM hosted_sites_notices WHERE user_id=$1 ORDER BY created_at,id", [of.id])).map(row => String(row.message));
export const audited = async (action: string) => rbacQuery("SELECT * FROM hosted_sites_audit WHERE action=$1 ORDER BY at", [action]);

export const AGENT_SCOPES = ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox"];
export const verified = (pattern: string) => rbacQuery("INSERT INTO hosted_sites_domains(id,pattern,trust,challenge,added_at,verified_at) VALUES($1,$2,'verified','x',1,1)", [createId("sdm"), pattern]);
/** A site that an agent made, published and switched on. */
export async function liveSite(owner: Account, files: Record<string, unknown>, host = "www.example.dev", terms: Record<string, unknown> = {}) {
  const managing = await manager(owner), { token } = await grant(managing, { scopes: AGENT_SCOPES, allowCreate: true, hostnames: [host], ...terms });
  const ask = async (method: string, path: string, body?: unknown) => {
    const answer = await call(token, method, path, body);
    if (answer.status !== 200) throw new Error(`${method} ${path}: ${answer.text}`);
    return answer.json;
  };
  const { site, version } = await ask("POST", "/api/v1/sites", { title: "My site", files }), at = `/api/v1/artifacts/${site.slug}`;
  await verified(host);
  await ask("POST", at + "/site/publish", { version, audience: "anyone" });
  await ask("POST", at + "/hosts", { hostname: host, enable: version });
  const [{ id }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [site.slug]);
  return { id: String(id), slug: String(site.slug), version: String(version), token, managing, at, host, ask };
}
