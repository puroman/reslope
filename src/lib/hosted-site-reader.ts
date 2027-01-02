// What a visitor of a host name may get. Every request asks again, so a change counts from the next one. Nothing here knows drafts.
import { sameSite, type HostState, type RecordAnswer, type RecordQuery, type SiteManifest } from "@reslope/contracts/hosted-sites";
import { sameSitePolicy } from "@/lib/application/hosted-sites/same-site";
import { config } from "./config";
import { rbacQuery } from "./db";
import { hostStateSql, whyOffline } from "./hosted-sites/hosts";
import type { Row } from "./metadata-model";
import type { Value } from "./rbac-store";
import { publicRecords } from "./hosted-sites/public-records";
import { runDue } from "./site-records";
import { mediaByIds, publicMedia, shownAt } from "./hosted-sites/media";
import { readMedia } from "./site-media";
import { assetsOf, isMedia, spokenLocale, storedLocale, versionManifest, versionRules } from "./site-rules";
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

async function readRecords(site: string, version: string, query: RecordQuery): Promise<RecordAnswer | null> {
  const rules = await versionRules(site, version), collection = Object.hasOwn(rules.collections, query.collection) ? rules.collections[query.collection] : undefined, locale = storedLocale(rules, query.locale);
  if (!collection?.public || locale === null) return null;
  const fallback = rules.site.locales?.fallback, other = fallback === undefined ? null : storedLocale(rules, fallback);
  const answer = await publicRecords(rbacQuery, site, query, { postgres: config.dbDriver === "postgres", locale, fallback: other === locale ? null : other, fields: collection.publicFields, declared: Object.keys(collection.fields), spoken: stored => spokenLocale(rules, stored) });
  const ids = [...new Set(answer.items.flatMap(({ data }) => assetsOf(collection, data, true).filter(isMedia)))];
  return ids.length ? { ...answer, media: Object.fromEntries(Array.from(await mediaByIds(rbacQuery, site, ids), ([id, media]) => [id, publicMedia(media)])) } : answer;
}
/** The file, or one part of it. */
async function part(total: () => Promise<number>, read: (range?: [number, number]) => Promise<Uint8Array>, range: string | null | undefined): Promise<SiteFile> {
  if (!range) return { bytes: await read() };
  const size = await total(), wanted = partOf(range, size);
  if (wanted === "outside") return { bytes: null, total: size };
  return wanted ? { bytes: await read(wanted), part: wanted, total: size } : { bytes: await read() };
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
    const [main] = await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state='on'", [id(row.site_id)]);
    const canonical = main ? String(main.host) : null, staging = Number(row.staging) === 1;
    if (canonical && canonical !== host && !staging) return { kind: "redirect", to: canonical };
    return { kind: "site", site: String(row.site_id), version: String(row.official_version_id), generation: `${row.official_revision}.${row.generation}`, host, canonical, staging, clear: Number(row.clear_until ?? 0) > now };
  },

  async manifest(host: string, version: string): Promise<SiteManifest | null> {
    const state = await this.state(host);
    if (state.kind !== "site" || state.version !== version) return null;
    const [row] = await rbacQuery("SELECT created_at FROM versions WHERE id=$1", [version]);
    return { ...await versionManifest(state.site, version), createdAt: new Date(Number(row.created_at)).toISOString() };
  },
  /** Published records of a public collection, with the fields that the rules make public. */
  async records(host: string, version: string, query: RecordQuery): Promise<RecordAnswer | null> {
    const state = await this.state(host);
    return state.kind === "site" && state.version === version ? readRecords(state.site, version, query) : null;
  },
  /** One file of the version that the host name serves now, or a part of it. A part that does not exist has no bytes. */
  async file(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
    const state = await this.state(host);
    if (state.kind !== "site" || state.version !== version) return null;
    const storage = getStorage();
    if (await storage.stat(state.site, version, path) !== "file") return null;
    return part(async () => await storage.sizeOf(state.site, version, path) ?? 0, async one => one ? (await storage.readRange(state.site, version, path, ...one)).bytes : storage.read(state.site, version, path), range);
  },
  /** An object of the media store, only while something published shows it. */
  async media(host: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
    const state = await this.state(host), shown = state.kind === "site" && state.version === version ? await shownAt(rbacQuery, state.site, path) : null;
    if (!shown) return null;
    const { media, width } = shown, smaller = media.variants.reduce((sum, one) => sum + one.bytes, 0);
    return part(async () => width ? media.variants.find(one => one.width === width)!.bytes : media.bytes - smaller, async one => (await readMedia(media, width, one)).bytes, range);
  },
};
