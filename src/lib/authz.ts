import type { FeedPermissions } from "@reslope/contracts/directory";
import { decideAuthority, type AccessFacts } from "@/lib/access";
import { auditActor, capabilities, refusal } from "@/lib/access/permissions";
import { resolveAdmin } from "@/lib/admin";
import { anonIdFromRequest } from "@/lib/anon";
import { editTokenFromRequest, EditForbiddenError, InsufficientScopeError, isAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { safeEqual } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { isGuestUser } from "@/lib/guest";
import { mainSharingActive, mainSharingRole, viewerMayEdit } from "@/lib/main-link";
import { mainPasscodeRole } from "@/lib/main-passcode";
import { managementReason } from "@/lib/management-reason";
import { PERMISSIONS, type Permission } from "@/lib/rbac";
import { accountSiteRole, managementRole, recordRbacAudit, tenantActive } from "@/lib/rbac-access";
import { authorityPermissions, databaseRoleAllows, everyoneRole } from "@/lib/role-bindings";
import { resolveSession } from "@/lib/session";
import { policy } from "@/lib/settings";
import { couldReadSite, requestShareAccess, shareTokenFromRequest } from "@/lib/share";
import { auditor } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";

export interface Viewer {
  request?: Request;
  session: Session | null;
  isAdmin: boolean;
  anonId: string | null;
  editToken: string;
}

export function resolveViewer(request: Request, session: Session | null = null): Viewer {
  const anonId = anonIdFromRequest(request);
  return { request, session, anonId, isAdmin: isAdmin(request), editToken: editTokenFromRequest(request) };
}

export function resolveActor({ session, isAdmin, anonId }: Viewer) {
  return auditActor({ operator: isAdmin, userId: session?.userId ?? null, anonId });
}

export function isAnonymousCreator({ anonId }: Pick<Viewer, "anonId">, site: Pick<Site, "ownerId" | "anonOwnerId" | "tenantId">) {
  if (site.ownerId != null || site.tenantId !== "anonymous" || !anonId || !site.anonOwnerId) return false;
  return safeEqual(anonId, site.anonOwnerId);
}

// Share only the lookups made during this decision. A commit must check again.
function lookup<T>(read: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= read();
}

export function accessFacts(person: Viewer, site: Site): AccessFacts {
  const { request, session, editToken } = person;
  const user = session?.userId ?? null;
  return {
    operator: person.isAdmin, signedIn: !!session,
    tenantActive: lookup(() => tenantActive(site.tenantId)),
    accountRole: lookup(() => accountSiteRole(site, session)),
    managementRole: lookup(async () => request ? managementRole(request, site, session) : null),
    moderator: async () => !!request && !!await resolveAdmin(request, session),
    creatorCookie: isAnonymousCreator(person, site),
    creatorToken: !site.ownerId && site.tenantId === "anonymous" && !!editToken && safeEqual(editToken, site.editToken),
    creatorRole: policy.anonymousSites === "read-only" ? "viewer" : "owner",
    isGuest: async () => session?.guest || isGuestUser(user),
    viewerEdit: lookup(() => viewerMayEdit(site, user)),
    openToEveryone: lookup(async () => !!await everyoneRole(site.id)),
    mainOpen: () => mainSharingActive(site),
    mainRole: lookup(async () => {
      const role = await mainSharingRole(site, user);
      return role ?? (request ? mainPasscodeRole(request, site) : null);
    }),
    linkPresented: !!request && !!shareTokenFromRequest(request),
    link: lookup(async () => request ? requestShareAccess(request, site, session) : null),
    readsHistory: role => databaseRoleAllows(role, "site.history.read"),
  };
}

export const resolveAuthority = (person: Viewer, site: Site) => decideAuthority(site, accessFacts(person, site));

function conditions({ session, isAdmin }: Viewer, site: Site) {
  return {
    signedIn: !!session, operator: isAdmin, suspended: !!site.takenDownAt && !isAdmin,
    writeScope: !session?.scopes || session.scopes.includes(SCOPE_WRITE),
  };
}

export type SitePermissions = FeedPermissions & { canReadAudit?: boolean };
export function permissionsForRole(person: Viewer, site: Site, grants: Permission[]) {
  return capabilities(conditions(person, site), site, grants, config.oidcEnabled, isAnonymousCreator(person, site));
}

async function identify(request: Request, site: Site, session?: Session | null) {
  const viewer = resolveViewer(request, session === undefined ? await resolveSession(request) : session);
  const authority = await resolveAuthority(viewer, site);
  return { viewer, authority, grants: await authorityPermissions(authority) };
}

export async function describePermissions(request: Request, site: Site, session?: Session | null) {
  const { viewer, grants } = await identify(request, site, session);
  return permissionsForRole(viewer, site, grants);
}

export async function requirePermission(request: Request, site: Site, permission: Permission, session?: Session | null, audit = true) {
  if (!PERMISSIONS.includes(permission)) throw new EditForbiddenError(`Unsupported permission gate: ${permission}`);
  // Audit records remain available after deletion.
  const target = permission === "site.audit.read" ? { ...site, deletedAt: null } : site;
  const { viewer, authority, grants } = await identify(request, target, session);
  const error = refusal(conditions(viewer, site), grants, permission, request.method);
  if (error === "scope") throw new InsufficientScopeError(SCOPE_WRITE);
  if (error) throw new EditForbiddenError(error);
  if (audit && authority.source === "management") {
    await recordRbacAudit(rbacQuery, site.tenantId, auditor(viewer.session), "site.management", site.id, managementReason(request) ?? "");
  }
  return { actor: resolveActor(viewer), viewer, ...authority };
}

/** Who may not even read the artifact gets the answer for an unknown address. */
export async function requireVisiblePermission(
  request: Request, site: Site, permission: Permission, notFound: string | Error = "site not found", session?: Session | null, audit = true,
) {
  try {
    return await requirePermission(request, site, permission, session, audit);
  } catch (error) {
    if (error instanceof EditForbiddenError && !await couldReadSite(request, site, session)) {
      throw typeof notFound === "string" ? Object.assign(new Error(notFound), { statusCode: 404 }) : notFound;
    }
    throw error;
  }
}
