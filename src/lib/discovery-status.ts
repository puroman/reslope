export const lifecycleRankSql = "CASE WHEN s.lifecycle_state <> 'active' THEN 2 WHEN s.official_version_id IS NOT NULL THEN 0 ELSE 1 END";

export function discoveryStatusSql(owner: string, options: { includeDrafts?: boolean; activeOnly?: boolean; keepOwnedHistory?: boolean }) {
  const drafts = options.includeDrafts ? "" : ` AND (s.draft=FALSE OR (${owner}))`;
  const lifecycle = options.activeOnly ? ` AND (s.lifecycle_state='active'${options.keepOwnedHistory ? ` OR (${owner})` : ""})` : "";
  return drafts + lifecycle;
}

export function allSearchTagsSql(count: number, first: number) {
  return Array.from({ length: count }, (_, i) =>
    ` AND EXISTS (SELECT 1 FROM site_tags tf WHERE tf.site_id=s.id AND tf.tag=$${first + i})`,
  ).join("");
}
