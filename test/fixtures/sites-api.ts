import { mkdtempSync, rmSync } from "node:fs";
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
import { routes } from "./page-routes";
import { siteConfig } from "@reslope/contracts/hosted-sites";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { internalSites } from "../../apps/api/src/http/internal-sites";
import { siteHandler } from "../../apps/web/src/hosted-sites";

export const origin = "https://app.example.org";
let dir = "";
/** A server with Sites on, as an operator would configure it, with nothing in it yet. */
export function sitesOn(env: Record<string, string> = {}) {
  dir = mkdtempSync(join(tmpdir(), "sites-"));
  for (const [name, value] of Object.entries({
    RESLOPE_DATA_DIR: dir, RESLOPE_SITES: "on", RESLOPE_DOMAIN: "app.example.org", RESLOPE_PUBLIC_URL: origin, RESLOPE_INTERNAL_TOKEN: "internal", RESLOPE_SITES_ASK_TOKEN: "ask", ...env,
  })) vi.stubEnv(name, value);
}

export async function sitesOff() {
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

/** A visitor of a host name: the web process in front of the private listener of the API, without the network between them. */
export function visitor() {
  const config = siteConfig(process.env)!, api = internalSites(config, "internal", "ask", hostedSiteReader);
  const asked: string[] = [];
  const web = siteHandler(config, "internal", "http://api:4302", (url, options) => { asked.push(url.pathname.split("/").pop()!); return api(new Request(url, options)); });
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
