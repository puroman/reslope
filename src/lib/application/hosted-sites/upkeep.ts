// What Sites does by itself: looks at the domains again and ends what was allowed only for a while.
import { config } from "@/lib/config";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { applyCheck, RECHECK, toDomain } from "@/lib/hosted-sites/domains";
import { notify, writeAudit } from "@/lib/hosted-sites/ledger";
import { bump } from "@/lib/hosted-sites/publishing";
import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { reachesServer } from "@/lib/site-dns";
import { proven } from "./domains";
import { administrators } from "./management";
import { sameSiteHosts, sameSitePolicy } from "./same-site";

const byItself = (q: RbacQuery, action: string, target: string, after: unknown, now: number, site?: { id: string; ownerId: string | null }) => writeAudit(q, {
  userId: null, ownerId: site?.ownerId ?? null, siteId: site?.id, credentialId: null, credentialName: null, via: "scheduler", action, target, after, result: "done", requestId: createId("req"),
}, now);

/** Every server asks for the same rows. The one that moves `checked_at` first does the work. */
export async function recheckDomains(now: number) {
  const due = await rbacQuery("SELECT * FROM hosted_sites_domains WHERE source='dns' AND (trust='verified' OR (trust='suspended' AND auto_restore=1)) AND COALESCE(checked_at,0)<$1 ORDER BY checked_at LIMIT 20", [now - RECHECK]);
  for (const row of due) {
    const claimed = await rbacQuery("UPDATE hosted_sites_domains SET checked_at=$2 WHERE id=$1 AND COALESCE(checked_at,0)=$3 RETURNING *", [String(row.id), now, Number(row.checked_at ?? 0)]);
    if (!claimed.length) continue;
    const domain = toDomain(claimed[0]), found = await proven(domain);
    // When the DNS itself is down nobody knows, and that must not take sites offline. It is asked again soon.
    if (found === null) {
      await rbacQuery("UPDATE hosted_sites_domains SET checked_at=$2 WHERE id=$1", [domain.id, now - RECHECK + 15 * 60_000]);
      continue;
    }
    await rbacTransaction(async q => {
      const outcome = await applyCheck(q, domain, found, now);
      if (outcome === "unchanged") return;
      await byItself(q, "domain_check", domain.pattern, { outcome }, now);
      const message = { warning: `The DNS record of ${domain.pattern} is missing. After two more failed checks its host names go offline.`, suspended: `The DNS record of ${domain.pattern} was missing three times. Its host names are offline until you restore the domain.`,
        restored: `The DNS record of ${domain.pattern} is back, and its host names serve again.`, verified: `The domain ${domain.pattern} is verified.` }[outcome];
      const people = new Set([...await administrators(q), ...(domain.addedBy ? [domain.addedBy] : [])]);
      if (outcome === "suspended") for (const owner of await q("SELECT DISTINCT s.owner_id FROM hosted_sites_bindings b JOIN sites s ON s.id=b.site_id WHERE b.domain_id=$1 AND s.owner_id IS NOT NULL", [domain.id])) people.add(String(owner.owner_id));
      for (const id of people) await notify(q, id, message, null, now);
    });
  }
}

/** The host names on the domain of the app stop when their time is over. */
export async function endSameSite(now: number) {
  await rbacTransaction(async q => {
    const hosts = (await sameSiteHosts(q)).filter(({ state }) => state === "on");
    if (!hosts.length || (await sameSitePolicy(q, now)).serves) return;
    for (const { host, siteId } of hosts) {
      const [site] = await q("SELECT id,owner_id,title FROM sites WHERE id=$1", [siteId]);
      await q("UPDATE hosted_sites_bindings SET state='suspended' WHERE host=$1 AND state='on'", [host]);
      await bump(q, siteId);
      await byItself(q, "host_suspend", host, { reason: "same_site" }, now, { id: siteId, ownerId: site?.owner_id as string | null });
      await notify(q, site?.owner_id as string | null, `https://${host}/ is offline, because it shares the domain of the app and this server has several accounts now. Bind the site to another domain.`, siteId, now);
    }
  });
}

/** A host name counts as live once its visitors reach this server. */
export async function checkTraffic() {
  for (const { host } of await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE state='on' AND ready_at IS NULL ORDER BY activated_at DESC LIMIT 20")) {
    if (await reachesServer(String(host), config.hostedSites!.app)) await rbacQuery("UPDATE hosted_sites_bindings SET ready_at=$2 WHERE host=$1", [String(host), Date.now()]);
  }
}
