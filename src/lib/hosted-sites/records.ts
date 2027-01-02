// The content of a site: each record with its working and its published revision, its slugs and its plans. It runs inside the transaction of its caller, who decides who may do what.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { conflict, missing } from "./errors";
import { setUses } from "./media";
import { recordPublication, type By } from "./publishing";

export interface RecordKey { siteId: string; collection: string; id: string }
export interface Item extends RecordKey {
  state: "draft" | "review" | "archived";
  workingId: string;
  publishedId: string | null;
  /** Empty for a site with one language. */
  locale: string;
  /** What visitors see, and the working one while nothing is published. */
  translationOf: string | null;
  /** When visitors first saw it, or the date that its author gave it. Lists are in this order. */
  firstPublishedAt: number | null;
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}
export type Data = Record<string, unknown>;
export interface Revision {
  id: string; collection: string; recordId: string; number: number; data: Data; slug: string | null;
  /** The site version whose fields it was checked against. */
  schemaVersion: string;
  /** What it translates. The record takes it over when the revision is published. */
  translationOf: string | null;
  userId: string | null; credentialId: string | null; createdAt: number; publishedAt: number | null; note: string | null;
}
const number = (value: unknown) => value == null ? null : Number(value);
export const toItem = (row: Row): Item => ({
  siteId: String(row.site_id), collection: String(row.collection), id: String(row.id), state: row.state as Item["state"], workingId: String(row.working_id), publishedId: row.published_id as string | null,
  locale: String(row.locale), translationOf: row.translation_of as string | null, firstPublishedAt: number(row.first_published_at), publishedAt: number(row.published_at), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
});
export const toRevision = (row: Row): Revision => ({
  id: String(row.id), collection: String(row.collection), recordId: String(row.record_id), number: Number(row.number), data: JSON.parse(String(row.data)) as Data, slug: row.slug as string | null, schemaVersion: String(row.schema_version), translationOf: row.translation_of as string | null,
  userId: row.user_id as string | null, credentialId: row.credential_id as string | null, createdAt: Number(row.created_at), publishedAt: number(row.published_at), note: row.note as string | null,
});
const ofRecord = "site_id=$1 AND collection=$2 AND record_id=$3", keys = ({ siteId, collection, id }: RecordKey) => [siteId, collection, id];

export async function findRecord(q: RbacQuery, key: RecordKey, lock = ""): Promise<Item | null> {
  const [row] = await q("SELECT * FROM hosted_sites_records WHERE site_id=$1 AND collection=$2 AND id=$3" + lock, keys(key));
  return row ? toItem(row) : null;
}
export async function recordOf(q: RbacQuery, key: RecordKey, lock = ""): Promise<Item> {
  const item = await findRecord(q, key, lock);
  if (!item) throw missing("Record");
  return item;
}
export async function revisionOf(q: RbacQuery, key: RecordKey, revision: string): Promise<Revision> {
  const [row] = await q(`SELECT * FROM hosted_sites_revisions WHERE id=$4 AND ${ofRecord}`, [...keys(key), revision]);
  if (!row) throw missing("Revision");
  return toRevision(row);
}
export async function revisionsOf(q: RbacQuery, key: RecordKey, limit: number, before = Number.MAX_SAFE_INTEGER): Promise<Revision[]> {
  return (await q(`SELECT * FROM hosted_sites_revisions WHERE ${ofRecord} AND number<$4 ORDER BY number DESC LIMIT ${Number(limit)}`, [...keys(key), before])).map(toRevision);
}
export async function revisionsById(q: RbacQuery, siteId: string, ids: string[]): Promise<Map<string, Revision>> {
  const found = new Map<string, Revision>();
  for (let start = 0; start < ids.length; start += 200) {
    const part = ids.slice(start, start + 200);
    for (const row of await q(`SELECT * FROM hosted_sites_revisions WHERE site_id=$1 AND id IN (${part.map((_, index) => `$${index + 2}`).join(",")})`, [siteId, ...part])) found.set(String(row.id), toRevision(row));
  }
  return found;
}

/** Keeps a slug for one record. The key of the table decides, so of two writers at once only one gets it. */
async function claimSlug(q: RbacQuery, { siteId, collection, id }: RecordKey, locale: string, slug: string | null) {
  if (!slug) return;
  await q("INSERT INTO hosted_sites_slugs(site_id,collection,locale,slug,record_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [siteId, collection, locale, slug, id]);
  const [row] = await q("SELECT record_id FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND locale=$3 AND slug=$4", [siteId, collection, locale, slug]);
  if (row?.record_id !== id) throw conflict("slug_taken", `The slug "${slug}" belongs to another record.`, { slug, record: row?.record_id });
}
/** A slug of a draft that nobody has seen is free again once the draft has another one. */
async function dropUnseenSlugs(q: RbacQuery, { siteId, collection, id }: RecordKey, keep: (string | null)[]) {
  for (const { slug } of await q("SELECT slug FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND record_id=$3", [siteId, collection, id])) {
    if (keep.includes(String(slug))) continue;
    await q(`DELETE FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND record_id=$3 AND slug=$4
      AND NOT EXISTS (SELECT 1 FROM hosted_sites_revisions r WHERE r.site_id=$1 AND r.collection=$2 AND r.record_id=$3 AND r.slug=$4 AND r.published_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM hosted_sites_schedules p JOIN hosted_sites_revisions r ON r.id=p.revision_id WHERE p.site_id=$1 AND p.collection=$2 AND p.record_id=$3 AND p.state='waiting' AND r.slug=$4)`, [siteId, collection, id, String(slug)]);
  }
}

export interface Draft { data: Data; slug: string | null; locale: string; /** Left out, it stays as it is. */ translationOf?: string | null; schemaVersion: string; note?: string | null }
/** Adds a working revision, and the record with its first one. What visitors see does not change. */
export async function saveDraft(q: RbacQuery, key: RecordKey, item: Item | null, draft: Draft, by: By, now: number, history: number): Promise<Revision> {
  const id = createId("rev"), { siteId, collection, id: recordId } = key;
  const translationOf = draft.translationOf !== undefined ? draft.translationOf : item ? (await revisionOf(q, key, item.workingId)).translationOf : null;
  if (item && item.locale !== draft.locale) throw conflict("locale_fixed", "A record keeps its language. Create a translation instead.");
  if (!item) {
    const made = await q(`INSERT INTO hosted_sites_records(site_id,collection,id,state,working_id,locale,translation_of,created_at,updated_at) VALUES($1,$2,$3,'draft',$4,$5,$6,$7,$7) ON CONFLICT DO NOTHING RETURNING id`,
      [siteId, collection, recordId, id, draft.locale, translationOf, now]);
    if (!made.length) throw conflict("record_exists", `There is a record ${recordId} already.`);
  }
  await claimSlug(q, key, draft.locale, draft.slug);
  const [last] = await q(`SELECT MAX(number) AS number FROM hosted_sites_revisions WHERE ${ofRecord}`, keys(key));
  const [row] = await q(`INSERT INTO hosted_sites_revisions(id,site_id,collection,record_id,number,data,slug,schema_version,user_id,credential_id,created_at,note,translation_of) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [id, siteId, collection, recordId, Number(last?.number ?? 0) + 1, JSON.stringify(draft.data), draft.slug, draft.schemaVersion, by.userId, by.credentialId, now, draft.note ?? null, translationOf]);
  // A record that waits for a review starts again with its new text.
  if (item) await q("UPDATE hosted_sites_records SET working_id=$4,state='draft',translation_of=CASE WHEN published_id IS NULL THEN $5 ELSE translation_of END,updated_at=$6 WHERE site_id=$1 AND collection=$2 AND id=$3", [...keys(key), id, translationOf, now]);
  const published = item?.publishedId ? await revisionOf(q, key, item.publishedId) : null;
  await dropUnseenSlugs(q, key, [draft.slug, published?.slug ?? null]);
  await prune(q, key, history);
  return toRevision(row);
}
/** Published revisions stay for good. Of the others the latest ones stay, and those that something still points to. */
async function prune(q: RbacQuery, key: RecordKey, most: number) {
  await q(`DELETE FROM hosted_sites_revisions WHERE ${ofRecord} AND published_at IS NULL AND number<=(SELECT MAX(number) FROM hosted_sites_revisions WHERE ${ofRecord})-CAST($4 AS INTEGER)
    AND id NOT IN (SELECT revision_id FROM hosted_sites_schedules WHERE site_id=$1 AND state='waiting')
    AND id NOT IN (SELECT revision_id FROM hosted_sites_notes WHERE site_id=$1 AND collection=$2 AND record_id=$3)
    AND NOT EXISTS (SELECT 1 FROM hosted_sites_reviews w WHERE w.site_id=$1 AND w.subject='revision:' || hosted_sites_revisions.id AND w.state IN ('waiting','approved'))`, [...keys(key), most]);
}

/** Shows visitors exactly this revision. The caller has checked it against the live version. */
export async function publishRevision(q: RbacQuery, item: Item, revision: Revision, { redirect = false, date }: { redirect?: boolean; date: number | null }, by: By, now: number) {
  const before = item.publishedId ? await revisionOf(q, item, item.publishedId) : null;
  await claimSlug(q, item, item.locale, revision.slug);
  const group = revision.translationOf, [same] = group ? await q("SELECT id FROM hosted_sites_records WHERE site_id=$1 AND collection=$2 AND locale=$3 AND id<>$4 AND (id=$5 OR translation_of=$5)", [item.siteId, item.collection, item.locale, item.id, group]) : [];
  if (same) throw conflict("translation_exists", `The record ${String(same.id)} is the translation into this language already.`, { record: same.id });
  await q("UPDATE hosted_sites_slugs SET redirect=0 WHERE site_id=$1 AND collection=$2 AND locale=$3 AND slug=$4", [item.siteId, item.collection, item.locale, revision.slug ?? ""]);
  if (before?.slug && before.slug !== revision.slug) await q("UPDATE hosted_sites_slugs SET redirect=$5 WHERE site_id=$1 AND collection=$2 AND locale=$3 AND slug=$4", [item.siteId, item.collection, item.locale, before.slug, Number(redirect)]);
  await q("UPDATE hosted_sites_revisions SET published_at=COALESCE(published_at,$2) WHERE id=$1", [revision.id, now]);
  await q(`UPDATE hosted_sites_records SET published_id=$4,translation_of=$7,published_at=$5,first_published_at=COALESCE(CAST($6 AS BIGINT),first_published_at,$5),state=CASE WHEN working_id=$4 OR state='archived' THEN 'draft' ELSE state END WHERE site_id=$1 AND collection=$2 AND id=$3`,
    [...keys(item), revision.id, now, date, group]);
  await recordPublication(q, item.siteId, "record", { recordId: `${item.collection}/${item.id}`, before: item.publishedId, after: revision.id }, by, now);
}
export async function unpublishRecord(q: RbacQuery, item: Item, by: By, now: number, archived = false) {
  await q("UPDATE hosted_sites_schedules SET state='cancelled',reason='unpublished',decided_at=$4 WHERE site_id=$1 AND collection=$2 AND record_id=$3 AND state='waiting'", [...keys(item), now]);
  await q(`UPDATE hosted_sites_records SET published_id=NULL,published_at=NULL${archived ? ",state='archived'" : ""} WHERE site_id=$1 AND collection=$2 AND id=$3`, keys(item));
  await setUses(q, item.siteId, `record:${item.collection}/${item.id}`, []);
  if (item.publishedId) await recordPublication(q, item.siteId, "record", { recordId: `${item.collection}/${item.id}`, before: item.publishedId, after: null }, by, now);
}
export async function setRecordState(q: RbacQuery, item: Item, state: Item["state"]) {
  await q("UPDATE hosted_sites_records SET state=$4 WHERE site_id=$1 AND collection=$2 AND id=$3", [...keys(item), state]);
}
export async function deleteRecord(q: RbacQuery, item: Item) {
  for (const [table, column] of [["slugs", "record_id"], ["notes", "record_id"], ["schedules", "record_id"], ["revisions", "record_id"], ["records", "id"]]) await q(`DELETE FROM hosted_sites_${table} WHERE site_id=$1 AND collection=$2 AND ${column}=$3`, keys(item));
}

/** Frees an address that no revision uses any more, so that another record can have it. */
export async function releaseSlug(q: RbacQuery, siteId: string, collection: string, locale: string, slug: string) {
  const [row] = await q("SELECT record_id FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND locale=$3 AND slug=$4", [siteId, collection, locale, slug]);
  if (!row) throw missing("Slug");
  const used = await q(`SELECT r.id FROM hosted_sites_records r JOIN hosted_sites_revisions v ON v.id IN (r.working_id,r.published_id) WHERE r.site_id=$1 AND r.collection=$2 AND r.id=$3 AND v.slug=$4`, [siteId, collection, String(row.record_id), slug]);
  if (used.length) throw conflict("slug_in_use", `The record still uses the slug "${slug}".`);
  await q("DELETE FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND locale=$3 AND slug=$4", [siteId, collection, locale, slug]);
}
export const slugsOf = async (q: RbacQuery, key: RecordKey) => (await q("SELECT slug,redirect FROM hosted_sites_slugs WHERE site_id=$1 AND collection=$2 AND record_id=$3 ORDER BY slug", keys(key))).map(row => ({ slug: String(row.slug), redirect: Number(row.redirect) === 1 }));

export async function listRecords(q: RbacQuery, siteId: string, { collection = null, state = null, locale = null, search = null, limit, cursor }: { collection?: string | null; state?: string | null; locale?: string | null; search?: string | null; limit: number; cursor?: string }) {
  const [at, name, id] = cursor?.split(":") ?? [];
  const rows = await q(`SELECT r.* FROM hosted_sites_records r JOIN hosted_sites_revisions v ON v.id=r.working_id WHERE r.site_id=$1 AND (CAST($2 AS TEXT) IS NULL OR r.collection=$2)
      AND (CAST($3 AS TEXT) IS NULL OR (CASE WHEN $3='published' THEN r.published_id IS NOT NULL WHEN $3='changed' THEN r.published_id IS NOT NULL AND r.published_id<>r.working_id ELSE r.state=$3 END))
      AND (CAST($4 AS TEXT) IS NULL OR r.locale=$4) AND (CAST($5 AS TEXT) IS NULL OR LOWER(v.data) LIKE $5 ESCAPE '!')
      AND ($6=0 OR r.updated_at<$6 OR (r.updated_at=$6 AND (r.collection>$7 OR (r.collection=$7 AND r.id>$8))))
    ORDER BY r.updated_at DESC,r.collection,r.id LIMIT ${Number(limit) + 1}`,
    [siteId, collection, state, locale, search && `%${search.toLowerCase().replace(/[!%_]/g, "!$&")}%`, Number(at) || 0, name ?? "", id ?? ""]);
  const last = rows.length > limit ? toItem(rows[limit - 1]) : null;
  return { items: rows.slice(0, limit).map(toItem), nextCursor: last ? `${last.updatedAt}:${last.collection}:${last.id}` : null };
}
export const countRecords = async (q: RbacQuery, siteId: string) => Number((await q("SELECT COUNT(*) AS count FROM hosted_sites_records WHERE site_id=$1", [siteId]))[0].count);
/** Every published record with its text, for the checks of a new version. */
export async function published(q: RbacQuery, siteId: string): Promise<{ item: Item; revision: Revision }[]> {
  const items = (await q("SELECT * FROM hosted_sites_records WHERE site_id=$1 AND published_id IS NOT NULL ORDER BY collection,id", [siteId])).map(toItem), revisions = await revisionsById(q, siteId, items.map(item => item.publishedId!));
  return items.map(item => ({ item, revision: revisions.get(item.publishedId!)! }));
}

export interface Plan { id: string; collection: string; record: string; revision: string; publishAt: number; state: string; reason: string | null; userId: string; credentialId: string }
export const toPlan = (row: Row): Plan => ({ id: String(row.id), collection: String(row.collection), record: String(row.record_id), revision: String(row.revision_id), publishAt: Number(row.publish_at), state: String(row.state), reason: row.reason as string | null, userId: String(row.user_id), credentialId: String(row.credential_id) });
/** One plan for a record. A new one takes the place of the earlier. */
export async function planRevision(q: RbacQuery, item: Item, revision: string, publishAt: number, by: By & { userId: string; credentialId: string }, now: number): Promise<Plan> {
  await cancelPlans(q, item, "replaced", now);
  const [row] = await q(`INSERT INTO hosted_sites_schedules(id,site_id,collection,record_id,revision_id,publish_at,user_id,credential_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'waiting') RETURNING *`,
    [createId("pln"), ...keys(item), revision, publishAt, by.userId, by.credentialId]);
  return toPlan(row);
}
export const cancelPlans = (q: RbacQuery, key: RecordKey, reason: string, now: number) =>
  q("UPDATE hosted_sites_schedules SET state='cancelled',reason=$4,decided_at=$5 WHERE site_id=$1 AND collection=$2 AND record_id=$3 AND state='waiting' RETURNING id", [...keys(key), reason, now]);
export const plansOf = async (q: RbacQuery, siteId: string, state: string | null) =>
  (await q("SELECT * FROM hosted_sites_schedules WHERE site_id=$1 AND (CAST($2 AS TEXT) IS NULL OR state=$2) ORDER BY publish_at DESC LIMIT 500", [siteId, state])).map(toPlan);

/** What visitors saw after a change: the official version, and the published revision of each record. */
export async function stateAt(q: RbacQuery, siteId: string, generation: number): Promise<{ version: string | null; records: Map<string, string | null> }> {
  const [version] = await q("SELECT after_id FROM hosted_sites_publications WHERE site_id=$1 AND kind='version' AND generation<=$2 ORDER BY generation DESC LIMIT 1", [siteId, generation]);
  const rows = await q(`SELECT p.record_id,p.after_id FROM hosted_sites_publications p WHERE p.site_id=$1 AND p.kind='record' AND p.generation=(SELECT MAX(o.generation) FROM hosted_sites_publications o
    WHERE o.site_id=$1 AND o.kind='record' AND o.record_id=p.record_id AND o.generation<=$2)`, [siteId, generation]);
  return { version: version ? version.after_id as string | null : null, records: new Map(rows.map(row => [String(row.record_id), row.after_id as string | null])) };
}
