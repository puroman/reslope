// Gives agents restricted tokens, changes them and ends them. Only the management credential of the account reaches most of this.
import { GRANT_PREFIX, type AdminOption, type GrantLimit, type SiteScope } from "@reslope/contracts/site-operations";
import { hostname } from "@reslope/contracts/hosted-sites";
import { administrator } from "@/lib/admin";
import { config } from "@/lib/config";
import { secret, sha256hex } from "@/lib/crypto";
import { listOauthConnections } from "@/lib/db-accounts";
import { forbidden, invalid, missing } from "@/lib/hosted-sites/errors";
import { describeGrant, endGrantWork, insertGrant, revokeGrant, saveGrant, toGrant, type Grant } from "@/lib/hosted-sites/grants";
import { readAudit } from "@/lib/hosted-sites/ledger";
import { readState, setState } from "@/lib/hosted-sites/publishing";
import { createId, toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { administersAnyTenant } from "@/lib/rbac-access";
import { roleOf } from "@/lib/site-rights";
import { holds, openArtifact, type Right } from "./artifact";
import { handle, type Context } from "./context";

const DAY = 86_400_000;
/** What the person must be on each artifact to hand the scope on. Nobody can give more than they have. */
const needed: Partial<Record<SiteScope, Right>> = {
  "sites:write": "write", "sites:publish": "publish", "sites:preview": "drafts", "sites:bind": "owner", "sites:unsandbox": "owner", "sites:review": "owner",
};
const ofServer: readonly SiteScope[] = ["domains:admin", "plugins:admin", "tenants:admin"];
interface Terms {
  name: string; scopes: SiteScope[]; artifacts: string[]; allowCreate: boolean; hostnames: string[];
  adminOptions: Partial<Record<AdminOption, boolean>>; appHost?: string | null; limits: Partial<Record<GrantLimit, number>>;
}

async function check({ q, caller }: Context, terms: Terms) {
  const userId = caller!.userId!, scopes = [...new Set(terms.scopes)];
  const options = Object.fromEntries(Object.entries(terms.adminOptions).filter(([, on]) => on)) as Partial<Record<AdminOption, boolean>>;
  // On Reslope Cloud somebody who administers a workspace may have domains for it. An option is for the whole server.
  const ownDomains = config.cloud && !Object.keys(options).length && await administersAnyTenant(userId);
  if (scopes.some(scope => ofServer.includes(scope) && !(scope === "domains:admin" && ownDomains)) && !await administrator(userId)) {
    throw forbidden("role_required", "Only an administrator of this server can give domains:admin, plugins:admin or tenants:admin.");
  }
  if (Object.keys(options).length && !scopes.includes("domains:admin")) throw invalid("option_without_scope", "adminOptions belong to the scope domains:admin.");
  if (terms.allowCreate && !scopes.includes("sites:write")) throw invalid("option_without_scope", "allowCreate needs the scope sites:write.");
  const appHost = terms.appHost ? host(terms.appHost) : null;
  if (!!options.migrateAppHost !== !!appHost) throw invalid("app_host_required", "migrateAppHost and appHost belong together: name the one host that the app may move to.");
  const artifacts: string[] = [];
  for (const slug of new Set(terms.artifacts)) {
    const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL", [slug]);
    const site = row && toSite(row), role = site?.ownerId ? await roleOf(site, userId) : null;
    if (!site || !role) throw missing(`Artifact ${slug}`);
    for (const scope of scopes) {
      const right = needed[scope];
      if (right && !await holds(role, right)) throw forbidden("role_required", `You cannot give ${scope} for ${slug}, because you do not have it there yourself.`, { scope, artifact: slug });
    }
    artifacts.push(site.id);
  }
  return { name: terms.name, scopes, artifacts, allowCreate: terms.allowCreate, hostnames: [...new Set(terms.hostnames.map(host))], adminOptions: options, appHost, limits: terms.limits };
}
function host(value: string) {
  const name = value.includes(":") ? null : hostname(value);
  if (!name) throw invalid("invalid_hostname", `"${value}" is not a host name.`);
  return name;
}

async function slugs(q: RbacQuery, grants: Grant[]) {
  const ids = [...new Set(grants.flatMap(grant => grant.artifacts))], found = new Map<string, string>();
  for (const id of ids) {
    const [row] = await q("SELECT slug FROM sites WHERE id=$1", [id]);
    if (row) found.set(id, String(row.slug));
  }
  return found;
}
const shown = async (q: RbacQuery, grant: Grant) => describeGrant(grant, await slugs(q, [grant]));
export async function own(q: RbacQuery, id: string, userId: string) {
  const [row] = await q("SELECT * FROM hosted_sites_grants WHERE id=$1 AND user_id=$2", [id, userId]);
  if (!row) throw missing("Grant");
  return toGrant(row);
}

type NewTerms = Terms & { expiresInDays: number };
async function create(context: Context, input: NewTerms, connectionId: string | null) {
  const { q, now, caller } = context, userId = caller!.userId!, terms = await check(context, input);
  const token = connectionId ? null : GRANT_PREFIX + secret(32);
  const grant: Grant = { ...terms, id: createId("sgr"), userId, connectionId, createdAt: now, expiresAt: now + input.expiresInDays * DAY, lastUsedAt: null, revokedAt: null };
  await insertGrant(q, { ...grant, secretHash: token && sha256hex(token) });
  const view = await shown(q, grant);
  await context.record({ target: grant.id, after: view });
  await context.notify(userId, `The agent token "${grant.name}" was created for ${grant.scopes.join(", ")}. It ends on ${new Date(grant.expiresAt).toISOString().slice(0, 10)}.`);
  return { grant: view, ...(token && { token }) };
}

export async function end(context: Context, grant: Grant) {
  const { q, now, caller } = context;
  if (!await revokeGrant(q, grant.id, caller!.credentialId, now)) return false;
  await endGrantWork(q, grant, now);
  return true;
}

export const grantHandlers = {
  grant_create: handle("grant_create", { run: (context, input) => create(context, input as NewTerms, null) }),
  grant_list: handle("grant_list", {
    async run({ q, caller, now }) {
      const grants = (await q("SELECT * FROM hosted_sites_grants WHERE user_id=$1 ORDER BY created_at DESC,id LIMIT 500", [caller!.userId!])).map(toGrant), names = await slugs(q, grants);
      return { grants: grants.map(grant => ({ ...describeGrant(grant, names), active: !grant.revokedAt && grant.expiresAt > now })) };
    },
  }),
  grant_update: handle("grant_update", {
    async run(context, { grantId, expiresInDays, ...changes }) {
      const { q, now, caller, record, notify } = context, before = await own(q, grantId, caller!.userId!), names = await slugs(q, [before]);
      if (before.revokedAt || before.expiresAt <= now) throw invalid("grant_ended", "This grant has ended. Create a new one.");
      // The same rules as for a new one: a role that the person has lost since then takes its scopes away here as well.
      const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as Partial<Terms>;
      const kept = { ...before, artifacts: before.artifacts.flatMap(id => names.get(id) ?? []), ...(given.adminOptions && !given.adminOptions.migrateAppHost && { appHost: null }) };
      const after: Grant = { ...before, ...await check(context, { ...kept, ...given }), ...(expiresInDays !== undefined && { expiresAt: now + expiresInDays * DAY }) };
      await saveGrant(q, after);
      const view = await shown(q, after);
      await record({ target: grantId, before: describeGrant(before, names), after: view });
      if (after.scopes.some(scope => !before.scopes.includes(scope)) || after.artifacts.some(id => !before.artifacts.includes(id)) || after.hostnames.some(name => !before.hostnames.includes(name))) {
        await notify(caller!.userId, `The agent token "${after.name}" can do more now: ${after.scopes.join(", ")}.`);
      }
      return { grant: view };
    },
  }),
  grant_revoke: handle("grant_revoke", {
    async run(context, { grantId }) {
      const grant = await own(context.q, grantId, context.caller!.userId!), changed = await end(context, grant);
      if (changed) await context.record({ target: grantId, before: { name: grant.name, scopes: grant.scopes } });
      return { revoked: true };
    },
  }),
  connection_grant: handle("connection_grant", {
    async run(context, { connectionId, ...input }) {
      const { q, caller, now } = context, connection = (await listOauthConnections(caller!.userId!, now)).find(({ id }) => id === connectionId);
      if (!connection) throw missing("Connection");
      // One connection has one set of rights. The new one takes the place of the old one.
      for (const row of await q("SELECT * FROM hosted_sites_grants WHERE connection_id=$1 AND user_id=$2 AND revoked_at IS NULL", [connectionId, caller!.userId!])) await end(context, toGrant(row));
      return create(context, input as NewTerms, connectionId);
    },
  }),
  admin_grant_list: handle("admin_grant_list", {
    async run({ q, now }) {
      const rows = await q(`SELECT g.*,u.email FROM hosted_sites_grants g JOIN users u ON u.id=g.user_id WHERE g.revoked_at IS NULL AND g.expires_at>$1 ORDER BY g.created_at DESC,g.id LIMIT 500`, [now]);
      // An administrator sees who may do what, but not which private artifacts somebody else has.
      return { grants: rows.map(row => {
        const { id, userId, name, scopes, hostnames, artifacts, createdAt, expiresAt, lastUsedAt } = toGrant(row);
        return { id, userId, email: row.email as string | null, name, scopes, hostnames, artifactCount: artifacts.length, createdAt, expiresAt, lastUsedAt };
      }) };
    },
  }),
  admin_grant_revoke: handle("admin_grant_revoke", {
    async run(context, { grantId, reason }) {
      const [row] = await context.q("SELECT * FROM hosted_sites_grants WHERE id=$1", [grantId]);
      if (!row) throw missing("Grant");
      const grant = toGrant(row);
      if (await end(context, grant)) {
        await context.record({ ownerId: grant.userId, target: grantId, after: { reason } });
        await context.notify(grant.userId, `An administrator ended your agent token "${grant.name}": ${reason}`);
      }
      return { revoked: true };
    },
  }),
  audit_list: handle("audit_list", {
    async run({ q, caller }, { slug, grantId, limit, cursor }) {
      const site = slug ? await openArtifact({ q, caller }, slug, "publish", { trashed: true }) : null;
      return readAudit(q, site?.ownerId ?? caller!.userId!, { siteId: site?.id, credentialId: grantId && "agt:" + grantId, limit, cursor });
    },
  }),
  policy_get: handle("policy_get", {
    async run({ q, caller }, { slug }) { return { require_review: (await readState(q, (await openArtifact({ q, caller }, slug, "drafts")).id)).requireReview }; },
  }),
  policy_set: handle("policy_set", {
    async run(context, { slug, require_review }) {
      const { q, record, notify } = context, site = await openArtifact(context, slug, "owner", { lock: true });
      const before = (await readState(q, site.id)).requireReview;
      await setState(q, site.id, "require_review", require_review);
      await record({ site, before: { require_review: before }, after: { require_review } });
      if (before !== require_review) await notify(site.ownerId, `"${site.title}" ${require_review ? "needs an approval before anything is published" : "can be published without a second approval"} from now on.`, site.id);
      return { require_review };
    },
  }),
};
