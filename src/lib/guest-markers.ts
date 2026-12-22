import type { RbacQuery } from "@/lib/rbac-store";
import { teamEmailSql } from "@/lib/email-domain";

export async function syncGuestMarkers(q: RbacQuery, allowed: readonly string[], now = Date.now()): Promise<void> {
  if (!allowed.length) {
    await q("UPDATE users SET guest_since=NULL WHERE guest_since IS NOT NULL");
    return;
  }
  const team = teamEmailSql("users", allowed, 2);
  await q(`UPDATE users SET guest_since=$1 WHERE guest_since IS NULL AND NOT ${team.sql}`, [now, ...team.params]);
  const clear = teamEmailSql("users", allowed, 1);
  await q(`UPDATE users SET guest_since=NULL WHERE guest_since IS NOT NULL AND ${clear.sql}`, clear.params);
}

export async function syncGuestMarker(q: RbacQuery, userId: string, guest: boolean, now = Date.now()): Promise<void> {
  if (guest) await q("UPDATE users SET guest_since=$1 WHERE id=$2 AND guest_since IS NULL", [now, userId]);
  else await q("UPDATE users SET guest_since=NULL WHERE id=$1 AND guest_since IS NOT NULL", [userId]);
}
