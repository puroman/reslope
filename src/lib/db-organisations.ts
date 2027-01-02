import { rbacQuery } from "./db";
import { isGuestUser } from "./guest";
import { toLogToken } from "./metadata-model";
import type { Changes } from "./organisations";
import { recordRbacAudit } from "./rbac-access";
import type { RbacQuery } from "./rbac-store";
import { putTenantAdmin } from "./role-bindings";
import type { Auditor } from "./token-powers";
import { workspaceSql } from "./workspace-host";

export async function available(slug: string, query = rbacQuery) {
  return !(await query("SELECT 1 FROM tenants WHERE lower(coalesce(slug, id)) = $1", [slug])).length;
}

export function changes(query: RbacQuery, by: Auditor): Changes {
  const found = async (sql: string, ...params: string[]) => (await query(sql, params)).length > 0;
  return {
    activeUser: user => found("SELECT 1 FROM users WHERE id=$1 AND disabled_at IS NULL", user),
    guest: user => isGuestUser(user, query),
    available: slug => available(slug, query),
    insert: (id, name, slug) => found("INSERT INTO tenants(slug, id, name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", slug, id, name),
    join: (id, user) => found("INSERT INTO tenant_members(user_id, tenant_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING user_id", user, id),
    promote: (id, user) => putTenantAdmin(query, id, user, true, by.userId),
    async current(user) {
      const [account] = await query("SELECT tenant_id FROM users WHERE id=$1", [user]);
      return account?.tenant_id as string | null | undefined;
    },
    active: id => found("SELECT 1 FROM tenants WHERE disabled_at IS NULL AND id=$1", id),
    async choose(user, id, at) {
      await query("UPDATE users SET updated_at=$1, tenant_id=$2 WHERE id=$3", [at, id, user]);
    },
    async settings(id) {
      const [{ name, disabled_at }] = await query("SELECT name, disabled_at FROM tenants WHERE id=$1", [id]);
      return { name, disabled_at };
    },
    async rename(id, name) { await query("UPDATE tenants SET name=$2 WHERE id=$1", [id, name]); },
    async disable(id, at) { await query("UPDATE tenants SET disabled_at=$2 WHERE id=$1", [id, at]); },
    audit: (id, action, target, reason) => recordRbacAudit(query, id, by, action, target, reason),
  };
}

export async function directory(user: string | null) {
  const fields = "t.id, t.name, coalesce(t.slug,t.id) AS slug, t.disabled_at";
  const rows = user === null
    ? await rbacQuery(`SELECT ${fields},
        (SELECT count(*) FROM users WHERE tenant_id=t.id) AS defaults,
        (SELECT count(*) FROM sites WHERE tenant_id=t.id AND deleted_at IS NULL) AS sites
        FROM tenants t ORDER BY t.name, t.id`)
    : await rbacQuery(`SELECT ${fields}, m.role FROM authorization_tenant_members m
        JOIN tenants t ON m.tenant_id=t.id WHERE m.user_id=$1${workspaceSql("t.id")} ORDER BY t.id`, [user]);
  return rows.map(({ id, name, slug, disabled_at: disabledAt, role, defaults, sites }) => ({
    id, name, slug, disabledAt, role: role ?? "platform-admin",
    ...(user === null ? { defaultUserCount: Number(defaults), siteCount: Number(sites) } : {}),
  }));
}

export async function details(id: string) {
  const sites = await rbacQuery(`SELECT id, slug, title, owner_id, deleted_at, taken_down_at
    FROM sites WHERE tenant_id=$1 ORDER BY updated_at DESC LIMIT 200`, [id]);
  const audit = await rbacQuery(`SELECT l.actor_id, l.action, l.target_id, l.reason, l.created_at, l.token_id, t.name AS token_name
    FROM rbac_audit l LEFT JOIN publish_tokens t ON t.id=l.token_id WHERE l.tenant_id=$1 ORDER BY l.created_at DESC LIMIT 200`, [id]);
  return { sites, audit: audit.map(({ token_id, token_name, ...entry }) => ({ ...entry, token: toLogToken({ token_id, token_name }) })) };
}

/** Every artifact that is not deleted, newest first. `term` is a pattern for LIKE. */
export function artifacts(id: string, term: string, offset: number) {
  return rbacQuery(`SELECT id, slug, title, owner_id, taken_down_at FROM sites
    WHERE tenant_id=$1 AND deleted_at IS NULL AND (LOWER(title) LIKE LOWER($2) ESCAPE '!' OR LOWER(slug) LIKE LOWER($2) ESCAPE '!')
    ORDER BY created_at DESC, id LIMIT 51 OFFSET $3`, [id, term, offset]);
}

export function members(id: string) {
  return rbacQuery(`SELECT m.user_id, m.role, u.display_name, u.email, u.disabled_at, (u.tenant_id=m.tenant_id) AS is_default,
    (SELECT count(*) FROM sites WHERE owner_id=u.id AND tenant_id=m.tenant_id AND deleted_at IS NULL) AS site_count
    FROM users u JOIN authorization_tenant_members m ON u.id=m.user_id
    WHERE m.tenant_id=$1 ORDER BY u.display_name, u.id`, [id]);
}
