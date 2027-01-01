// The management credential of one account. It gives, changes and ends the agent grants of that account, and nothing else can.
import type { RbacQuery } from "@/lib/rbac-store";

export interface Manager { id: string; userId: string; origin: "oidc" | "local"; createdAt: number; expiresAt: number }

export async function insertManager(q: RbacQuery, manager: Manager) {
  await q("INSERT INTO hosted_sites_managers(id,user_id,origin,created_at,expires_at) VALUES($1,$2,$3,$4,$5)",
    [manager.id, manager.userId, manager.origin, manager.createdAt, manager.expiresAt]);
}

/** `id` is the hash of the secret. Reads it again for every request, so an ended one or a disabled account stops at once. */
export async function liveManager(q: RbacQuery, id: string, now: number): Promise<Manager | null> {
  const [row] = await q(`SELECT m.* FROM hosted_sites_managers m JOIN users u ON u.id=m.user_id AND u.disabled_at IS NULL
    WHERE m.id=$1 AND m.revoked_at IS NULL AND m.expires_at>$2`, [id, now]);
  return row ? { id, userId: String(row.user_id), origin: row.origin as Manager["origin"], createdAt: Number(row.created_at), expiresAt: Number(row.expires_at) } : null;
}
export const revokeManager = (q: RbacQuery, id: string, now: number) => q("UPDATE hosted_sites_managers SET revoked_at=$2 WHERE id=$1", [id, now]);
/** The log names a credential by the start of its hash, which opens nothing. */
export const managerName = (id: string) => "mgr:" + id.slice(0, 16);
