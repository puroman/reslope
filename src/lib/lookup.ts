import type { Hit } from "@reslope/contracts/retrieval";
import { versionUrl } from "./catalog/queries";
import { rbacQuery } from "./db";
import { allSearchTagsSql, discoveryStatusSql, lifecycleRankSql } from "./discovery-status";
import type { ListViewer, SearchFilters } from "./metadata-model";
import { rankContent } from "./retrieval/find";
import { teamReadableSql } from "./sharing-sql";
import { descriptionsForSlugs } from "./site-details";
import { siteUrl } from "./sites";
import { findableSitesSql } from "./tags";
import type { SiteKind, Visibility } from "./types";

type Filters = Omit<SearchFilters, "tags">;
type Options = { base?: string; passages?: number; offset?: number };
type Match = Pick<Hit, "slug" | "relationship" | "title"> & {
  kind: SiteKind; visibility: Visibility; updatedAt: number; takenDownAt: number | null;
};
export type SearchResult = Match & Partial<Pick<Hit, "matched" | "matches" | "missing" | "versionId" | "stale">> & {
  url: string; snippet: string; snippetVersionId?: string; description?: string; tags: string[];
};

async function tagged(user: string | null, tags: readonly string[], filters: Filters, limit: number): Promise<Match[]> {
  const rows = await rbacQuery(`SELECT s.slug,s.kind,s.title,s.updated_at,s.taken_down_at,s.visibility,
    CASE WHEN s.owner_id=$1 THEN 'owned'
      WHEN EXISTS (SELECT 1 FROM authorization_site_members a WHERE a.user_id=$1 AND a.site_id=s.id AND a.subject_type<>'everyone')
      THEN 'collaborating' WHEN ${teamReadableSql("$1")} THEN 'team' ELSE 'public' END AS relation
    FROM sites s WHERE ${findableSitesSql("$1")}${discoveryStatusSql("s.owner_id=$1", filters)}${allSearchTagsSql(tags.length, 2)}
    ORDER BY ${lifecycleRankSql},s.updated_at DESC,s.slug LIMIT $${tags.length + 2}`, [user, ...tags, Math.min(50, Math.max(1, Math.trunc(limit)))]);
  return rows.map(r => ({
    slug: String(r.slug), title: String(r.title), relationship: r.relation as Match["relationship"], kind: r.kind as SiteKind,
    updatedAt: Number(r.updated_at), visibility: (r.visibility ?? "public") as Visibility, takenDownAt: r.taken_down_at == null ? null : Number(r.taken_down_at),
  }));
}

async function labels(slugs: string[]) {
  const result = new Map<string, string[]>();
  if (slugs.length) {
    const marks = slugs.map((_, index) => "$" + (index + 1)).join();
    const rows = await rbacQuery(`SELECT s.slug,t.tag FROM sites s JOIN site_tags t ON t.site_id=s.id WHERE s.slug IN (${marks}) ORDER BY t.tag`, slugs);
    for (const { slug, tag } of rows) {
      const list = result.get(String(slug)) ?? [];
      list.push(String(tag));
      result.set(String(slug), list);
    }
  }
  return result;
}

export async function searchSites(viewer: ListViewer | undefined, q: string, limit: number, tags: readonly string[] = [],
  filters: Filters = {}, { base, offset, passages = 2 }: Options = {}): Promise<SearchResult[]> {
  if (!q.trim() && !tags.length) return [];
  const hits: (Match | Awaited<ReturnType<typeof rankContent>>[number])[] = q.trim()
    ? (await rankContent(viewer, q, limit, passages, { tags, ...filters })).slice(offset ?? 0, offset === undefined ? limit : undefined)
    : await tagged(viewer?.userId ?? null, tags, filters, limit);
  const slugs = hits.map(item => item.slug);
  const [bySlug, descriptions] = await Promise.all([labels(slugs), descriptionsForSlugs(slugs)]);
  return hits.map(hit => {
    const { relationship, slug, title, kind, visibility, takenDownAt, updatedAt } = hit;
    const common = { relationship, slug, title, kind, visibility, takenDownAt, updatedAt };
    const description = descriptions.get(slug);
    const extras = { tags: bySlug.get(slug) ?? [], ...(description && { description }) };
    if (!("matches" in hit)) return { ...common, url: siteUrl(slug), snippet: "", ...extras };
    const { matches, matched, versionId, stale, missing } = hit;
    const url = base ? versionUrl(base, slug, versionId) : siteUrl(slug);
    return { ...common, url, versionId, matched, matches, ...(missing && { missing }), ...(stale && { stale: true as const }),
      snippet: matches[0]?.snippet ?? "", snippetVersionId: versionId, ...extras };
  });
}
