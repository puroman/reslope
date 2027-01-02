// Artifact data for the collections that became records. The same data tools read and write them, and each write is a draft.
import { DatabaseSync } from "node:sqlite";
import { config } from "@/lib/config";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { DocumentEngine, DocumentEngineError, type DataDocument, type DocumentAcquire, type DocumentWrite } from "@/lib/data/engine";
import type { DataWriteResult } from "@/lib/data/store";
import { SiteError } from "@/lib/hosted-sites/errors";
import { recordAuthor } from "@/lib/hosted-sites/reviews";
import { deleteRecord, findRecord, saveDraft, toRevision, type Item } from "@/lib/hosted-sites/records";
import { toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { adopt, assertRoom, checkData, ID, keepDrafts, liveVersion } from "@/lib/site-records";
import { versionRules } from "@/lib/site-rules";
import type { Session, Site } from "@/lib/types";
import { lockSuffix } from "./artifact";

const top = (path: string) => path.split("/", 1)[0];
const isTop = (path: string) => path.split("/").length <= 2;
const moved = async (q: RbacQuery, siteId: string) => new Set((await q("SELECT collection FROM hosted_sites_data_moves WHERE site_id=$1", [siteId])).map(row => String(row.collection)));

/** The collections that are records already. Empty for ordinary artifacts. */
export const recordCollections = async (siteId: string): Promise<ReadonlySet<string>> => config.hostedSites ? moved(rbacQuery, siteId) : new Set();
/** Whether a write belongs to records. The first one to a declared collection moves it. */
export async function writesRecords(site: Site, paths: readonly string[]): Promise<boolean> {
  if (!config.hostedSites) return false;
  const names = new Set(await moved(rbacQuery, site.id)), { collections } = await versionRules(site.id, site.currentVersionId).catch(() => ({ collections: {} }));
  for (const name of Object.keys(collections)) names.add(name);
  return paths.some(path => isTop(path) && names.has(top(path)));
}

/** Editors see the drafts. Everybody else gets the public fields of what is published, and nothing of a private collection. */
async function documentsOf(site: Site, collection: string, editor: boolean) {
  const rows = await rbacQuery(`SELECT r.*,v.id AS revision,v.data,v.number,v.user_id FROM hosted_sites_records r JOIN hosted_sites_revisions v ON v.id=${editor ? "r.working_id" : "r.published_id"} WHERE r.site_id=$1 AND r.collection=$2 ORDER BY r.id`, [site.id, collection]);
  const declared = editor ? null : (await versionRules(site.id, liveVersion(site))).collections[collection];
  if (!editor && !declared?.public) return [];
  return rows.map(row => {
    const data = JSON.parse(String(row.data)) as Record<string, unknown>;
    return { id: String(row.id), body: JSON.stringify(declared ? Object.fromEntries(declared.publicFields.filter(name => Object.hasOwn(data, name)).map(name => [name, data[name]])) : data),
      version: Number(row.number), createdAt: Number(row.created_at), updatedAt: Number(editor ? row.updated_at : row.published_at), by: editor ? row.user_id as string | null : null };
  });
}
/** The same engine as for ordinary data, filled with the records, so that queries, pages and version checks mean the same. */
function engineOf(collection: string, documents: Awaited<ReturnType<typeof documentsOf>>) {
  const db = new DatabaseSync(":memory:"), engine = new DocumentEngine(db, { maxBytes: 1024 ** 3, maxDocuments: 1_000_000 });
  const insert = db.prepare("INSERT INTO docs(collection,id,body,version,created_at,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)");
  db.exec("BEGIN");
  for (const { id, body, version, createdAt, updatedAt, by } of documents) insert.run(collection, id, body, version, createdAt, updatedAt, by);
  db.exec("COMMIT");
  return engine;
}
export async function withRecords<T>(site: Site, collection: string, editor: boolean, read: (engine: DocumentEngine) => T): Promise<T> {
  const engine = engineOf(collection, await documentsOf(site, collection, editor));
  try { return read(engine); } finally { engine.close(); }
}
/** All of them, for the description and the export of the data. */
export async function recordDocuments(site: Site, names: Iterable<string>, editor: boolean, canRead: (path: string) => boolean): Promise<DataDocument[]> {
  const result: DataDocument[] = [];
  for (const name of names) result.push(...await withRecords(site, name, editor, engine => [...engine.documents(canRead, name)]));
  return result;
}

export async function writeRecords(siteId: string, input: { writes?: readonly DocumentWrite[]; acquire?: DocumentAcquire; requireVersion?: boolean }, session: Pick<Session, "id" | "userId">, authorize: (q: RbacQuery) => Promise<void>): Promise<DataWriteResult> {
  const { writes } = input, refuse = (message: string) => { throw new DocumentEngineError("invalid_argument", message); };
  if (!writes) return refuse("Records have no leases. Send the version that you read with each write instead.");
  const names = new Set(writes.map(({ path }) => top(path)));
  if (names.size !== 1 || !writes.every(({ path }) => isTop(path))) return refuse("Write to one content collection at a time, and apart from other data.");
  const [collection] = names, by = { userId: session.userId, credentialId: session.id }, now = Date.now();
  try {
    return await rbacTransaction(async q => {
      const [row] = await q("SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL" + lockSuffix(true), [siteId]);
      if (!row) return refuse("The artifact is gone.");
      const site = toSite(row), version = site.currentVersionId, rules = await versionRules(siteId, version);
      await adopt(q, site, version, rules, [collection], by, now);
      const items = new Map<string, Item | null>(), before = [];
      for (const { path } of writes) {
        const id = path.slice(collection.length + 1);
        if (!ID.test(id)) return refuse("The ID of a record may have up to 200 letters, digits and _ . ~ : @ + -.");
        const item = await findRecord(q, { siteId, collection, id }, lockSuffix(true));
        items.set(id, item);
        if (!item) continue;
        const [working] = await q("SELECT * FROM hosted_sites_revisions WHERE id=$1", [item.workingId]), { data, number, userId } = toRevision(working);
        before.push({ id, body: JSON.stringify(data), version: number, createdAt: item.createdAt, updatedAt: item.updatedAt, by: userId });
      }
      const engine = engineOf(collection, before), result: DataWriteResult["writes"] = [];
      try {
        engine.batch(writes, { updatedBy: session.userId, requireVersion: input.requireVersion });
        await assertRoom(q, siteId, [...items.values()].filter(item => !item).length);
        for (const [id, item] of items) {
          const path = `${collection}/${id}`, document = engine.get(path), key = { siteId, collection, id };
          if (!document) {
            if (item?.publishedId) throw new DocumentEngineError("conflict", `${path} is published. Unpublish it before you delete it.`);
            if (item && item.firstPublishedAt !== null) throw new DocumentEngineError("conflict", `${path} was published before. Delete it with the operation for records, which also removes its history.`);
            if (item) await deleteRecord(q, item);
            result.push({ path, version: before.find(one => one.id === id)?.version ?? 0 });
            continue;
          }
          const { data, slug } = await checkData(rules, collection, document.data);
          const revision = await saveDraft(q, key, item, { data, slug, locale: item?.locale ?? "", translationOf: item?.translationOf ?? null, schemaVersion: version }, by, now, keepDrafts());
          await recordAuthor(q, siteId, "revision:" + revision.id, session.id);
          result.push({ path, version: revision.number });
        }
      } finally { engine.close(); }
      await authorize(q);
      return { generation: now, writes: result };
    });
  } catch (error) {
    if (!(error instanceof SiteError)) throw error;
    throw new DocumentEngineError(error.statusCode === 409 ? "conflict" : "invalid_argument", error.message);
  }
}
