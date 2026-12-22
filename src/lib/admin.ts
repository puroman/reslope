
import { AuthError, isAdmin as isTokenAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { policy } from "@/lib/settings";
import { BadRequestError } from "@/lib/errors";
import { rbacTransaction } from "@/lib/db";
import { getUser, revokeCredentials, setUserDisabled } from "@/lib/db-accounts";
import { hasRecentAdminLog, insertAdminLog } from "@/lib/db-admin";
import {
  expireAnonymousSites, getSite, getSiteBySlug, listDeletedSitesBefore, purgeDeletedSite, restoreDeletedSite, setSiteTakenDown,
  softDeleteSite,
} from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { auditRequestMeta } from "@/lib/audit";
import { isTokenSession } from "@/lib/publish-token";
import { csrfSafe, resolveSession } from "@/lib/session";
import { getCleanup } from "@/lib/storage";
import type { AdminAction, AdminLogEntry, Session, Site, User } from "@/lib/types";

export type AdminActor = { kind: "token"; userId: null } | { kind: "user"; userId: string; email: string } | { kind: "system"; userId: null };

export const SYSTEM_ACTOR: AdminActor = { kind: "system", userId: null };

export function isAdminUser(user: User): boolean {
  return !!user.email && !!user.emailVerified && config.adminEmails.has(user.email.toLowerCase());
}
export async function resolveAdmin(request: Request, session?: Session | null): Promise<AdminActor | null> {
  if (isTokenAdmin(request)) return { userId: null, kind: "token" };
  if (!config.adminEmails.size) return null;
  const login = session === undefined ? await resolveSession(request) : session;
  const account = login && !isTokenSession(login) ? await getUser(login.userId) : null;
  if (!account?.email || account.disabledAt != null || !isAdminUser(account)) return null;
  return { userId: account.id, email: account.email, kind: "user" };
}
export async function requireAdmin(request: Request): Promise<AdminActor> {
  const admin = await resolveAdmin(request);
  if (admin) return admin;
  throw new AuthError("Administrator access required");
}
export async function requireAdminWrite(request: Request): Promise<AdminActor> {
  const admin = await requireAdmin(request);
  if (admin.kind !== "user" || csrfSafe(request)) return admin;
  throw new AuthError("Cross-site request rejected");
}

export async function recordAdminAction(request: Request | null, actor: AdminActor, action: AdminAction,
  target: { kind: AdminLogEntry["targetKind"]; id: string }, reason: string | null = null): Promise<void> {
  const ip = request && auditRequestMeta(request).ip;
  await insertAdminLog({ action, reason, ip, id: createId("adm"), createdAt: Date.now(),
    actorUserId: actor.userId, actorKind: actor.kind, targetId: target.id, targetKind: target.kind });
}

export async function recordAdminRead(request: Request, actor: AdminActor, site: Pick<Site, "id" | "visibility" | "takenDownAt">): Promise<void> {
  if (actor.kind !== "user") return;
  try {
    const seen = await hasRecentAdminLog(actor.userId, "site.view", site.id, Date.now() - 3600000);
    if (!seen) await recordAdminAction(request, actor, "site.view", { id: site.id, kind: "site" },
      site.takenDownAt ? "taken down" : site.visibility);
  } catch (cause) { console.error("[admin] could not record a read:", cause); }
}

function explanation(value: unknown, required: boolean) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason && required) throw new BadRequestError("A reason is required");
  if (reason.length > 500) throw new BadRequestError("The reason is too long (500 characters at most)");
  return reason || null;
}

async function disable(id: string, reason: string | null) {
  const now = Date.now();
  await rbacTransaction(async query => {
    const soleAdmin = await query(`SELECT t.id FROM tenants t
      JOIN authorization_tenant_members m ON m.tenant_id=t.id
      WHERE t.disabled_at IS NULL AND m.user_id=$1 AND m.role='admin'
      AND NOT EXISTS (SELECT 1 FROM users u JOIN authorization_tenant_members a ON u.id=a.user_id
        WHERE a.tenant_id=t.id AND a.role='admin' AND u.id<>$1 AND u.disabled_at IS NULL) LIMIT 1`, [id]);
    if (soleAdmin.length) throw new BadRequestError("Assign another active tenant administrator before disabling this account");
    const updated = await query("UPDATE users SET disabled_at=$2,disabled_reason=$3 WHERE id=$1 AND disabled_at IS NULL RETURNING id",
      [id, now, reason]);
    if (!updated.length) throw new BadRequestError("The account is already disabled");
    await revokeCredentials(query, id, now);
  });
}

function accountAction(action: "user.disable" | "user.enable") {
  return async (request: Request, actor: AdminActor, userId: string, reason: unknown): Promise<User> => {
    const account = await getUser(userId);
    if (!account) throw new BadRequestError("No such user");
    const disabling = action === "user.disable";
    if (disabling && actor.userId === userId) throw new BadRequestError("You cannot disable your own account");
    if (disabling && isAdminUser(account)) throw new BadRequestError("Remove the address from RESLOPE_ADMIN_EMAILS before disabling an administrator");
    const note = explanation(reason, disabling);
    if (disabling) await disable(userId, note);
    else if (!await setUserDisabled(userId, null, null)) throw new BadRequestError("The account is not disabled");
    await recordAdminAction(request, actor, action, { id: userId, kind: "user" }, note);
    return (await getUser(userId))!;
  };
}
export const enableUser = accountAction("user.enable");
export const disableUser = accountAction("user.disable");

function siteAction(action: "site.delete" | "site.undelete" | "site.restore" | "site.take_down") {
  return async (request: Request, actor: AdminActor, slug: string, reason: unknown): Promise<Site> => {
    const site = await getSiteBySlug(slug);
    if (action === "site.undelete") {
      if (!site?.deletedAt) throw new BadRequestError("The site is not deleted");
      if (site.purgedAt) throw new BadRequestError("The site's files were purged after the retention window; it cannot be restored");
    } else if (!site || site.deletedAt) throw new BadRequestError("No such site");
    const { id } = site;
    const note = explanation(reason, action === "site.delete" || action === "site.take_down");
    switch (action) {
      case "site.delete": await softDeleteSite(id); break;
      case "site.undelete":
        if (!await restoreDeletedSite(id)) throw new BadRequestError("The site could not be restored");
        break;
      case "site.restore":
        if (!await setSiteTakenDown(id, null, null)) throw new BadRequestError("The site is not taken down");
        break;
      case "site.take_down":
        if (!await setSiteTakenDown(id, Date.now(), note)) throw new BadRequestError("The site is already taken down");
    }
    await recordAdminAction(request, actor, action, { id, kind: "site" }, note);
    return (await getSite(id))!;
  };
}
export const deleteSiteAsAdmin = siteAction("site.delete");
export const undeleteSite = siteAction("site.undelete");
export const restoreTakenDownSite = siteAction("site.restore");
export const takeDownSite = siteAction("site.take_down");

export async function purgeDeletedSites({ now = Date.now(), retentionMs = config.deletedRetentionMs, limit = 100 }:
  { now?: number; retentionMs?: number; limit?: number } = {}): Promise<{ purged: number; errors: number }> {
  const cutoff = now - retentionMs;
  let purged = 0, errors = 0;
  const candidates = await listDeletedSitesBefore(cutoff, limit);
  for (const { id } of candidates) {
    try {
      const removed = await purgeDeletedSite(id, now, cutoff, () => getCleanup().removeSite(id));
      if (removed) purged++;
    } catch (cause) {
      console.error("[maintenance] purge failed for", id, cause);
      errors++;
    }
  }
  return { purged, errors };
}

export async function expireAnonymousSitesJob({ now = Date.now(), ttlMs = policy.anonSiteTtlMs, request = null, actor = SYSTEM_ACTOR }:
  { now?: number; ttlMs?: number; actor?: AdminActor; request?: Request | null } = {}): Promise<{ expired: number }> {
  const expired = ttlMs ? (await expireAnonymousSites(now - ttlMs, now)).length : 0;
  if (expired) await recordAdminAction(request, actor, "maintenance.expire_anonymous", { id: "expire-anonymous", kind: "system" },
    `${expired} site(s) past ${Math.round(ttlMs / 86400000)} days without changes`);
  return { expired };
}
