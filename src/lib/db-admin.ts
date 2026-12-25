import { committedQuery, rbacQuery } from "@/lib/db";
import {
  likeContains, toAdminLog, toLogToken, toAdminOverview, toAdminSiteRow, toAdminUserRow, toSettingRow, type AdminSiteQuery, type AdminUserQuery,
} from "@/lib/metadata-model";
import { storedBytesSql } from "@/lib/quota-usage";
import type { AdminAction, AdminLogEntry, AdminOverview, AdminSiteRow, AdminSiteState, AdminUserRow, NewAdminLogEntry, SettingRow } from "@/lib/types";

const siteStates: Record<AdminSiteState, string> = {
  live: "s.deleted_at IS NULL",
  taken_down: "s.deleted_at IS NULL AND s.taken_down_at IS NOT NULL",
  deleted: "s.deleted_at IS NOT NULL AND s.purged_at IS NULL",
};
const userOrder: Record<AdminUserQuery["sort"], string> = {
  recent: "COALESCE(u.last_login_at, 0) DESC", storage: "byte_total DESC", sites: "site_count DESC",
};

/** Fills a cache every request reads, often in the background: it must hold saved values only. */
export async function listSettings(scope: string): Promise<SettingRow[]> {
  return (await committedQuery("SELECT * FROM settings WHERE scope=$1 ORDER BY key", [scope])).map(toSettingRow);
}

export async function insertAdminLog(entry: NewAdminLogEntry): Promise<void> {
  await rbacQuery(
    `INSERT INTO admin_log (id, actor_kind, actor_user_id, action, target_kind, target_id, reason, ip, created_at, token_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [entry.id, entry.actorKind, entry.actorUserId, entry.action, entry.targetKind, entry.targetId, entry.reason, entry.ip, entry.createdAt, entry.tokenId ?? null]);
}

export async function listAdminLog({ targetId = null, limit = 50 }: { targetId?: string | null; limit?: number } = {}): Promise<AdminLogEntry[]> {
  return (await rbacQuery(
    `SELECT l.*, t.name AS token_name FROM admin_log l LEFT JOIN publish_tokens t ON t.id=l.token_id
     WHERE l.target_id=COALESCE($1, l.target_id) ORDER BY l.created_at DESC, l.id LIMIT $2`, [targetId, limit]))
    .map(row => ({ ...toAdminLog(row), token: toLogToken(row) }));
}

export async function hasRecentAdminLog(actorUserId: string, action: AdminAction, targetId: string, since: number): Promise<boolean> {
  return (await rbacQuery(
    "SELECT id FROM admin_log WHERE actor_user_id=$1 AND action=$2 AND target_id=$3 AND created_at>=$4 LIMIT 1", [actorUserId, action, targetId, since])).length > 0;
}

export async function adminOverview(): Promise<AdminOverview> {
  const count = (state: string) => `COUNT(CASE WHEN ${state} THEN 1 END)`;
  const [totals] = await rbacQuery(
    `SELECT ${count(siteStates.live)} AS sites, ${count(`${siteStates.live} AND s.owner_id IS NULL`)} AS anonymous_sites,
       ${count(siteStates.taken_down)} AS taken_down_sites, ${count(siteStates.deleted)} AS deleted_sites,
       (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(disabled_at) FROM users) AS disabled_users, ${storedBytesSql("TRUE")} AS byte_total
     FROM sites s`);
  return toAdminOverview(totals);
}

export async function listUsersAdmin({ q, sort, disabledOnly, limit, offset }: AdminUserQuery): Promise<{ rows: AdminUserRow[]; total: number }> {
  const rows = await rbacQuery(
    `SELECT u.*, COUNT(*) OVER () AS total, ${storedBytesSql("s.owner_id=u.id")} AS byte_total,
       (SELECT COUNT(*) FROM sites s WHERE s.owner_id=u.id AND ${siteStates.live}) AS site_count
     FROM users u
     WHERE (lower(COALESCE(u.email, '')) LIKE $1 ESCAPE '\\' OR lower(COALESCE(u.display_name, '')) LIKE $1 ESCAPE '\\')
       ${disabledOnly ? "AND u.disabled_at IS NOT NULL" : ""}
     ORDER BY ${userOrder[sort]}, u.id LIMIT $2 OFFSET $3`, [likeContains(q), limit, offset]);
  return { rows: rows.map(toAdminUserRow), total: Number(rows[0]?.total ?? 0) };
}

/** For the deployment administrator: an owner's sites count even after they leave the tenant. */
export async function listSitesAdmin({ q, ownerId, anonymousOnly, state, limit, offset }: AdminSiteQuery): Promise<{ rows: AdminSiteRow[]; total: number }> {
  const rows = await rbacQuery(
    `SELECT s.*, u.email AS owner_email, u.display_name AS owner_name, COUNT(*) OVER () AS total,
       (SELECT COUNT(*) FROM versions v WHERE v.site_id=s.id) AS version_count,
       (SELECT COALESCE(SUM(v.byte_size), 0) FROM versions v WHERE v.site_id=s.id)
         + COALESCE((SELECT d.byte_size FROM site_data d WHERE d.site_id=s.id), 0) AS byte_total
     FROM sites s LEFT JOIN users u ON u.id=s.owner_id
     WHERE ${siteStates[state]} ${anonymousOnly ? "AND s.owner_id IS NULL" : ""}
       AND (lower(s.title) LIKE $1 ESCAPE '\\' OR lower(s.slug) LIKE $1 ESCAPE '\\' OR lower(u.email) LIKE $1 ESCAPE '\\')
       AND (CAST($2 AS TEXT) IS NULL OR s.owner_id=$2)
     ORDER BY s.updated_at DESC, s.id LIMIT $3 OFFSET $4`, [likeContains(q), ownerId, limit, offset]);
  return { rows: rows.map(toAdminSiteRow), total: Number(rows[0]?.total ?? 0) };
}
