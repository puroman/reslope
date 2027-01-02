// Ends a token and takes back what visitors got from it. What somebody else changed later is listed and never overwritten.
import { SiteError } from "@/lib/hosted-sites/errors";
import { disableHost, hostOf } from "@/lib/hosted-sites/hosts";
import { dropIcon } from "@/lib/hosted-sites/icons";
import { bump, isActivated } from "@/lib/hosted-sites/publishing";
import { findRecord, revisionOf, unpublishRecord } from "@/lib/hosted-sites/records";
import { assertApproved } from "@/lib/hosted-sites/reviews";
import { toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { getSiteSharing } from "@/lib/main-link";
import { assertRecordsFit, assertServable, liveVersion, publishOne } from "@/lib/site-records";
import { roleOf } from "@/lib/site-rights";
import { versionRules } from "@/lib/site-rules";
import type { Site } from "@/lib/types";
import { holds, lockSuffix } from "./artifact";
import { openLink, setOfficial } from "./content";
import { handle, type Context } from "./context";
import { end, own } from "./grants";
import { byOf } from "./records";

interface Entry { id: string; at: number; kind: string; record: string | null; before: string | null; after: string | null; credentialId: string | null }
interface Step { artifact: string; change: "switch_off" | "opt_out" | "close_link" | "rollback_site" | "unpublish_site" | "rollback_record" | "unpublish_record" | "remove_icon"; target: string; before: string | null; after: string | null; because?: string }
interface Conflict { artifact: string; target: string; reason: string; by?: string | null; at?: number }

/** Runs the work and takes only this part of the transaction back when it is refused. */
async function attempt(q: RbacQuery, name: string, work: () => Promise<unknown>): Promise<SiteError | null> {
  await q(`SAVEPOINT ${name}`);
  let refused: SiteError | null = null;
  try { await work(); } catch (error) {
    if (!(error instanceof SiteError)) throw error;
    refused = error;
    await q(`ROLLBACK TO SAVEPOINT ${name}`);
  }
  await q(`RELEASE SAVEPOINT ${name}`);
  return refused;
}

/** What was there before the last changes in a row of this credential. Nothing when it changed nothing that still counts. */
export function before(entries: Entry[], credential: string): { later: Entry } | { back: string | null; now: string | null } | null {
  const last = entries.at(-1);
  if (!last || !entries.some(entry => entry.credentialId === credential)) return null;
  if (last.credentialId !== credential) return { later: last };
  let first = entries.length - 1;
  while (first > 0 && entries[first - 1].credentialId === credential && entries[first - 1].after === entries[first].before) first--;
  return { back: entries[first].before, now: last.after };
}

async function takeBack(context: Context, site: Site & { ownerId: string }, credential: string) {
  const { q, now, caller } = context, by = byOf(context), mine = caller?.userId === site.ownerId, steps: Step[] = [], conflicts: Conflict[] = [], artifact = site.slug;
  const entries = (await q("SELECT * FROM hosted_sites_publications WHERE site_id=$1 ORDER BY generation", [site.id]))
    .map((row): Entry => ({ id: String(row.id), at: Number(row.at), kind: String(row.kind), record: row.record_id as string | null, before: row.before_id as string | null, after: row.after_id as string | null, credentialId: row.credential_id as string | null }));
  const later = (target: string, { credentialId, at }: Entry) => conflicts.push({ artifact, target, reason: "changed_later", by: credentialId, at });

  for (const row of await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND state='on' AND activated_with=$2 ORDER BY host", [site.id, credential])) {
    const host = await hostOf(q, site.id, String(row.host));
    await disableHost(q, host);
    steps.push({ artifact, change: "switch_off", target: host.host, before: host.approvedVersion, after: null });
  }
  for (const row of await q("UPDATE hosted_sites_shares SET revoked_at=$3,revoked_reason='recovered' WHERE site_id=$1 AND opted_with=$2 AND revoked_at IS NULL RETURNING id,version_id", [site.id, credential, now])) {
    steps.push({ artifact, change: "opt_out", target: String(row.id), before: row.version_id as string | null, after: null });
  }
  const icon = await dropIcon(q, site.id, credential);
  if (icon) steps.push({ artifact, change: "remove_icon", target: "icon", before: icon, after: null });
  if (steps.length) await bump(q, site.id);

  const link = before(entries.filter(entry => entry.kind === "sharing"), credential), { audience } = (await getSiteSharing(site, q)).policy, open = (value: string | null) => value === "public" || value === "anyone";
  if (link && "later" in link) later("link", link.later);
  else if (link && open(link.now) && !open(link.back)) {
    if (audience !== link.now) conflicts.push({ artifact, target: "link", reason: "changed_later" });
    else {
      // A passcode would be a new one that nobody has, so the link closes.
      const to = (!link.back || link.back === "passcode" ? "private" : link.back) as "private";
      await openLink(context, site, to);
      steps.push({ artifact, change: "close_link", target: "link", before: audience, after: to });
    }
  }

  const official = site.officialVersionId ?? null, version = before(entries.filter(entry => entry.kind === "version"), credential);
  let wanted = official;
  if (version && "later" in version) later("version", version.later);
  else if (version?.now) {
    if (version.now !== official) conflicts.push({ artifact, target: "version", reason: "changed_later" });
    else wanted = version.back;
  }
  // Records first: they are checked against the version that will be live, and that version then against all of them.
  const rules = await versionRules(site.id, wanted ?? liveVersion(site));
  for (const name of new Set(entries.flatMap(entry => entry.kind === "record" && entry.credentialId === credential ? [entry.record!] : []))) {
    const found = before(entries.filter(entry => entry.record === name), credential), [collection, ...rest] = name.split("/"), key = { siteId: site.id, collection, id: rest.join("/") }, item = await findRecord(q, key, lockSuffix(true));
    if (!found || !item) continue;
    if ("later" in found) { later(name, found.later); continue; }
    if (!found.now || item.publishedId !== found.now) continue;
    const back = found.back, refused = back ? await attempt(q, "one_record", async () => publishOne(q, site, item, await revisionOf(q, key, back), { rules, decided: mine, by, now })) : null;
    if (!back || refused) await unpublishRecord(q, item, by, now);
    steps.push({ artifact, change: !back || refused ? "unpublish_record" : "rollback_record", target: name, before: found.now, after: refused ? null : back, ...(refused && { because: refused.message }) });
  }
  if (wanted === official) return { steps, conflicts };
  const back = wanted, refused = back ? await attempt(q, "the_version", async () => {
    // The owner decides here and now. Anybody else needs the approval that the site asks for.
    if (!mine) await assertApproved(q, site.id, "version:" + back);
    if (await isActivated(q, site.id)) await assertServable(q, site.id, back);
    else await assertRecordsFit(q, site.id, back, await versionRules(site.id, back));
    await setOfficial(context, site, back, undefined);
  }) : null;
  if (!back || refused) await setOfficial(context, site, null, undefined);
  steps.push({ artifact, change: !back || refused ? "unpublish_site" : "rollback_site", target: "version", before: official, after: refused ? null : back, ...(refused && { because: refused.message }) });
  return { steps, conflicts };
}

export const recoveryHandlers = {
  grant_recover: handle("grant_recover", {
    async run(context, { grantId, apply }) {
      const { q, caller, record, notify } = context, grant = await own(q, grantId, caller!.userId!), credential = "agt:" + grantId, steps: Step[] = [], conflicts: Conflict[] = [];
      // The list is made by doing it, so what it says is what happens.
      if (!apply) await q("SAVEPOINT dry_run");
      await end(context, grant);
      const sites = await q(`SELECT * FROM sites WHERE id IN (SELECT site_id FROM hosted_sites_publications WHERE credential_id=$1 UNION SELECT site_id FROM hosted_sites_bindings WHERE activated_with=$1 AND state='on'
        UNION SELECT site_id FROM hosted_sites_shares WHERE opted_with=$1 AND revoked_at IS NULL UNION SELECT site_id FROM hosted_sites_icons WHERE credential_id=$1) AND deleted_at IS NULL ORDER BY created_at,id${lockSuffix(true)}`, [credential]);
      for (const site of sites.map(toSite)) {
        if (!site.ownerId || !await holds(await roleOf(site, caller!.userId!), "publish")) { conflicts.push({ artifact: site.slug, target: "artifact", reason: "not_yours" }); continue; }
        const done = await takeBack(context, { ...site, ownerId: site.ownerId }, credential);
        steps.push(...done.steps);
        conflicts.push(...done.conflicts);
        if (!apply || !done.steps.length) continue;
        await record({ site, target: grantId, before: { token: grant.name }, after: { changes: done.steps.map(step => `${step.change} ${step.target}`), conflicts: done.conflicts.length } });
        await notify(site.ownerId, `What the agent token "${grant.name}" published on "${site.title}" was taken back.`, site.id);
      }
      if (apply && !steps.length) await record({ target: grantId, before: { token: grant.name }, after: { changes: [], conflicts: conflicts.length } });
      if (!apply) { await q("ROLLBACK TO SAVEPOINT dry_run"); await q("RELEASE SAVEPOINT dry_run"); }
      const other = await q("SELECT action,COUNT(*) AS count,MAX(at) AS last FROM hosted_sites_audit WHERE credential_id=$1 AND result='done' GROUP BY action ORDER BY action", [credential]);
      return { applied: apply, revoked: apply || !!grant.revokedAt, changes: steps, conflicts, actions: other.map(row => ({ action: String(row.action), count: Number(row.count), lastAt: Number(row.last) })) };
    },
  }),
};
