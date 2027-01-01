// The gate in front of every older path that can change what a site shows: official versions, main links, restores and copies.
import { administrator } from "@/lib/admin";
import { forbidden, SiteError } from "@/lib/hosted-sites/errors";
import { coversHost, grantOfConnection, liveGrant, type Grant } from "@/lib/hosted-sites/grants";
import { bump, carryOfficial, isActivated, isApproved, liveHosts, readState, setState, type By } from "@/lib/hosted-sites/publishing";
import { applyCanonical, assertServable, versionRules } from "@/lib/site-rules";
import { accountSiteRole, memberRole } from "@/lib/rbac-access";
import type { ResourceRole } from "@/lib/rbac";
import type { RbacQuery } from "@/lib/rbac-store";
import { databaseRoleAllows } from "@/lib/role-bindings";
import type { Session, Site } from "@/lib/types";

type Credential = Pick<Session, "id" | "userId">;
export const GRANT_SESSION = "agt:";

/** The strongest role of the account itself, without any link or cookie. */
export async function roleOf(site: Site, userId: string): Promise<ResourceRole | null> {
  const own = await accountSiteRole(site, { userId });
  if (own === "owner" || own === "site-admin") return own;
  if (await memberRole(site.tenantId, userId) === "admin") return "tenant-admin";
  return await administrator(userId) ? "platform-admin" : own;
}

/** The grant behind a session of an agent or a connected app, or null. */
export async function grantBehind(q: RbacQuery, session: Credential, now = Date.now()): Promise<Grant | null> {
  if (session.id.startsWith(GRANT_SESSION)) return liveGrant(q, session.id.slice(GRANT_SESSION.length), now);
  if (!session.id.startsWith("oat:")) return null;
  const [token] = await q("SELECT grant_id FROM oauth_tokens WHERE id=$1", [session.id.slice(4)]);
  return token ? grantOfConnection(q, String(token.grant_id), session.userId, now) : null;
}

/** Refuses a change of the live content by anybody without the permission `site.publish`. For an artifact that is not activated nothing changes. */
export async function assertMayPublish(q: RbacQuery, site: Site, session: Credential | null, versionId?: string | null): Promise<void> {
  const { activated, requireReview } = await readState(q, site.id);
  if (!activated) return;
  const refuse = (message: string, details = {}) => { throw forbidden("site_publish_required", message, { scope: "sites:publish", ...details }); };
  if (!session) return refuse("Sign in to publish. This artifact is served on its own address.");
  if (/^(?:pt|oat|agt):/.test(session.id)) {
    const grant = await grantBehind(q, session);
    if (!grant?.scopes.includes("sites:publish") || !grant.artifacts.includes(site.id)) {
      return refuse("This artifact is served on its own address. A token needs the scope sites:publish for it.");
    }
    const open = (await liveHosts(q, site.id)).filter(host => !coversHost(grant, host));
    if (open.length) return refuse("The token does not cover every host name that serves this artifact.", { hostnames: open });
  }
  if (!await databaseRoleAllows(await roleOf(site, session.userId), "site.publish")) return refuse("Only the owner or an administrator of this artifact can publish it.");
  // Visitors see it from the next request on, so it has to work now.
  if (versionId) await assertServable(q, site.id, versionId);
  if (versionId && requireReview && !await isApproved(q, site.id, "version:" + versionId)) {
    throw forbidden("review_required", "This site needs an approval of the exact version before it can be published.", { version: versionId });
  }
}

/** The same as a question, for a change that another folder or setting causes. */
const allowed = (q: RbacQuery, site: Site, session: Credential | null) =>
  assertMayPublish(q, site, session, site.officialVersionId).then(() => true, error => { if (error instanceof SiteError) return false; throw error; });

export const publisher = (session: Credential | null): By => ({ userId: session?.userId ?? null, credentialId: session?.id ?? null });

/** After the official version moved: the host names that are on go with it. Whoever moved it was checked before. */
export async function followOfficial(q: RbacQuery, site: Site, before: string | null, session: Credential | null, now: number) {
  if (!await isActivated(q, site.id)) return;
  await carryOfficial(q, site, before, publisher(session), now);
  if (site.officialVersionId) await applyCanonical(q, site.id, await versionRules(site.id, site.officialVersionId));
}

const open = (audience: string) => audience === "public" || audience === "anyone";
/**
 * A link that opens by hand needs the permission to publish. One that opens because of a folder or a default opens in the app, and the site
 * itself stays offline until somebody with the permission opens it. Closing never needs anything.
 */
export async function mainLinkChanged(q: RbacQuery, site: Site, link: { before: string; audience: string; followed: boolean }, session: Credential | null) {
  const { activated, held } = await readState(q, site.id);
  if (!activated) return;
  if (open(link.audience) && (held || !open(link.before))) {
    if (!link.followed) await assertMayPublish(q, site, session, site.officialVersionId);
    await setState(q, site.id, "held", link.followed && !await allowed(q, site, session));
  }
  await bump(q, site.id);
}
