import { joinTransaction, rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { canReadSite } from "@/lib/share";
import type { Session, SiteParticipant } from "@/lib/types";

const MAX_IMPORT_PINS = 200;

export async function listPinnedSlugs(userId: string): Promise<string[]> {
  const rows = await rbacQuery(
    `SELECT s.slug
     FROM user_site_pins p
     JOIN sites s ON s.id = p.site_id
     WHERE p.user_id = $1 AND s.deleted_at IS NULL
     ORDER BY p.pinned_at DESC, s.slug`,
    [userId],
  );
  return rows.map((row) => String(row.slug));
}

export async function isSitePinned(userId: string, siteId: string): Promise<boolean> {
  const rows = await rbacQuery(
    `SELECT 1 AS ok FROM user_site_pins WHERE user_id = $1 AND site_id = $2`,
    [userId, siteId],
  );
  return rows.length > 0;
}

export async function pinSiteForUser(
  request: Request,
  session: Session,
  slug: string,
  now = Date.now(),
): Promise<{ pinned: boolean; notFound?: boolean }> {
  const site = await getSiteBySlug(slug);
  if (!site || site.deletedAt) return { pinned: false, notFound: true };
  const allowed = await canReadSite(request, site, session);
  if (!allowed) return { pinned: false, notFound: true };
  await rbacQuery(
    `INSERT INTO user_site_pins(user_id, site_id, pinned_at)
     VALUES($1, $2, $3)
     ON CONFLICT(user_id, site_id) DO UPDATE SET pinned_at = excluded.pinned_at`,
    [session.userId, site.id, now],
  );
  return { pinned: true };
}

export async function unpinSiteForUser(userId: string, slug: string): Promise<void> {
  const site = await getSiteBySlug(slug);
  if (!site) return;
  await rbacQuery(
    `DELETE FROM user_site_pins WHERE user_id = $1 AND site_id = $2`,
    [userId, site.id],
  );
}

export async function importLocalPins(
  request: Request,
  session: Session,
  slugs: readonly string[],
  save: typeof joinTransaction = joinTransaction,
): Promise<string[]> {
  const unique = [...new Set(slugs.filter((s) => typeof s === "string" && s.trim().length > 0))].slice(
    0,
    MAX_IMPORT_PINS,
  );
  const now = Date.now(), readable: string[] = [];
  for (const slug of unique) {
    const site = await getSiteBySlug(slug);
    if (!site || site.deletedAt) continue;
    if (!(await canReadSite(request, site, session))) continue;
    readable.push(site.id);
  }
  await save(async (q) => {
    for (const [offset, id] of readable.entries()) {
      await q(
        `INSERT INTO user_site_pins(user_id, site_id, pinned_at)
         SELECT $1, s.id, $3 FROM sites s WHERE s.id=$2
         ON CONFLICT(user_id, site_id) DO NOTHING`,
        [session.userId, id, now - offset],
      );
    }
  });
  return listPinnedSlugs(session.userId);
}

/** Only for readers who may see the people of the workspace: see `peopleTenants`. */
export async function loadSiteParticipants(
  siteIds: readonly string[],
): Promise<Record<string, SiteParticipant[]>> {
  const clean = [...new Set(siteIds.filter(Boolean))];
  if (!clean.length) return {};
  const placeholders = clean.map((_, i) => `$${i + 1}`).join(",");
  const rows = await rbacQuery(
    `SELECT site_id, user_id, role_rank, display_name, avatar_url
     FROM (
       SELECT s.id AS site_id, s.owner_id AS user_id, 1 AS role_rank, u.display_name, u.avatar_url
       FROM sites s
       JOIN users u ON u.id = s.owner_id
       WHERE s.id IN (${placeholders}) AND s.owner_id IS NOT NULL

       UNION ALL

       SELECT a.site_id, a.actor_user_id AS user_id, 2 AS role_rank, u.display_name, u.avatar_url
       FROM audit_log a
       JOIN users u ON u.id = a.actor_user_id
       WHERE a.site_id IN (${placeholders})
         AND a.actor_user_id IS NOT NULL
         AND a.action IN ('create', 'edit', 'rollback', 'fork')

       UNION ALL

       SELECT cs.site_id, m.author_user_id AS user_id, 3 AS role_rank, u.display_name, u.avatar_url
       FROM comment_spaces cs
       JOIN comment_threads t ON t.space_id = cs.id
       JOIN comment_messages m ON m.thread_id = t.id
       JOIN users u ON u.id = m.author_user_id
       WHERE cs.site_id IN (${placeholders})
         AND m.author_user_id IS NOT NULL
         AND m.deleted_at IS NULL
     ) involved
     ORDER BY site_id, role_rank ASC, user_id ASC`,
    clean,
  );

  const bySite: Record<string, SiteParticipant[]> = {};
  const seen = new Map<string, Set<string>>();
  for (const row of rows) {
    const siteId = String(row.site_id);
    const userId = String(row.user_id);
    let set = seen.get(siteId);
    if (!set) {
      set = new Set();
      seen.set(siteId, set);
    }
    if (set.has(userId)) continue;
    set.add(userId);
    const displayName = typeof row.display_name === "string" && row.display_name.trim() ? row.display_name.trim() : null;
    const name = displayName ?? "Member";
    const rank = Number(row.role_rank);
    const role: SiteParticipant["role"] = rank === 1 ? "author" : rank === 2 ? "committer" : "commenter";
    if (!bySite[siteId]) bySite[siteId] = [];
    bySite[siteId].push({
      id: userId,
      name,
      avatarUrl: typeof row.avatar_url === "string" && row.avatar_url ? row.avatar_url : null,
      role,
    });
  }
  return bySite;
}
