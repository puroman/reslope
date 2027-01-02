import { config } from "@/lib/config";
import { first, joinTransaction, rbacQuery, rbacTransaction, siteDataTransaction } from "@/lib/db";
import { insertAdminLog } from "@/lib/db-admin";
import { assertMayOwn } from "@/lib/guest";
import { deactivate } from "@/lib/hosted-sites/publishing";
import { toAudit, toSite, toSummary, toVersion, type InsertAuditInput, type ListViewer } from "@/lib/metadata-model";
import type { ListingPageParams } from "@/lib/listing-page";
import { moveRevision } from "@/lib/sharing/main";
import { collaboratorSql, publicDiscoverySql } from "@/lib/sharing-sql";
import type { AuditEntry, NewAdminLogEntry, Site, SiteSummary, Version } from "@/lib/types";
import { workspaceSql } from "@/lib/workspace-host";

// Who sees a site in a list: `s` is the site, $1 the person and $2 the browser.
const listed = `s.deleted_at IS NULL AND s.current_version_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=s.tenant_id AND t.disabled_at IS NULL)`;
const owned = "(s.owner_id=$1 AND EXISTS (SELECT 1 FROM authorization_tenant_members m WHERE m.tenant_id=s.tenant_id AND m.user_id=s.owner_id))";
const claimable = "(s.owner_id IS NULL AND s.anon_owner_id=$2)";
const shared = collaboratorSql("$1");

const opens = `(SELECT COUNT(*) FROM site_views o WHERE o.site_id=s.id) + (SELECT COUNT(*) FROM share_views o WHERE o.site_id=s.id)
  + COALESCE((SELECT o.opens FROM archived_view_counts o WHERE o.site_id=s.id), 0)`;

/** The column that grows with every insert. */
const inserted = () => config.dbDriver === "postgres" ? "seq" : "rowid";

const purgedTables = ["site_data", "site_connectors", "reactions", "comment_read_scopes", "comment_spaces", "site_comment_settings",
  "site_files", "site_index", "site_texts", "hosted_sites_state", "hosted_sites_bindings", "hosted_sites_reviews", "hosted_sites_authors", "hosted_sites_publications",
  "hosted_sites_records", "hosted_sites_revisions", "hosted_sites_slugs", "hosted_sites_schedules", "hosted_sites_media", "hosted_sites_media_uses",
  "hosted_sites_previews", "hosted_sites_webhooks", "hosted_sites_data_moves", "hosted_sites_notes", "hosted_sites_icons"];

export function getSite(id: string): Promise<Site | null> {
  return first(toSite, "SELECT * FROM sites WHERE id=$1", id);
}

/** On the address of a workspace, an artifact of another one does not exist. */
export function getSiteBySlug(slug: string): Promise<Site | null> {
  return first(toSite, "SELECT * FROM sites WHERE slug=$1" + workspaceSql("tenant_id"), slug);
}

export function getVersion(id: string): Promise<Version | null> {
  return first(toVersion, "SELECT * FROM versions WHERE id=$1", id);
}

export async function getCurrentVersion(slug: string): Promise<Version | null> {
  const site = await getSiteBySlug(slug);
  return site?.currentVersionId && !site.deletedAt ? getVersion(site.currentVersionId) : null;
}

/** The path of the picture that `reslope.json` names. It is a file name, and so part of the source: a version does not carry it. */
export async function versionIcon(id: string): Promise<string | undefined> {
  const [row] = await rbacQuery("SELECT icon FROM versions WHERE id=$1", [id]);
  return row?.icon ? String(row.icon) : undefined;
}

export async function listVersions(siteId: string): Promise<Version[]> {
  return (await rbacQuery(`SELECT * FROM versions WHERE site_id=$1 ORDER BY ${inserted()} DESC`, [siteId])).map(toVersion);
}

export async function countVersions(siteId: string): Promise<number> {
  const [{ total }] = await rbacQuery("SELECT COUNT(*) AS total FROM versions WHERE site_id=$1", [siteId]);
  return Number(total);
}

export async function softDeleteSite(id: string): Promise<void> {
  await rbacQuery("UPDATE sites SET deleted_at=$1, updated_at=$1 WHERE id=$2 AND deleted_at IS NULL", [Date.now(), id]);
}

/** False once the purge has started: files may be gone already. */
export async function restoreDeletedSite(id: string): Promise<boolean> {
  // While it is still deleted nothing serves it, so it can never come back on a host name by itself.
  await deactivate(rbacQuery, id, "restored", Date.now());
  const restored = await rbacQuery(
    `UPDATE sites SET deleted_at=NULL, updated_at=$1
     WHERE id=$2 AND deleted_at IS NOT NULL AND purge_started_at IS NULL AND purged_at IS NULL RETURNING id`, [Date.now(), id]);
  return restored.length > 0;
}

/** Includes sites whose purge started earlier and did not finish. */
export async function listDeletedSitesBefore(before: number, limit = 100): Promise<Site[]> {
  return (await rbacQuery(
    `SELECT * FROM sites WHERE deleted_at IS NOT NULL AND purged_at IS NULL AND (purge_started_at IS NOT NULL OR deleted_at<=$1)
     ORDER BY deleted_at LIMIT $2`, [before, limit])).map(toSite);
}

/** Runs `remove` for the files, then clears the rows. The mark comes first, so that an unfinished purge is found again. */
export async function purgeDeletedSite(id: string, at: number, before: number, remove: () => Promise<void>): Promise<boolean> {
  const marked = await rbacQuery(
    `UPDATE sites SET purge_started_at=COALESCE(purge_started_at, $1)
     WHERE id=$2 AND deleted_at IS NOT NULL AND purged_at IS NULL AND (deleted_at<=$3 OR purge_started_at IS NOT NULL) RETURNING id`, [at, id, before]);
  if (!marked.length) return false;
  const postgres = config.dbDriver === "postgres";
  return await siteDataTransaction(id, async q => {
    if (!(await q("SELECT id FROM sites WHERE id=$1 AND purged_at IS NULL", [id])).length) return false;
    await remove();
    if (postgres) await q("SELECT pg_advisory_xact_lock(4127714)");
    await q("UPDATE sites SET purged_at=$1 WHERE id=$2", [at, id]);
    for (const table of postgres ? purgedTables : [...purgedTables, "site_texts_fts"]) await q(`DELETE FROM ${table} WHERE site_id=$1`, [id]);
    return true;
  }) ?? false;
}

export async function expireAnonymousSites(before: number, now = Date.now(), limit = 500, trial = false): Promise<Site[]> {
  const clock = trial ? "created_at" : "updated_at";
  const eligible = `anon_owner_id IS NOT NULL AND owner_id IS NULL AND deleted_at IS NULL AND ${clock}${trial ? "<=" : "<"}$2`;
  // Recheck ownership if a claim commits while this update waits for a row lock.
  return (await rbacQuery(
    `UPDATE sites SET deleted_at=$1, updated_at=$1 WHERE ${eligible} AND id IN (
       SELECT id FROM sites WHERE ${eligible} ORDER BY ${clock} LIMIT $3) RETURNING *`, [now, before, limit])).map(toSite);
}

/** `at` null puts the site back. False when it already is in the asked state. */
export async function setSiteTakenDown(id: string, at: number | null, reason: string | null): Promise<boolean> {
  const changed = await joinTransaction(q => q(
    `UPDATE sites SET taken_down_at=$1, taken_down_reason=$2, updated_at=$3
     WHERE id=$4 AND ${at === null ? "taken_down_at IS NOT NULL" : "taken_down_at IS NULL AND deleted_at IS NULL"} RETURNING id`,
    [at, at === null ? null : reason, at ?? Date.now(), id]));
  return changed.length > 0;
}

/** Gives a site without an owner to an active member of its team, with its log entries, or changes nothing. */
export function claimSiteAudited(siteId: string, ownerId: string, audit: InsertAuditInput, adminLog?: NewAdminLogEntry): Promise<boolean> {
  const team = "CASE sites.tenant_id WHEN 'anonymous' THEN 'init' ELSE sites.tenant_id END";
  return joinTransaction(async q => {
    await assertMayOwn(q, ownerId);
    const now = Date.now();
    const [claimed] = await q(
      `UPDATE sites SET owner_id=$1, anon_owner_id=NULL, edit_token='', tenant_id=${team}, updated_at=$2
       WHERE id=$3 AND owner_id IS NULL AND deleted_at IS NULL AND EXISTS (
         SELECT 1 FROM authorization_tenant_members m JOIN users u ON u.id=m.user_id JOIN tenants t ON t.id=m.tenant_id
         WHERE m.user_id=$1 AND m.tenant_id=${team} AND u.disabled_at IS NULL AND t.disabled_at IS NULL) RETURNING *`,
      [ownerId, now, siteId]);
    if (!claimed) return false;
    await moveRevision(q, toSite(claimed), now);
    await insertAudit(audit);
    if (adminLog) await insertAdminLog(adminLog);
    return true;
  });
}

async function summaries(where: string, viewer: (string | null)[], extra: Record<string, string> = {}, limit = ""): Promise<SiteSummary[]> {
  return (await rbacQuery(
    `SELECT s.slug, s.title, s.kind, s.visibility, s.taken_down_at, s.created_at, s.updated_at, s.official_version_id, shown.entry,
       (SELECT COUNT(*) FROM versions v WHERE v.site_id=s.id) AS version_count,
       CASE WHEN s.official_version_id IS NOT NULL THEN (SELECT COUNT(*) FROM versions v JOIN versions official ON official.id=s.official_version_id
         WHERE v.site_id=s.id AND v.${inserted()}<=official.${inserted()}) END AS official_version_number,
       CASE WHEN shown.icon IS NOT NULL THEN shown.id END AS icon_version,
       (SELECT id FROM versions WHERE id=s.official_version_id AND icon IS NOT NULL) AS official_icon_version
       ${Object.entries(extra).map(([name, sql]) => `, ${sql} AS ${name}`).join("")}
     FROM sites s LEFT JOIN versions shown ON shown.id=s.current_version_id
     WHERE ${listed} AND ${where} ORDER BY s.updated_at DESC, s.slug ${limit}`, viewer)).map(toSummary);
}

/** What the viewer may discover. `withViews` adds open counts to their own sites only. */
export function listSiteSummaries(viewer?: ListViewer, options: { withViews?: boolean; ownedOnly?: boolean; limit?: number } = {}): Promise<SiteSummary[]> {
  const where = options.ownedOnly
    ? `(${owned} OR (CAST($1 AS TEXT) IS NULL AND ${claimable}))`
    : `((${publicDiscoverySql}) OR ${owned} OR ${claimable} OR ${shared})`;
  return summaries(where, [viewer?.userId ?? null, viewer?.anonId ?? null], {
    thumbnail_version: `(SELECT th.version_id || CASE WHEN th.preview_revision>0 THEN '.p' || CAST(th.preview_revision AS TEXT) ELSE '' END
      FROM site_thumbnails th WHERE th.site_id=s.id AND th.status='ready')`,
    description: "(SELECT d.description FROM site_details d WHERE d.site_id=s.id)",
    ...(options.withViews ? { total_views: `CASE WHEN ${owned} OR ${claimable} THEN ${opens} END` } : {}),
  }, options.limit ? `LIMIT ${Math.min(100, Math.max(1, Math.trunc(options.limit)))}` : "");
}

/** Whatever the visibility. */
export function listSitesByOwner(ownerId: string): Promise<SiteSummary[]> {
  return summaries(owned, [ownerId], { total_views: opens });
}

/** Whatever the visibility. */
export function listSitesForCollaborator(userId: string): Promise<SiteSummary[]> {
  return summaries(shared, [userId]);
}

/** One page of both lists above, newest first. Only the rows of the page are read in full. */
export async function pageOfMine(userId: string, { limit, cursor }: ListingPageParams) {
  const some = (mine: 0 | 1, where: string) => `SELECT s.id, s.slug, s.updated_at, ${mine} AS mine FROM sites s WHERE ${listed} AND ${where}`;
  const found = await rbacQuery(
    `WITH visible AS MATERIALIZED (${some(1, owned)} UNION ALL ${some(0, `${shared} AND NOT ${owned}`)}),
       page AS (SELECT * FROM visible ${cursor ? "WHERE updated_at<$2 OR (updated_at=$2 AND slug>$3)" : ""} ORDER BY updated_at DESC, slug LIMIT ${limit + 1})
     SELECT counted.total, page.id, page.slug, page.mine FROM (SELECT COUNT(*) AS total FROM visible) counted LEFT JOIN page ON 1=1
     ORDER BY page.updated_at DESC, page.slug`, cursor ? [userId, cursor.updatedAt, cursor.slug] : [userId]);
  const page = found.filter(row => row.id != null).slice(0, limit);
  const rows = page.length ? await summaries(`s.id IN (${page.map((_, i) => "$" + (i + 2)).join(",")})`,
    [userId, ...page.map(row => String(row.id))], { total_views: `CASE WHEN ${owned} THEN ${opens} END` }) : [];
  return { rows, owned: new Set(page.filter(row => Number(row.mine)).map(row => String(row.slug))), total: Number(found[0].total), hasMore: found.length > limit };
}

export async function listAudienceExcludedUserIds(siteId: string): Promise<string[]> {
  const editors = await rbacQuery(
    "SELECT user_id FROM authorization_site_members WHERE site_id=$1 AND subject_type='user' AND role IN ('admin', 'editor') ORDER BY granted_at", [siteId]);
  return editors.map(row => String(row.user_id));
}

export async function insertAudit(entry: InsertAuditInput): Promise<void> {
  await rbacQuery(
    `INSERT INTO audit_log (id, site_id, version_id, action, editor_kind, actor_user_id, actor_anon_id, method, ip, user_agent, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [entry.id, entry.siteId, entry.versionId, entry.action, entry.editorKind, entry.actorUserId, entry.actorAnonId, entry.method, entry.ip, entry.userAgent, Date.now()]);
}

export async function listAudit(siteId: string, limit = 200): Promise<AuditEntry[]> {
  return (await rbacQuery(
    `SELECT * FROM audit_log WHERE site_id=$1 ORDER BY created_at DESC, ${inserted()} DESC LIMIT $2`, [siteId, limit])).map(toAudit);
}
