// What visitors may read of the records: published revisions and public fields. Nothing in this file selects a working revision.
import type { PublicRecord, RecordAnswer, RecordQuery } from "@reslope/contracts/hosted-sites";
import type { RbacQuery } from "@/lib/rbac-store";
import { toItem, toRevision } from "./records";

export interface Visible {
  /** The two databases read JSON in different words. */
  postgres: boolean;
  /** The languages as they are stored: the one of the page, and the one that stands in for a missing translation. */
  locale: string; fallback: string | null;
  fields: readonly string[];
  /** Declared fields win over the values that every record has. */
  declared: readonly string[];
  spoken(stored: string): string;
}
const iso = (at: number) => new Date(at).toISOString();
const times: Record<string, string> = { publishedAt: "r.first_published_at", updatedAt: "r.published_at", createdAt: "r.created_at", id: "r.id" };

export async function publicRecords(q: RbacQuery, siteId: string, { collection, slug, filter, orderBy, limit, offset, fields: wanted }: RecordQuery, { postgres, locale, fallback, fields, declared, spoken }: Visible): Promise<RecordAnswer> {
  const values: (string | number | null)[] = [siteId, collection, locale, fallback];
  const bind = (value: string | number) => `$${values.push(value)}`;
  // As text first: the driver would write a value for a JSON parameter as JSON once more.
  const field = (name: string) => postgres ? `(v.data::jsonb -> CAST(${bind(name)} AS TEXT))` : `json_extract(v.data,${bind("$." + name)})`;
  const where = [`r.site_id=$1 AND r.collection=$2 AND r.published_id IS NOT NULL`,
    `(r.locale=$3 OR (r.locale=CAST($4 AS TEXT) AND NOT EXISTS (SELECT 1 FROM hosted_sites_records t WHERE t.site_id=$1 AND t.collection=$2 AND t.published_id IS NOT NULL AND t.locale=$3 AND COALESCE(t.translation_of,t.id)=COALESCE(r.translation_of,r.id))))`];
  if (slug !== undefined) where.push(`v.slug=${bind(slug)}`);
  if (filter && !fields.includes(filter.field)) return { items: [], total: 0 };
  if (filter) {
    const value = JSON.stringify(filter.value);
    if (filter.op === "eq") where.push(postgres ? `${field(filter.field)}=CAST(CAST(${bind(value)} AS TEXT) AS JSONB)` : `${field(filter.field)}=json_extract(${bind(value)},'$')`);
    else where.push(postgres ? `(jsonb_typeof(${field(filter.field)})='array' AND ${field(filter.field)} @> CAST(CAST(${bind(value)} AS TEXT) AS JSONB))`
      : `EXISTS (SELECT 1 FROM json_each(v.data,${bind("$." + filter.field)}) e WHERE e.value=json_extract(${bind(value)},'$'))`);
  }
  const from = `FROM hosted_sites_records r JOIN hosted_sites_revisions v ON v.id=r.published_id WHERE ${where.join(" AND ")}`;
  const total = Number((await q(`SELECT COUNT(*) AS count ${from}`, values))[0].count);
  const [name, direction] = orderBy ?? ["publishedAt", "desc"];
  // The date of publication is a column even when the record declares it, because then the column holds the declared one.
  const order = name === "publishedAt" || (!declared.includes(name) && Object.hasOwn(times, name)) ? times[name] : fields.includes(name) ? field(name) : times.publishedAt;
  const rows = await q(`SELECT r.*,v.id AS revision_id ${from} ORDER BY ${slug === undefined ? "" : "CASE WHEN r.locale=$3 THEN 0 ELSE 1 END,"}${order} ${direction === "asc" ? "ASC" : "DESC"},r.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, values);
  if (!rows.length) return slug === undefined || total ? { items: [], total } : { items: [], total, ...await moved(q, siteId, collection, locale, slug) };
  const items = rows.map(toItem), list = (ids: string[], from: number) => ids.map((_, index) => `$${index + from}`).join(",");
  const ids = items.map(item => item.publishedId!), groups = [...new Set(items.map(item => item.translationOf ?? item.id))];
  const revisions = new Map((await q(`SELECT * FROM hosted_sites_revisions WHERE site_id=$1 AND id IN (${list(ids, 2)})`, [siteId, ...ids])).map(row => [String(row.id), toRevision(row)]));
  const related = await q(`SELECT r.locale,v.slug,COALESCE(r.translation_of,r.id) AS related FROM hosted_sites_records r JOIN hosted_sites_revisions v ON v.id=r.published_id
    WHERE r.site_id=$1 AND r.collection=$2 AND COALESCE(r.translation_of,r.id) IN (${list(groups, 3)}) ORDER BY r.locale`, [siteId, collection, ...groups]);
  return { total, items: items.map((item): PublicRecord => {
    const { data, slug } = revisions.get(item.publishedId!)!;
    return {
      id: item.id, collection, slug, locale: spoken(item.locale), createdAt: iso(item.createdAt), updatedAt: iso(item.publishedAt!), publishedAt: iso(item.firstPublishedAt!),
      data: Object.fromEntries(fields.filter(name => Object.hasOwn(data, name) && (!wanted || wanted.includes(name))).map(name => [name, data[name]])),
      translations: related.filter(row => row.related === (item.translationOf ?? item.id)).map(row => ({ locale: spoken(String(row.locale)), slug: row.slug as string | null })),
    };
  }) };
}
/** An earlier slug that its publisher chose to redirect, while the record is published. */
async function moved(q: RbacQuery, siteId: string, collection: string, locale: string, slug: string) {
  const [row] = await q(`SELECT v.slug FROM hosted_sites_slugs s JOIN hosted_sites_records r ON r.site_id=s.site_id AND r.collection=s.collection AND r.id=s.record_id JOIN hosted_sites_revisions v ON v.id=r.published_id
    WHERE s.site_id=$1 AND s.collection=$2 AND s.locale=$3 AND s.slug=$4 AND s.redirect=1`, [siteId, collection, locale, slug]);
  return row?.slug && row.slug !== slug ? { moved: String(row.slug) } : {};
}
