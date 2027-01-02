import { afterEntry, entryPage, type TemplateEntry } from "./catalog/entries";
import { totals, type Plan } from "./catalog/browse";
import { config } from "./config";
import { clockSql, rbacQuery } from "./db";
import { discoveryStatusSql, lifecycleRankSql } from "./discovery-status";
import type { Row } from "./metadata-model";
import { listedSharingSql } from "./sharing/listing";
import { collaboratorSql, sharingJoin, teamReadableSql, publicDiscoverySql, viewerEditSql } from "./sharing-sql";
import { listPinnedSlugs } from "./user-pins";
import { workspaceSql } from "./workspace-host";

const live = `s.current_version_id IS NOT NULL AND s.deleted_at IS NULL AND
  EXISTS (SELECT 1 FROM tenants t WHERE t.disabled_at IS NULL AND t.id=s.tenant_id)`;
const owner = `(s.owner_id=$1 AND EXISTS (SELECT 1 FROM users u JOIN authorization_tenant_members m ON u.id=m.user_id
  WHERE u.disabled_at IS NULL AND u.id=$1 AND m.tenant_id=s.tenant_id))`;
const collaborator = (joined = false) => `(s.owner_id IS DISTINCT FROM $1 AND
  (${teamReadableSql("$1", joined)} OR ${collaboratorSql("$1")}))`;
const member = `(${owner} OR ${collaborator()})`;
const accessiblePin = `(${member} OR (${publicDiscoverySql}))`;
const pinned = "EXISTS (SELECT 1 FROM user_site_pins p WHERE p.user_id=$1 AND p.site_id=s.id)";
const scopes = {
  owned: owner, public: publicDiscoverySql, collab: collaborator(),
  pinned: `${pinned} AND ${accessiblePin}`, feed: `${owner} OR ${collaborator(true)}`,
};

const flag = (test: string) => `CASE WHEN ${test} THEN 1 ELSE 0 END`;
const summary = `s.*, v.entry, u.display_name AS owner_display_name, u.public_display_name AS owner_public_name,
  (SELECT COUNT(*) FROM versions WHERE site_id=s.id) AS version_count,
  (SELECT description FROM site_details WHERE site_id=s.id) AS description,
  (SELECT version_id || CASE WHEN preview_revision>0 THEN '.p' || CAST(preview_revision AS TEXT) ELSE '' END
    FROM site_thumbnails WHERE status='ready' AND site_id=s.id) AS thumbnail_version,
  CASE WHEN v.icon IS NOT NULL THEN v.id END AS icon_version,
  (SELECT id FROM versions WHERE id=s.official_version_id AND icon IS NOT NULL) AS official_icon_version`;
const authors = "LEFT JOIN users u ON u.id=s.owner_id LEFT JOIN versions v ON v.id=s.current_version_id";
const views = `(SELECT COUNT(*) FROM site_views WHERE site_id=s.id) + (SELECT COUNT(*) FROM share_views WHERE site_id=s.id)
  + COALESCE((SELECT opens FROM archived_view_counts WHERE site_id=s.id),0)`;

export async function sidebar(user: string, plan: Plan, matched: number, owned: number, readable: boolean, relationships: boolean) {
  if (!plan.feed) {
    const [row] = await rbacQuery(`SELECT COUNT(*) AS n, SUM(${flag("s.owner_id=$1")}) AS mine FROM sites s
      WHERE ${live}${workspaceSql()} AND ${member}${discoveryStatusSql(owner, plan.history)}`, [user], "directory.scopes");
    matched = Number(row.n);
    owned = Number(row.mine ?? 0);
  }
  // Checking for pins is cheap. Planning the query below is not.
  const slugs = await listPinnedSlugs(user);
  const pins = !slugs.length ? [] : await rbacQuery(`SELECT ${summary}, ${flag(owner)} AS is_owner,
    ${relationships ? flag(collaborator()) + " AS is_shared," : ""}
    ${readable ? "COUNT(*) OVER ()" : "NULL"} AS readable_pins
    FROM sites s JOIN user_site_pins pins ON pins.site_id=s.id ${authors}
    WHERE pins.user_id=$1 AND ${live}${workspaceSql()} AND ${accessiblePin} ORDER BY pins.pinned_at DESC,s.slug LIMIT 12`, [user], "directory.pins");
  const count = readable ? Number(pins[0]?.readable_pins ?? 0) : slugs.length;
  return { pins, pinnedSlugs: readable ? undefined : slugs, scopeCounts: { all: matched, owned, shared: matched - owned, pinned: count } };
}

type Sharing = ReturnType<typeof listedSharingSql>;
function hydrate(plan: Plan, policy: Sharing, snapshots: boolean, relationships: boolean) {
  const outside = ["pinned", "public"].includes(plan.query.scope);
  const mine = outside ? owner : "s.owner_id=$1";
  const shared = outside ? collaborator() : "s.owner_id IS DISTINCT FROM $1";
  const seq = config.dbDriver === "sqlite" ? "rowid" : "seq";
  const columns = [
    summary, flag(mine) + " AS is_owner", flag(pinned) + " AS is_pinned",
    relationships && flag(shared) + " AS is_shared",
    snapshots && "(SELECT updated_at FROM site_data WHERE site_id=s.id) AS snapshot_time, v.created_at AS published_time",
    plan.query.scope !== "public" && `(${policy.audience}) AS sharing_audience`,
    plan.query.scope !== "public" && flag(viewerEditSql("$1", config.defaultViewerAccess)) + " AS viewer_edit",
    plan.details && `${flag(policy.members)} AS sharing_members, ${flag(policy.links)} AS sharing_links,
      CASE WHEN ${mine} THEN ${views} END AS total_views`,
    `(SELECT COUNT(*) FROM versions x WHERE x.site_id=s.id AND x.${seq} <=
      (SELECT ${seq} FROM versions WHERE id=s.official_version_id)) AS official_version_number`,
    `CASE WHEN ${mine} THEN 'owner' ELSE CASE page_roles.rank WHEN 3 THEN 'site-admin' WHEN 2 THEN 'editor' WHEN 1 THEN 'commenter' ELSE 'viewer' END END AS resolved_role`,
  ];
  // PostgreSQL plans this query on every request. Roles joined once plan faster than a subquery in the column list.
  return `page_roles AS (SELECT a.site_id, MAX(CASE a.role WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 WHEN 'commenter' THEN 1 ELSE 0 END) AS rank
      FROM authorization_site_members a JOIN selected s ON s.id=a.site_id WHERE a.user_id=$1 GROUP BY a.site_id),
    cards AS (SELECT ${columns.filter(Boolean).join(", ")} FROM selected s ${authors} ${sharingJoin} LEFT JOIN page_roles ON page_roles.site_id=s.id)`;
}

function bindings(user: string | null) {
  const args: (string | number | null)[] = [user];
  const bind = (value: string | number) => "$" + args.push(value);
  const tags = (sets: string[][]) => sets.map(set =>
    `EXISTS (SELECT 1 FROM site_tags t WHERE t.site_id=s.id AND t.tag IN (${set.map(bind).join(",")}))`).join(" AND ");
  return { args, bind, tags };
}

/** Only sort keys go back to SQL. Template summaries stay with the catalog that authorized them. */
function templateEntriesSql(bind: (value: string) => string, matches: Map<string, TemplateEntry>) {
  const parameter = bind(JSON.stringify(Array.from(matches, ([key, { template }]) => ({
    key, title: template.title, time: "createdAt" in template && typeof template.createdAt === "number" ? template.createdAt : 0,
  }))));
  const records = config.dbDriver === "sqlite" ? `json_each(${parameter})` : `jsonb_array_elements(${parameter}::text::jsonb)`;
  return `UNION ALL SELECT value->>'key',value->>'title',CAST(value->>'time' AS BIGINT),0,NULL,NULL FROM ${records}`;
}

const topTags = "GROUP BY t.tag ORDER BY COUNT(*) DESC,t.tag LIMIT 500";
const quantity = (row: Row) => ({ tag: String(row.tag), count: Number(row.n) });

export async function catalogRows(user: string | null, plan: Plan, snapshots: boolean, relationships: boolean, templates: TemplateEntry[]) {
  const { query, combined, searching, details, destination, sharing } = plan;
  const { scope, q, kind, pageSize } = query;
  const policy = listedSharingSql(clockSql(), true);
  const base = `FROM sites s ${sharingJoin} LEFT JOIN folder_assignments f ON f.user_id=$1 AND f.site_id=s.id${query.entries && scope === "public" ? " AND FALSE" : ""}
    WHERE ${live}${workspaceSql()} AND (${scopes[scope]})${discoveryStatusSql(owner, plan.status)}`;
  const [inventory] = scope === "owned" && searching
    ? await rbacQuery("SELECT COUNT(*) AS n " + base, [user], "directory.owned") : [];
  const restriction = sharing === "all" ? "" : " AND " + (sharing === "private" ? "NOT " : "") + policy.shared;
  const { choices } = plan;
  function filtered(tags: string[][]) {
    const params = bindings(user);
    const match = q ? ` LIKE LOWER(${params.bind("%" + q.replace(/[\\%_]/g, "\\$&") + "%")}) ESCAPE '\\'` : "";
    const title = match ? " AND LOWER(s.title)" + match : "";
    const byTitle = base + title, byTag = params.tags(tags);
    return { ...params, match, byTitle, byTag, sql: byTitle + (byTag ? " AND " + byTag : "") };
  }
  const tagCounts = combined || scope === "public" ? [] : await choices.counts(async sets => {
    const { args, sql } = filtered(sets);
    const result = await rbacQuery(`SELECT t.tag, COUNT(*) AS n FROM site_tags t
      WHERE t.site_id IN (SELECT s.id ${sql}${restriction}) ${topTags}`, args, "directory.tags");
    return result.map(quantity);
  });
  const { args, bind, sql, match, byTitle, byTag } = filtered(choices.filters);
  const aggregate = `SELECT s.kind, f.folder_id, COUNT(*) AS n
    ${details ? ", SUM(" + flag(policy.shared) + ") AS shared" : ""}
    ${plan.feed ? ", SUM(" + flag("s.owner_id=$1") + ") AS owned" : ""} ${sql} GROUP BY s.kind,f.folder_id`;
  const buckets = combined ? [] : await rbacQuery(aggregate, args, "directory.facets");
  const separate = combined ? undefined : totals(plan, buckets);
  const order = (searching ? lifecycleRankSql + "," : "") + (query.sort === "title" ? "LOWER(s.title)" : "s.updated_at DESC") + ",s.slug";
  const column = combined ? "s.folder_id" : "f.folder_id";
  let filters = kind && kind !== "all" ? " AND s.kind=" + bind(kind) : "";
  if (destination !== "all") filters += " AND " + column + (destination === "unfiled" ? " IS NULL" : "=" + bind(destination));
  if (query.entries && separate) {
    // Group only the viewer's filtered assignments. Public discovery never consults personal filing.
    const onlyCollections = query.entries === "collections";
    const { librarySearch, includeEmpty, group } = plan;
    const tagged = plan.tagged.map(folder => bind(folder.id)).join(",");
    // Matching a collection also brings its visible members. Keep all other artifact filters.
    let members = sql;
    if (tagged && byTag) {
      const history = !q && (scope === "feed" || scope === "collab") ? discoveryStatusSql(owner, plan.history) : "";
      members = `${byTitle} AND ((${byTag}) OR (f.folder_id IN (${tagged})${history}))`;
    }
    const source = librarySearch ? base : members + restriction + filters + (onlyCollections ? " AND f.folder_id IS NOT NULL" : "");
    const artifacts = onlyCollections ? "FALSE" : librarySearch ? "LOWER(s.title)" + match : "s.collection_id IS NULL";
    const direct = tagged ? ` OR d.id IN (${tagged})` : "";
    const condition = librarySearch ? ` AND (LOWER(d.name)${match}${direct})` : tagged ? ` AND (m.id IS NOT NULL${direct})` : "";
    const collections = librarySearch || includeEmpty
      ? "FROM folders d LEFT JOIN members m ON m.collection_id=d.id WHERE d.user_id=$1" + condition
      : "FROM members m JOIN folders d ON d.id=m.collection_id AND d.user_id=$1";
    const byKey = new Map(templates.map(entry => ["t:" + entry.template.id, entry]));
    const templateRows = templates.length ? templateEntriesSql(bind, byKey) : "";
    // Direct title matches include history. A collection keeps the same members as in the library.
    const folder = librarySearch
      ? `CASE WHEN f.folder_id IS NOT NULL${discoveryStatusSql(owner, plan.history)} THEN f.folder_id END`
      : group ? "f.folder_id" : "CAST(NULL AS TEXT)";
    const boundary = afterEntry(query);
    const title = query.sort === "title";
    // The cursor carries sort_title verbatim. Bound the key before ordering, even for large HTML titles.
    const ordering = title ? "sort_title,entry_key" : "entry_time DESC,entry_key";
    const limit = bind(pageSize);
    const start = boundary ? "0" : bind(query.page * pageSize);
    const offset = boundary ? "0" : `(SELECT CASE WHEN entry_total=0 THEN 0 WHEN entry_total<=${start}
      THEN ((entry_total-1)/${limit})*${limit} ELSE ${start} END FROM stats)`;
    const after = boundary ? `WHERE (${title ? "sort_title" : "-entry_time"},entry_key) >
      (${bind(title ? boundary.value : -Number(boundary.value))},${bind(boundary.key)})` : "";
    const statement = `WITH visible AS MATERIALIZED (
        SELECT s.id,s.slug,s.title,s.updated_at,f.folder_id,${folder} AS collection_id
        ${source}),
      members AS (SELECT *,ROW_NUMBER() OVER (PARTITION BY collection_id ORDER BY updated_at DESC,slug) AS picture
        FROM visible WHERE collection_id IS NOT NULL),
      entries AS (
        SELECT 'a:'||slug AS entry_key,title AS entry_title,updated_at AS entry_time,1 AS entry_count,id AS artifact_id,NULL AS collection_id
          FROM visible s WHERE ${artifacts}
        UNION ALL SELECT 'c:'||d.id,d.name,COALESCE(MAX(m.updated_at),d.created_at),COUNT(m.id),NULL,d.id
          ${collections} GROUP BY d.id,d.name,d.created_at
        ${templateRows}),
      named AS (SELECT *,LOWER(SUBSTR(entry_title,1,256)) AS sort_title FROM entries),
      ordered AS (SELECT *,ROW_NUMBER() OVER (ORDER BY ${ordering}) AS position FROM named),
      stats AS (SELECT COUNT(*) AS entry_total FROM entries),
      slice AS (SELECT * FROM ordered ${after} ORDER BY position LIMIT ${limit} OFFSET ${offset}),
      pictures AS (SELECT p.*,COALESCE(p.artifact_id,m.id) AS site_id,m.picture FROM slice p
        LEFT JOIN members m ON m.collection_id=p.collection_id AND m.picture<=3),
      selected AS (SELECT s.*,v.folder_id FROM sites s JOIN visible v ON v.id=s.id WHERE s.id IN (SELECT site_id FROM pictures)),
      ${hydrate(plan, policy, snapshots, relationships)}
      SELECT stats.*,p.*,s.* FROM stats LEFT JOIN pictures p ON TRUE LEFT JOIN cards s ON s.id=p.site_id
      ORDER BY p.position,p.picture`;
    const result = await rbacQuery(statement, args, "directory.page");
    const rows = [...new Map(result.filter(row => row.id != null).map(row => [row.id, row])).values()];
    const ownedTotal = scope === "owned" ? Number(inventory?.n ?? separate.matched) : undefined;
    return { ...separate, tagCounts, rows, ownedTotal, ...entryPage(query, result, byKey) };
  }
  const limit = bind(pageSize), start = bind((separate?.query.page ?? query.page) * pageSize);
  const cards = hydrate(plan, policy, snapshots, relationships);
  // On the home feed, reuse one set of visible ids for the counts and the page.
  const statement = combined ? `WITH visible AS MATERIALIZED (
      SELECT s.id,s.title,s.slug,s.updated_at,s.kind,f.folder_id,${flag(policy.shared)} AS shared,${flag("s.owner_id=$1")} AS mine ${sql}),
    popular AS (SELECT t.tag,COUNT(*) AS n FROM site_tags t JOIN visible x ON x.id=t.site_id ${topTags}),
    facets AS (SELECT kind AS facet_kind, folder_id AS facet_folder, SUM(shared) AS shared, SUM(mine) AS owned, COUNT(*) AS n, NULL AS tag
      FROM visible GROUP BY kind,folder_id UNION ALL SELECT NULL,NULL,NULL,NULL,n,tag FROM popular),
    eligible AS MATERIALIZED (SELECT * FROM visible s WHERE 1=1 ${filters}),
    page_ids AS (SELECT id,folder_id FROM eligible s ORDER BY ${order} LIMIT ${limit}
      OFFSET (SELECT CASE WHEN COUNT(*)=0 THEN 0 WHEN COUNT(*)<=${start} THEN ((COUNT(*)-1)/${limit})*${limit} ELSE ${start} END FROM eligible)),
    selected AS (SELECT s.*,p.folder_id FROM sites s JOIN page_ids p ON p.id=s.id), ${cards}
    SELECT s.*,f.* FROM (SELECT 1 AS side UNION ALL SELECT 2) x
    LEFT JOIN cards s ON x.side=1 LEFT JOIN facets f ON x.side=2`
    : `WITH selected AS (SELECT s.*,f.folder_id ${sql}${restriction}${filters} ORDER BY ${order} LIMIT ${limit} OFFSET ${start}),
       ${cards} SELECT * FROM cards s`;
  const rows: Row[] = [];
  for (const row of await rbacQuery(statement + " ORDER BY " + order, args, "directory.page")) {
    if (row.id != null) rows.push(row);
    else if (row.tag != null) tagCounts.push(quantity(row));
    else if (row.n != null) buckets.push({ ...row, kind: row.facet_kind, folder_id: row.facet_folder });
  }
  tagCounts.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const counts = separate ?? totals(plan, buckets);
  const ownedTotal = scope === "owned" ? Number(inventory?.n ?? counts.matched) : undefined;
  return { ...counts, tagCounts, rows, ownedTotal };
}
