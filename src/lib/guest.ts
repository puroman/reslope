import { config } from "@/lib/config";
import { isGuestIdentity } from "@/lib/email-domain";
import { EditForbiddenError } from "@/lib/auth";
import { rbacQuery } from "@/lib/db";
import type { RbacQuery } from "@/lib/rbac-store";

export const GUEST_PRIVATE_ONLY = "Guest accounts can keep artifacts private only. Share one with specific people by e-mail instead.";

export async function isGuestUser(userId: string | null | undefined, q: RbacQuery = rbacQuery): Promise<boolean> {
  if (!userId || !config.allowedEmailDomains.length) return false;
  const [row] = await q("SELECT email,email_verified,guest_since FROM users WHERE id=$1", [userId]);
  if (!row) return false;
  return row.guest_since != null || isGuestIdentity({ email: row.email as string | null, emailVerified: Boolean(row.email_verified) }, config.allowedEmailDomains);
}

export async function assertMayOwn(q: RbacQuery, userId: string): Promise<void> {
  if (await isGuestUser(userId, q)) throw new EditForbiddenError("Artifacts cannot be transferred to a guest account");
}

export async function assertOwnerMayOpen(q: RbacQuery, site: { ownerId: string | null }, audience: string): Promise<void> {
  if (audience === "private" || !site.ownerId) return;
  if (await isGuestUser(site.ownerId, q)) throw new EditForbiddenError(GUEST_PRIVATE_ONLY);
}

export async function assertOwnerMayLink(q: RbacQuery, site: { ownerId: string | null }, policy: string): Promise<void> {
  if (policy === "people" || !site.ownerId) return;
  if (await isGuestUser(site.ownerId, q)) throw new EditForbiddenError("Guest accounts can share links with named people only.");
}

export async function assertNoGuestGrant(q: RbacQuery, site: { ownerId: string | null }, subjectUserId: string | null): Promise<void> {
  if (site.ownerId && await isGuestUser(site.ownerId, q)) throw new EditForbiddenError("Guest accounts cannot grant roles. Share a link with named people instead.");
  if (subjectUserId && await isGuestUser(subjectUserId, q)) throw new EditForbiddenError("Guests cannot be given roles. Share a link with their e-mail instead.");
}
