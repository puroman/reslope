import { mainSharingActive, mainSharingRole } from "@/lib/main-link";
import { receiptShare, sessionReceiptShare } from "@/lib/notifications/receipts";
import { rolePermissions } from "@/lib/role-bindings";
import { readerVersionAllowed } from "@/lib/version-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { rbacQuery } from "@/lib/db";
import { toSite, toShareRow } from "@/lib/metadata-model";
import { accountSiteRole, managementRole, recordRbacAudit } from "@/lib/rbac-access";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { isGuestUser } from "@/lib/guest";
import { resolveSession } from "@/lib/session";
import { safeEqual } from "@/lib/crypto";
import { sharePolicyAccess, hashToken, shareTokenFromRequest } from "@/lib/share";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { managementReason } from "@/lib/management-reason";
import { isAnonymousCreator, resolveViewer } from "@/lib/authz";
import type { Session, ShareRow, Site } from "@/lib/types";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { describeCommentPermissions, managesShareDiscussions, type CommentAccessFacts } from "./permissions";

export class CommentNotFoundError extends Error {
  readonly statusCode = 404;
  constructor() { super("Comment resource not found"); }
}

type Reader = { request: Request; session: Session | null; recipient?: string };

export async function resolveCommentAccess(request: Request, site: Site, scope: CommentScope, session?: Session | null) {
  return inspect(site.id, scope, { request, session: session === undefined ? await resolveSession(request) : session });
}

export function resolveCommentRecipientAccess(site: Site, scope: CommentScope, recipient: string) {
  return inspect(site.id, scope, { request: new Request("https://recipient.invalid"), session: null, recipient });
}

export async function storedCommentSettings(q: RbacQuery, siteId: string) {
  const [row] = await q("SELECT main_policy, reader_access FROM site_comment_settings WHERE site_id=$1", [siteId]);
  return { mainPolicy: row ? row.main_policy : "login", readerAccess: Number(row?.reader_access) === 1 };
}

async function discussionPolicy(siteId: string, userId: string | null): Promise<Pick<CommentAccessFacts, "mainPolicy" | "readerAccess">> {
  const { mainPolicy, readerAccess } = await storedCommentSettings(rbacQuery, siteId);
  if (mainPolicy === "login") return { readerAccess, mainPolicy: userId && await isGuestUser(userId) ? "members" : "login" };
  return { readerAccess, mainPolicy: mainPolicy === "members" ? "members" : "off" };
}

// A presented token must stand on its own, even when the reader also has a receipt.
async function admits(site: Site, versionId: string, share: ShareRow, { request, session, recipient }: Reader) {
  const token = shareTokenFromRequest(request);
  if (token) return safeEqual(hashToken(token), share.tokenHash) && (await sharePolicyAccess(request, share, { session })).ok;
  return recipient ? receiptShare(site, versionId, recipient, share.id) : sessionReceiptShare(site, versionId, session, share.id);
}

async function throughShare(site: Site, versionId: string, shareId: string, reader: Reader, manager: boolean, inspectMain: boolean) {
  const [row] = await rbacQuery("SELECT * FROM site_shares WHERE site_id=$1 AND id=$2", [site.id, shareId]);
  if (!row) return { canReadArtifact: false, shareMode: null };
  const share = toShareRow(row);
  // Managers can inspect a closed discussion. Only live links supply a mode for writing.
  const closed = { canReadArtifact: manager && inspectMain, shareMode: null };
  const active = share.revokedAt === null && (share.expiresAt === null || share.expiresAt > Date.now());
  if (!active || site.takenDownAt || !readerVersionAllowed(site, versionId, share.versionId)) return closed;

  if (!manager && !await admits(site, versionId, share, reader)) return closed;
  return { canReadArtifact: true, shareMode: share.mode };
}

async function inspect(siteId: string, scope: CommentScope, reader: Reader): Promise<CommentAccessFacts> {
  const { request, session, recipient } = reader;
  const identity = recipient ? { userId: recipient } : session;
  const userId = identity?.userId ?? null;
  const denied: CommentAccessFacts = {
    userId, scope, accountRole: null, permissions: [], managementRole: null, mainPolicy: "off",
    canReadMainArtifact: false, canReadArtifact: false, canWriteArtifactDiscussion: false, shareMode: null,
  };
  if (scope.siteId !== siteId) return denied;
  const [row] = await rbacQuery(
    `SELECT s.* FROM sites s JOIN tenants t ON t.id=s.tenant_id JOIN versions v ON v.site_id=s.id
     WHERE s.id=$1 AND v.id=$2 AND s.deleted_at IS NULL AND t.disabled_at IS NULL`, [siteId, scope.versionId]);
  if (!row) return denied;
  if (session) await assertSessionCurrent(rbacQuery, session);
  if (recipient) {
    const [enabled] = await rbacQuery("SELECT id FROM users WHERE id=$1 AND disabled_at IS NULL", [recipient]);
    if (!enabled) return denied;
  }

  const site = toSite(row);
  const accountRole = await accountSiteRole(site, identity);
  const role = await managementRole(request, site, session);
  const admin = role === "platform-admin" || role === "tenant-admin" ? role : null;
  const permissions = await rolePermissions(admin ?? accountRole);
  const history = Boolean(admin || permissions.includes("site.history.read") || isAnonymousCreator(resolveViewer(request, session), site));
  const published = !site.takenDownAt && site.visibility !== "private" && await mainSharingActive(site);
  const current = readerVersionAllowed(site, scope.versionId);
  const direct = history || (current && Boolean(accountRole || published));
  const link = await mainSharingRole(site, userId);
  const passcode = recipient ? null : await (await import("@/lib/main-passcode")).mainPasscodeRole(request, site);
  const canReadMainArtifact = direct || (current && Boolean(link || passcode));
  const policy = await discussionPolicy(siteId, userId);
  const manager = managesShareDiscussions({ accountRole, managementRole: admin });
  const entrance = scope.entry.kind === "main" ? { canReadArtifact: canReadMainArtifact, shareMode: null }
    : await throughShare(site, scope.versionId, scope.entry.shareId, reader, manager, direct);
  return {
    userId, scope, accountRole, managementRole: admin, permissions, ...policy, ...entrance, canReadMainArtifact,
    canReadMainDiscussion: history || Boolean(accountRole || published || link || passcode),
    canWriteArtifactDiscussion: !site.takenDownAt && !!session && (!session.scopes || session.scopes.includes(SCOPE_WRITE)),
  };
}

export async function requireCommentAccess(...args: Parameters<typeof resolveCommentAccess>) {
  const access = await resolveCommentAccess(...args);
  if (describeCommentPermissions(access).canRead) return access;
  throw new CommentNotFoundError();
}

export async function auditCommentAccess(request: Request, { id, tenantId }: Site, { managementRole, userId }: CommentAccessFacts) {
  if (managementRole) await recordRbacAudit(rbacQuery, tenantId, userId, "comment.management", id, managementReason(request)!);
}
