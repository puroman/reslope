// What the workspaces of Reslope Cloud use, and how much each may use.
import type { CloudQuota } from "@reslope/contracts/site-operations";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { forbidden, missing } from "./errors";
import { readSetting } from "./ledger";

export type Quotas = Record<CloudQuota, number>;
/** What somebody set. Null or nothing takes the normal number. */
export type GivenQuotas = Partial<Record<CloudQuota, number | null>>;
export interface Tenant { id: string; slug: string; name: string; suspendedAt: number | null; suspendedReason: string | null; given: GivenQuotas }
const fields = "t.id,t.name,COALESCE(t.slug,t.id) AS slug,t.disabled_at,c.quotas,c.suspended_reason FROM tenants t LEFT JOIN hosted_sites_tenants c ON c.tenant_id=t.id";
const toTenant = (row: Row): Tenant => ({ id: String(row.id), slug: String(row.slug), name: String(row.name), suspendedAt: row.disabled_at == null ? null : Number(row.disabled_at), suspendedReason: row.suspended_reason as string | null, given: JSON.parse(String(row.quotas ?? "{}")) });

/** The shared workspaces of a server are nobody's, so nothing here changes them. */
const shared = "t.id NOT IN ('init','anonymous')";
export async function findTenant(q: RbacQuery, name: string) {
  const [row] = await q(`SELECT ${fields} WHERE (t.id=$1 OR LOWER(COALESCE(t.slug,t.id))=LOWER($1)) AND ${shared}`, [name]);
  if (!row) throw missing("Workspace");
  return toTenant(row);
}
export async function listTenants(q: RbacQuery, limit: number, cursor: string) {
  const rows = await q(`SELECT ${fields} WHERE t.id>$1 AND ${shared} ORDER BY t.id LIMIT ${Number(limit) + 1}`, [cursor]);
  return { tenants: rows.slice(0, limit).map(toTenant), nextCursor: rows.length > limit ? String(rows[limit - 1].id) : null };
}
/** The workspace whose app has the address, while it is open. */
export async function openTenant(q: RbacQuery, slug: string): Promise<{ id: string; open: boolean } | null> {
  const [row] = await q(`SELECT t.id,t.disabled_at FROM tenants t WHERE LOWER(COALESCE(t.slug,t.id))=$1 AND ${shared}`, [slug]);
  return row ? { id: String(row.id), open: row.disabled_at == null } : null;
}

export async function saveTenant(q: RbacQuery, id: string, { quotas, suspendedReason }: { quotas?: GivenQuotas; suspendedReason?: string | null }, now: number) {
  await q("INSERT INTO hosted_sites_tenants(tenant_id,updated_at) VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET updated_at=excluded.updated_at", [id, now]);
  if (quotas) await q("UPDATE hosted_sites_tenants SET quotas=$2 WHERE tenant_id=$1", [id, JSON.stringify(quotas)]);
  if (suspendedReason !== undefined) await q("UPDATE hosted_sites_tenants SET suspended_reason=$2 WHERE tenant_id=$1", [id, suspendedReason]);
}
/** Leaves out what goes back to the normal number. */
export const mergeQuotas = (before: GivenQuotas, change: GivenQuotas): GivenQuotas => Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, value]) => value !== null && value !== undefined));
export async function normalQuotas(q: RbacQuery, builtIn: Quotas): Promise<Quotas> {
  return { ...builtIn, ...await readSetting<GivenQuotas>(q, "cloudQuotas", {}) } as Quotas;
}

export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7);
const counts: Record<CloudQuota, string> = {
  liveSites: "SELECT COUNT(DISTINCT s.id) AS used FROM sites s JOIN hosted_sites_bindings b ON b.site_id=s.id WHERE s.tenant_id=$1 AND s.deleted_at IS NULL AND b.state<>'redirect'",
  domains: "SELECT COUNT(*) AS used FROM hosted_sites_domains WHERE tenant_id=$1",
  mediaBytes: "SELECT COALESCE(SUM(m.bytes),0) AS used FROM hosted_sites_media m JOIN sites s ON s.id=m.site_id WHERE s.tenant_id=$1",
  trafficBytes: "SELECT COALESCE(SUM(bytes),0) AS used FROM hosted_sites_traffic WHERE tenant_id=$1 AND month=$2",
};
const used = async (q: RbacQuery, tenant: string, name: CloudQuota, now: number) => Number((await q(counts[name], name === "trafficBytes" ? [tenant, monthOf(now)] : [tenant]))[0].used);
export async function usageOf(q: RbacQuery, tenant: string, now: number): Promise<Quotas> {
  return { liveSites: await used(q, tenant, "liveSites", now), domains: await used(q, tenant, "domains", now), mediaBytes: await used(q, tenant, "mediaBytes", now), trafficBytes: await used(q, tenant, "trafficBytes", now) };
}
async function allowed(q: RbacQuery, tenant: string, name: CloudQuota, builtIn: Quotas) {
  const [row] = await q("SELECT quotas FROM hosted_sites_tenants WHERE tenant_id=$1", [tenant]);
  return (JSON.parse(String(row?.quotas ?? "{}")) as GivenQuotas)[name] ?? (await normalQuotas(q, builtIn))[name];
}
/** `lock` makes two changes of one workspace wait for each other, so both cannot take the last place. */
export async function assertQuota(q: RbacQuery, tenant: string, name: CloudQuota, adding: number, builtIn: Quotas, now: number, lock: string) {
  await q("SELECT id FROM tenants WHERE id=$1" + lock, [tenant]);
  const most = await allowed(q, tenant, name, builtIn), already = await used(q, tenant, name, now);
  if (already + adding > most) throw forbidden("quota_exceeded", `This workspace may use ${most} ${{ liveSites: "sites", domains: "domains", mediaBytes: "bytes of media", trafficBytes: "bytes of traffic" }[name]}, and ${already} are in use.`, { quota: name, allowed: most, used: already });
}
export const overTraffic = async (q: RbacQuery, tenant: string, builtIn: Quotas, now: number) => await used(q, tenant, "trafficBytes", now) >= await allowed(q, tenant, "trafficBytes", builtIn);

/** Adds what the web processes counted for a host name. A name that is gone by now counts for nobody. */
export async function addTraffic(q: RbacQuery, host: string, requests: number, bytes: number, now: number) {
  await q(`INSERT INTO hosted_sites_traffic(tenant_id,month,requests,bytes)
    SELECT s.tenant_id,$2,CAST($3 AS BIGINT),CAST($4 AS BIGINT) FROM sites s WHERE s.id=COALESCE((SELECT b.site_id FROM hosted_sites_bindings b WHERE b.host=$1),(SELECT h.site_id FROM hosted_sites_shares h WHERE h.id=$5))
    ON CONFLICT(tenant_id,month) DO UPDATE SET requests=hosted_sites_traffic.requests+excluded.requests,bytes=hosted_sites_traffic.bytes+excluded.bytes`, [host, monthOf(now), requests, bytes, host.split(".")[0]]);
}

/** The first publication of a new site on this server. An approval is for one exact version, and it counts once. */
export async function clearance(q: RbacQuery, siteId: string) {
  const [row] = await q("SELECT cleared_version,cleared_at FROM hosted_sites_state WHERE site_id=$1", [siteId]);
  return { version: row?.cleared_version as string | null ?? null, published: row?.cleared_at != null };
}
export async function approveNew(q: RbacQuery, siteId: string, version: string | null) {
  await q("INSERT INTO hosted_sites_state(site_id,cleared_version) VALUES($1,$2) ON CONFLICT(site_id) DO UPDATE SET cleared_version=excluded.cleared_version", [siteId, version]);
}
export const markPublished = (q: RbacQuery, siteId: string, now: number) =>
  q("INSERT INTO hosted_sites_state(site_id,cleared_at) VALUES($1,$2) ON CONFLICT(site_id) DO UPDATE SET cleared_at=COALESCE(hosted_sites_state.cleared_at,excluded.cleared_at)", [siteId, now]);
/** New sites whose owner asked for an approval of a version. */
export async function newSites(q: RbacQuery, limit: number, cursor: string) {
  const [at, id] = cursor.split(":");
  const rows = await q(`SELECT v.id,v.subject,v.asked_at,v.note,s.slug,s.title,s.tenant_id FROM hosted_sites_reviews v JOIN sites s ON s.id=v.site_id LEFT JOIN hosted_sites_state st ON st.site_id=s.id
    WHERE v.state='waiting' AND v.subject LIKE 'version:%' AND st.cleared_at IS NULL AND (st.cleared_version IS NULL OR v.subject<>'version:' || st.cleared_version) AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND (v.asked_at>$1 OR (v.asked_at=$1 AND v.id>$2)) ORDER BY v.asked_at,v.id LIMIT ${Number(limit) + 1}`, [Number(at) || 0, id ?? ""]);
  const last = rows.length > limit ? rows[limit - 1] : null;
  return { sites: rows.slice(0, limit).map(row => ({ slug: String(row.slug), title: String(row.title), workspace: String(row.tenant_id), version: String(row.subject).slice(8), askedAt: Number(row.asked_at), note: row.note as string | null })), nextCursor: last ? `${last.asked_at}:${last.id}` : null };
}
