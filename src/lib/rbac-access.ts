import { membershipRefusal, strongestGrant } from "@/lib/access/membership";
import { recordAdminAction, resolveAdmin, tokenAdmin } from "@/lib/admin";
import { administers } from "@/lib/administered-site";
import { EditForbiddenError, isAdmin } from "@/lib/auth";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getUser } from "@/lib/db-accounts";
import { isGuestUser } from "@/lib/guest";
import { managementReason } from "@/lib/management-reason";
import { createId } from "@/lib/metadata-model";
import { checkMembershipChange } from "@/lib/organisations";
import { isTokenSession } from "@/lib/publish-token";
import { ANONYMOUS_TENANT, INIT_TENANT, type ResourceRole, type TenantRole } from "@/lib/rbac";
import type { RbacQuery } from "@/lib/rbac-store";
import { putTenantAdmin } from "@/lib/role-bindings";
import { resolveSession } from "@/lib/session";
import { auditor, personalTokenId, requirePower, tokenHas, type Auditor } from "@/lib/token-powers";
import type { AdminAction, Session, Site } from "@/lib/types";
import { workspaceHost } from "@/lib/workspace-host";

export async function tenantActive(id: string) {
  const [tenant] = await rbacQuery("SELECT id FROM tenants WHERE id=$1 AND disabled_at IS NULL", [id]);
  return !!tenant;
}

export async function memberRoles(tenant: string, users: string[]) {
  const result = new Map<string, TenantRole>();
  if (!users.length) return result;
  const ids = users.map((_, i) => "$" + (i + 2));
  const rows = await rbacQuery(
    `SELECT m.user_id,m.role FROM authorization_tenant_members m
     JOIN users u ON u.id=m.user_id AND u.disabled_at IS NULL
     JOIN tenants t ON t.id=m.tenant_id AND t.disabled_at IS NULL
     WHERE m.tenant_id=$1 AND m.user_id IN (${ids.join(",")})`, [tenant, ...users]);
  for (const row of rows) result.set(String(row.user_id), row.role as TenantRole);
  return result;
}

export async function memberRole(tenant: string, user: string) {
  return (await memberRoles(tenant, [user])).get(user) ?? null;
}

/** The workspaces whose people this account may see: its own ones, and none for a guest or without signing in. */
export async function peopleTenants(session: Pick<Session, "userId" | "guest"> | null): Promise<Set<string>> {
  if (!session || session.guest || await isGuestUser(session.userId)) return new Set();
  const rows = await rbacQuery(`SELECT m.tenant_id FROM authorization_tenant_members m
    JOIN users u ON u.id=m.user_id AND u.disabled_at IS NULL JOIN tenants t ON t.id=m.tenant_id AND t.disabled_at IS NULL
    WHERE m.user_id=$1`, [session.userId]);
  return new Set(rows.map(row => String(row.tenant_id)));
}

/** The column over `u` with the name of a person that this account may see beside the artifact. */
export async function nameColumn(session: Pick<Session, "userId" | "guest"> | null, { tenantId }: Pick<Site, "tenantId">) {
  return (await peopleTenants(session)).has(tenantId) ? "u.display_name" : "u.public_display_name";
}

export async function administersAnyTenant(user: string) {
  const rows = await rbacQuery(`SELECT 1 FROM authorization_tenant_members m JOIN tenants t ON t.id=m.tenant_id AND t.disabled_at IS NULL
    WHERE m.user_id=$1 AND m.role='admin' AND t.id<>$2 LIMIT 1`, [user, ANONYMOUS_TENANT]);
  return rows.length > 0;
}

export async function accountSiteRole(site: Site, session: Pick<Session, "userId"> | null): Promise<ResourceRole | null> {
  if (!session) return null;
  const { userId } = session;
  if (userId === site.ownerId && await memberRole(site.tenantId, userId)) return "owner";
  if (!await tenantActive(site.tenantId)) return null;
  const [active] = await rbacQuery("SELECT id FROM users WHERE id=$1 AND disabled_at IS NULL", [userId]);
  if (!active) return null;
  const grants = await rbacQuery(`SELECT role FROM authorization_site_members WHERE site_id=$1 AND user_id=$2
    UNION ALL SELECT 'viewer' AS role FROM app_members WHERE site_id=$1 AND user_id=$2`, [site.id, userId]);
  return strongestGrant(grants);
}

async function administrator(request: Request, tenant: string, session: Session | null): Promise<ResourceRole | null> {
  if (await resolveAdmin(request, session)) return "platform-admin";
  if (!session || isTokenSession(session)) return null;
  return await memberRole(tenant, session.userId) === "admin" ? "tenant-admin" : null;
}

/** What the power `artifacts` of a personal token is worth for the artifacts of a workspace. */
export async function artifactPower(session: Session | null, tenant: string): Promise<ResourceRole | null> {
  if (!session || !await tokenHas(session, "artifacts")) return null;
  if (await tokenAdmin(session, "artifacts")) return "platform-admin";
  return await memberRole(tenant, session.userId) === "admin" ? "tenant-admin" : null;
}

export async function managementRole(request: Request, site: Site, session: Session | null): Promise<ResourceRole | null> {
  if (!managementReason(request)) return null;
  const given = administers(request, site.id) ? await artifactPower(session, site.tenantId) : null;
  return given ?? administrator(request, site.tenantId, session);
}

/** What `administrator` is for a browser, for a personal token. Only the management of a workspace asks here, never access to an artifact. */
async function requireTokenManager(session: Session, tenant: string) {
  if (await tokenAdmin(session)) return;
  await requirePower(session, "workspaces", async () => await memberRole(tenant, session.userId) === "admin");
}

const managerRequired = "Tenant administrator access required";
export async function requireTenantManager(request: Request, tenant: string, existing?: Session | null) {
  const session = existing === undefined ? await resolveSession(request) : existing;
  if (session && personalTokenId(session)) await requireTokenManager(session, tenant);
  else if (!await administrator(request, tenant, session)) throw new EditForbiddenError(managerRequired);
  const [row] = await rbacQuery("SELECT id FROM tenants WHERE id=$1", [tenant]);
  if (!row) throw Object.assign(new Error("Tenant not found"), { statusCode: 404 });
  if (tenant === ANONYMOUS_TENANT) throw new EditForbiddenError("The anonymous tenant has no editable membership");
  return session;
}

/**
 * For the server's log: who changes a workspace only because they administer the server. An administrator of the workspace
 * is left to its own record. Ask before the change, which can take that role away, and call the answer inside its transaction.
 */
export async function serverManager(request: Request, tenant: string, session: Session | null) {
  // Neither the operator token nor a personal token without the power "workspaces" acts for the workspace's administrator.
  const local = session && !isAdmin(request) && (!personalTokenId(session) || await tokenHas(session, "workspaces"))
    && await memberRole(tenant, session.userId) === "admin";
  const admin = local ? null : await resolveAdmin(request, session) ?? await tokenAdmin(session);
  return async (action: AdminAction, detail: string, target: Parameters<typeof recordAdminAction>[3] = { kind: "tenant", id: tenant }) => {
    if (admin) await recordAdminAction(request, admin, action, target, detail);
  };
}

export async function creationTenant(user: string | null, requested?: string) {
  if (user) {
    const tenant = requested || workspaceHost()?.id || (await getUser(user))?.tenantId || INIT_TENANT;
    if (tenant !== ANONYMOUS_TENANT && await memberRole(tenant, user)) return tenant;
    throw new EditForbiddenError("Active tenant membership required to create artifacts");
  }
  if (requested && requested !== ANONYMOUS_TENANT) throw new EditForbiddenError("Only a signed-in member can publish in a workspace. Leave the workspace out, or sign in");
  if (!await tenantActive(ANONYMOUS_TENANT)) throw new EditForbiddenError("Tenant is disabled");
  return ANONYMOUS_TENANT;
}

export async function recordRbacAudit(q: RbacQuery, tenant: string, by: Auditor | string | null, action: string, target: string, reason: string) {
  const { userId, tokenId = null } = typeof by === "string" || !by ? { userId: by } : by;
  const values = [createId("rba"), tenant, userId, action, target, reason, Date.now(), tokenId];
  await q("INSERT INTO rbac_audit(id,tenant_id,actor_id,action,target_id,reason,created_at,token_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", values);
}

export async function activeAdmins(q: RbacQuery, tenant: string) {
  return q(`SELECT m.user_id FROM authorization_tenant_members m JOIN users u ON u.id=m.user_id
    WHERE m.tenant_id=$1 AND m.role='admin' AND u.disabled_at IS NULL`, [tenant]);
}

async function removeMember(q: RbacQuery, tenant: string, user: string, defaultWorkspace: boolean) {
  if (defaultWorkspace) throw new EditForbiddenError("Change the default publishing workspace before removing this member");
  const owned = await q("SELECT id FROM sites WHERE tenant_id=$1 AND owner_id=$2 AND deleted_at IS NULL", [tenant, user]);
  if (owned.length) throw new EditForbiddenError("Transfer owned sites before removing this member");
  await q(`DELETE FROM role_bindings WHERE subject_user_id=$1
    AND resource_site_id IN (SELECT id FROM sites WHERE tenant_id=$2)`, [user, tenant]);
  await q("DELETE FROM tenant_members WHERE tenant_id=$1 AND user_id=$2", [tenant, user]);
}

/**
 * `who` is an ID, or finds one inside the transaction, because an address can move to another account until then.
 * Returns the ID, or null if none was found.
 */
export async function changeTenantMember(request: Request, tenant: string, who: string | (() => Promise<string | undefined>), role: TenantRole | null, action: "add" | "change" = "change") {
  const session = await resolveSession(request);
  const platform = await resolveAdmin(request, session);
  const actor = session?.userId ?? null;
  const { assertSessionCurrent } = await import("@/lib/authorized-commit");
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const [manager] = session ? await q(`SELECT m.role FROM authorization_tenant_members m JOIN users u ON u.id=m.user_id
      WHERE m.tenant_id=$1 AND m.user_id=$2 AND u.disabled_at IS NULL`, [tenant, session.userId]) : [];
    if (session && personalTokenId(session)) await requireTokenManager(session, tenant);
    else if (!platform && (!session || isTokenSession(session) || manager?.role !== "admin")) {
      throw new EditForbiddenError(managerRequired);
    }
    if (tenant === ANONYMOUS_TENANT) throw new EditForbiddenError("The anonymous tenant has no members");
    const user = typeof who === "string" ? who : await who();
    if (user === undefined) return null;
    const [workspace] = await q("SELECT disabled_at FROM tenants WHERE id=$1", [tenant]);
    const [account] = await q("SELECT disabled_at,tenant_id FROM users WHERE id=$1", [user]);
    if (!workspace || workspace.disabled_at != null) throw new EditForbiddenError("Active tenant and account required");
    const [current] = await q("SELECT role FROM authorization_tenant_members WHERE tenant_id=$1 AND user_id=$2", [tenant, user]);
    checkMembershipChange(action, !!current, role === null);
    const disabled = account?.disabled_at != null;
    const guest = !!account && !disabled && role !== null && await isGuestUser(user, q);
    const reason = membershipRefusal(role, !!account, disabled, guest);
    if (reason) throw new EditForbiddenError(reason);
    if (current?.role === "admin" && role !== "admin" && !disabled && (await activeAdmins(q, tenant)).length <= 1) {
      throw new EditForbiddenError("Cannot remove the last active tenant administrator");
    }
    const log = await serverManager(request, tenant, session);
    if (role === null) await removeMember(q, tenant, user, account.tenant_id === tenant);
    else if (action === "add") await q("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [tenant, user]);
    await putTenantAdmin(q, tenant, user, role === "admin", actor);
    await recordRbacAudit(q, tenant, auditor(session), "tenant.member.change", user, role ?? "removed");
    await log("tenant.member.change", `${role ?? "removed"} in ${tenant}`, { kind: "user", id: user });
    return user;
  });
}
