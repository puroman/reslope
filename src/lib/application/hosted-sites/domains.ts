// The pool of domains. Only an administrator of the server reaches this, in person or through a token with domains:admin.
import { createHmac } from "node:crypto";
import { ADMIN_OPTIONS, type AdminOption } from "@reslope/contracts/site-operations";
import { hostname, isPublicSuffix, sameSite } from "@reslope/contracts/hosted-sites";
import { administrator } from "@/lib/admin";
import { config } from "@/lib/config";
import { secret } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { conflict, forbidden, invalid, missing, SiteError } from "@/lib/hosted-sites/errors";
import { applyCheck, entryFor, findDomain, insertDomain, listDomains, proof, removeDomain, rootOf, setTrust, type Domain } from "@/lib/hosted-sites/domains";
import { earlierSites, findHost, unlockHost } from "@/lib/hosted-sites/hosts";
import { readSetting, saveSetting } from "@/lib/hosted-sites/ledger";
import { toSite } from "@/lib/metadata-model";
import { previewSecret } from "@/lib/preview-secret";
import type { RbacQuery } from "@/lib/rbac-store";
import { presentedCertificate, siteDns } from "@/lib/site-dns";
import type { Caller } from "./caller";
import { takeQuota } from "./cloud";
import { handle, type Context } from "./context";
import { administrators } from "./management";
import { checkSameSite, sameSiteHosts, sameSitePolicy, sameSiteWarning, setSameSite } from "./same-site";
import { lockSuffix } from "./artifact";

/** An option of the grant. A person in the browser has all of them, and the log shows each use. */
async function requireOption(caller: Caller | null, option: AdminOption) {
  if (!await administrator(caller!.userId!)) throw forbidden("role_required", "Only an administrator of this server can do this.");
  if (caller?.kind === "person" || (caller?.kind === "grant" && caller.grant.adminOptions[option])) return;
  throw forbidden("insufficient_scope", `This token also needs the option "${option}".`, { scope: "domains:admin", option, options: ADMIN_OPTIONS });
}

/** The workspaces whose domains the caller looks after on Reslope Cloud. Null for an administrator of the server, who has them all. */
async function reach(q: RbacQuery, caller: Caller | null): Promise<Set<string> | null> {
  if (await administrator(caller!.userId!)) return null;
  return new Set((await q("SELECT tenant_id FROM authorization_tenant_members WHERE user_id=$1 AND role='admin' AND tenant_id NOT IN ('init','anonymous')", [caller!.userId!])).map(row => String(row.tenant_id)));
}
/** The same for a workspace each time, so somebody else who names the domain first cannot spoil the record that its owner has published. */
async function challengeFor(name: string, workspace: string | undefined) {
  if (!config.cloud || !workspace) return secret(24);
  return createHmac("sha256", (await previewSecret()).secret).update(`domain:${workspace}:${name}`).digest("base64url");
}

/** A pattern as it is stored. Refuses whatever could reach the app, its shares or its previews. */
function pattern(value: string): string {
  const wildcard = value.startsWith("*."), root = value.includes(":") ? null : hostname(wildcard ? value.slice(2) : value), sites = config.hostedSites!;
  if (!root) throw invalid("invalid_domain", `"${value}" is neither a domain nor a pattern such as *.sites.example.com.`);
  if (isPublicSuffix(root)) throw invalid("invalid_domain", `Anybody can register names below ${root}, so it cannot be used.`);
  if (root === sites.app || sites.retired.has(root)) {
    if (!wildcard) throw invalid("reserved_hostname", `${root} is an address of the app itself.`);
  }
  for (const [name, domain] of [["shares", sites.share], ["previews", sites.preview]] as const) {
    if (domain && sameSite(root, domain)) throw invalid("reserved_hostname", `${root} shares a registrable domain with the ${name} at ${domain}.`);
  }
  return (wildcard ? "*." : "") + root;
}
async function existing({ q, caller }: Pick<Context, "q" | "caller">, value: string, lock = false) {
  const found = await findDomain(q, pattern(value), lockSuffix(lock)), mine = await reach(q, caller);
  if (!found || (mine && !mine.has(found.workspaceId ?? ""))) throw missing("Domain");
  return found;
}
export const domainView = (domain: Domain) => ({
  domain: domain.pattern, state: domain.trust, trustedLocally: domain.source === "local", includeSubdomains: domain.includeSubdomains, workspace: domain.workspaceId, autoRestore: domain.autoRestore,
  ...(domain.source === "dns" && { record: proof(domain) }), addedAt: domain.addedAt, verifiedAt: domain.verifiedAt, checkedAt: domain.checkedAt, failedChecks: domain.failures,
});

export async function tellAdministrators(context: Pick<Context, "q" | "notify" | "caller">, domain: Domain, message: string) {
  for (const id of new Set([...await administrators(context.q), ...(domain.addedBy ? [domain.addedBy] : [])])) await context.notify(id, message);
}
/** Whether the record is there. An error of the DNS itself is not a failed check: then nobody knows. */
export async function proven(domain: Domain): Promise<boolean | null> {
  const { name, value } = proof(domain);
  try { return (await siteDns.txt(name)).includes(value); } catch { return null; }
}
const unknown = () => new SiteError(503, "dns_unavailable", "The DNS did not answer. Try again.");

export const domainHandlers = {
  site_policy_get: handle("site_policy_get", {
    async run({ q, now }) {
      const sameSitePolicyNow = await sameSitePolicy(q, now), affected = await sameSiteHosts(q);
      return { sameSite: sameSitePolicyNow.policy, sameSiteInForce: sameSitePolicyNow.binds, graceUntil: sameSitePolicyNow.graceUntil, sameSiteHosts: affected.map(({ host }) => host),
        requireReviewByDefault: await readSetting(q, "requireReview", false), warnings: sameSitePolicyNow.policy === "allow" ? affected.map(({ host }) => sameSiteWarning(host)) : [] };
    },
  }),
  site_policy_set: handle("site_policy_set", {
    async run({ q, now, caller, record }, { sameSite: wanted, requireReviewByDefault, acknowledgeSameSite }) {
      const before = { sameSite: (await sameSitePolicy(q, now)).policy, requireReviewByDefault: await readSetting(q, "requireReview", false) }, warnings: string[] = [];
      if (wanted === "allow") {
        if (config.cloud) throw invalid("same_site_denied", "Reslope Cloud never serves sites on the domain of the app.");
        const warning = sameSiteWarning("A site");
        if (!acknowledgeSameSite) throw invalid("acknowledgement_required", `${warning} Send acknowledgeSameSite: true to go on.`, { warnings: [warning] });
        warnings.push(warning);
      }
      if (wanted) await setSameSite(q, wanted, caller!.credentialId, now);
      // Asked after the change, because it looks at the accounts. A refusal takes the change back.
      if (wanted === "allow" && !(await sameSitePolicy(q, now)).binds) throw invalid("same_site_denied", "Only a server where a single account can sign in may allow this.");
      if (requireReviewByDefault !== undefined) await saveSetting(q, "requireReview", requireReviewByDefault, caller!.credentialId, now);
      const after = { sameSite: (await sameSitePolicy(q, now)).policy, requireReviewByDefault: await readSetting(q, "requireReview", false) };
      await record({ before, after: { ...after, ...(warnings.length && { acknowledgedSameSite: true }) } });
      return { ...after, warnings };
    },
  }),
  domain_add: handle("domain_add", {
    async run(context, input) {
      const { q, now, caller, record } = context, name = pattern(input.domain), root = rootOf(name), mine = await reach(q, caller), sites = config.hostedSites!;
      const workspace = input.workspace ?? (mine?.size === 1 ? [...mine][0] : undefined);
      if (input.trustLocal) await requireOption(caller, "trustLocal");
      if (mine && (!workspace || !mine.has(workspace))) throw workspace ? missing("Workspace") : invalid("workspace_required", "Name the workspace that the domain is for.");
      if (mine && [sites.defaults, sites.workspaces].some(domain => domain && sameSite(root, domain))) throw invalid("reserved_hostname", `${root} belongs to this server.`);
      const warnings = await checkSameSite(q, name, input.acknowledgeSameSite, now);
      if (name.startsWith("*.") && input.includeSubdomains) throw invalid("invalid_domain", "A pattern stands for one label. Add the domain itself to cover every name below it.");
      if (workspace && !(await q("SELECT id FROM tenants WHERE id=$1 AND disabled_at IS NULL", [workspace])).length) throw missing("Workspace");
      if (workspace) await takeQuota(q, workspace, "domains", 1, now);
      // Nobody has shown yet that it is theirs, so it does not keep anybody else from doing so.
      const claimed = config.cloud && workspace ? await findDomain(q, name, lockSuffix(true)) : null;
      if (claimed?.trust === "pending" && claimed.workspaceId !== workspace) await removeDomain(q, claimed, now);
      const domain = await insertDomain(q, { pattern: name, workspaceId: workspace ?? null, trust: input.trustLocal ? "verified" : "pending", source: input.trustLocal ? "local" : "dns",
        challenge: await challengeFor(name, workspace), includeSubdomains: input.includeSubdomains, autoRestore: input.autoRestore, addedBy: caller!.userId }, now);
      if (!domain) throw conflict("domain_exists", `${name} is in the pool already.`);
      if (input.trustLocal) warnings.push(`${root} is trusted without a look at its DNS. Remove it from the pool when you no longer control it.`);
      await record({ target: name, after: { ...domainView(domain), ...(input.acknowledgeSameSite && { acknowledgedSameSite: true }) } });
      await tellAdministrators(context, domain, `The domain ${name} was added to this server for sites.`);
      return { domain: domainView(domain), warnings };
    },
  }),
  domain_list: handle("domain_list", {
    async run({ q, caller }) {
      const hosts = await q("SELECT host,domain_id,state,ready_at FROM hosted_sites_bindings ORDER BY host"), mine = await reach(q, caller);
      return { domains: (await listDomains(q)).filter(({ workspaceId }) => !mine || mine.has(workspaceId ?? "")).map(domain => ({ ...domainView(domain),
        hosts: hosts.filter(row => row.domain_id === domain.id).map(row => ({ hostname: String(row.host), state: String(row.state), trafficReady: row.ready_at != null })) })) };
    },
  }),
  domain_verify: handle("domain_verify", {
    prepare: async ({ caller }, { domain }) => {
      const found = await existing({ q: rbacQuery, caller }, domain);
      return found.source === "local" ? true : proven(found);
    },
    async run(context, { domain: name }, found) {
      const { q, now, record } = context, domain = await existing(context, name, true);
      if (domain.trust === "suspended") throw conflict("domain_suspended", `${domain.pattern} is suspended. Restore it instead.`);
      if (found === null) throw unknown();
      if (!found) throw conflict("record_not_found", `The TXT record ${proof(domain).name} does not hold the expected value yet.`, { record: proof(domain) });
      if (domain.source === "dns") await applyCheck(q, domain, true, now);
      const after = (await findDomain(q, domain.pattern))!;
      await record({ target: domain.pattern, before: { state: domain.trust }, after: { state: after.trust } });
      if (domain.trust !== after.trust) await tellAdministrators(context, domain, `The domain ${domain.pattern} is verified. Its host names can be bound to sites.`);
      return { domain: domainView(after) };
    },
  }),
  domain_suspend: handle("domain_suspend", {
    async run(context, { domain: name, reason }) {
      const { q, now, record } = context, domain = await existing(context, name, true);
      await setTrust(q, domain, "suspended", now, false);
      await record({ target: domain.pattern, before: { state: domain.trust }, after: { state: "suspended", reason } });
      await tellAdministrators(context, domain, `The domain ${domain.pattern} was suspended: ${reason}. Its host names are offline.`);
      return { domain: domainView((await findDomain(q, domain.pattern))!) };
    },
  }),
  domain_restore: handle("domain_restore", {
    prepare: async ({ caller }, { domain }) => {
      const found = await existing({ q: rbacQuery, caller }, domain);
      return found.source === "local" ? true : proven(found);
    },
    async run(context, { domain: name, autoRestore }, found) {
      const { q, now, record, caller } = context, domain = await existing(context, name, true);
      if (domain.source === "local") await requireOption(caller, "trustLocal");
      if (domain.trust !== "suspended") throw conflict("domain_not_suspended", `${domain.pattern} is not suspended.`);
      if (found === null) throw unknown();
      if (!found) throw conflict("record_not_found", `The TXT record ${proof(domain).name} does not hold the expected value.`, { record: proof(domain) });
      await setTrust(q, domain, "verified", now, autoRestore);
      await record({ target: domain.pattern, before: { state: "suspended" }, after: { state: "verified", ...(autoRestore !== undefined && { autoRestore }) } });
      await tellAdministrators(context, domain, `The domain ${domain.pattern} is trusted again.`);
      return { domain: domainView((await findDomain(q, domain.pattern))!) };
    },
  }),
  domain_remove: handle("domain_remove", {
    async run(context, { domain: name }) {
      const { q, now, caller, record } = context, domain = await existing(context, name, true);
      // Whoever adds it again would have the same proof, and the suspension would be gone.
      if (domain.trust === "suspended" && !await administrator(caller!.userId!)) throw forbidden("domain_suspended", `${domain.pattern} is suspended. Only an administrator of this server can remove it.`);
      const hosts = await removeDomain(q, domain, now);
      await record({ target: domain.pattern, before: { ...domainView(domain), hosts }, after: null });
      await tellAdministrators(context, domain, `The domain ${domain.pattern} was removed${hosts.length ? `, and with it ${hosts.join(", ")}` : ""}.`);
      return { removed: domain.pattern, hosts };
    },
  }),
  hostname_unlock: handle("hostname_unlock", {
    async run(context, { hostname: name, artifact, reason }) {
      const { q, now, caller, record, notify } = context, host = hostname(name);
      const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL", [artifact]), site = row && toSite(row);
      if (!host || !site) throw missing(host ? "Artifact" : "Host name");
      const earlier = (await earlierSites(q, host)).filter(id => id !== site.id);
      if (!earlier.length) throw conflict("unlock_not_needed", `${host} never served another artifact, so it can be bound without an unlock.`);
      if (!entryFor(await listDomains(q), host)) throw conflict("domain_not_verified", `No verified domain of the pool covers ${host}.`);
      const bound = await findHost(q, host), { expiresAt } = await unlockHost(q, { host, siteId: site.id, by: caller!.credentialId, reason }, now);
      await record({ site, target: host, before: { artifacts: earlier, redirected: bound?.state === "redirect" }, after: { artifact: site.slug, reason, expiresAt } });
      const owners = new Set<string>([...await administrators(q), ...(site.ownerId ? [site.ownerId] : [])]);
      for (const id of earlier) for (const old of await q("SELECT owner_id FROM sites WHERE id=$1 AND owner_id IS NOT NULL", [id])) owners.add(String(old.owner_id));
      for (const id of owners) await notify(id, `An administrator allowed ${host} to move to another artifact: ${reason}`, site.id);
      return { hostname: host, artifact: site.slug, expiresAt, warnings: [`Browsers that visited ${host} before can still hold what the earlier site stored there. They are told to clear it when they come back, and nobody can do it earlier.`] };
    },
  }),
  certificate_check: handle("certificate_check", {
    async run(_context, { hostname: name }) {
      const host = hostname(name);
      if (!host) throw invalid("invalid_hostname", `"${name}" is not a host name.`);
      return { hostname: host, certificate: await presentedCertificate(host, 5000) };
    },
  }),
  certificate_issue: handle("certificate_issue", {
    async prepare({ now }, { hostname: name }) {
      const host = hostname(name);
      if (!host || !await findHost(rbacQuery, host)) throw missing("Host name");
      if (!await hostedSiteReader.allowCertificate(host, now)) throw conflict("certificate_refused", `${host} gets no certificate: its domain is not verified or its artifact is gone.`);
      return presentedCertificate(host, 60_000);
    },
    async run({ record }, { hostname: name }, certificate) {
      const host = hostname(name)!, issued = !!certificate?.names.some(given => given === host || (given.startsWith("*.") && host.slice(host.indexOf(".")) === given.slice(1)));
      await record({ target: host, after: { issued, validUntil: certificate?.validUntil ?? null } });
      return { hostname: host, issued, certificate, ...(!issued && { hint: "The web server in front has no certificate for it yet. It can fetch one by itself once the DNS points here. Before that, list the host name in RESLOPE_SITES_PREISSUE, which uses the DNS-01 check." }) };
    },
  }),
};
