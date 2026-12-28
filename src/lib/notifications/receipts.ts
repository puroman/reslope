// Part of the sharing access check, not of the inbox: a receipt lets someone who opened a
// share link return without its token. Sharing calls it unbound, so it binds the database here.
import { linkDenial } from "@/lib/access";
import { sessionIsCurrent } from "@/lib/authorized-commit";
import { ensureSpace } from "@/lib/comments/store";
import { safeEqual } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { toShareRow } from "@/lib/metadata-model";
import { publicationPolicy } from "@/lib/publication-policy";
import type { RbacQuery } from "@/lib/rbac-store";
import { hashToken, isLive, linkVisitor, sharePolicyAccess, shareTokenFromRequest } from "@/lib/share";
import type { Session, ShareRow, Site } from "@/lib/types";
import { readerVersionAllowed } from "@/lib/version-access";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";

const MAX_AGE = 30 * 86_400_000;

const opensDiscussion = (share: ShareRow, site: Site, versionId: string, now: number) =>
  isLive(share, now) && (share.mode === "comment" || share.mode === "edit") && readerVersionAllowed(site, versionId, share.versionId);

export async function rememberShareAccess(q: RbacQuery, request: Request, site: Site, scope: CommentScope, session: Session) {
  const token = shareTokenFromRequest(request);
  if (scope.entry.kind !== "share" || !token || site.takenDownAt) return;
  const [row] = await q("SELECT * FROM site_shares WHERE id=$1 AND site_id=$2", [scope.entry.shareId, site.id]);
  if (!row) return;
  const share = toShareRow(row), now = Date.now();
  if (!safeEqual(hashToken(token), share.tokenHash) || !opensDiscussion(share, site, scope.versionId, now)) return;
  if (!(await sharePolicyAccess(request, share, { session })).ok) return;
  await q(
    `INSERT INTO share_access_receipts(user_id,space_id,tenant_id,access_revision,verified_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(user_id,space_id) DO UPDATE SET tenant_id=excluded.tenant_id,access_revision=excluded.access_revision,verified_at=excluded.verified_at,expires_at=excluded.expires_at,revoked_at=NULL`,
    [session.userId, await ensureSpace(q, scope), site.tenantId, Number(row.access_revision), now, Math.min(now + MAX_AGE, share.expiresAt ?? Infinity)],
  );
}

/** A visit to any version counts: `opensDiscussion` decides which versions the link shows now. */
export async function receiptShare(site: Site, versionId: string, userId: string, shareId?: string): Promise<ShareRow | null> {
  if (site.deletedAt || site.takenDownAt || !(await publicationPolicy.allowsVersion(site, versionId))) return null;
  const now = Date.now();
  const rows = await rbacQuery(
    `SELECT sh.* FROM share_access_receipts r
    JOIN comment_spaces sp ON sp.id=r.space_id JOIN site_shares sh ON sh.id=sp.share_id AND sh.site_id=sp.site_id
    JOIN sites s ON s.id=sp.site_id JOIN tenants t ON t.id=s.tenant_id JOIN users u ON u.id=r.user_id
    WHERE r.user_id=$1 AND sp.site_id=$2 AND r.tenant_id=s.tenant_id
    AND r.revoked_at IS NULL AND r.expires_at>$3 AND r.access_revision=sh.access_revision
    AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND t.disabled_at IS NULL AND u.disabled_at IS NULL
    ${shareId ? "AND sh.id=$4" : ""}`,
    [userId, site.id, now, ...(shareId ? [shareId] : [])],
  );
  const visitor = linkVisitor({ userId }, async () => null); // the receipt proves the passcode; a new one changes access_revision
  for (const share of rows.map(toShareRow)) {
    if (opensDiscussion(share, site, versionId, now) && !await linkDenial(share, visitor)) return share;
  }
  return null;
}

export async function sessionReceiptShare(site: Site, versionId: string, session: Session | null, shareId?: string) {
  if (!session || !await sessionIsCurrent(rbacQuery, session)) return null;
  return receiptShare(site, versionId, session.userId, shareId);
}

/** Whether a link this person once wrote through still lets them back in, to any version. */
export async function returnsByLink(site: Site, session: Session | null): Promise<boolean> {
  if (!session) return false;
  const spaces = await rbacQuery(`SELECT DISTINCT sp.version_id FROM share_access_receipts r JOIN comment_spaces sp ON sp.id=r.space_id
    WHERE r.user_id=$1 AND sp.site_id=$2`, [session.userId, site.id]);
  if (!spaces.length) return false;
  const versions = new Set([site.currentVersionId, site.officialVersionId, ...spaces.map(space => String(space.version_id))]);
  for (const version of versions) if (version && await sessionReceiptShare(site, version, session)) return true;
  return false;
}
