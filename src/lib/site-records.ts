// The rules for the content of a site: what fits its fields, what may be published, and what a new version has to keep working.
import { config, dataLimits, limits } from "@/lib/config";
import { getDataStore } from "@/lib/data/store";
import { conflict, invalid, missing, SiteError } from "@/lib/hosted-sites/errors";
import { notify, writeAudit } from "@/lib/hosted-sites/ledger";
import { mediaByIds, setUses, showVersion } from "@/lib/hosted-sites/media";
import { listPlugins, setPluginUses } from "@/lib/hosted-sites/plugins";
import { liveHosts, type By } from "@/lib/hosted-sites/publishing";
import { countRecords, published, publishRevision, recordOf, revisionOf, saveDraft, toPlan, type Data, type Item, type Revision } from "@/lib/hosted-sites/records";
import { assertApproved } from "@/lib/hosted-sites/reviews";
import { toSite } from "@/lib/metadata-model";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import type { RbacQuery } from "@/lib/rbac-store";
import { assetsOf, checkRecord, isMedia, servesFile, storedLocale, versionRules, type SiteRules } from "@/lib/site-rules";
import { mediaInVersion } from "@/lib/site-media";
import { checkCustom } from "@/lib/site-plugins";
import type { Site } from "@/lib/types";
import { validateDocumentBody } from "@reslope/contracts/artifact-data";
import { assertPublisher } from "./site-rights";

export const ID = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
type Issue = { field: string; message: string };
/** The version whose rules count for visitors. Before the first publication that is the latest one. */
export const liveVersion = (site: Site) => site.officialVersionId ?? site.currentVersionId;

const lockRow = () => config.dbDriver === "postgres" ? " FOR UPDATE" : "";
export function collectionOf(rules: SiteRules, name: string) {
  const collection = Object.hasOwn(rules.collections, name) ? rules.collections[name] : undefined;
  if (!collection) throw invalid("unknown_collection", `The rules of this version have no collection "${name}". Declare it in reslope.site.json first.`, { collections: Object.keys(rules.collections) });
  return collection;
}
const slugOf = (rules: SiteRules, name: string, data: Data) => {
  const field = Object.entries(collectionOf(rules, name).fields).find(([, { type }]) => type === "slug")?.[0];
  return field ? data[field] as string | undefined ?? null : null;
};
/** The same as checkRecord for several records at once, with the kinds of fields that plugins add. */
async function checkAll(records: { collection: Parameters<typeof checkRecord>[0]; data: Data }[]): Promise<{ data: Data; issues: Issue[] }[]> {
  const checked = records.map(({ collection, data }) => checkRecord(collection, data)), custom = checked.flatMap(({ issues, custom }) => custom.map(one => ({ ...one, issues })));
  if (custom.length) for (const [index, wrong] of (await checkCustom(custom)).entries()) if (wrong) custom[index].issues.push({ field: custom[index].field, message: wrong });
  return checked;
}
/** The record as it is saved. Every way to write one comes through here. */
export async function checkData(rules: SiteRules, name: string, input: Data): Promise<{ data: Data; slug: string | null }> {
  const [{ data, issues }] = await checkAll([{ collection: collectionOf(rules, name), data: input }]);
  if (issues.length) throw invalid("invalid_record", issues.slice(0, 5).map(({ field, message }) => `${field} ${message}`).join(" "), { issues });
  try { validateDocumentBody(data); } catch (error) { throw invalid("invalid_record", (error as Error).message); }
  return { data, slug: slugOf(rules, name, data) };
}
export function localeFor(rules: SiteRules, locale: string | undefined): string {
  const stored = storedLocale(rules, locale);
  if (stored === null) throw invalid("unknown_locale", `"${locale}" is not a language of this site.`);
  return stored;
}

/** Why visitors cannot get these records from a version: a field that changed, a language that is gone, a picture that is missing. */
async function problems(q: RbacQuery, siteId: string, rules: SiteRules, records: { item: Pick<Item, "collection" | "id" | "locale">; data: Data }[]) {
  const wanted = new Set<string>(), result: { collection: string; id: string; issues: Issue[] }[] = [];
  const known = (name: string) => Object.hasOwn(rules.collections, name) ? rules.collections[name] : undefined;
  const fields = await checkAll(records.flatMap(({ item, data }) => { const collection = known(item.collection); return collection ? [{ collection, data }] : []; }));
  const checked = records.map(({ item, data }) => {
    const collection = known(item.collection);
    if (!collection) return { item, issues: [{ field: "", message: "The version does not declare the collection any more." }], assets: [] as string[] };
    const { issues } = fields.shift()!, assets = issues.length ? [] : assetsOf(collection, data);
    if (item.locale && storedLocale(rules, item.locale) === null) issues.push({ field: "locale", message: `${item.locale} is not a language of the version.` });
    for (const id of assets.filter(isMedia)) wanted.add(id);
    return { item, issues, assets };
  });
  const media = await mediaByIds(q, siteId, [...wanted]);
  for (const { item, issues, assets } of checked) {
    for (const asset of assets) if (isMedia(asset) ? !media.has(asset) : !servesFile(rules, asset)) issues.push({ field: "", message: isMedia(asset) ? `The media object ${asset} does not exist.` : `The version has no file for ${asset}.` });
    if (issues.length) result.push({ collection: item.collection, id: item.id, issues });
  }
  return result;
}
/** Everything that is published has to work with a version before visitors get it. */
export async function assertRecordsFit(q: RbacQuery, siteId: string, versionId: string, rules: SiteRules) {
  const records = (await published(q, siteId)).map(({ item, revision }) => ({ item, data: revision.data })), wrong = await problems(q, siteId, rules, records);
  if (wrong.length) throw conflict("records_do_not_fit", `${wrong.length} published ${wrong.length === 1 ? "record does" : "records do"} not fit this version: ${wrong.slice(0, 5).map(({ collection, id, issues }) => `${collection}/${id} (${issues[0].field} ${issues[0].message})`.replace("( ", "(")).join(", ")}. Change or unpublish them first.`, { version: versionId, records: wrong.slice(0, 200) });
  return records;
}
/** The media objects that visitors can reach through a record. */
const shownBy = (rules: SiteRules, collection: string, data: Data) => rules.collections[collection]?.public ? assetsOf(rules.collections[collection], data, true).filter(isMedia) : [];
export async function assertFits(q: RbacQuery, siteId: string, rules: SiteRules, item: Item, revision: Revision) {
  const [wrong] = await problems(q, siteId, rules, [{ item, data: revision.data }]);
  if (wrong) throw invalid("invalid_record", wrong.issues.map(({ field, message }) => `${field} ${message}`.trim()).join(" "), { collection: item.collection, id: item.id, issues: wrong.issues });
}

/** What has to hold before visitors see a version: valid rules, a main address that belongs to this site, and records that fit. */
export async function assertServable(q: RbacQuery, siteId: string, versionId: string): Promise<SiteRules> {
  const rules = await versionRules(siteId, versionId), host = rules.site.canonicalHost;
  if (host && !(await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND host=$2 AND state IN ('on','off') AND staging=0", [siteId, host])).length) {
    throw conflict("canonical_host_not_bound", `The rules name ${host} as the main address, and it is not bound to this site. Bind it first, without switching it on.`, { hostname: host });
  }
  const enabled = new Set(rules.plugins.length ? (await listPlugins(q)).filter(plugin => plugin.enabled).map(({ name }) => name) : []), off = rules.plugins.filter(name => !enabled.has(name));
  if (off.length) throw conflict("plugin_unavailable", `The rules name ${off.join(", ")}, and no such plugin is enabled on this server. An administrator can enable it.`, { plugins: off });
  await setPluginUses(q, siteId, rules.plugins);
  const records = await assertRecordsFit(q, siteId, versionId, rules), media = await mediaInVersion(q, siteId, versionId), known = await mediaByIds(q, siteId, media);
  await showVersion(q, siteId, versionId, [...known.keys()], records.flatMap(({ item, data }) => shownBy(rules, item.collection, data).map(id => ({ id, source: `record:${item.collection}/${item.id}` }))));
  return rules;
}
/** Publishes one exact revision. The caller holds the lock on the artifact and has checked the rights. */
export async function publishOne(q: RbacQuery, site: Site, item: Item, revision: Revision, { rules, redirect, sameAs, decided, by, now }: { rules: SiteRules; redirect?: boolean; /** The approved revision that it repeats word for word. */ sameAs?: string; /** The owner decides it here and now. */ decided?: boolean; by: By; now: number }) {
  if (!decided) await assertApproved(q, site.id, "revision:" + revision.id, sameAs && "revision:" + sameAs);
  await assertFits(q, site.id, rules, item, revision);
  const given = revision.data.publishedAt;
  await publishRevision(q, item, { ...revision, slug: slugOf(rules, item.collection, revision.data) }, { redirect, date: typeof given === "string" ? Date.parse(given) : null }, by, now);
  await setUses(q, site.id, `record:${item.collection}/${item.id}`, shownBy(rules, item.collection, revision.data));
}

export const notMoved = async (q: RbacQuery, siteId: string, rules: SiteRules, names: readonly string[]) => {
  const moved = new Set((await q("SELECT collection FROM hosted_sites_data_moves WHERE site_id=$1", [siteId])).map(row => String(row.collection)));
  return names.filter(name => Object.hasOwn(rules.collections, name) && !moved.has(name));
};
/**
 * Moves the documents of ordinary artifact data into records, once for each collection. Either all of them fit and move, or none does.
 * They arrive as drafts, and the earlier copy stays until somebody removes it.
 */
export async function adopt(q: RbacQuery, site: Site, version: string, rules: SiteRules, names: readonly string[], by: By, now: number) {
  const wrong: { collection: string; id: string; issues: Issue[] }[] = [];
  for (const collection of await notMoved(q, site.id, rules, names)) {
    const { documents } = await getDataStore().exportCollection(site.id, collection, () => true);
    const checked = await checkAll(documents.map(({ data }) => ({ collection: rules.collections[collection], data })));
    for (const [index, document] of documents.entries()) {
      const id = document.path.slice(collection.length + 1), { data, issues } = checked[index];
      if (issues.length) { wrong.push({ collection, id, issues }); continue; }
      if (!wrong.length) await saveDraft(q, { siteId: site.id, collection, id }, null, { data, slug: slugOf(rules, collection, data), locale: "", translationOf: null, schemaVersion: version, note: "Moved from artifact data" }, by, now, keepDrafts());
    }
    await q("INSERT INTO hosted_sites_data_moves(site_id,collection,documents,moved_at) VALUES($1,$2,$3,$4)", [site.id, collection, documents.length, now]);
  }
  if (wrong.length) throw conflict("documents_do_not_fit", `${wrong.length} documents of the artifact data do not fit the fields of their collection, so nothing was moved. Correct them first: ${wrong.slice(0, 5).map(({ collection, id }) => `${collection}/${id}`).join(", ")}.`, { documents: wrong.slice(0, 200) });
}
export const keepDrafts = () => limits.siteDrafts;
export async function assertRoom(q: RbacQuery, siteId: string, more: number) {
  if (await countRecords(q, siteId) + more > dataLimits.maxDocs) throw conflict("too_many_records", `A site may have up to ${dataLimits.maxDocs} records.`);
}

/** Publishes what is due, once. Several servers and a request of a visitor can ask at the same time. */
export async function runDue(now: number, siteId: string | null = null): Promise<number> {
  const due = await rbacQuery("SELECT * FROM hosted_sites_schedules WHERE state='waiting' AND publish_at<=$1 AND (CAST($2 AS TEXT) IS NULL OR site_id=$2) ORDER BY publish_at,id LIMIT 100", [now, siteId]);
  let done = 0;
  for (const row of due) {
    const plan = toPlan(row), site = String(row.site_id);
    try {
      if (await rbacTransaction(async q => publishDue(q, site, plan, now))) done++;
    } catch (error) {
      // The database can be down for a moment. Only an answer that stays the same ends the plan.
      if (!(error instanceof SiteError)) throw error;
      await rbacTransaction(async q => {
        const failed = await q("UPDATE hosted_sites_schedules SET state='failed',reason=$2,decided_at=$3 WHERE id=$1 AND state='waiting' RETURNING id", [plan.id, error.code, now]);
        const [artifact] = await q("SELECT owner_id,title FROM sites WHERE id=$1", [site]);
        if (failed.length && artifact) await notify(q, artifact.owner_id as string | null, `${plan.collection}/${plan.record} on "${artifact.title}" was not published as planned. ${error.message}`, site, now);
      });
    }
  }
  return done;
}
async function publishDue(q: RbacQuery, siteId: string, plan: ReturnType<typeof toPlan>, now: number) {
  const [row] = await q("SELECT * FROM sites WHERE id=$1" + lockRow(), [siteId]);
  const claimed = await q("UPDATE hosted_sites_schedules SET state='done',decided_at=$2 WHERE id=$1 AND state='waiting' RETURNING id", [plan.id, now]);
  if (!claimed.length) return false;
  if (!row || row.deleted_at) throw missing("Artifact");
  const site = toSite(row), key = { siteId, collection: plan.collection, id: plan.record }, hosts = await liveHosts(q, siteId), credential = { id: plan.credentialId, userId: plan.userId };
  await assertPublisher(q, site, credential, hosts, now);
  const item = await recordOf(q, key), revision = await revisionOf(q, key, plan.revision);
  await publishOne(q, site, item, revision, { rules: await versionRules(siteId, liveVersion(site)), by: { userId: plan.userId, credentialId: plan.credentialId }, now });
  await writeAudit(q, { userId: plan.userId, ownerId: site.ownerId ?? null, siteId, credentialId: plan.credentialId, credentialName: null, via: "scheduler", action: "record_publish", target: `${plan.collection}/${plan.record}`,
    before: { revision: item.publishedId }, after: { revision: plan.revision, hosts }, result: "done", requestId: plan.id }, now);
  await notify(q, site.ownerId ?? null, `${plan.collection}/${plan.record} on "${site.title}" was published as planned.`, siteId, now);
  return true;
}
