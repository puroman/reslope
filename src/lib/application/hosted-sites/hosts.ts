// Binds host names to artifacts and switches them on. Binding and switching on are the owner's; an administrator can only prepare or stop them.
import type { SiteScope } from "@reslope/contracts/site-operations";
import { classifyHost, covers, hostname, RESERVED_NAMES, sameSite } from "@reslope/contracts/hosted-sites";
import { administrator } from "@/lib/admin";
import { config } from "@/lib/config";
import { secret } from "@/lib/crypto";
import { conflict, forbidden, invalid, missing } from "@/lib/hosted-sites/errors";
import { entryFor, insertDomain, listDomains } from "@/lib/hosted-sites/domains";
import { bindHost, disableHost, enableHost, hostOf, hostStateSql, makeCanonical, setStaging, toHost, unbindHost, whyOffline, type Host } from "@/lib/hosted-sites/hosts";
import { readState, pinReview } from "@/lib/hosted-sites/publishing";
import { assertApproved } from "@/lib/hosted-sites/reviews";
import { toSite, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { adopt, assertServable } from "@/lib/site-records";
import { applyCanonical, versionRules } from "@/lib/site-rules";
import { reachesServer } from "@/lib/site-dns";
import type { Site } from "@/lib/types";
import { hasScope, lockSuffix, openArtifact, requireHosts, requireScope } from "./artifact";
import { admitNewSite, checkReputation, takeQuota } from "./cloud";
import type { Caller } from "./caller";
import { handle, type Context } from "./context";
import { checkSameSite, sameSitePolicy, sharesApp } from "./same-site";

const DAY = 86_400_000;

function hostName(value: string) {
  const host = value.includes(":") ? null : hostname(value), sites = config.hostedSites!;
  if (!host) throw invalid("invalid_hostname", `"${value}" is not a host name.`);
  // Names that look like another one, such as a Cyrillic "login", are left to domains that somebody proved.
  if (sites.defaults && covers("*." + sites.defaults, host) && /(?:^|\.)xn--/.test(host)) throw invalid("reserved_hostname", `Below ${sites.defaults} a name has Latin letters, digits and hyphens only.`);
  const reserved = classifyHost(sites, host) !== "site" || host === sites.defaults || (sites.defaults && covers("*." + sites.defaults, host) && RESERVED_NAMES.has(host.split(".").at(-1 - sites.defaults.split(".").length)!.replaceAll("-", "")))
    || [sites.share, sites.preview].some(domain => domain && sameSite(host, domain));
  if (reserved) throw invalid("reserved_hostname", `${host} is reserved by this server.`);
  return host;
}

const administers = async (caller: Caller | null) => !!caller?.userId && (caller.kind === "person" || (caller.kind === "grant" && caller.grant.scopes.includes("domains:admin"))) && !!await administrator(caller.userId);
/** The artifact for its owner, or for an administrator who may only prepare, stop or unbind. */
async function ownerOrAdministrator(context: Context, slug: string, scope: SiteScope): Promise<{ site: Site & { ownerId: string }; owner: boolean }> {
  const { caller, q } = context;
  let refused: unknown = forbidden("insufficient_scope", `This needs the scope "${scope}".`, { scope });
  if (hasScope(caller, scope)) {
    try { return { site: await openArtifact(context, slug, "owner", { lock: true }), owner: true }; } catch (error) { refused = error; }
  }
  if (!await administers(caller)) throw refused;
  const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL" + lockSuffix(true), [slug]), site = row && toSite(row);
  if (!site?.ownerId) throw missing("Artifact");
  return { site: { ...site, ownerId: site.ownerId }, owner: false };
}

/** The default domain comes from the environment, so its entry is made when somebody first uses it. */
async function pool(q: RbacQuery, host: string, now: number) {
  const { defaults } = config.hostedSites!;
  if (defaults && covers("*." + defaults, host)) {
    await insertDomain(q, { pattern: "*." + defaults, workspaceId: null, trust: "verified", source: "local", challenge: secret(24), includeSubdomains: false, autoRestore: false, addedBy: null }, now);
  }
  return listDomains(q);
}

const view = (host: Host, row?: Row, blocked = false) => {
  const reasons = row ? [...whyOffline(row), ...(blocked ? ["same_site_denied"] : [])] : [];
  return {
    hostname: host.host, url: `https://${host.host}/`, state: host.state, canonical: host.canonical, staging: host.staging, version: host.approvedVersion, boundAt: host.boundAt, enabledAt: host.activatedAt,
    trafficReady: host.readyAt !== null, ...(row && { serving: host.state === "on" && !reasons.length, live: host.state === "on" && !reasons.length && host.readyAt !== null, offlineBecause: reasons }),
    ...(host.state === "redirect" && { redirectUntil: host.redirectUntil }),
  };
};
export async function hostViews(q: RbacQuery, siteId: string, now: number) {
  const rows = await q(`${hostStateSql} WHERE b.site_id=$1 ORDER BY b.canonical DESC,b.host`, [siteId]);
  const serves = rows.some(row => sharesApp(String(row.host))) ? (await sameSitePolicy(q, now)).serves : true;
  return rows.map(row => view(toHost(row), row, !serves && sharesApp(String(row.host))));
}
const oneView = async (q: RbacQuery, siteId: string, host: string, now: number) => (await hostViews(q, siteId, now)).find(row => row.hostname === host)!;

/** Asked before the transaction, because the DNS can be slow. Stored, so that the list says it without another look. */
async function markReady(q: RbacQuery, host: string, reached: boolean | null, now: number) {
  if (reached !== null) await q("UPDATE hosted_sites_bindings SET ready_at=CASE WHEN $2=1 THEN COALESCE(ready_at,$3) ELSE NULL END WHERE host=$1", [host, Number(reached), now]);
}

async function switchOn(context: Context, site: Site & { ownerId: string }, host: string, version: string, acknowledged: boolean | undefined) {
  const { q, caller, now } = context;
  requireScope(caller, "sites:unsandbox");
  requireHosts(caller, [host]);
  const warnings = await checkSameSite(q, host, acknowledged, now);
  if (!entryFor(await listDomains(q), host)) throw conflict("domain_not_verified", `No verified domain of the pool covers ${host}, or one above it is suspended.`);
  if (!site.officialVersionId) throw conflict("no_official_version", "Publish a version first. Only the official version can be served.");
  if (site.officialVersionId !== version) throw conflict("version_mismatch", "The official version is another one now. Look at it and name it.", { officialVersion: site.officialVersionId });
  await pinReview(q, site.id);
  await assertApproved(q, site.id, "version:" + version);
  await admitNewSite(q, site, version, now);
  const declared = await versionRules(site.id, version), by = { userId: caller!.userId!, credentialId: caller!.credentialId };
  await adopt(q, site, version, declared, Object.keys(declared.collections), by, now);
  const rules = await assertServable(q, site.id, version);
  await enableHost(q, { host, siteId: site.id }, { version, revision: site.officialRevision ?? 0 }, by, now);
  await applyCanonical(q, site.id, rules);
  await context.record({ action: "host_enable", site, target: host, after: { version, ...(warnings.length && { acknowledgedSameSite: true }) } });
  await context.notify(site.ownerId, `"${site.title}" is served at https://${host}/ now.`, site.id);
  return warnings;
}

export const hostHandlers = {
  site_list: handle("site_list", {
    async run({ q, caller, now }, { slug }) {
      const all = slug ? [await openArtifact({ q, caller }, slug, "drafts")] : caller!.kind === "grant" && caller!.grant.artifacts.length === 0 ? []
        : (await q(`SELECT s.* FROM sites s WHERE s.owner_id=$1 AND s.deleted_at IS NULL AND (EXISTS (SELECT 1 FROM hosted_sites_bindings b WHERE b.site_id=s.id) OR EXISTS (SELECT 1 FROM hosted_sites_state t WHERE t.site_id=s.id)) ORDER BY s.created_at DESC LIMIT 200`,
          [caller!.userId!])).map(toSite).filter(site => caller!.kind !== "grant" || caller!.grant.artifacts.includes(site.id));
      const sites = [];
      for (const site of all) {
        const { generation, requireReview } = await readState(q, site.id);
        sites.push({ slug: site.slug, title: site.title, officialVersion: site.officialVersionId ?? null, officialRevision: site.officialRevision ?? 0, generation, requireReview, hosts: await hostViews(q, site.id, now) });
      }
      return { sites };
    },
  }),
  site_domains: handle("site_domains", {
    async run({ q, caller }) {
      const mine = new Set((await q("SELECT tenant_id FROM tenant_members WHERE user_id=$1", [caller!.userId!])).map(row => String(row.tenant_id))), { defaults } = config.hostedSites!;
      const open = (await listDomains(q)).filter(({ trust, workspaceId, pattern }) => trust === "verified" && (!workspaceId || mine.has(workspaceId)) && pattern !== "*." + defaults);
      return { domains: [...(defaults ? [{ domain: "*." + defaults, includeSubdomains: false, isDefault: true }] : []), ...open.map(({ pattern, includeSubdomains }) => ({ domain: pattern, includeSubdomains, isDefault: false }))] };
    },
  }),
  host_bind: handle("host_bind", {
    async prepare(_context, { hostname: name, enable }) {
      const host = hostName(name);
      if (enable) await checkReputation(host);
      return reachesServer(host, config.hostedSites!.app);
    },
    async run(context, input, reached) {
      const { q, caller, now, record, notify } = context, host = hostName(input.hostname), { site, owner } = await ownerOrAdministrator(context, input.slug, "sites:bind");
      if (owner) requireHosts(caller, [host]);
      else if (input.enable) throw forbidden("owner_required", "An administrator prepares a host name. Only the owner of the artifact switches it on.");
      const counted = await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND state<>'redirect' LIMIT 1", [site.id]);
      if (!counted.length) await takeQuota(q, site.tenantId, "liveSites", 1, now);
      const warnings = await checkSameSite(q, host, input.acknowledgeSameSite, now), domain = entryFor(await pool(q, host, now), host);
      if (!domain || (domain.workspaceId && domain.workspaceId !== site.tenantId)) throw conflict("domain_not_verified", `No verified domain that you can use covers ${host}.`);
      await bindHost(q, { host, siteId: site.id, domainId: domain.id, by: caller!.credentialId, pending: !owner, canonical: input.canonical, staging: input.staging }, now);
      await markReady(q, host, reached, now);
      await record({ site, target: host, after: { domain: domain.pattern, state: owner ? "off" : "pending", staging: input.staging, ...(warnings.length && { acknowledgedSameSite: true }) } });
      await notify(site.ownerId, owner ? `${host} was bound to "${site.title}". It serves nothing until it is switched on.` : `An administrator prepared ${host} for "${site.title}". It serves nothing until you switch it on.`, site.id);
      if (input.enable) await switchOn(context, site, host, input.enable, input.acknowledgeSameSite);
      return { host: await oneView(q, site.id, host, now), warnings };
    },
  }),
  host_update: handle("host_update", {
    async run(context, { slug, hostname: name, canonical, staging }) {
      const { q, caller, now, record } = context, host = hostName(name), site = await openArtifact(context, slug, "owner", { lock: true }), before = await hostOf(q, site.id, host);
      requireHosts(caller, [host]);
      if (canonical && staging) throw invalid("invalid_input", "A staging address cannot be the main address.");
      if (before.state === "redirect") throw conflict("host_redirects", `${host} only redirects. Bind it again first.`);
      if (canonical) await makeCanonical(q, site.id, host);
      if (staging !== undefined && staging !== before.staging) await setStaging(q, site.id, host, staging);
      const after = await hostOf(q, site.id, host);
      await record({ site, target: host, before: { canonical: before.canonical, staging: before.staging }, after: { canonical: after.canonical, staging: after.staging } });
      return { host: await oneView(q, site.id, host, now) };
    },
  }),
  host_unbind: handle("host_unbind", {
    async run(context, { slug, hostname: name, redirect, redirectDays }) {
      const { q, caller, now, record, notify } = context, host = hostName(name), { site, owner } = await ownerOrAdministrator(context, slug, "sites:bind"), before = await hostOf(q, site.id, host);
      if (owner) requireHosts(caller, [host]);
      // A redirect serves visitors, so it needs what switching the host name on needs.
      if (redirect && !owner) throw forbidden("owner_required", "Only the owner of the artifact can let a host name redirect.");
      if (redirect && before.state !== "on") requireScope(caller, "sites:unsandbox");
      const until = redirect ? now + redirectDays * DAY : null;
      await unbindHost(q, before, until);
      await record({ site, target: host, before: { state: before.state, canonical: before.canonical, version: before.approvedVersion }, after: until ? { redirectUntil: until } : null });
      await notify(site.ownerId, `${host} was taken off "${site.title}"${until ? " and redirects to its main address" : ""}.`, site.id);
      return { hostname: host, unbound: true, redirectUntil: until };
    },
  }),
  host_enable: handle("host_enable", {
    async prepare(_context, { hostname: name }) {
      const host = hostName(name);
      await checkReputation(host);
      return reachesServer(host, config.hostedSites!.app);
    },
    async run(context, { slug, hostname: name, version, acknowledgeSameSite }, reached) {
      const { q, now } = context, host = hostName(name), site = await openArtifact(context, slug, "owner", { lock: true }), before = await hostOf(q, site.id, host);
      if (before.state === "redirect") throw conflict("host_redirects", `${host} only redirects. Bind it again first.`);
      const warnings = await switchOn(context, site, host, version, acknowledgeSameSite);
      await markReady(q, host, reached, now);
      return { host: await oneView(q, site.id, host, now), warnings };
    },
  }),
  host_disable: handle("host_disable", {
    async run(context, { slug, hostname: name }) {
      const { q, caller, now, record, notify } = context, host = hostName(name), { site, owner } = await ownerOrAdministrator(context, slug, "sites:unsandbox"), before = await hostOf(q, site.id, host);
      if (owner) requireHosts(caller, [host]);
      await disableHost(q, before);
      await record({ site, target: host, before: { state: before.state, version: before.approvedVersion }, after: { state: "off" } });
      if (before.state === "on") await notify(site.ownerId, `https://${host}/ is offline. ${owner ? "It was switched off." : "An administrator switched it off."}`, site.id);
      return { host: await oneView(q, site.id, host, now) };
    },
  }),
};
