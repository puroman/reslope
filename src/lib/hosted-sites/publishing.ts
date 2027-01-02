// The published state of a site and what follows from a change to it. Each function works inside the transaction of its caller.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { emit } from "./events";
import { saveGrant, toGrant } from "./grants";
import { notify, readSetting } from "./ledger";
import { activatedSql } from "@/lib/sharing-sql";

export interface By { userId: string | null; credentialId: string | null }
export interface SiteState { generation: number; requireReview: boolean; held: boolean; activated: boolean }

export async function readState(q: RbacQuery, siteId: string): Promise<SiteState> {
  const [row] = await q(`SELECT st.generation,st.require_review,st.held,CASE WHEN ${activatedSql} THEN 1 ELSE 0 END AS activated
    FROM sites s LEFT JOIN hosted_sites_state st ON st.site_id=s.id WHERE s.id=$1`, [siteId]);
  return { generation: Number(row?.generation ?? 0), requireReview: row?.require_review == null ? await readSetting(q, "requireReview", false) : Number(row.require_review) === 1, held: Number(row?.held ?? 0) === 1, activated: Number(row?.activated) === 1 };
}
/** The default of the server becomes the rule of the site when it is made or first goes online. Later its owner changes it. */
export async function pinReview(q: RbacQuery, siteId: string) {
  await q("INSERT INTO hosted_sites_state(site_id,require_review) VALUES($1,$2) ON CONFLICT(site_id) DO UPDATE SET require_review=COALESCE(hosted_sites_state.require_review,excluded.require_review)", [siteId, Number(await readSetting(q, "requireReview", false))]);
}
export const isActivated = async (q: RbacQuery, siteId: string) => (await readState(q, siteId)).activated;

/** Moves the public generation, which is part of the key of every cached page. */
export async function bump(q: RbacQuery, siteId: string): Promise<number> {
  const [row] = await q(`INSERT INTO hosted_sites_state(site_id,generation) VALUES($1,1)
    ON CONFLICT(site_id) DO UPDATE SET generation=hosted_sites_state.generation+1 RETURNING generation`, [siteId]);
  return Number(row.generation);
}
export async function setState(q: RbacQuery, siteId: string, column: "require_review" | "held", value: boolean) {
  await q(`INSERT INTO hosted_sites_state(site_id,${column}) VALUES($1,$2) ON CONFLICT(site_id) DO UPDATE SET ${column}=excluded.${column}`, [siteId, Number(value)]);
}

/** Every host name that serves the artifact now. A publication changes all of them, so a token has to cover all of them. */
export async function liveHosts(q: RbacQuery, siteId: string): Promise<string[]> {
  return (await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND state='on' ORDER BY host", [siteId])).map(row => String(row.host));
}

export async function recordPublication(q: RbacQuery, siteId: string, kind: "version" | "record" | "sharing", change: { recordId?: string; before: string | null; after: string | null }, by: By, now: number) {
  await q(`INSERT INTO hosted_sites_publications(id,site_id,at,kind,record_id,before_id,after_id,user_id,credential_id,generation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [createId("spb"), siteId, now, kind, change.recordId ?? null, change.before, change.after, by.userId, by.credentialId, await bump(q, siteId)]);
  const on = change.after !== null, [collection, ...rest] = (change.recordId ?? "").split("/");
  if (kind === "sharing") await emit(q, siteId, "site.access", { audience: change.after }, now);
  else if (kind === "version") await emit(q, siteId, on ? "site.published" : "site.unpublished", { version: change.after ?? change.before }, now);
  else await emit(q, siteId, on ? "record.published" : "record.unpublished", { collection, record: rest.join("/"), revision: change.after ?? change.before }, now);
}

/** Lets the host names that are on follow the official version. Without this call they stop serving, so a path that forgets it can never publish. */
export async function carryOfficial(q: RbacQuery, site: { id: string; officialVersionId?: string | null; officialRevision?: number }, before: string | null, by: By, now: number) {
  await q("UPDATE hosted_sites_bindings SET approved_version=$2,approved_revision=$3 WHERE site_id=$1 AND state='on'", [site.id, site.officialVersionId ?? null, site.officialRevision ?? 0]);
  await recordPublication(q, site.id, "version", { before, after: site.officialVersionId ?? null }, by, now);
}

/** Takes the artifact off every host name and share at once, for a new owner, a restored artifact or a change of policy. */
export async function deactivate(q: RbacQuery, siteId: string, reason: string, now: number): Promise<string[]> {
  const hosts = await q("UPDATE hosted_sites_bindings SET state='off',activated_by=NULL,activated_at=NULL,activated_with=NULL,approved_version=NULL,approved_revision=NULL WHERE site_id=$1 AND state='on' RETURNING host", [siteId]);
  await q("UPDATE hosted_sites_shares SET revoked_at=$2,revoked_reason=$3 WHERE site_id=$1 AND revoked_at IS NULL", [siteId, now, reason]);
  await bump(q, siteId);
  for (const { host } of hosts) await emit(q, siteId, "host.disabled", { hostname: String(host) }, now);
  return hosts.map((row: Row) => String(row.host));
}

/** A new owner decides everything again. Nothing that the previous one switched on, asked for or gave to an agent goes along. */
export async function handOver(q: RbacQuery, site: { id: string; title: string; ownerId?: string | null }, to: string, now: number) {
  await q("UPDATE hosted_sites_schedules SET state='cancelled',reason='transferred',decided_at=$2 WHERE site_id=$1 AND state='waiting'", [site.id, now]);
  await q("UPDATE hosted_sites_previews SET revoked_at=$2 WHERE site_id=$1 AND revoked_at IS NULL", [site.id, now]);
  await q("DELETE FROM hosted_sites_webhooks WHERE site_id=$1", [site.id]);
  await q("DELETE FROM hosted_sites_imports WHERE site_id=$1", [site.id]);
  await q("DELETE FROM hosted_sites_bindings WHERE site_id=$1 AND state='redirect'", [site.id]);
  const active = await isActivated(q, site.id), hosts = await deactivate(q, site.id, "transferred", now);
  await q("UPDATE hosted_sites_reviews SET state='cancelled',decided_at=$2 WHERE site_id=$1 AND state IN ('waiting','approved')", [site.id, now]);
  for (const row of site.ownerId ? await q("SELECT * FROM hosted_sites_grants WHERE user_id=$1 AND revoked_at IS NULL", [site.ownerId]) : []) {
    const grant = toGrant(row);
    if (grant.artifacts.includes(site.id)) await saveGrant(q, { ...grant, artifacts: grant.artifacts.filter(id => id !== site.id) });
  }
  if (!active) return;
  const list = hosts.length ? `: ${hosts.join(", ")}` : "";
  await notify(q, site.ownerId ?? null, `You gave "${site.title}" to another owner. Its site is offline${list}.`, site.id, now);
  await notify(q, to, `"${site.title}" is yours now. Its site stays offline until you switch each host name on${list}.`, site.id, now);
}
