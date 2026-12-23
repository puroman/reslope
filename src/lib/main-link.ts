import { canSelectOrganization, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { assertOwnerMayOpen, isGuestUser } from "@/lib/guest";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { policy as settings } from "@/lib/settings";
import * as rules from "@/lib/sharing/main";
import type { Site, Visibility } from "@/lib/types";

export function deploymentDefaultAudience(tenantId: string): SharingPolicy["audience"] {
  if (config.defaultAudience === "tenant") return canSelectOrganization(tenantId) ? "tenant" : "login";
  if (config.defaultAudience) return config.defaultAudience;
  return settings.defaultVisibility === "unlisted" ? "anyone" : settings.defaultVisibility;
}
const fallback = (tenantId: string): rules.Fallback => ({ audience: deploymentDefaultAudience(tenantId), configured: Boolean(config.defaultAudience) });

function contextFor(q: RbacQuery, site: Site, actorId: string | null): rules.MainLinkContext {
  return {
    now: Date.now(), fallback: fallback(site.tenantId),
    ownerIsGuest: () => isGuestUser(site.ownerId, q),
    assertMayOpen: audience => assertOwnerMayOpen(q, site, audience),
    audit: (action, detail) => recordRbacAudit(q, site.tenantId, actorId, action, site.id, detail),
  };
}

export const getSiteSharing = (site: Site, q: RbacQuery = rbacQuery) => rules.readMainLink(q, site);
export const mainSharingActive = (site: Site, q: RbacQuery = rbacQuery) => rules.mainLinkActive(q, site.id);
export const mainSharingRoles = (site: Site, userIds: string[], q: RbacQuery = rbacQuery) => rules.mainLinkRoles(q, site, userIds);
export const mainSharingRole = async (site: Site, userId: string | null, q: RbacQuery = rbacQuery) =>
  userId ? (await mainSharingRoles(site, [userId], q)).get(userId) ?? null : null;
export const effectiveSharingDefault = (q: RbacQuery, userId: string, tenantId: string) => rules.readDefaultPolicy(q, userId, tenantId, fallback(tenantId));
export const followedSharing = (q: RbacQuery, site: Site, moved?: { folderId?: string | null; withoutScope?: string }) =>
  rules.followedPolicy(q, site, fallback(site.tenantId), moved);
export const forkVisibilityCeiling = (source: Site, versionId: string, requested: Visibility, q: RbacQuery = rbacQuery) => rules.copyCeiling(q, source, versionId, requested);

export const setMainLink = (q: RbacQuery, site: Site, policy: SharingPolicy, origin: rules.Origin, actorId: string | null) =>
  rules.setMainLink(q, site, policy, origin, contextFor(q, site, actorId));
export const detachMainLink = (q: RbacQuery, site: Site, patch: Partial<SharingPolicy> = {}) => rules.detachMainLink(q, site, patch, contextFor(q, site, null));
export const startMainLink = (q: RbacQuery, site: Site, options?: { ceiling?: Visibility; waiting?: boolean }) =>
  rules.startMainLink(q, site, contextFor(q, site, site.ownerId), options);
export const changeMainLink = (q: RbacQuery, site: Site, change: rules.MainLinkChange, actorId: string | null) =>
  rules.changeMainLink(q, site, change, contextFor(q, site, actorId));
