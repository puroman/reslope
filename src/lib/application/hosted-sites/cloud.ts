// Reslope Cloud: workspaces with their own address, what each may use, the review of new sites, and reports of abuse.
import { CLOUD_QUOTAS, type CloudQuota } from "@reslope/contracts/site-operations";
import { classifyHost, hostname, RESERVED_NAMES } from "@reslope/contracts/hosted-sites";
import { administrator } from "@/lib/admin";
import { config } from "@/lib/config";
import { getUser, getUserByVerifiedEmail } from "@/lib/db-accounts";
import { changes } from "@/lib/db-organisations";
import { setSiteTakenDown } from "@/lib/db-sites";
import { conflict, forbidden, invalid, missing } from "@/lib/hosted-sites/errors";
import { emit } from "@/lib/hosted-sites/events";
import { notify, readSetting, saveSetting } from "@/lib/hosted-sites/ledger";
import { bump, liveHosts } from "@/lib/hosted-sites/publishing";
import { closeReport, insertReport, listReports, openReportOf, siteOfHost } from "@/lib/hosted-sites/reports";
import { approveNew, assertQuota, clearance, findTenant, listTenants, markPublished, mergeQuotas, newSites, normalQuotas, saveTenant, usageOf, type GivenQuotas, type Tenant } from "@/lib/hosted-sites/tenants";
import { createId, toSite } from "@/lib/metadata-model";
import { identifier, register, update } from "@/lib/organisations";
import { activeAdmins, memberRole } from "@/lib/rbac-access";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import type { RbacQuery } from "@/lib/rbac-store";
import { reputation } from "@/lib/site-reputation";
import type { Site } from "@/lib/types";
import { lockSuffix, openArtifact, type Right } from "./artifact";
import type { Caller } from "./caller";
import { handle, type Context } from "./context";
import { administrators } from "./management";

/** Refuses what would take a workspace above its quota. Outside Reslope Cloud there is none. */
export async function takeQuota(q: RbacQuery, tenant: string, name: CloudQuota, adding: number, now: number) {
  if (config.cloud) await assertQuota(q, tenant, name, adding, CLOUD_QUOTAS, now, lockSuffix(true));
}

const reviewsNew = (q: RbacQuery) => readSetting(q, "reviewNewSites", false);
/** Whether the caller answers for the server, and not for an artifact. */
const answersForServer = async (caller: Caller | null) => config.cloud && caller?.kind === "grant" && caller.grant.scopes.includes("tenants:admin") && !!await administrator(caller.userId);
/** For the review of a new site. Its owner and its team come in as everywhere else, and an administrator only while the site waits for its first publication. */
export async function openForReview(context: Context, slug: string, right: Right, lock = false): Promise<{ site: Site; server: boolean; /** Whether the caller also answers for the artifact. */ own: boolean }> {
  const { q, caller } = context, server = await answersForServer(caller), own = caller?.kind !== "grant" || caller.grant.scopes.some(scope => right === "owner" ? scope === "sites:review" : scope.startsWith("sites:"));
  let refused: unknown = forbidden("insufficient_scope", "This token also needs the scope \"sites:review\".", { scope: "sites:review" });
  if (own) try { return { site: await openArtifact(context, slug, right, { lock }), server, own }; } catch (error) { refused = error; }
  if (!server || !await reviewsNew(q)) throw refused;
  const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL" + lockSuffix(lock), [slug]);
  if (!row || (await clearance(q, String(row.id))).published) throw missing("New site");
  return { site: toSite(row), server, own: false };
}
export const decideNew = (q: RbacQuery, siteId: string, version: string, approved: boolean) => approveNew(q, siteId, approved ? version : null);
/** Asked when a site goes online for the first time. Later versions follow the rules of the site itself. */
export async function admitNewSite(q: RbacQuery, site: Site, version: string, now: number) {
  if (!config.cloud) return;
  const { published, version: approved } = await clearance(q, site.id);
  if (published) return;
  if (approved !== version && await reviewsNew(q)) throw forbidden("review_required", "This server looks at each new site before its first publication. Ask for it with review_submit.", { version });
  await markPublished(q, site.id, now);
}
/** What a service for the reputation of host names says, asked before a host name goes online. */
export async function checkReputation(host: string) {
  const found = (await reputation([host]))?.get(host);
  if (found) throw forbidden("reputation_refused", `A reputation service lists ${host} as ${found}.`, { reason: found });
}

const addressOf = ({ slug }: Tenant) => { const { workspaces } = config.hostedSites!; return workspaces && !RESERVED_NAMES.has(slug) ? `https://${slug}.${workspaces}/` : null; };
async function view(q: RbacQuery, tenant: Tenant, now: number) {
  const { given, ...rest } = tenant;
  return { ...rest, address: addressOf(tenant), quotas: { ...await normalQuotas(q, CLOUD_QUOTAS), ...given }, usage: await usageOf(q, tenant.id, now) };
}
async function tellTenant({ q, notify }: Pick<Context, "q" | "notify">, tenant: string, message: string) {
  for (const { user_id } of await activeAdmins(q, tenant)) await notify(String(user_id), message);
}
/** The same rows and the same log as the workspace commands of the server. */
const organisation = ({ q, caller }: Context) => changes(q, { userId: caller!.userId });
/** One policy for the whole server, and what it holds now. */
const policy = async (q: RbacQuery) => ({ quotas: await normalQuotas(q, CLOUD_QUOTAS), reviewNewSites: await reviewsNew(q) });

async function anySite({ q }: Context, slug: string) {
  const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL" + lockSuffix(true), [slug]);
  if (!row) throw missing("Artifact");
  return toSite(row);
}
async function takeDown(context: Context, slug: string, reason: string | null) {
  const { q, now, record, notify } = context, site = await anySite(context, slug), down = reason !== null;
  if (!await setSiteTakenDown(site.id, down ? now : null, reason)) throw down ? conflict("site_suspended", "This artifact is taken down already.") : conflict("site_not_suspended", "This artifact is not taken down.");
  await bump(q, site.id);
  const hosts = await liveHosts(q, site.id);
  for (const host of hosts) await emit(q, site.id, down ? "host.suspended" : "host.restored", { hostname: host }, now);
  await record({ site, before: { suspended: !down }, after: { suspended: down, hosts, ...(down && { reason }) } });
  await notify(site.ownerId, down ? `"${site.title}" was taken down: ${reason}` : `"${site.title}" is back.`, site.id);
  return { slug, suspended: down, hosts };
}

/** What a reported address shows. One of somebody else's server is not for this one. */
async function reported(q: RbacQuery, address: string) {
  const url = new URL(address), sites = config.hostedSites!, host = hostname(url.host), kind = host ? classifyHost(sites, host) : "reject";
  if (host && (kind === "app" || kind === "workspace")) {
    const slug = /^\/s\/([^/]+)/.exec(url.pathname)?.[1], [row] = slug ? await q("SELECT id FROM sites WHERE slug=$1", [slug]) : [];
    return { host, siteId: row ? String(row.id) : null };
  }
  const siteId = host && ["site", "share"].includes(kind) ? await siteOfHost(q, host) : null;
  if (!host || !siteId) throw invalid("unknown_address", "This address does not belong to this server.");
  return { host, siteId };
}

export const cloudHandlers = {
  workspace_list: handle("workspace_list", {
    async run({ q, now }, { limit, cursor = "" }) {
      const { tenants, nextCursor } = await listTenants(q, limit, cursor), views = [];
      for (const tenant of tenants) views.push(await view(q, tenant, now));
      return { workspaces: views, nextCursor };
    },
  }),
  workspace_get: handle("workspace_get", {
    async run({ q, caller, now }, { workspace: name }) {
      const tenant = await findTenant(q, name);
      if (!await answersForServer(caller) && !(caller!.kind === "person" && await administrator(caller!.userId)) && await memberRole(tenant.id, caller!.userId!) !== "admin") throw missing("Workspace");
      return { workspace: { ...await view(q, tenant, now), administrators: (await activeAdmins(q, tenant.id)).map(row => String(row.user_id)) } };
    },
  }),
  workspace_create: handle("workspace_create", {
    async run(context, { name, slug: wanted, administrator: who, quotas }) {
      const { q, now, record, notify } = context, slug = identifier(wanted), person = who.includes("@") ? await getUserByVerifiedEmail(who) : await getUser(who), id = createId("tenant");
      if (RESERVED_NAMES.has(slug)) throw invalid("reserved_name", `${slug} is reserved by this server.`);
      if (!person || person.disabledAt) throw missing("Account");
      await register(organisation(context), id, slug, name, person.id);
      await saveTenant(q, id, { quotas: mergeQuotas({}, quotas as GivenQuotas) }, now);
      const tenant = await view(q, await findTenant(q, id), now);
      await record({ target: id, after: { name, slug, administrator: person.id, quotas } });
      await notify(person.id, `You administer the new workspace "${name}"${tenant.address ? ` at ${tenant.address}` : ""}.`);
      return { workspace: tenant };
    },
  }),
  workspace_update: handle("workspace_update", {
    async run(context, { workspace: wanted, name, quotas }) {
      const { q, now, record } = context, before = await findTenant(q, wanted);
      if (name !== undefined) await update(organisation(context), before.id, { name }, () => now, async () => {});
      if (quotas) await saveTenant(q, before.id, { quotas: mergeQuotas(before.given, quotas as GivenQuotas) }, now);
      const after = await findTenant(q, before.id);
      await record({ target: before.id, before: { name: before.name, quotas: before.given }, after: { name: after.name, quotas: after.given } });
      return { workspace: await view(q, after, now) };
    },
  }),
  workspace_suspend: handle("workspace_suspend", {
    async run(context, { workspace: name, reason }) {
      const { q, now, record } = context, before = await findTenant(q, name);
      if (before.suspendedAt) throw conflict("workspace_suspended", "This workspace is suspended already.");
      await update(organisation(context), before.id, { disabled: true }, () => now, async () => {});
      await saveTenant(q, before.id, { suspendedReason: reason }, now);
      await record({ target: before.id, before: { suspended: false }, after: { suspended: true, reason } });
      await tellTenant(context, before.id, `The workspace "${before.name}" was suspended: ${reason}`);
      return { workspace: await view(q, await findTenant(q, before.id), now) };
    },
  }),
  workspace_restore: handle("workspace_restore", {
    async run(context, { workspace: name }) {
      const { q, now, record } = context, before = await findTenant(q, name);
      if (!before.suspendedAt) throw conflict("workspace_not_suspended", "This workspace is not suspended.");
      await update(organisation(context), before.id, { disabled: false }, () => now, async () => {});
      await saveTenant(q, before.id, { suspendedReason: null }, now);
      await record({ target: before.id, before: { suspended: true, reason: before.suspendedReason }, after: { suspended: false } });
      await tellTenant(context, before.id, `The workspace "${before.name}" is open again.`);
      return { workspace: await view(q, await findTenant(q, before.id), now) };
    },
  }),
  site_suspend: handle("site_suspend", { run: (context, { slug, reason }) => takeDown(context, slug, reason) }),
  site_restore: handle("site_restore", { run: (context, { slug }) => takeDown(context, slug, null) }),
  cloud_policy_get: handle("cloud_policy_get", { run: ({ q }) => policy(q) }),
  cloud_policy_set: handle("cloud_policy_set", {
    async run({ q, now, caller, record }, { quotas, reviewNewSites }) {
      const before = await policy(q);
      if (quotas) await saveSetting(q, "cloudQuotas", mergeQuotas(await readSetting<GivenQuotas>(q, "cloudQuotas", {}), quotas as GivenQuotas), caller!.credentialId, now);
      if (reviewNewSites !== undefined) await saveSetting(q, "reviewNewSites", reviewNewSites, caller!.credentialId, now);
      const after = await policy(q);
      await record({ before, after });
      return after;
    },
  }),
  new_site_list: handle("new_site_list", { run: ({ q }, { limit, cursor = "" }) => newSites(q, limit, cursor) }),
  report_contact: handle("report_contact", { run: async ({ base }) => ({ endpoint: base + "/api/v1/abuse-reports", email: config.abuseContact || null }) }),
  report_create: handle("report_create", {
    async prepare({ request, now }) { checkRateLimit(request, now, "abuse:" + clientKey(request), 5, 1); },
    async run({ q, now, notify }, { address, reason, contact }) {
      const { host, siteId } = await reported(q, address), report = await insertReport(q, { host, siteId, address, reason, contact: contact ?? null }, now);
      for (const id of await administrators(q)) await notify(id, `New report of abuse for ${host}. Read it with report_list.`);
      return { report };
    },
  }),
  report_list: handle("report_list", { run: ({ q }, input) => listReports(q, input) }),
  report_close: handle("report_close", {
    async run({ q, now, caller, record }, { report: id, decision }) {
      const { siteId: _, ...report } = await closeReport(q, id, decision, caller!.credentialId, now);
      await record({ target: report.host, after: { report: id, decision } });
      return { report };
    },
  }),
};

const SERVICE = "reputation service";
/** Looks at every host name that is online. A match becomes a report, and an administrator decides. */
export async function recheckReputation(now = Date.now()) {
  if (!config.cloud || !config.reputation.url) return;
  const { share } = config.hostedSites!, shares = share ? await rbacQuery("SELECT id FROM hosted_sites_shares WHERE revoked_at IS NULL ORDER BY id") : [];
  const hosts = [...(await rbacQuery("SELECT host FROM hosted_sites_bindings WHERE state='on' ORDER BY host")).map(row => String(row.host)), ...shares.map(row => `${row.id}.${share}`)];
  for (let start = 0; start < hosts.length; start += 400) {
    for (const [host, threat] of await reputation(hosts.slice(start, start + 400)) ?? []) await rbacTransaction(async q => {
      if (!hosts.includes(host) || await openReportOf(q, host, SERVICE)) return;
      await insertReport(q, { host, siteId: await siteOfHost(q, host), address: `https://${host}/`, reason: `The reputation service lists this host name as ${threat}.`, contact: SERVICE }, now);
      for (const id of await administrators(q)) await notify(q, id, `The reputation service lists ${host} as ${threat}. Read the report with report_list.`, null, now);
    });
  }
}
