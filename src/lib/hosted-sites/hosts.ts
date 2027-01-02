// The host names of an artifact: who bound them, what they may serve, and why one serves nothing.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { mainSharingActiveSql } from "@/lib/sharing-sql";
import { trustSql } from "./domains";
import { conflict, missing } from "./errors";
import { bump, type By } from "./publishing";

export interface Host {
  host: string;
  siteId: string;
  domainId: string;
  state: "pending" | "off" | "on" | "suspended" | "redirect";
  canonical: boolean;
  staging: boolean;
  boundBy: string;
  boundAt: number;
  activatedBy: string | null;
  activatedAt: number | null;
  approvedVersion: string | null;
  redirectUntil: number | null;
  readyAt: number | null;
  clearUntil: number | null;
}
const DAY = 86_400_000;
/** How long the first answers after a change of hands tell the browser to forget what the earlier site left there. */
const CLEARING = 30 * DAY;
const number = (value: unknown) => value == null ? null : Number(value);
export const toHost = (row: Row): Host => ({
  host: String(row.host), siteId: String(row.site_id), domainId: String(row.domain_id), state: row.state as Host["state"], canonical: Number(row.canonical) === 1, staging: Number(row.staging) === 1,
  boundBy: String(row.bound_by), boundAt: Number(row.bound_at), activatedBy: row.activated_by as string | null, activatedAt: number(row.activated_at), approvedVersion: row.approved_version as string | null,
  redirectUntil: number(row.redirect_until), readyAt: number(row.ready_at), clearUntil: number(row.clear_until),
});

export async function findHost(q: RbacQuery, host: string, lock = "") {
  const [row] = await q("SELECT * FROM hosted_sites_bindings WHERE host=$1" + lock, [host]);
  return row ? toHost(row) : null;
}
export async function hostOf(q: RbacQuery, siteId: string, host: string, lock = "") {
  const found = await findHost(q, host, lock);
  if (found?.siteId !== siteId) throw missing("Host name");
  return found;
}

/**
 * Binds a host name that nobody else uses. One that served another artifact stays closed to everybody else, because the browsers of its
 * visitors can still hold what that site stored there. Only an unlock by an administrator, made for this pair, opens it once.
 */
export async function bindHost(q: RbacQuery, { host, siteId, domainId, by, pending, canonical, staging }: {
  host: string; siteId: string; domainId: string; by: string; pending: boolean; canonical?: boolean; staging: boolean;
}, now: number): Promise<Host> {
  const taken = await findHost(q, host);
  if (taken && !(taken.siteId === siteId && taken.state === "redirect")) {
    throw taken.siteId === siteId ? conflict("already_bound", `${host} is bound to this artifact already.`) : conflict("hostname_taken", `${host} is in use.`);
  }
  const earlier = await q("SELECT site_id FROM hosted_sites_host_history WHERE host=$1 AND site_id<>$2 LIMIT 1", [host, siteId]);
  if (earlier.length) {
    const used = await q(`UPDATE hosted_sites_host_unlocks SET used_at=$3 WHERE host=$1 AND site_id=$2 AND used_at IS NULL AND expires_at>$3 RETURNING id`, [host, siteId, now]);
    if (!used.length) throw conflict("hostname_reused", `${host} served another artifact before. An administrator of this server can unlock it once for this one.`);
  }
  const [{ count }] = await q("SELECT COUNT(*) AS count FROM hosted_sites_bindings WHERE site_id=$1 AND canonical=1 AND state<>'redirect' AND host<>$2", [siteId, host]);
  const main = canonical ?? (!staging && Number(count) === 0);
  await q("DELETE FROM hosted_sites_bindings WHERE host=$1 AND site_id=$2 AND state='redirect'", [host, siteId]);
  const [row] = await q(`INSERT INTO hosted_sites_bindings(host,domain_id,site_id,bound_by,bound_at,state,canonical,staging,clear_until) VALUES($1,$2,$3,$4,$5,$6,0,$7,$8)
    ON CONFLICT(host) DO NOTHING RETURNING *`, [host, domainId, siteId, by, now, pending ? "pending" : "off", Number(staging), earlier.length ? now + CLEARING : null]);
  if (!row) throw conflict("hostname_taken", `${host} is in use.`);
  if (main) await makeCanonical(q, siteId, host);
  return { ...toHost(row), canonical: main };
}

/** One main address for each artifact. A staging address never is it. */
export async function makeCanonical(q: RbacQuery, siteId: string, host: string) {
  await q("UPDATE hosted_sites_bindings SET canonical=CASE WHEN host=$2 THEN 1 ELSE 0 END,staging=CASE WHEN host=$2 THEN 0 ELSE staging END WHERE site_id=$1", [siteId, host]);
  await bump(q, siteId);
}
export async function setStaging(q: RbacQuery, siteId: string, host: string, staging: boolean) {
  await q("UPDATE hosted_sites_bindings SET staging=$3,canonical=CASE WHEN $3=1 THEN 0 ELSE canonical END WHERE site_id=$1 AND host=$2", [siteId, host, Number(staging)]);
  await bump(q, siteId);
}

/** From here on the host name has a history, so another artifact does not get it without an unlock. */
export async function enableHost(q: RbacQuery, { host, siteId }: Pick<Host, "host" | "siteId">, official: { version: string; revision: number }, by: By & { userId: string }, now: number) {
  await q(`UPDATE hosted_sites_bindings SET state='on',activated_by=$3,activated_at=$4,activated_with=$5,approved_version=$6,approved_revision=$7 WHERE host=$1 AND site_id=$2`,
    [host, siteId, by.userId, now, by.credentialId, official.version, official.revision]);
  await q(`INSERT INTO hosted_sites_host_history(host,site_id,first_at,last_at) VALUES($1,$2,$3,$3) ON CONFLICT(host,site_id) DO UPDATE SET last_at=excluded.last_at`, [host, siteId, now]);
  await bump(q, siteId);
}
export async function disableHost(q: RbacQuery, { host, siteId }: Pick<Host, "host" | "siteId">) {
  await q("UPDATE hosted_sites_bindings SET state='off',activated_by=NULL,activated_at=NULL,activated_with=NULL,approved_version=NULL,approved_revision=NULL WHERE host=$1 AND site_id=$2 AND state IN ('on','suspended','pending')", [host, siteId]);
  await bump(q, siteId);
}
export async function unbindHost(q: RbacQuery, { host, siteId, canonical }: Pick<Host, "host" | "siteId" | "canonical">, redirectUntil: number | null) {
  if (redirectUntil) await q("UPDATE hosted_sites_bindings SET state='redirect',redirect_until=$3,canonical=0,staging=0,activated_by=NULL,activated_at=NULL,activated_with=NULL,approved_version=NULL,approved_revision=NULL WHERE host=$1 AND site_id=$2", [host, siteId, redirectUntil]);
  else await q("DELETE FROM hosted_sites_bindings WHERE host=$1 AND site_id=$2", [host, siteId]);
  if (canonical) {
    const [next] = await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND state<>'redirect' AND staging=0 ORDER BY bound_at,host LIMIT 1", [siteId]);
    if (next) await makeCanonical(q, siteId, String(next.host));
  }
  await bump(q, siteId);
}

export async function unlockHost(q: RbacQuery, { host, siteId, by, reason }: { host: string; siteId: string; by: string; reason: string }, now: number) {
  const bound = await findHost(q, host);
  if (bound && (bound.state !== "redirect" || (bound.redirectUntil ?? 0) > now)) throw conflict("hostname_in_use", `${host} is still bound or redirects. Unbind it first.`);
  await q("DELETE FROM hosted_sites_bindings WHERE host=$1", [host]);
  const id = createId("sun"), expiresAt = now + DAY;
  await q("UPDATE hosted_sites_host_unlocks SET expires_at=$2 WHERE host=$1 AND used_at IS NULL AND expires_at>$2", [host, now]);
  await q("INSERT INTO hosted_sites_host_unlocks(id,host,site_id,unlocked_by,reason,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)", [id, host, siteId, by, reason, now, expiresAt]);
  return { id, expiresAt };
}
export const earlierSites = async (q: RbacQuery, host: string) => (await q("SELECT site_id FROM hosted_sites_host_history WHERE host=$1 ORDER BY last_at DESC", [host])).map(row => String(row.site_id));

/** Every condition for one host name in one place. The reader of a visitor and the list for the owner use the same one. */
export const hostStateSql = `SELECT b.*,${trustSql} AS trust,d.pattern,d.tenant_id AS domain_tenant,s.slug,s.title,s.owner_id,s.tenant_id,s.official_version_id,s.official_revision,s.draft,s.visibility,
  COALESCE(st.generation,0) AS generation,COALESCE(st.held,0) AS held,COALESCE(st.require_review,0) AS require_review,ic.hash AS icon,
  CASE WHEN s.deleted_at IS NULL AND s.taken_down_at IS NULL AND s.purged_at IS NULL THEN 1 ELSE 0 END AS present,
  CASE WHEN t.disabled_at IS NULL AND u.id IS NOT NULL AND u.disabled_at IS NULL THEN 1 ELSE 0 END AS account_active,
  CASE WHEN s.visibility IN ('public','unlisted') AND ${mainSharingActiveSql} THEN 1 ELSE 0 END AS open
  FROM hosted_sites_bindings b JOIN hosted_sites_domains d ON d.id=b.domain_id JOIN sites s ON s.id=b.site_id JOIN tenants t ON t.id=s.tenant_id
  LEFT JOIN users u ON u.id=s.owner_id LEFT JOIN hosted_sites_state st ON st.site_id=s.id LEFT JOIN hosted_sites_icons ic ON ic.site_id=s.id`;

/** Empty when the site of this host name can be seen. */
export function whyOffline(row: Row): string[] {
  const reasons: [boolean, string][] = [
    [Number(row.present) === 0, "artifact_deleted"], [Number(row.account_active) === 0, "account_disabled"],
    [row.trust !== "verified", "domain_not_verified"], [row.domain_tenant != null && row.domain_tenant !== row.tenant_id, "domain_of_another_workspace"],
    [row.state === "pending", "waiting_for_owner"], [row.state === "suspended", "suspended"], [row.state === "off", "switched_off"],
    [!row.official_version_id, "no_official_version"],
    [row.state === "on" && row.activated_by !== row.owner_id, "switched_off"],
    [row.state === "on" && !!row.official_version_id && (row.approved_version !== row.official_version_id || Number(row.approved_revision) !== Number(row.official_revision)), "official_version_not_approved"],
    [Number(row.open) === 0 || Boolean(Number(row.draft)), "not_public"], [Number(row.held) === 1, "opened_by_a_folder"],
  ];
  return [...new Set(reasons.filter(([holds]) => holds).map(([, name]) => name))];
}
