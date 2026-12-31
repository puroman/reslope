import { scheduleContentIndex } from "@/lib/retrieval/content-index";
import { invalidateContentMetadata } from "@/lib/db-content-index";
import type { RbacQuery } from "@/lib/rbac-store";
import { config } from "@/lib/config";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { publicDiscoverySql, teamReadableSql } from "@/lib/sharing-sql";
import { MAX_TAGS_PER_SITE, normalizeGroupName, normalizeTag } from "@reslope/contracts/tag-format";

export interface TagGroup { name: string; label: string; position: number }
/** `count` is of artifacts. `folders` is how many of the person's own folders have the tag, and missing if none has. */
export interface TagCount { tag: string; count: number; folders?: number }
export interface TagCatalog { groups: TagGroup[]; tags: TagCount[] }

export function normalizeTags(input: readonly unknown[], thing: "artifact" | "folder" = "artifact"): string[] {
  const tags = [...new Set(input.map((raw) => {
    if (typeof raw !== "string") throw new BadRequestError("Tags must be strings");
    const tag = normalizeTag(raw);
    if (!tag) throw new BadRequestError(`Invalid tag: ${JSON.stringify(raw).slice(0, 60)}`);
    return tag;
  }))];
  if (tags.length > MAX_TAGS_PER_SITE) throw new BadRequestError(`At most ${MAX_TAGS_PER_SITE} tags per ${thing}`);
  return tags;
}

export async function listTagGroups(): Promise<TagGroup[]> {
  const rows = await rbacQuery("SELECT name, label, position FROM tag_groups ORDER BY position, name");
  return rows.map((row) => ({ name: String(row.name), label: String(row.label), position: Number(row.position) }));
}

export async function createTagGroup(name: string, label?: string): Promise<TagGroup> {
  const key = normalizeGroupName(name);
  if (!key) throw new BadRequestError("Group names use letters, digits, - and _ (up to 24 characters)");
  const title = (label ?? "").trim().slice(0, 40) || key.charAt(0).toUpperCase() + key.slice(1);
  const [last] = await rbacQuery("SELECT COALESCE(MAX(position), -1) AS p FROM tag_groups");
  await rbacQuery(
    "INSERT INTO tag_groups(name, label, position, created_at) VALUES($1, $2, $3, $4) ON CONFLICT (name) DO UPDATE SET label=excluded.label",
    [key, title, Number(last?.p ?? -1) + 1, Date.now()],
  );
  return (await listTagGroups()).find((group) => group.name === key)!;
}

export async function removeTagGroup(name: string): Promise<boolean> {
  const rows = await rbacQuery("DELETE FROM tag_groups WHERE name=$1 RETURNING name", [name]);
  return rows.length > 0;
}

export async function getSiteTags(siteId: string): Promise<string[]> {
  const rows = await rbacQuery("SELECT tag FROM site_tags WHERE site_id=$1 ORDER BY tag", [siteId]);
  return rows.map((row) => String(row.tag));
}

export async function loadSiteTags(siteIds: readonly string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!siteIds.length) return map;
  const placeholders = siteIds.map((_, i) => `$${i + 1}`).join(",");
  const rows = await rbacQuery(`SELECT site_id, tag FROM site_tags WHERE site_id IN (${placeholders}) ORDER BY tag`, [...siteIds]);
  for (const row of rows) {
    const id = String(row.site_id);
    map.set(id, [...(map.get(id) ?? []), String(row.tag)]);
  }
  return map;
}

export async function setSiteTags(siteId: string, input: readonly unknown[], userId: string | null, now = Date.now(), guard?: (before: string[], next: string[]) => void | Promise<void>, onWrite?: (q: RbacQuery, result: { tags: string[]; newTags: string[] }) => Promise<void>): Promise<{ tags: string[]; newTags: string[] }> {
  const next = normalizeTags(input);
  const result = await rbacTransaction(async (q) => {
    await q(`SELECT id FROM sites WHERE id=$1${config.dbDriver === "postgres" ? " FOR UPDATE" : ""}`, [siteId]);
    const before = (await q("SELECT tag FROM site_tags WHERE site_id=$1 ORDER BY tag", [siteId])).map((row) => String(row.tag));
    await guard?.(before, next);
    const newTags: string[] = [];
    for (const tag of next.filter((tag) => !before.includes(tag))) {
      const [used] = await q("SELECT 1 AS ok FROM site_tags WHERE tag=$1 AND site_id<>$2 LIMIT 1", [tag, siteId]);
      if (!used) newTags.push(tag);
    }
    for (const tag of before.filter((tag) => !next.includes(tag))) {
      await q("DELETE FROM site_tags WHERE site_id=$1 AND tag=$2", [siteId, tag]);
    }
    for (const tag of next.filter((tag) => !before.includes(tag))) {
      await q("INSERT INTO site_tags(site_id, tag, added_by, added_at) VALUES($1, $2, $3, $4) ON CONFLICT (site_id, tag) DO NOTHING", [siteId, tag, userId, now]);
    }
    const result = { tags: next, newTags };
    await invalidateContentMetadata(q, siteId);
    await onWrite?.(q, result);
    return result;
  });
  scheduleContentIndex(siteId, "metadata");
  return result;
}

export function findableSitesSql(user: string): string {
  return `(s.deleted_at IS NULL AND s.current_version_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM tenants rt WHERE rt.id=s.tenant_id AND rt.disabled_at IS NULL)
    AND ((${publicDiscoverySql})
      OR (s.owner_id=${user} AND EXISTS (SELECT 1 FROM authorization_tenant_members tm WHERE tm.tenant_id=s.tenant_id AND tm.user_id=s.owner_id))
      OR EXISTS (SELECT 1 FROM authorization_site_members c WHERE c.site_id=s.id AND c.subject_type<>'everyone' AND c.user_id=${user})
      OR ${teamReadableSql(user)}))`;
}

export async function readTagCatalog(userId: string | null, limit = 200): Promise<TagCatalog> {
  // Folders belong to one person, and so do their tags. Those are in the list also when the limit is reached.
  const rows = await rbacQuery(
    `SELECT * FROM (SELECT tag, SUM(site) AS n, SUM(folder) AS folders, ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, tag) AS place FROM (
       SELECT st.tag, 1 AS site, 0 AS folder FROM site_tags st JOIN sites s ON s.id=st.site_id WHERE ${findableSitesSql("$1")}
       UNION ALL SELECT ft.tag, 0, 1 FROM folder_tags ft JOIN folders f ON f.id=ft.folder_id WHERE f.user_id=$1) used GROUP BY tag) ranked
     WHERE place<=${Math.max(1, Math.min(1000, Math.trunc(limit)))} OR folders>0 ORDER BY place`,
    [userId],
  );
  return { groups: await listTagGroups(), tags: rows.map((row) => ({ tag: String(row.tag), count: Number(row.n), ...(Number(row.folders) && { folders: Number(row.folders) }) })) };
}
