import { canSelectOrganization, type SharingPolicy, type ViewerAccessChoice } from "@reslope/contracts/sharing-policy";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { AccessChangedError, BadRequestError } from "@/lib/errors";
import { assertOwnerMayOpen, isGuestUser } from "@/lib/guest";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { policy as settings } from "@/lib/settings";
import * as rules from "@/lib/sharing/main";
import * as viewers from "@/lib/sharing/viewer-access";
import { viewerEditSql } from "@/lib/sharing-sql";
import { mainLinkChanged } from "@/lib/site-publishing";
import type { Auditor } from "@/lib/token-powers";
import type { Site, Visibility } from "@/lib/types";

export function deploymentDefaultAudience(tenantId: string): SharingPolicy["audience"] {
  if (config.defaultAudience === "tenant") return canSelectOrganization(tenantId) ? "tenant" : "login";
  if (config.defaultAudience) return config.defaultAudience;
  return settings.defaultVisibility === "unlisted" ? "anyone" : settings.defaultVisibility;
}
const fallback = (tenantId: string): rules.Fallback => ({
  audience: deploymentDefaultAudience(tenantId), comments: settings.defaultComments, configured: Boolean(config.defaultAudience) || !settings.defaultComments,
});

function contextFor(q: RbacQuery, site: Site, by: Auditor | null): rules.MainLinkContext {
  return {
    now: Date.now(), fallback: fallback(site.tenantId),
    ownerIsGuest: () => isGuestUser(site.ownerId, q),
    assertMayOpen: audience => assertOwnerMayOpen(q, site, audience),
    opened: (audience, before, origin) => mainLinkChanged(q, site, { before, audience, followed: origin.source !== "manual" }, by?.credential ?? null),
    audit: async (action, detail) => { if (by) await recordRbacAudit(q, site.tenantId, by, action, site.id, detail); },
  };
}

export const getSiteSharing = (site: Site, q: RbacQuery = rbacQuery) => rules.readMainLink(q, site);
export const mainSharingActive = (site: Site, q: RbacQuery = rbacQuery) => rules.mainLinkActive(q, site.id);
export const mainSharingRoles = (site: Site, userIds: string[], q: RbacQuery = rbacQuery) => rules.mainLinkRoles(q, site, userIds);
export const mainSharingRole = async (site: Site, userId: string | null, q: RbacQuery = rbacQuery) =>
  userId ? (await mainSharingRoles(site, [userId], q)).get(userId) ?? null : null;
export const effectiveSharingDefault = (q: RbacQuery, userId: string, tenantId: string) => rules.readDefaultPolicy(q, userId, tenantId, fallback(tenantId));
export const followedSharing = (q: RbacQuery, site: Pick<Site, "id" | "ownerId" | "tenantId">, moved?: { folderId?: string | null; withoutScope?: string }) =>
  rules.followedPolicy(q, site, fallback(site.tenantId), moved);
/** `expected_access` names the audience a person agreed to, and for a new artifact the workspace before it. Nothing is published for others. */
export async function assertExpectedAccess(request: Request, workspace: string | null, read: () => Promise<{ policy: SharingPolicy }>): Promise<void> {
  const expected = new URL(request.url).searchParams.get("expected_access");
  if (expected === null) return;
  const { audience } = (await read()).policy;
  if (expected !== (workspace === null ? audience : `${workspace}:${audience}`)) throw new AccessChangedError();
}
/** `start=private` keeps a new artifact from everybody else until its owner opens it, whatever the default says. Where that cannot hold, nothing is published. */
export function startsPrivate(request: Request, ownerId: string | null | undefined, creating = true): boolean {
  const { searchParams } = new URL(request.url);
  if (!searchParams.has("start")) return false;
  const refusal = searchParams.getAll("start").join() !== "private" ? "`start` can only be `private`"
    : searchParams.has("expected_access") ? "Send either start or expected_access"
    : !creating ? "A new version keeps the access of its artifact. Leave out start"
    : !ownerId && "Sign in to publish with start=private";
  if (refusal) throw new BadRequestError(refusal);
  return true;
}
export const forkVisibilityCeiling = (source: Site, versionId: string, requested: Visibility, q: RbacQuery = rbacQuery) => rules.copyCeiling(q, source, versionId, requested);

export const setMainLink = (q: RbacQuery, site: Site, policy: SharingPolicy, origin: rules.Origin, by: Auditor) =>
  rules.setMainLink(q, site, policy, origin, contextFor(q, site, by));
/** Without `by` it leaves the entry in the record to its caller. */
export const detachMainLink = (q: RbacQuery, site: Site, patch: Partial<SharingPolicy>, by: Auditor | null) => rules.detachMainLink(q, site, patch, contextFor(q, site, by));
export const startMainLink = (q: RbacQuery, site: Site, by: Auditor, options?: { ceiling?: Visibility; waiting?: boolean }) =>
  rules.startMainLink(q, site, contextFor(q, site, by), options);
export const changeMainLink = (q: RbacQuery, site: Site, change: rules.MainLinkChange, by: Auditor) =>
  rules.changeMainLink(q, site, change, contextFor(q, site, by));

/** Checked again for every request and inside every commit, so a changed setting counts at once. */
export async function viewerMayEdit(site: Site, userId: string | null, q: RbacQuery = rbacQuery): Promise<boolean> {
  if (!userId) return false;
  return (await q(`SELECT s.id FROM sites s WHERE s.id=$1 AND ${viewerEditSql("$2", config.defaultViewerAccess)}`, [site.id, userId])).length > 0;
}
export const siteViewerAccess = (site: Site, q: RbacQuery = rbacQuery) => viewers.readSiteViewerAccess(q, site.id, settings.defaultViewerAccess);
export const tenantViewerAccess = (tenantId: string, q: RbacQuery = rbacQuery) => viewers.readTenantViewerAccess(q, tenantId, settings.defaultViewerAccess);

/** Whoever confirmed the link while it let people edit or only view sees a new revision. */
export async function setSiteViewerAccess(q: RbacQuery, site: Site, choice: ViewerAccessChoice, by: Auditor) {
  const before = await siteViewerAccess(site, q);
  if (before.choice === choice) return before;
  const now = Date.now();
  await viewers.saveSiteViewerAccess(q, site.id, choice, by.userId, now);
  await rules.moveRevision(q, site, now);
  await recordRbacAudit(q, site.tenantId, by, "sharing.viewer-access", site.id, JSON.stringify({ before: before.choice, requested: choice }));
  return siteViewerAccess(site, q);
}
export async function setTenantViewerAccess(q: RbacQuery, tenantId: string, choice: ViewerAccessChoice, by: Auditor | null) {
  const before = await tenantViewerAccess(tenantId, q);
  await viewers.saveTenantViewerAccess(q, tenantId, choice, by?.userId ?? null, Date.now());
  await recordRbacAudit(q, tenantId, by, "sharing.viewer-access", tenantId, JSON.stringify({ before: before.choice, requested: choice }));
  return tenantViewerAccess(tenantId, q);
}
