// What an account and its credential may do with the live content of a site. The older paths, the new operations and the scheduler ask here.
import { administrator } from "@/lib/admin";
import { forbidden } from "@/lib/hosted-sites/errors";
import { coversHost, grantOfConnection, liveGrant, type Grant } from "@/lib/hosted-sites/grants";
import { accountSiteRole, memberRole } from "@/lib/rbac-access";
import type { ResourceRole } from "@/lib/rbac";
import type { RbacQuery } from "@/lib/rbac-store";
import { databaseRoleAllows } from "@/lib/role-bindings";
import type { Session, Site } from "@/lib/types";

export type Credential = Pick<Session, "id" | "userId">;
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

/** Whether the credential may change what visitors see on these host names. */
export async function assertPublisher(q: RbacQuery, site: Site, credential: Credential, hosts: string[], now = Date.now()): Promise<void> {
  const refuse = (message: string, details = {}) => { throw forbidden("site_publish_required", message, { scope: "sites:publish", ...details }); };
  if (/^(?:pt|oat|agt):/.test(credential.id)) {
    const grant = await grantBehind(q, credential, now);
    if (!grant?.scopes.includes("sites:publish") || !grant.artifacts.includes(site.id)) {
      return refuse("This artifact is served on its own address. A token needs the scope sites:publish for it.");
    }
    const open = hosts.filter(host => !coversHost(grant, host));
    if (open.length) return refuse("The token does not cover every host name that serves this artifact.", { hostnames: open });
  }
  if (!await databaseRoleAllows(await roleOf(site, credential.userId), "site.publish")) return refuse("Only the owner or an administrator of this artifact can publish it.");
}
