import type { EffectiveShareRole, ShareAccess, ShareBinding, ShareMemberResult, SharePanelData, SharePerson, ShareRole } from "@reslope/contracts/share-panel";
import { authorizationSourcesByUser } from "@/lib/authorization";
import { describePermissions, resolveAuthority, resolveViewer } from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import type { Row } from "@/lib/metadata-model";
import { BadRequestError } from "@/lib/errors";
import { isGuestUser } from "@/lib/guest";
import { isTokenSession } from "@/lib/publish-token";
import { memberRole, memberRoles } from "@/lib/rbac-access";
import { artifactDirectoryPage } from "@/lib/rbac-store";
import { resolveSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { appInvitations, isAppMember } from "@/lib/sharing/app-access";
import { getSiteSharing, mainSharingActive, mainSharingRoles } from "@/lib/main-link";
import type { Site } from "@/lib/types";

const PAGE_SIZE = 50;

function person(row: Row, includeEmail: boolean): SharePerson {
  return {
    id: String(row.user_id ?? row.id),
    name: (row.display_name ?? (includeEmail && row.email_verified ? row.email : null)) as string | null,
    email: includeEmail && row.email_verified ? String(row.email) : null,
    avatarUrl: (row.avatar_url ?? null) as string | null,
  };
}

export async function readSharePanel(request: Request, site: Site): Promise<SharePanelData | { members: ShareMemberResult[] } | null> {
  const session = await resolveSession(request);
  const authority = await resolveAuthority(resolveViewer(request, session), site);
  if (!(await canReadSite(request, site, session, true, authority))) return null;

  const params = new URL(request.url).searchParams;
  const search = params.get("q")?.trim().slice(0, 100);
  const cursor = params.get("cursor") ?? "0";
  if (!/^\d{1,6}$/.test(cursor)) throw new BadRequestError("Invalid cursor");
  const offset = Number(cursor);
  const permissions = await describePermissions(request, site, session);
  const tenantRole = session ? await memberRole(site.tenantId, session.userId) : null;
  const guest = session && (session.guest || await isGuestUser(session.userId));
  const canManageMembers = permissions.canManageGrants && !guest && Boolean(site.ownerId);
  const canReadRoster = canManageMembers || Boolean(tenantRole && !guest && authority.source === "account");
  const { policy } = await getSiteSharing(site);
  const openToAnyone = (policy.audience === "public" || policy.audience === "anyone") && await mainSharingActive(site);
  const bindingsSql = `SELECT b.*, COALESCE(u.display_name, CASE WHEN u.email_verified THEN u.email END, t.name) AS subject_name,
    u.id AS user_id,u.display_name,u.email,u.email_verified,u.avatar_url
    FROM role_bindings b LEFT JOIN users u ON u.id=b.subject_user_id LEFT JOIN tenants t ON t.id=b.subject_tenant_id
    WHERE b.resource_site_id=$1`;

  async function accessByUser(userIds: string[]): Promise<Map<string, ShareAccess>> {
    const ids = [...new Set(userIds)];
    const [workspace, inherited, viaLogin] = await Promise.all([
      memberRoles(site.tenantId, ids),
      authorizationSourcesByUser(site.id, ids),
      openToAnyone ? new Map() : mainSharingRoles(site, ids),
    ]);
    return new Map(ids.map(userId => {
      const sources = inherited.get(userId) ?? [];
      const role = (["admin", "editor", "commenter", "viewer"] as const).find(role => sources.some(row => row.subject_type !== "user" && row.role === role));
      const inheritedRole: EffectiveShareRole | null = userId === site.ownerId && workspace.get(userId) ? "owner"
        : workspace.get(userId) === "admin" ? "tenant-admin" : role === "admin" ? "site-admin" : role ?? null;
      return [userId, { inheritedRole, opensMainLink: openToAnyone || viaLogin.has(userId) }];
    }));
  }

  function binding(row: Row, access: Map<string, ShareAccess>): ShareBinding {
    const identity = row.user_id ? person(row, canManageMembers) : null;
    return {
      id: String(row.id),
      subject: {
        type: row.subject_type as ShareBinding["subject"]["type"],
        ...(canManageMembers && (row.subject_user_id || row.subject_tenant_id) ? { id: String(row.subject_user_id ?? row.subject_tenant_id) } : {}),
      },
      subjectName: identity ? identity.name : row.subject_name as string | null,
      roleId: row.role_id as ShareRole,
      revision: Number(row.revision),
      canEdit: canManageMembers && (row.role_id !== "site-admin" || Boolean(permissions.canManageAdmins)),
      person: identity,
      access: identity ? access.get(identity.id)! : null,
    };
  }

  if (search !== undefined) {
    if (!canManageMembers || !session || search.length < 2) return { members: [] };
    const candidates = await artifactDirectoryPage(rbacQuery, site.tenantId, session.userId, "", 10, search, true);
    const identities = candidates.map(row => person(row, true));
    const ids = identities.map(identity => identity.id);
    const [direct, access] = await Promise.all([
      ids.length ? rbacQuery(`${bindingsSql} AND b.subject_user_id IN (${ids.map((_, i) => `$${i + 2}`).join(",")})`, [site.id, ...ids]) : [],
      accessByUser(ids),
    ]);
    const bindings = new Map(direct.map(row => [String(row.subject_user_id), row]));
    return { members: identities.map(identity => {
      const row = bindings.get(identity.id);
      return { person: identity, binding: row ? binding(row, access) : null, access: access.get(identity.id)! };
    }) };
  }

  const [owners, rows, count] = await Promise.all([
    canReadRoster && site.ownerId ? rbacQuery("SELECT id,display_name,email,email_verified,avatar_url FROM users WHERE id=$1", [site.ownerId]) : [],
    canReadRoster ? rbacQuery(`${bindingsSql} ORDER BY b.created_at,b.id LIMIT ${PAGE_SIZE + 1} OFFSET $2`, [site.id, offset]) : [],
    canReadRoster ? rbacQuery("SELECT COUNT(*) AS n FROM role_bindings WHERE resource_site_id=$1", [site.id]) : [],
  ]);
  const page = rows.slice(0, PAGE_SIZE);
  const access = await accessByUser(page.filter(row => row.user_id).map(row => String(row.user_id)));
  return {
    ...session && await isAppMember(rbacQuery, site.id, session.userId) && { appMember: true },
    ...permissions.canManageSharing && site.ownerId && {
      appInvitations: await appInvitations(rbacQuery, site.id),
      canInviteToApp: !!session && config.oidcEnabled && policy.audience === "private",
    },
    siteId: site.id, viewerId: session?.userId ?? null, owner: owners[0] ? person(owners[0], canManageMembers) : null,
    visibility: site.visibility, audience: policy.audience,
    canManageSharing: permissions.canManageSharing, canManageMembers,
    canManageAdmins: Boolean(permissions.canManageAdmins), canReadAudit: Boolean(permissions.canReadAudit),
    requiresManagementReason: tenantRole === "admin" && !!session && !isTokenSession(session) && site.ownerId !== session.userId
      && (authority.source === "management" || !permissions.canManageSharing),
    bindings: page.map(row => binding(row, access)),
    bindingCount: Number(count[0]?.n ?? 0),
    nextCursor: rows.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null,
  };
}
