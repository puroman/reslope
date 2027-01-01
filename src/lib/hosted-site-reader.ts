// What a visitor of a host name may get. Every request asks again, so a change counts from the next one. Nothing here knows drafts.
import { sameSite, type HostState, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { sameSitePolicy } from "@/lib/application/hosted-sites/same-site";
import { config } from "./config";
import { rbacQuery } from "./db";
import { hostStateSql, whyOffline } from "./hosted-sites/hosts";
import type { Row } from "./metadata-model";
import type { Value } from "./rbac-store";
import { versionManifest } from "./site-rules";
import { getStorage } from "./storage";

export interface SiteFile { bytes: Uint8Array | null; part?: [start: number, end: number]; total?: number }
const PART = 16 * 1024 * 1024;
/** One range, cut to a size that fits in memory. Anything that is not one range gets the whole file, as the standard allows. */
export function partOf(range: string, total: number): [number, number] | "outside" | null {
  const found = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(range.trim());
  if (!found || (!found[1] && !found[2])) return null;
  const start = found[1] ? Number(found[1]) : Math.max(0, total - Number(found[2])), end = Math.min(found[1] && found[2] ? Number(found[2]) : total - 1, total - 1, start + PART - 1);
  return start >= total || end < start ? "outside" : [start, end];
}

const sameSiteServed = async (host: string, now: number) => !sameSite(host, config.hostedSites!.app) || (await sameSitePolicy(rbacQuery, now)).serves;
const id = (value: unknown) => value as Value;
const find = async (host: string): Promise<Row | undefined> => (await rbacQuery(`${hostStateSql} WHERE b.host=$1`, [host]))[0];

/** Answers of the last seconds, because a web server asks for each new connection. A removed host name keeps its certificate that long. */
const asked = new Map<string, { until: number; allowed: boolean }>();
export function __resetCertificatesForTests() { asked.clear(); }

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
    const row = await find(host);
    if (!row) return { kind: "missing", clear: (await rbacQuery("SELECT 1 AS known FROM hosted_sites_host_history WHERE host=$1 LIMIT 1", [host])).length > 0 };
    if (!await sameSiteServed(host, now)) return { kind: "missing", clear: false };
    if (row.state === "redirect") {
      const [main] = Number(row.redirect_until) > now ? await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state='on'", [id(row.site_id)]) : [];
      // It ends with the public access of the site, so an old address never tells where a closed one is.
      return main && !whyOffline({ ...row, state: "on", activated_by: row.owner_id, approved_version: row.official_version_id, approved_revision: row.official_revision }).length
        ? { kind: "redirect", to: String(main.host) } : { kind: "missing", clear: true };
    }
    if (row.state !== "on" || whyOffline(row).length) return { kind: "missing", clear: row.state === "off" };
    const [main] = await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state='on'", [id(row.site_id)]);
    const canonical = main ? String(main.host) : null, staging = Number(row.staging) === 1;
    if (canonical && canonical !== host && !staging) return { kind: "redirect", to: canonical };
    return { kind: "site", site: String(row.site_id), version: String(row.official_version_id), generation: `${row.official_revision}.${row.generation}`, host, canonical, staging, clear: Number(row.clear_until ?? 0) > now };
  },

  async manifest(host: string, version: string): Promise<SiteManifest | null> {
    const state = await this.state(host);
    return state.kind === "site" && state.version === version ? versionManifest(state.site, version) : null;
  },
  /** One file of the version that the host name serves now, or a part of it. A part that does not exist has no bytes. */
  async file(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
    const state = await this.state(host);
    if (state.kind !== "site" || state.version !== version) return null;
    const storage = getStorage();
    if (await storage.stat(state.site, version, path) !== "file") return null;
    const total = range ? await storage.sizeOf(state.site, version, path) ?? 0 : 0, part = range ? partOf(range, total) : null;
    if (part === "outside") return { bytes: null, total };
    if (!part) return { bytes: await storage.read(state.site, version, path) };
    return { bytes: (await storage.readRange(state.site, version, path, ...part)).bytes, part, total };
  },
};
