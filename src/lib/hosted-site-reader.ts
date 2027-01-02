// What a visitor of a host name may get. Every request asks again, so a change counts from the next one. Nothing here knows drafts.
import { workspaceName, type HostState, type RecordAnswer, type RecordQuery, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { CLOUD_QUOTAS } from "@reslope/contracts/site-operations";
import { sameSitePolicy, sharesApp } from "@/lib/application/hosted-sites/same-site";
import { versionPicture } from "@/lib/application/artifact-icon";
import { config } from "./config";
import { rbacQuery } from "./db";
import { hostStateSql, whyOffline } from "./hosted-sites/hosts";
import { readIcon } from "./hosted-sites/icons";
import { findShare, shownVersion, whyClosed } from "./hosted-sites/shares";
import { addTraffic, openTenant, overTraffic } from "./hosted-sites/tenants";
import type { Row } from "./metadata-model";
import type { Value } from "./rbac-store";
import { runDue } from "./site-records";
import { pluginsNamed } from "./site-plugins";
import { readFile, readObject, readRecords, type SiteFile } from "./site-reading";
import { RULES_FILE, versionManifest } from "./site-rules";

const sameSiteServed = async (host: string, now: number) => !sharesApp(host) || (await sameSitePolicy(rbacQuery, now)).serves;
const id = (value: unknown) => value as Value;
const find = async (host: string): Promise<Row | undefined> => (await rbacQuery(`${hostStateSql} WHERE b.host=$1`, [host]))[0];

/** Answers of the last seconds, because a web server asks for each new connection. A removed host name keeps its certificate that long. */
const asked = new Map<string, { until: number; allowed: boolean }>();
export function __resetCertificatesForTests() { asked.clear(); limited.clear(); }

const limited = new Map<string, { until: number; over: boolean }>();
/** Looked up every few seconds, because it only moves with what the web processes report. */
async function overLimit(tenant: string, now: number) {
  if (!config.cloud) return false;
  const known = limited.get(tenant);
  if (known && known.until > now) return known.over;
  const over = await overTraffic(rbacQuery, tenant, CLOUD_QUOTAS, now);
  if (limited.size > 5000) limited.clear();
  limited.set(tenant, { over, until: now + 5000 });
  return over;
}
/** The name of a share on the share domain, or null for any other host name. */
const shareName = (host: string) => { const domain = config.hostedSites?.share; return domain && host.endsWith("." + domain) ? host.slice(0, -domain.length - 1) : null; };
async function shareState(host: string, name: string, now: number): Promise<HostState> {
  let row = await findShare(rbacQuery, name);
  if (row?.revoked_at === null && await runDue(now, String(row.site_id)).catch(error => { console.error("[sites] schedules failed:", (error as Error).message); return 0; })) row = await findShare(rbacQuery, name);
  if (!row || whyClosed(row, now).length) return { kind: "missing", clear: false };
  if (await overLimit(String(row.tenant_id), now)) return { kind: "limited", seconds: nextMonth(now) };
  const main = row.share_id == null, comments = main ? Number(row.main_comments) === 1 : row.link_mode === "comment", [own] = main ? await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state='on'", [id(row.site_id)]) : [];
  const site = own && await find(String(own.host)), canonical = site && !whyOffline(site).length ? String(own.host) : null, path = main ? "/s/" + String(row.slug) : row.link_token ? "/v/" + String(row.link_token) : null;
  return {
    kind: "site", site: String(row.site_id), version: shownVersion(row), host, canonical, staging: !main || row.visibility !== "public", clear: false, share: { app: path && config.mainUrl + path, comments, ...(row.official_version_id != null && { official: String(row.official_version_id) }) }, ...(row.icon != null && { icon: String(row.icon) }),
    generation: `${row.official_revision}.${row.generation}.${row.link_revision ?? "main"}.${row.visibility}.${Number(comments)}.${canonical ?? ""}`,
  };
}
const nextMonth = (now: number) => { const date = new Date(now); return Math.ceil((Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1) - now) / 1000); };

/** An ordinary artifact has its page at the top, and a site has it in the folder of the rules. */
export const followsRules = (files: string[], entry: string) => files.includes(RULES_FILE) || entry === "public/index.html";

/** The icon of a site at one version as a small PNG. Nothing when the server shows its own. */
export async function siteIcon(site: string, version: string): Promise<SiteFile | null> {
  const bytes = (await readIcon(rbacQuery, site))?.picture ?? await versionPicture(version);
  return bytes && { bytes };
}

export const hostedSiteReader = {
  async allowCertificate(host: string, now = Date.now()) {
    const known = asked.get(host);
    if (known && known.until > now) return known.allowed;
    const row = await find(host);
    const allowed = !!row && row.trust === "verified" && row.state !== "suspended" && Number(row.present) === 1 && (row.domain_tenant == null || row.domain_tenant === row.tenant_id)
      && (row.state !== "redirect" || Number(row.redirect_until) > now) && await sameSiteServed(host, now);
    if (asked.size > 5000) asked.clear();
    asked.set(host, { allowed, until: now + 5000 });
    return allowed;
  },

  async state(host: string, now = Date.now()): Promise<HostState> {
    const share = shareName(host);
    if (share !== null) return shareState(host, share, now);
    let row = await find(host);
    // A page must not stay old because a timer is late. A plan that fails is told to the owner and never to a visitor.
    if (row?.state === "on" && await runDue(now, String(row.site_id)).catch(error => { console.error("[sites] schedules failed:", (error as Error).message); return 0; })) row = await find(host);
    if (!row) return { kind: "missing", clear: (await rbacQuery("SELECT 1 AS known FROM hosted_sites_host_history WHERE host=$1 LIMIT 1", [host])).length > 0 };
    if (!await sameSiteServed(host, now)) return { kind: "missing", clear: false };
    if (row.state === "redirect") {
      const [main] = Number(row.redirect_until) > now ? await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state='on'", [id(row.site_id)]) : [];
      // It ends with the public access of the site, so an old address never tells where a closed one is.
      return main && !whyOffline({ ...row, state: "on", activated_by: row.owner_id, approved_version: row.official_version_id, approved_revision: row.official_revision }).length
        ? { kind: "redirect", to: String(main.host) } : { kind: "missing", clear: true };
    }
    if (row.state !== "on" || whyOffline(row).length) return { kind: "missing", clear: row.state === "off" };
    // A main address that is offline itself, such as one below a suspended domain, gets no visitors from the others.
    const main = Number(row.canonical) === 1 ? row : (await rbacQuery(`${hostStateSql} WHERE b.site_id=$1 AND b.canonical=1 AND b.state='on'`, [id(row.site_id)]))[0];
    const canonical = main && !whyOffline(main).length ? String(main.host) : null, staging = Number(row.staging) === 1;
    if (canonical && canonical !== host && !staging) return { kind: "redirect", to: canonical };
    if (await overLimit(String(row.tenant_id), now)) return { kind: "limited", seconds: nextMonth(now) };
    return { kind: "site", site: String(row.site_id), version: String(row.official_version_id), generation: `${row.official_revision}.${row.generation}`, host, canonical, staging, clear: Number(row.clear_until ?? 0) > now, ...(row.icon != null && { icon: String(row.icon) }) };
  },

  /** The workspace whose app a host name of Reslope Cloud is. */
  async workspace(host: string) {
    const name = workspaceName(config.hostedSites!, host);
    return name ? openTenant(rbacQuery, name) : null;
  },
  /** What the web process sent to visitors since it last said so: requests and bytes for each host name. */
  async count(traffic: Record<string, [requests: number, bytes: number]>, now = Date.now()) {
    if (config.cloud) for (const [host, [requests, bytes]] of Object.entries(traffic)) await addTraffic(rbacQuery, host, requests, bytes, now);
  },

  async manifest(host: string, version: string): Promise<SiteManifest | null> {
    const state = await this.state(host);
    if (state.kind !== "site" || state.version !== version) return null;
    const [row] = await rbacQuery("SELECT created_at,entry FROM versions WHERE id=$1", [version]), manifest = await versionManifest(state.site, version), entry = String(row.entry);
    return { ...manifest, createdAt: new Date(Number(row.created_at)).toISOString(), ...(state.share && !followsRules(manifest.files, entry) && { plain: { entry, connect: config.cspConnectSrc } }) };
  },
  /** Published records of a public collection, with the fields that the rules make public. */
  async records(host: string, version: string, query: RecordQuery): Promise<RecordAnswer | null> {
    const state = await this.state(host);
    return state.kind === "site" && state.version === version ? readRecords(state.site, version, query, { official: state.share?.official }) : null;
  },
  plugins: pluginsNamed,
  /** One file of the version that the host name serves now, or a part of it. A part that does not exist has no bytes. */
  async file(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
    const state = await this.state(host);
    if (state.kind !== "site" || state.version !== version) return null;
    return readFile(state.site, version, path, range);
  },
  /** An object of the media store, only while something published shows it. */
  async media(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
    const state = await this.state(host);
    return state.kind === "site" && state.version === version ? readObject(state.site, path, range) : null;
  },
  /** The icon that somebody set, else the one that the version names. */
  async icon(host: string, version: string): Promise<SiteFile | null> {
    const state = await this.state(host);
    return state.kind === "site" && state.version === version ? siteIcon(state.site, version) : null;
  },
};
