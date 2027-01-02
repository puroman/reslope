// The content of a site: drafts, publication now or later, and the way back to an earlier state.
import { getDataStore } from "@/lib/data/store";
import { rbacQuery } from "@/lib/db";
import { conflict, invalid, missing } from "@/lib/hosted-sites/errors";
import { liveHosts } from "@/lib/hosted-sites/publishing";
import { assertApproved, recordAuthor } from "@/lib/hosted-sites/reviews";
import { cancelPlans, deleteRecord, findRecord, listRecords, planRevision, plansOf, published, recordOf, releaseSlug, revisionOf, revisionsById, revisionsOf, saveDraft, setRecordState, slugsOf, unpublishRecord, type Data, type Item, type Revision } from "@/lib/hosted-sites/records";
import { createId, type Row } from "@/lib/metadata-model";
import { adopt, assertFits, assertRoom, checkData, ID, keepDrafts, liveVersion, localeFor, publishOne } from "@/lib/site-records";
import { versionExists } from "@/lib/site-content";
import { addressOf, spokenLocale, versionRules, type SiteRules } from "@/lib/site-rules";
import type { Site } from "@/lib/types";
import { lockSuffix, openArtifact, requireHosts, requireScope } from "./artifact";
import { handle, type Context } from "./context";

export type Owned = Site & { ownerId: string };
/** What writing a draft needs. An import has it without a request. */
type Writer = Pick<Context, "q" | "now"> & { caller: { userId: string | null; credentialId: string } | null };
export const byOf = ({ caller }: Pick<Writer, "caller">) => ({ userId: caller!.userId!, credentialId: caller!.credentialId });
const lock = () => lockSuffix(true);

export async function rulesOf(site: Site, version?: string) {
  if (version && !await versionExists(site.id, version)) throw missing("Version");
  const id = version ?? site.currentVersionId;
  return { version: id, rules: await versionRules(site.id, id) };
}
const short = (revision: Revision) => ({ id: revision.id, number: revision.number, slug: revision.slug, schemaVersion: revision.schemaVersion, createdAt: revision.createdAt, publishedAt: revision.publishedAt, userId: revision.userId, credentialId: revision.credentialId, note: revision.note });
function view(rules: SiteRules, item: Item, revisions: ReadonlyMap<string, Revision>) {
  const working = revisions.get(item.workingId), live = item.publishedId ? revisions.get(item.publishedId) : undefined;
  return {
    collection: item.collection, id: item.id, state: item.state, published: !!live, changed: !!live && live.id !== working?.id, locale: spokenLocale(rules, item.locale) || null, translationOf: working?.translationOf ?? null,
    revision: working ? short(working) : null, publishedRevision: live ? short(live) : null, path: live ? addressOf(rules, item.collection, live.slug, item.locale) : null,
    firstPublishedAt: item.firstPublishedAt, publishedAt: item.publishedAt, createdAt: item.createdAt, updatedAt: item.updatedAt,
  };
}
async function show({ q }: Pick<Context, "q">, site: Site, item: Item) {
  const live = await versionRules(site.id, liveVersion(site)).catch(() => null), rules = live ?? await versionRules(site.id, site.currentVersionId);
  return view(rules, item, await revisionsById(q, site.id, [item.workingId, ...(item.publishedId ? [item.publishedId] : [])]));
}
export const keyOf = (site: Site, { collection, record }: { collection: string; record: string }) => ({ siteId: site.id, collection, id: record });

async function related(context: Writer, site: Site, collection: string, id: string, locale: string, translationOf: string | null) {
  if (!translationOf) return null;
  const original = await findRecord(context.q, { siteId: site.id, collection, id: translationOf });
  if (!original || original.id === id) throw invalid("unknown_record", "translationOf must name another record of the same collection.");
  const group = original.translationOf ?? original.id;
  const [same] = await context.q("SELECT id FROM hosted_sites_records WHERE site_id=$1 AND collection=$2 AND locale=$3 AND id<>$4 AND (id=$5 OR translation_of=$5)", [site.id, collection, locale, id, group]);
  if (same) throw conflict("translation_exists", `The record ${String(same.id)} is the translation into this language already.`, { record: same.id });
  return group;
}
/** One draft, for the operation that writes one and for the import of many. */
export async function write(context: Writer, site: Owned, { version, rules }: { version: string; rules: SiteRules }, item: Item | null, input: { collection: string; id: string; data: Data; locale?: string; translationOf?: string | null; note?: string }) {
  const { q, now } = context, { data, slug } = await checkData(rules, input.collection, input.data), by = byOf(context);
  const locale = item && input.locale === undefined ? item.locale : localeFor(rules, input.locale);
  const translationOf = input.translationOf === undefined ? undefined : await related(context, site, input.collection, input.id, locale, input.translationOf);
  const revision = await saveDraft(q, { siteId: site.id, collection: input.collection, id: input.id }, item, { data, slug, locale, translationOf, schemaVersion: version, note: input.note }, by, now, keepDrafts());
  await recordAuthor(q, site.id, "revision:" + revision.id, by.credentialId);
  return revision;
}

interface Publication { publish?: boolean; publishAt?: string; redirectOldSlug?: boolean }
const wanted = ({ publish, publishAt }: Publication) => publish === true || publishAt !== undefined;
/** Opens the artifact for a draft, or for a draft that is published at once. Then the token needs both scopes and covers every host name. */
export async function openFor(context: Context, slug: string, publication: Publication) {
  if (!wanted(publication)) return openArtifact(context, slug, "write", { lock: true });
  requireScope(context.caller, "sites:publish");
  await context.spend("publishesPerHour");
  await openArtifact(context, slug, "write");
  return openPublic(context, slug);
}
async function openPublic(context: Context, slug: string) {
  const site = await openArtifact(context, slug, "publish", { lock: true });
  requireHosts(context.caller, await liveHosts(context.q, site.id));
  return site;
}
function timeOf(publishAt: string | undefined, now: number) {
  if (publishAt === undefined) return null;
  const at = Date.parse(publishAt);
  if (Number.isNaN(at) || at > now + 5 * 365 * 86_400_000) throw invalid("invalid_time", "publishAt must be a time within five years, such as 2026-05-31T12:00:00Z.");
  return at > now ? at : null;
}
/** Now or at a time. The plan keeps this exact revision, whatever is written later. */
async function publish(context: Context, site: Owned, item: Item, revision: Revision, { publishAt, redirectOldSlug }: Publication) {
  const { q, now, record, notify } = context, at = timeOf(publishAt, now), rules = await versionRules(site.id, liveVersion(site)), name = `${item.collection}/${item.id}`, by = byOf(context), hosts = await liveHosts(q, site.id);
  if (at) {
    await assertApproved(q, site.id, "revision:" + revision.id);
    await assertFits(q, site.id, rules, item, revision);
    const plan = await planRevision(q, item, revision.id, at, by, now);
    await record({ action: "record_schedule", site, target: name, after: { revision: revision.id, publishAt: at, hosts } });
    await notify(site.ownerId, `${name} on "${site.title}" will be published at ${new Date(at).toISOString()}.`, site.id);
    return plan;
  }
  await cancelPlans(q, item, "published", now);
  await publishOne(q, site, item, revision, { rules, redirect: redirectOldSlug, by, now });
  await record({ action: "record_publish", site, target: name, before: { revision: item.publishedId }, after: { revision: revision.id, hosts } });
  await notify(site.ownerId, `${name} on "${site.title}" was published.`, site.id);
  return null;
}
const unchanged = (item: Item, expected: string | undefined) => {
  if (expected && expected !== item.workingId) throw conflict("revision_conflict", "Somebody saved a newer revision. Read it, then send your change again.", { revision: item.workingId });
};
/** The answer after a change, with the record as it is now. */
const answer = async (context: Context, site: Owned, { collection, id }: { collection: string; id: string }, more: object = {}) => ({ record: await show(context, site, await recordOf(context.q, { siteId: site.id, collection, id })), ...more });

export async function adoptFor(context: Writer, site: Owned, { version, rules }: { version: string; rules: SiteRules }, collection: string) {
  await adopt(context.q, site, version, rules, [collection], byOf(context), context.now);
}
/** Puts the published records back to what they were after one change of the history. */
export async function restoreRecords(context: Context, site: Owned, rules: SiteRules, records: ReadonlyMap<string, string | null>) {
  const { q, now } = context, by = byOf(context), changed: { record: string; before: string | null; after: string | null }[] = [];
  const names = new Set([...records.keys(), ...(await published(q, site.id)).map(({ item }) => `${item.collection}/${item.id}`)]);
  for (const name of names) {
    const [collection, ...rest] = name.split("/"), key = { siteId: site.id, collection, id: rest.join("/") }, item = await findRecord(q, key, lock()), after = records.get(name) ?? null;
    if (!item || item.publishedId === after) continue;
    if (after) await publishOne(q, site, item, await revisionOf(q, key, after), { rules, by, now });
    else await unpublishRecord(q, item, by, now);
    changed.push({ record: name, before: item.publishedId, after });
  }
  return changed;
}

const historyView = (row: Row) => ({ id: String(row.id), at: Number(row.at), kind: String(row.kind), record: row.record_id as string | null, before: row.before_id as string | null, after: row.after_id as string | null, userId: row.user_id as string | null, credentialId: row.credential_id as string | null, generation: Number(row.generation) });

export const recordHandlers = {
  record_list: handle("record_list", {
    async run({ q, caller }, { slug, collection, state, locale, search, limit, cursor }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), { rules } = await rulesOf(site);
      const { items, nextCursor } = await listRecords(q, site.id, { collection, state, locale: locale === undefined ? null : localeFor(rules, locale), search, limit, cursor });
      const revisions = await revisionsById(q, site.id, items.flatMap(item => [item.workingId, ...(item.publishedId ? [item.publishedId] : [])]));
      return { records: items.map(item => ({ ...view(rules, item, revisions), title: titleOf(revisions.get(item.workingId)?.data) })), nextCursor };
    },
  }),
  record_get: handle("record_get", {
    async run({ q, caller }, { slug, revision, ...input }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), key = keyOf(site, input), item = await recordOf(q, key), chosen = await revisionOf(q, key, revision ?? item.workingId);
      return { record: await show({ q }, site, item), revision: short(chosen), data: chosen.data, slugs: await slugsOf(q, key) };
    },
  }),
  record_create: handle("record_create", {
    async run(context, { slug, collection, id, version, data, locale, translationOf, note, ...publication }) {
      const { q, record } = context, site = await openFor(context, slug, publication), rules = await rulesOf(site, version), name = id ?? createId("rec").replace("_", "-");
      await adoptFor(context, site, rules, collection);
      await assertRoom(q, site.id, 1);
      const revision = await write(context, site, rules, null, { collection, id: name, data, locale, translationOf, note });
      await record({ site, target: `${collection}/${name}`, after: { revision: revision.id } });
      const plan = wanted(publication) ? await publish(context, site, await recordOf(q, { siteId: site.id, collection, id: name }), revision, publication) : null;
      return answer(context, site, { collection, id: name }, { data: revision.data, ...(plan && { plan }) });
    },
  }),
  record_save: handle("record_save", {
    async run(context, { slug, collection, record: id, version, data, replace, expectedRevision, translationOf, note, ...publication }) {
      const { q, record } = context, site = await openFor(context, slug, publication), key = { siteId: site.id, collection, id }, rules = await rulesOf(site, version);
      await adoptFor(context, site, rules, collection);
      const item = await recordOf(q, key, lock());
      unchanged(item, expectedRevision);
      const base = replace ? {} : (await revisionOf(q, key, item.workingId)).data;
      const revision = await write(context, site, rules, item, { collection, id, data: Object.fromEntries(Object.entries({ ...base, ...data }).filter(([, value]) => value !== null)), translationOf, note });
      await record({ site, target: `${collection}/${id}`, before: { revision: item.workingId }, after: { revision: revision.id } });
      const plan = wanted(publication) ? await publish(context, site, await recordOf(q, key), revision, publication) : null;
      return answer(context, site, key, { data: revision.data, ...(plan && { plan }) });
    },
  }),
  record_import: handle("record_import", {
    async run(context, { slug, version, records, publish: now }) {
      const { q, record, notify } = context, site = await openFor(context, slug, { publish: now }), rules = await rulesOf(site, version), by = byOf(context), live = await versionRules(site.id, liveVersion(site));
      for (const collection of new Set(records.map(one => one.collection))) await adoptFor(context, site, rules, collection);
      const problems: { index: number; collection: string; id: string | null; message: string }[] = [], done: { item: Item; revision: Revision }[] = [];
      let created = 0;
      for (const [index, { id, ...one }] of records.entries()) {
        try {
          const key = { siteId: site.id, collection: one.collection, id: id ?? createId("rec").replace("_", "-") }, item = await findRecord(q, key, lock());
          const revision = await write(context, site, rules, item, { ...one, id: key.id });
          if (!item) created++;
          done.push({ item: await recordOf(q, key), revision });
        } catch (error) {
          // A refused statement would leave the transaction of PostgreSQL broken, and only answers of this module are collected.
          if (!(error instanceof Error && error.name === "SiteError")) throw error;
          problems.push({ index, collection: one.collection, id: id ?? null, message: error.message });
        }
      }
      if (problems.length) throw invalid("invalid_records", `${problems.length} of ${records.length} records cannot be saved, so none was. ${problems.slice(0, 3).map(({ index, message }) => `Record ${index + 1}: ${message}`).join(" ")}`, { records: problems });
      await assertRoom(q, site.id, 0);
      if (now) for (const { item, revision } of done) await publishOne(q, site, item, revision, { rules: live, by, now: context.now });
      const hosts = await liveHosts(q, site.id);
      await record({ site, target: `${records.length} records`, after: { created, updated: records.length - created, published: !!now, hosts } });
      if (now) await notify(site.ownerId, `${records.length} records on "${site.title}" were published.`, site.id);
      return { created, updated: records.length - created, published: now ? records.length : 0, records: done.map(({ item, revision }) => ({ collection: item.collection, id: item.id, revision: revision.id })) };
    },
  }),
  record_publish: handle("record_publish", {
    async run(context, { slug, revision, ...input }) {
      const { q } = context, site = await openPublic(context, slug), key = keyOf(site, input), item = await recordOf(q, key, lock());
      if (item.state === "archived") throw conflict("archived", "The record is archived. Save or restore a revision first.");
      const plan = await publish(context, site, item, await revisionOf(q, key, revision), input);
      return answer(context, site, key, plan ? { plan } : {});
    },
  }),
  record_unpublish: handle("record_unpublish", {
    async run(context, { slug, ...input }) {
      const { q, now, record, notify } = context, site = await openPublic(context, slug), key = keyOf(site, input), item = await recordOf(q, key, lock());
      await unpublishRecord(q, item, byOf(context), now);
      await record({ site, target: `${key.collection}/${key.id}`, before: { revision: item.publishedId }, after: { revision: null } });
      if (item.publishedId) await notify(site.ownerId, `${key.collection}/${key.id} on "${site.title}" was unpublished.`, site.id);
      return answer(context, site, key);
    },
  }),
  record_archive: handle("record_archive", {
    async run(context, { slug, ...input }) {
      const { q, now, record, notify } = context, site = await openPublic(context, slug), key = keyOf(site, input), item = await recordOf(q, key, lock());
      await unpublishRecord(q, item, byOf(context), now, true);
      await record({ site, target: `${key.collection}/${key.id}`, before: { state: item.state, revision: item.publishedId }, after: { state: "archived" } });
      if (item.publishedId) await notify(site.ownerId, `${key.collection}/${key.id} on "${site.title}" was archived. Visitors no longer see it.`, site.id);
      return answer(context, site, key);
    },
  }),
  record_delete: handle("record_delete", {
    async run(context, { slug, ...input }) {
      const { q, caller, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), key = keyOf(site, input), item = await recordOf(q, key, lock());
      if (item.publishedId) throw conflict("published", "The record is published. Unpublish it first.");
      // Its history is what a rollback needs, so the right to publish decides about it.
      if (item.firstPublishedAt !== null) { requireScope(caller, "sites:publish"); await openArtifact(context, slug, "publish"); }
      await deleteRecord(q, item);
      await record({ site, target: `${key.collection}/${key.id}`, before: { state: item.state, revision: item.workingId }, after: null });
      return { deleted: true, collection: key.collection, id: key.id };
    },
  }),
  record_revisions: handle("record_revisions", {
    async run({ q, caller }, { slug, limit, cursor, ...input }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), key = keyOf(site, input), item = await recordOf(q, key), revisions = await revisionsOf(q, key, limit + 1, Number(cursor) || undefined), page = revisions.slice(0, limit);
      return { revisions: page.map(revision => ({ ...short(revision), working: revision.id === item.workingId, live: revision.id === item.publishedId })), nextCursor: revisions.length > limit ? String(page.at(-1)!.number) : null };
    },
  }),
  record_restore: handle("record_restore", {
    async run(context, { slug, revision, expectedRevision, ...input }) {
      const { q, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), key = keyOf(site, input), item = await recordOf(q, key, lock()), old = await revisionOf(q, key, revision);
      unchanged(item, expectedRevision);
      const fresh = await write(context, site, await rulesOf(site), item, { collection: key.collection, id: key.id, data: old.data, translationOf: old.translationOf, note: `Revision ${old.number} again` });
      await record({ site, target: `${key.collection}/${key.id}`, before: { revision: item.workingId }, after: { revision: fresh.id, from: revision } });
      return answer(context, site, key, { data: fresh.data });
    },
  }),
  record_rollback: handle("record_rollback", {
    async run(context, { slug, revision, ...input }) {
      const { q, now, record, notify } = context, site = await openPublic(context, slug), key = keyOf(site, input), item = await recordOf(q, key, lock()), old = await revisionOf(q, key, revision);
      if (!old.publishedAt) throw conflict("never_published", "Only a revision that was published before can come back this way.");
      const live = { version: liveVersion(site), rules: await versionRules(site.id, liveVersion(site)) }, working = item.workingId === item.publishedId ? null : item.workingId, state = item.state;
      const fresh = await write(context, site, live, item, { collection: key.collection, id: key.id, data: old.data, translationOf: old.translationOf, note: `Rolled back to revision ${old.number}` }), changed = await recordOf(q, key);
      await cancelPlans(q, item, "rolled back", now);
      await publishOne(q, site, changed, fresh, { rules: live.rules, by: byOf(context), now, sameAs: old.id });
      // A draft that somebody is writing stays the draft.
      if (working) { await q("UPDATE hosted_sites_records SET working_id=$4 WHERE site_id=$1 AND collection=$2 AND id=$3", [site.id, key.collection, key.id, working]); await setRecordState(q, item, state === "archived" ? "draft" : state); }
      await record({ site, target: `${key.collection}/${key.id}`, before: { revision: item.publishedId }, after: { revision: fresh.id, from: revision, hosts: await liveHosts(q, site.id) } });
      await notify(site.ownerId, `${key.collection}/${key.id} on "${site.title}" was rolled back to an earlier revision.`, site.id);
      return answer(context, site, key, { data: fresh.data });
    },
  }),
  record_schedules: handle("record_schedules", {
    async run({ q, caller }, { slug, state }) { return { plans: await plansOf(q, (await openArtifact({ q, caller }, slug, "drafts")).id, state ?? null) }; },
  }),
  record_unschedule: handle("record_unschedule", {
    async run(context, { slug, ...input }) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "publish", { lock: true }), key = keyOf(site, input);
      if (!(await cancelPlans(q, key, "cancelled", now)).length) throw missing("Plan");
      await record({ site, target: `${key.collection}/${key.id}`, after: { cancelled: true } });
      return answer(context, site, key);
    },
  }),
  slug_release: handle("slug_release", {
    async run(context, { slug, collection, recordSlug, locale }) {
      const { q, record } = context, site = await openPublic(context, slug);
      await releaseSlug(q, site.id, collection, localeFor((await rulesOf(site)).rules, locale), recordSlug);
      await record({ site, target: `${collection}:${recordSlug}`, after: { released: true } });
      return { released: true, collection, slug: recordSlug };
    },
  }),
  site_history: handle("site_history", {
    async run({ q, caller }, { slug, limit, cursor }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), rows = await q(`SELECT * FROM hosted_sites_publications WHERE site_id=$1 AND generation<$2 ORDER BY generation DESC LIMIT ${Number(limit) + 1}`, [site.id, Number(cursor) || Number.MAX_SAFE_INTEGER]);
      return { publications: rows.slice(0, limit).map(historyView), nextCursor: rows.length > limit ? String(rows[limit - 1].generation) : null };
    },
  }),
  data_copies: handle("data_copies", {
    async run({ q, caller }, { slug, collection }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), copies = (await q("SELECT * FROM hosted_sites_data_moves WHERE site_id=$1 AND documents>0 ORDER BY collection", [site.id]))
        .map(row => ({ collection: String(row.collection), documents: Number(row.documents), movedAt: Number(row.moved_at), removedAt: row.removed_at === null ? null : Number(row.removed_at) }));
      if (!collection) return { copies };
      if (!copies.some(copy => copy.collection === collection && !copy.removedAt)) throw missing("Copy");
      return { copies, documents: (await getDataStore().exportCollection(site.id, collection, () => true)).documents };
    },
  }),
  data_copy_delete: handle("data_copy_delete", {
    async prepare({ caller }, { slug, collection }) {
      const site = await openArtifact({ q: rbacQuery, caller }, slug, "publish");
      const [copy] = await rbacQuery("SELECT documents FROM hosted_sites_data_moves WHERE site_id=$1 AND collection=$2 AND removed_at IS NULL AND documents>0", [site.id, collection]);
      if (!copy) throw missing("Copy");
      const { documents } = await getDataStore().exportCollection(site.id, collection, () => true);
      return documents.map(({ path, version }) => ({ action: "delete" as const, path, if_version: version }));
    },
    async run(context, { slug, collection }, documents) {
      const site = await openArtifact(context, slug, "publish", { lock: true });
      await context.q("UPDATE hosted_sites_data_moves SET removed_at=$3 WHERE site_id=$1 AND collection=$2", [site.id, collection, context.now]);
      await context.record({ site, target: collection, after: { removed: documents.length } });
      context.after(async () => { for (let start = 0; start < documents.length; start += 50) await getDataStore().write(site.id, { updatedBy: context.caller!.userId!, writes: documents.slice(start, start + 50) }); });
      return { removed: documents.length, collection };
    },
  }),
};
const titleOf = (data: Data | undefined) => { const title = data?.title ?? data?.name; return typeof title === "string" ? title.slice(0, 300) : null; };
