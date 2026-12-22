import { config } from "@/lib/config";
import { first, rbacQuery, transaction } from "@/lib/db";
import { toShare, toShareRow, toSiteOpen, tuples } from "@/lib/metadata-model";
import type { InsertShareInput, Share, ShareRow, SiteOpen, SiteViewStats } from "@/lib/types";

/** Must stay the expression that the reader indexes are built on. */
const reader = "COALESCE('u:' || user_id, 'a:' || anon_id, 'i:' || ip)";
const openColumns = "site_id, user_id, anon_id, ip, user_agent, viewed_at";

export async function createShare(share: InsertShareInput): Promise<Share> {
  const [row] = await rbacQuery(
    `INSERT INTO site_shares (id, site_id, token_hash, token, policy, passcode_hash, mode, version_id, source, label, created_by, created_anon, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [share.id, share.siteId, share.tokenHash, share.token ?? null, share.policy, share.passcodeHash ?? null, share.mode ?? "view", share.versionId ?? null,
      share.source ?? null, share.label ?? null, share.createdBy ?? null, share.createdAnonId ?? null, Date.now(), share.expiresAt ?? null]);
  return toShare(toShareRow(row));
}

export function getShare(id: string): Promise<ShareRow | null> {
  return first(toShareRow, "SELECT * FROM site_shares WHERE id=$1", id);
}

export function getShareByTokenHash(tokenHash: string): Promise<ShareRow | null> {
  return first(toShareRow, "SELECT * FROM site_shares WHERE token_hash=$1", tokenHash);
}

export async function listShares(siteId: string): Promise<Share[]> {
  return (await listShareRows(siteId)).map(toShare);
}

/** With the secrets that `listShares` leaves out. */
export async function listShareRows(siteId: string): Promise<ShareRow[]> {
  return (await rbacQuery("SELECT * FROM site_shares WHERE site_id=$1 ORDER BY created_at DESC, id DESC", [siteId])).map(toShareRow);
}

/** Counts a reader once per `collapseMs`, whichever way they came. The lock keeps parallel opens to one. */
export async function recordSiteOpen(open: SiteOpen, collapseMs: number): Promise<void> {
  const who = open.userId ? `u:${open.userId}` : open.anonId ? `a:${open.anonId}` : open.ip ? `i:${open.ip}` : null;
  await transaction(async q => {
    const recent = (table: string) => `SELECT 1 AS seen FROM ${table} WHERE site_id=$1 AND ${reader}=$2 AND viewed_at>=$3`;
    if (who && (await q(`${recent("site_views")} UNION ALL ${recent("share_views")} LIMIT 1`, [open.siteId, who, open.viewedAt - collapseMs])).length) return;
    const values = [open.siteId, open.userId, open.anonId, open.ip, open.userAgent, open.viewedAt];
    if (open.shareId) await q(`INSERT INTO share_views (${openColumns}, share_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [...values, open.shareId]);
    else await q(`INSERT INTO site_views (${openColumns}) VALUES ($1, $2, $3, $4, $5, $6)`, values);
  }, who === null ? undefined : JSON.stringify(["site-open", open.siteId, who]));
}

export async function listSiteOpens(siteId: string, limit = 200): Promise<SiteOpen[]> {
  return (await rbacQuery(
    `SELECT ${openColumns}, share_id FROM share_views WHERE site_id=$1 UNION ALL SELECT ${openColumns}, NULL AS share_id FROM site_views WHERE site_id=$1
     ORDER BY viewed_at DESC LIMIT $2`, [siteId, limit])).map(toSiteOpen);
}

/** Opens and readers `since` a time, and the last open ever, without the people who run the site. */
export async function getSiteViewStats(
  siteId: string, since: number, { userIds = [], anonIds = [] }: { userIds?: readonly string[]; anonIds?: readonly string[] } = {},
): Promise<SiteViewStats> {
  const without = (column: string, ids: readonly string[], from: number) =>
    ids.length ? `AND (${column} IS NULL OR ${column} NOT IN (${ids.map((_, i) => `$${from + i}`)}))` : "";
  const rows = (table: string) => `SELECT viewed_at, ${reader} AS reader FROM ${table} WHERE site_id=$1
    ${without("user_id", userIds, 3)} ${without("anon_id", anonIds, 3 + userIds.length)}`;
  const [stats] = await rbacQuery(
    `SELECT COUNT(CASE WHEN viewed_at>=$2 THEN 1 END) AS opens, COUNT(DISTINCT CASE WHEN viewed_at>=$2 THEN reader END) AS readers, MAX(viewed_at) AS last
     FROM (${rows("site_views")} UNION ALL ${rows("share_views")}) seen`, [siteId, since, ...userIds, ...anonIds]);
  return { opens: Number(stats.opens), uniqueViewers: Number(stats.readers), lastViewedAt: stats.last === null ? null : Number(stats.last) };
}

export const pruneSiteViews = (before: number) => archiveOpens("site_views", before);
export const pruneShareViews = (before: number) => archiveOpens("share_views", before);

/** Replaces up to 1000 old opens by their count. Replicas skip each other's rows and add counts in the same order. */
function archiveOpens(table: "site_views" | "share_views", before: number): Promise<number> {
  const [row, skip] = config.dbDriver === "postgres" ? ["ctid", "FOR UPDATE SKIP LOCKED"] : ["rowid", ""];
  return transaction(async q => {
    const removed = await q(
      `DELETE FROM ${table} WHERE ${row} IN (SELECT ${row} FROM ${table} WHERE viewed_at<$1 ORDER BY viewed_at LIMIT 1000 ${skip}) RETURNING site_id`, [before]);
    const counts = new Map<string, number>();
    for (const { site_id } of removed) counts.set(String(site_id), (counts.get(String(site_id)) ?? 0) + 1);
    const totals = [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
    if (totals.length) await q(
      `INSERT INTO archived_view_counts (site_id, opens) VALUES ${tuples(totals)}
       ON CONFLICT (site_id) DO UPDATE SET opens=archived_view_counts.opens+excluded.opens`, totals.flat());
    return removed.length;
  });
}
