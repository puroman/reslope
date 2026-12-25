import { linkPermissions } from "@/lib/access/permissions";
import { rbacQuery } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import { VIEWER_EDIT_PERMISSIONS, type Permission, type ResourceRole } from "@/lib/rbac";
import type { RbacQuery } from "@/lib/rbac-store";

export async function rolePermissions(role: ResourceRole | null): Promise<Permission[]> {
  if (!role) return [];
  const rows = await rbacQuery("SELECT permission_code FROM role_permissions WHERE role_id=$1", [role]);
  return rows.map(({ permission_code }) => permission_code as Permission);
}

export async function authorityPermissions({ role, source, viewerEdit }: { role: ResourceRole | null; source?: string; viewerEdit?: boolean }) {
  const all = await rolePermissions(role), grants = source === "share" ? linkPermissions(all) : all;
  return viewerEdit ? [...new Set([...grants, ...VIEWER_EDIT_PERMISSIONS])] : grants;
}

export async function databaseRoleAllows(role: ResourceRole | null, action: Permission) {
  const grants = await rolePermissions(role);
  return grants.includes(action);
}

export async function everyoneRole(siteId: string, beforeTakedown = false) {
  const [grant] = await rbacQuery(
    `SELECT b.role_id FROM sites s
     JOIN tenants t ON t.id=s.tenant_id AND t.disabled_at IS NULL
     JOIN role_bindings b ON b.resource_site_id=s.id AND b.subject_type='everyone'
     WHERE s.id=$1 AND s.deleted_at IS NULL${beforeTakedown ? "" : " AND s.taken_down_at IS NULL"}`, [siteId]);
  return (grant?.role_id ?? null) as ResourceRole | null;
}

export async function putTenantAdmin(q: RbacQuery, tenant: string, user: string, admin: boolean, actor: string | null) {
  if (admin) {
    await q(`INSERT INTO role_bindings(id,resource_type,resource_tenant_id,subject_type,subject_user_id,role_id,created_by,created_at,updated_at)
             VALUES($1,'tenant',$2,'user',$3,'tenant-admin',$4,$5,$5) ON CONFLICT DO NOTHING`,
      [createId("binding"), tenant, user, actor, Date.now()]);
  } else {
    await q("DELETE FROM role_bindings WHERE resource_tenant_id=$1 AND subject_user_id=$2", [tenant, user]);
  }
}
