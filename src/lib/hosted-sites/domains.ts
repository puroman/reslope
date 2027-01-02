// The pool of domains that this server may use for sites. Nothing here switches a site on.
import { covers } from "@reslope/contracts/hosted-sites";
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { emit } from "./events";
import { bump } from "./publishing";

export interface Domain {
  id: string;
  /** A domain, or `*.` and a domain. */
  pattern: string;
  workspaceId: string | null;
  trust: "pending" | "verified" | "suspended";
  source: "dns" | "local";
  challenge: string;
  includeSubdomains: boolean;
  autoRestore: boolean;
  addedBy: string | null;
  addedAt: number;
  verifiedAt: number | null;
  checkedAt: number | null;
  failures: number;
}
export const RECHECK = 6 * 3_600_000, FAILURES = 3;
const number = (value: unknown) => value == null ? null : Number(value);
export const toDomain = (row: Row): Domain => ({
  id: String(row.id), pattern: String(row.pattern), workspaceId: row.tenant_id as string | null, trust: row.trust as Domain["trust"], source: row.source as Domain["source"],
  challenge: String(row.challenge), includeSubdomains: Number(row.include_subdomains) === 1, autoRestore: Number(row.auto_restore) === 1, addedBy: row.added_by as string | null,
  addedAt: Number(row.added_at), verifiedAt: number(row.verified_at), checkedAt: number(row.checked_at), failures: Number(row.failures),
});
export const rootOf = (pattern: string) => pattern.replace(/^\*\./, "");
/** The record that proves who controls the domain. It does not say where its visitors go. */
export const proof = ({ pattern, challenge }: Pick<Domain, "pattern" | "challenge">) => ({ type: "TXT", name: "_reslope-verify." + rootOf(pattern), value: "reslope-verify=" + challenge });

export async function findDomain(q: RbacQuery, pattern: string, lock = "") {
  const [row] = await q("SELECT * FROM hosted_sites_domains WHERE pattern=$1" + lock, [pattern]);
  return row ? toDomain(row) : null;
}
export const listDomains = async (q: RbacQuery) => (await q("SELECT * FROM hosted_sites_domains ORDER BY pattern")).map(toDomain);

export async function insertDomain(q: RbacQuery, domain: Pick<Domain, "pattern" | "workspaceId" | "trust" | "source" | "challenge" | "includeSubdomains" | "autoRestore" | "addedBy">, now: number) {
  const [row] = await q(`INSERT INTO hosted_sites_domains(id,pattern,tenant_id,trust,source,challenge,include_subdomains,auto_restore,added_by,added_at,verified_at,checked_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) ON CONFLICT(pattern) DO NOTHING RETURNING *`, [createId("sdm"), domain.pattern, domain.workspaceId, domain.trust, domain.source, domain.challenge,
    Number(domain.includeSubdomains), Number(domain.autoRestore), domain.addedBy, now, domain.trust === "verified" ? now : null]);
  return row ? toDomain(row) : null;
}

/** The most exact verified entry decides, also when it belongs to another workspace. A wildcard is more exact than a whole domain.
 * A suspended entry closes everything below it, so nobody gets around it with a wider or a narrower one. */
export function entryFor(domains: Domain[], host: string): Domain | null {
  if (domains.some(({ trust, pattern }) => trust === "suspended" && covers(pattern, host, true))) return null;
  const fitting = domains.filter(({ trust, pattern, includeSubdomains }) => trust === "verified" && covers(pattern, host, includeSubdomains));
  const rank = ({ pattern }: Domain) => pattern === host ? Infinity : rootOf(pattern).length + (pattern.startsWith("*.") ? 0.5 : 0);
  return fitting.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

/** `covers` with subdomains, for the host name of a binding b and the entry p. */
const below = `(CASE WHEN p.pattern LIKE '*.%' THEN b.host LIKE '%'||SUBSTR(p.pattern,2) AND b.host NOT LIKE '%.%'||SUBSTR(p.pattern,2) ELSE b.host=p.pattern OR b.host LIKE '%.'||p.pattern END)`;
/** The trust of a binding b with the entry d. What `entryFor` closes for a new binding is closed for the others too. */
export const trustSql = `CASE WHEN EXISTS (SELECT 1 FROM hosted_sites_domains p WHERE p.trust='suspended' AND ${below}) THEN 'suspended' ELSE d.trust END`;

/** The artifacts below a domain, whose cached pages end with a change of its trust. */
async function refresh(q: RbacQuery, domainId: string, event: "host.suspended" | "host.restored" | "host.unbound", now: number) {
  const rows = await q(`SELECT b.site_id,b.host FROM hosted_sites_bindings b JOIN hosted_sites_domains p ON p.id=$1 WHERE b.domain_id=p.id${event === "host.unbound" ? "" : ` OR ${below}`} ORDER BY b.site_id,b.host`, [domainId]);
  for (const site of new Set(rows.map(row => String(row.site_id)))) await bump(q, site);
  for (const { site_id, host } of rows) await emit(q, String(site_id), event, { hostname: String(host) }, now);
}
/** The state of each host name stays as it was, so a restored domain serves again what its owners had switched on. What a person suspended does not come back by itself. */
export async function setTrust(q: RbacQuery, { id }: Pick<Domain, "id">, trust: Domain["trust"], now: number, autoRestore?: boolean) {
  if (autoRestore !== undefined) await q("UPDATE hosted_sites_domains SET auto_restore=$2 WHERE id=$1", [id, Number(autoRestore)]);
  await q("UPDATE hosted_sites_domains SET trust=$2,checked_at=$3,failures=0,verified_at=CASE WHEN $2='verified' THEN $3 ELSE verified_at END WHERE id=$1", [id, trust, now]);
  await refresh(q, id, trust === "verified" ? "host.restored" : "host.suspended", now);
}
export async function removeDomain(q: RbacQuery, { id }: Pick<Domain, "id">, now: number): Promise<string[]> {
  await refresh(q, id, "host.unbound", now);
  const hosts = await q("SELECT host FROM hosted_sites_bindings WHERE domain_id=$1 ORDER BY host", [id]);
  await q("DELETE FROM hosted_sites_bindings WHERE domain_id=$1", [id]);
  await q("DELETE FROM hosted_sites_domains WHERE id=$1", [id]);
  return hosts.map(row => String(row.host));
}

/** What one look at the DNS record means. The caller writes the log and tells the administrator. */
export async function applyCheck(q: RbacQuery, domain: Domain, found: boolean, now: number): Promise<"verified" | "restored" | "warning" | "suspended" | "unchanged"> {
  if (found) {
    if (domain.trust === "pending" || (domain.trust === "suspended" && domain.autoRestore)) {
      await setTrust(q, domain, "verified", now);
      return domain.trust === "pending" ? "verified" : "restored";
    }
    await q("UPDATE hosted_sites_domains SET checked_at=$2,failures=0 WHERE id=$1", [domain.id, now]);
    return "unchanged";
  }
  const failures = domain.failures + 1;
  if (domain.trust === "verified" && failures >= FAILURES) {
    await setTrust(q, domain, "suspended", now);
    return "suspended";
  }
  await q("UPDATE hosted_sites_domains SET checked_at=$2,failures=$3 WHERE id=$1", [domain.id, now, failures]);
  return domain.trust === "verified" && failures === 1 ? "warning" : "unchanged";
}
