import { config } from "@/lib/config";
import { CONTENT_EXTRACTOR_VERSION } from "@/lib/db-content-index";
import { allSearchTagsSql, discoveryStatusSql, lifecycleRankSql } from "@/lib/discovery-status";
import type { ListViewer, Row, SearchFilters, SearchToken, SiteRelationship } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { collaboratorSql, publicDiscoverySql, teamReadableSql, viewerEditSql } from "@/lib/sharing-sql";
import type { SiteKind, Visibility } from "@/lib/types";
import type { TextKind } from "@reslope/contracts/retrieval";

export interface SearchFile {
  kind: TextKind;
  path: string;
  hash: string;
  chars: number;
  bodyBytes: number;
}

export interface ContentCandidate {
  slug: string;
  title: string;
  kind: SiteKind;
  visibility: Visibility;
  relationship: SiteRelationship;
  takenDownAt: number | null;
  updatedAt: number;
  versionId: string;
  stale: boolean;
  lifecycleRank: number;
  terms: number[];
  files: SearchFile[];
}

export async function contentCandidates(
  q: RbacQuery, viewer: ListViewer | undefined, tokens: SearchToken[],
  limit: number, filters: SearchFilters, readerSource: boolean, anonymousSource: boolean,
): Promise<ContentCandidate[]> {
  if (!tokens.length) return [];
  const dialect = config.dbDriver;
  const tags = filters.tags ?? [];
  const params = tokens.map((_, i) => "$" + (i + 4 + tags.length));
  const owner = "(s.owner_id=$1 AND EXISTS (SELECT 1 FROM authorization_tenant_members tm WHERE tm.tenant_id=s.tenant_id AND tm.user_id=s.owner_id))";
  const anonymous = "(s.owner_id IS NULL AND s.anon_owner_id=$2)";
  const member = collaboratorSql("$1");
  const role = `CASE WHEN ${owner} THEN 'owner'
    ${anonymousSource ? `WHEN ${anonymous} AND s.tenant_id='anonymous' THEN 'owner'` : ""}
    ELSE (SELECT CASE WHEN c.role='admin' THEN 'site-admin' ELSE c.role END
      FROM authorization_site_members c WHERE c.site_id=s.id AND c.user_id=$1
      ORDER BY CASE c.role WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 WHEN 'commenter' THEN 2 ELSE 3 END LIMIT 1)
    END`;
  const permission = (code: string) => `EXISTS (SELECT 1 FROM role_permissions p WHERE p.role_id=(${role}) AND p.permission_code='${code}')`;
  const discovery = discoveryStatusSql(`s.owner_id=$1 OR ${anonymous}`, filters);
  const aggregate = dialect === "postgres" ? "json_agg" : "json_group_array";
  const pathOrder = dialect === "postgres" ? 'COLLATE "C"' : "COLLATE BINARY";
  const size = dialect === "postgres" ? "f.body_bytes" : "length(CAST(t.body AS BLOB))";
  const gatedFiles = `f.chars>0 AND (f.kind<>'meta' OR a.indexed_at<>0)
    ${readerSource ? "" : "AND (f.gate='text' OR a.source_allowed)"}`;
  const pgTerm = (param: string) => `t.tokens @@ to_tsquery('simple', ${param})`;
  const terms = dialect === "postgres" ? params.map((param, i) => ({
    probe: `probe_${i} AS MATERIALIZED (
      SELECT t.hash, t.chars FROM texts t WHERE ${pgTerm(param)} LIMIT 4001
    ), frequency_${i} AS MATERIALIZED (SELECT COUNT(*)>4000 AS common FROM probe_${i}),
    probe_files_${i} AS MATERIALIZED (
      SELECT f.site_id, f.kind, f.chars, f.gate FROM probe_${i} m
      JOIN LATERAL (SELECT * FROM site_files WHERE hash=m.hash AND chars>=m.chars OFFSET 0) f ON true
      WHERE NOT (SELECT common FROM frequency_${i})
    )`,
    query: `(
      SELECT DISTINCT f.site_id, ${i} AS term FROM probe_files_${i} f
      JOIN admitted a ON a.id=f.site_id WHERE ${gatedFiles}
      UNION ALL
      SELECT a.id AS site_id, ${i} AS term FROM admitted a WHERE (SELECT common FROM frequency_${i})
        AND EXISTS (SELECT 1 FROM site_files f JOIN texts t ON t.hash=f.hash
          WHERE f.site_id=a.id AND f.chars>=t.chars AND ${gatedFiles} AND ${pgTerm(param)} OFFSET 0)
    )`,
  })) : [];
  // SQLite expands the admission views once per reference, even for a materialized CTE.
  // Combine the text matches first so adding search terms never repeats the access checks.
  const probes = dialect === "postgres" ? terms.map(term => term.probe).join(",") + "," :
    `text_hits(text_id, term) AS MATERIALIZED (
      ${params.map((param, i) => `SELECT rowid, ${i} FROM texts_fts WHERE texts_fts MATCH ${param}`).join(" UNION ALL ")}
    ),`;
  const siteTerms = dialect === "postgres" ? terms.map(term => term.query).join(" UNION ALL ") :
    `SELECT DISTINCT f.site_id, h.term
      FROM text_hits h JOIN texts t ON t.rowid=h.text_id
      JOIN site_files f ON f.hash=t.hash JOIN admitted a ON a.id=f.site_id
      WHERE f.chars>=t.chars AND ${gatedFiles}`;
  const rankedFiles = dialect === "postgres"
    ? `JOIN LATERAL (
      SELECT f.*, octet_length(t.body) AS body_bytes, score.covered
      FROM site_files f JOIN texts t ON t.hash=f.hash
      CROSS JOIN LATERAL (SELECT ${params.map(param => `CAST(${pgTerm(param)} AS INTEGER)`).join(" + ")} AS covered) score
      WHERE f.site_id=a.id AND ${gatedFiles} AND f.chars>=t.chars
        AND t.tokens @@ to_tsquery('simple', ${params.join(" || ' | ' || ")})
      ORDER BY covered * CASE WHEN f.kind='meta' THEN 10 ELSE 1 END DESC, f.chars, f.kind, f.path ${pathOrder}
      LIMIT 3
    ) f ON true`
    : `JOIN files f ON f.site_id=a.id AND f.file_rank<=3 JOIN texts t ON t.hash=f.hash`;
  const sqliteFiles = dialect === "sqlite" ? `, file_counts AS (
      SELECT f.site_id, f.kind, f.path, f.hash, f.chars, COUNT(*) AS covered
      FROM finalists a JOIN site_files f ON f.site_id=a.id JOIN texts t ON t.hash=f.hash
      JOIN text_hits h ON h.text_id=t.rowid
      WHERE ${gatedFiles} AND f.chars>=t.chars GROUP BY f.site_id, f.kind, f.path, f.hash, f.chars
    ), files AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY site_id ORDER BY
        covered * CASE WHEN kind='meta' THEN 10 ELSE 1 END DESC, chars, kind, path ${pathOrder}) AS file_rank
      FROM file_counts
    )` : "";
  const rows = await q(`
    WITH admitted AS MATERIALIZED (
      SELECT s.id, s.slug, s.title, s.kind, s.visibility, s.taken_down_at, s.updated_at,
        i.version_id, (i.version_id<>s.current_version_id OR i.indexed_at=0 OR i.extractor_version<${CONTENT_EXTRACTOR_VERSION}) AS stale, i.indexed_at,
        ${lifecycleRankSql} AS lifecycle_rank,
        CASE WHEN s.owner_id=$1 THEN 'owned' WHEN ${anonymous} THEN 'anonymous'
          WHEN ${member} THEN 'collaborating' WHEN ${teamReadableSql("$1")} THEN 'team' ELSE 'public' END AS relationship
        ${readerSource ? "" : `, (${permission("site.source.export")} OR ${viewerEditSql("$1", config.defaultViewerAccess)}) AS source_allowed`}
      FROM sites s JOIN site_index i ON i.site_id=s.id
      WHERE EXISTS (SELECT 1 FROM tenants rt WHERE rt.id=s.tenant_id AND rt.disabled_at IS NULL)
        AND s.deleted_at IS NULL AND s.current_version_id IS NOT NULL
        AND ((${publicDiscoverySql}) OR ${owner} OR ${anonymous} OR ${member} OR ${teamReadableSql("$1")})
        AND (i.version_id=s.current_version_id OR i.version_id=s.official_version_id OR (s.tenant_id='anonymous' AND ${anonymous}) OR ${permission("site.history.read")})
        ${discovery}${allSearchTagsSql(tags.length, 4)}
    ), ${probes} site_terms AS (
      ${siteTerms}
    ), coverage AS (
      SELECT site_id, ${aggregate}(term) AS terms, COUNT(*) AS covered
      FROM site_terms GROUP BY site_id
    ), finalists AS MATERIALIZED (
      SELECT a.*, c.terms, c.covered FROM coverage c JOIN admitted a ON a.id=c.site_id
      ORDER BY (c.covered=${tokens.length}) DESC, a.lifecycle_rank, c.covered DESC, a.updated_at DESC, a.slug ${pathOrder}
      LIMIT $3
    )${sqliteFiles}
    SELECT a.*, f.kind AS file_kind, f.path, f.hash, f.chars, ${size} AS body_bytes
    FROM finalists a ${rankedFiles}
    ORDER BY (a.covered=${tokens.length}) DESC, a.lifecycle_rank, a.covered DESC, a.updated_at DESC, a.slug ${pathOrder},
      ${dialect === "postgres" ? `f.covered * CASE WHEN f.kind='meta' THEN 10 ELSE 1 END DESC, f.chars, f.kind, f.path ${pathOrder}` : "f.file_rank"}
  `, [viewer?.userId ?? null, viewer?.anonId ?? null, limit, ...tags, ...tokens.map(t => dialect === "postgres"
    ? `${t.text}${t.prefix ? ":*" : ""}` : `"${t.text}"${t.prefix ? "*" : ""}`)]);
  const candidates = new Map<string, ContentCandidate>();
  for (const row of rows) {
    const slug = String(row.slug);
    let candidate = candidates.get(slug);
    if (!candidate) {
      candidate = toCandidate(row);
      candidates.set(slug, candidate);
    }
    candidate.files.push({
      kind: row.file_kind as TextKind, path: String(row.path), hash: String(row.hash),
      chars: Number(row.chars), bodyBytes: Number(row.body_bytes),
    });
  }
  return [...candidates.values()];
}

function toCandidate(row: Row): ContentCandidate {
  return {
    slug: String(row.slug), title: String(row.title), kind: row.kind as SiteKind,
    visibility: (row.visibility ?? "public") as Visibility, relationship: row.relationship as SiteRelationship,
    takenDownAt: row.taken_down_at == null ? null : Number(row.taken_down_at), updatedAt: Number(row.updated_at),
    versionId: String(row.version_id), stale: Boolean(row.stale), lifecycleRank: Number(row.lifecycle_rank),
    terms: Array.isArray(row.terms) ? row.terms.map(Number) : JSON.parse(String(row.terms)),
    files: [],
  };
}

export async function loadSearchBodies(q: RbacQuery, lengths: Map<string, number>): Promise<Map<string, string>> {
  if (!lengths.size) return new Map();
  const values = [...lengths].map((_, i) => `($${i * 2 + 1}, CAST($${i * 2 + 2} AS INTEGER))`);
  const rows = await q(`WITH selected(hash, chars) AS (VALUES ${values.join(",")})
    SELECT t.hash, substr(t.body,1,s.chars) AS body FROM selected s JOIN texts t ON t.hash=s.hash`,
  [...lengths].flatMap(([hash, chars]) => [hash, chars]));
  return new Map(rows.map(row => [String(row.hash), String(row.body)]));
}
