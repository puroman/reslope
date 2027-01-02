// Reads records from another CMS. They arrive as drafts, with the rights of whoever set the import up and the same checks as any other draft.
import { connectorIntervalMs } from "@reslope/contracts/capabilities";
import { config } from "@/lib/config";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { conflict, invalid, SiteError } from "@/lib/hosted-sites/errors";
import { emit } from "@/lib/hosted-sites/events";
import { claimImport, deleteImport, describeImport, findImport, importOf, itemsOf, listImports, saveImport, settleImport, stopImport, type Import, type Result, shownUrl } from "@/lib/hosted-sites/imports";
import { notify } from "@/lib/hosted-sites/ledger";
import { findRecord, revisionOf } from "@/lib/hosted-sites/records";
import { keepSecret, openSecret } from "@/lib/kept-secret";
import type { RbacQuery } from "@/lib/rbac-store";
import { SafeFetchError, safeFetch } from "@/lib/safe-fetch";
import { assertRoom, collectionOf, ID } from "@/lib/site-records";
import { standing } from "@/lib/site-rights";
import { lockSuffix, openArtifact } from "./artifact";
import { handle } from "./context";
import { adoptFor, byOf, rulesOf, write, type Owned } from "./records";
import { destinationOf } from "./webhooks";

const MOST = 10, MOST_RECORDS = 1000, SHORTEST = 5 * 60_000;
const boxOf = (siteId: string, name: string, url: string) => ({ artifactId: siteId, connectorName: "import:" + name, host: new URL(url).host });

/** Asks the other server. What goes wrong there is told in words that hold neither the key nor its answer. */
async function read({ siteId, name, origin, secret }: Import) {
  const url = new URL(origin.url), key = secret && openSecret(secret, boxOf(siteId, name, origin.url));
  let answer: unknown;
  try {
    answer = await (await safeFetch(url, { allowedHost: url.hostname, allowedPort: Number(url.port || 443), allowPrivate: config.privateDestinations.has(url.hostname), headers: { Accept: "application/json", "User-Agent": "Reslope-Import", ...(key && { [origin.header]: origin.prefix + key }) } })).json();
  } catch (error) {
    throw new SiteError(502, "import_failed", error instanceof SafeFetchError ? `${url.host}: ${error.message}.` : `${url.host} did not answer with JSON.`);
  }
  const items = itemsOf(answer, origin);
  if (!items) throw new SiteError(502, "import_failed", origin.items ? `The answer has no list at "${origin.items}".` : "The answer is not a list. Name the place of the list with items.");
  if (items.length > MOST_RECORDS) throw new SiteError(502, "import_failed", `The answer has ${items.length} items, and one import reads up to ${MOST_RECORDS}. Ask for fewer with the address, such as a page size or a filter.`);
  return items;
}
/** Saves what differs from the latest draft. Only the fields of the import change, and a record that is gone there stays here. */
async function store(context: { q: RbacQuery; now: number; caller: { userId: string; credentialId: string } }, site: Owned, { name, collection, origin }: Import, items: Awaited<ReturnType<typeof read>>): Promise<Result> {
  const { q, now } = context, rules = await rulesOf(site), result: Result = { read: items.length, created: 0, changed: 0, unchanged: 0, failed: [] };
  const fail = (id: string | null, message: string) => { if (result.failed.length < 50) result.failed.push({ id, message }); };
  collectionOf(rules.rules, collection);
  await adoptFor(context, site, rules, collection);
  for (const { id, data } of items) {
    if (!id || !ID.test(id)) { fail(id, "It has no ID of up to 200 letters, digits and _ . ~ : @ + -."); continue; }
    try {
      const key = { siteId: site.id, collection, id }, item = await findRecord(q, key, lockSuffix(true)), before = item ? (await revisionOf(q, key, item.workingId)).data : {};
      const next = Object.fromEntries(Object.entries({ ...before, ...data }).filter(([, value]) => value !== null));
      if (item && JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(before).sort())) { result.unchanged++; continue; }
      if (!item) await assertRoom(q, site.id, 1);
      await q("SAVEPOINT one_item");
      try { await write(context, site, rules, item, { collection, id, data: next, note: `Imported from ${new URL(origin.url).host} by ${name}`, ...(!item && origin.locale && { locale: origin.locale }) }); } catch (error) {
        // A record is saved in several steps, and a refusal in the middle must not leave the first ones.
        await q("ROLLBACK TO SAVEPOINT one_item");
        throw error;
      }
      await q("RELEASE SAVEPOINT one_item");
      result[item ? "changed" : "created"]++;
    } catch (error) {
      // Only answers of these rules are collected. Any other error ends the whole import, and nothing of it is saved.
      if (!(error instanceof SiteError)) throw error;
      fail(id, error.message);
    }
  }
  if (result.created || result.changed) await emit(q, site.id, "import.finished", { import: name, collection, created: result.created, changed: result.changed, failed: result.failed.length }, now);
  return result;
}

export const importHandlers = {
  import_set: handle("import_set", {
    prepare: (_context, { url }) => destinationOf(url),
    async run(context, { slug, import: name, collection, items = null, idField, fields, locale = null, header, prefix, key, every: interval }, url) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), { rules } = await rulesOf(site), declared = collectionOf(rules, collection).fields;
      const unknown = Object.keys(fields).filter(field => !Object.hasOwn(declared, field)), every = interval ? connectorIntervalMs(interval) ?? 0 : null;
      if (!Object.keys(fields).length || unknown.length) throw invalid("unknown_field", unknown.length ? `The collection "${collection}" has no field ${unknown.join(", ")}.` : "Name at least one field.", { fields: Object.keys(declared) });
      if (every !== null && every < SHORTEST) throw invalid("invalid_interval", "every is a time from 5m to 7d.");
      if (key && !/^[\x21-\x7e]+$/.test(key)) throw invalid("invalid_key", "The key has characters that no header can carry.");
      if (/^(?:host|content-length|transfer-encoding|connection|cookie)$/i.test(header)) throw invalid("invalid_header", `The key cannot stand in the header ${header}.`);
      const before = await findImport(q, site.id, name, lockSuffix(true));
      if (!before && (await listImports(q, site.id)).length >= MOST) throw conflict("too_many_imports", `A site may have up to ${MOST} imports.`);
      // The key was given for one server, so it never goes to another one.
      const secret = key ? keepSecret(key, boxOf(site.id, name, url)) : before && new URL(before.origin.url).host === new URL(url).host ? before.secret : null;
      const saved = await saveImport(q, { siteId: site.id, name, collection, origin: { url, items, idField, fields, locale, header, prefix }, secret, every }, byOf(context), now);
      await record({ site, target: name, before: before && { url: shownUrl(before.origin.url), collection: before.collection }, after: { url: shownUrl(url), collection, everyMinutes: every && every / 60_000, hasKey: secret !== null } });
      return { import: describeImport(saved) };
    },
  }),
  import_list: handle("import_list", {
    async run({ q, caller }, { slug }) { return { imports: (await listImports(q, (await openArtifact({ q, caller }, slug, "write")).id)).map(describeImport) }; },
  }),
  import_run: handle("import_run", {
    async prepare({ caller }, { slug, import: name }) {
      const found = await importOf(rbacQuery, (await openArtifact({ q: rbacQuery, caller }, slug, "write")).id, name);
      return { url: found.origin.url, items: await read(found) };
    },
    async run(context, { slug, import: name }, { url, items }) {
      const { q, now, caller, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), found = await importOf(q, site.id, name, lockSuffix(true));
      if (found.origin.url !== url) throw conflict("import_changed", "Somebody changed the import. Run it again.");
      const result = await store({ q, now, caller: { userId: caller!.userId!, credentialId: caller!.credentialId } }, site, found, items);
      await settleImport(q, found, { ok: true, ...result }, now);
      await record({ site, target: name, after: { collection: found.collection, created: result.created, changed: result.changed, failed: result.failed.length } });
      return result;
    },
  }),
  import_delete: handle("import_delete", {
    async run(context, { slug, import: name }) {
      const { q, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), found = await importOf(q, site.id, name);
      await deleteImport(q, found);
      await record({ site, target: name, before: { url: shownUrl(found.origin.url), collection: found.collection }, after: null });
      return { deleted: true };
    },
  }),
};

/** Runs the imports that are due, one after the other. */
export async function importDue(now: number) {
  for (let found = await claimImport(rbacQuery, now); found; found = await claimImport(rbacQuery, now)) {
    const one = found, by = { userId: one.userId, credentialId: one.credentialId }, allowed = () => standing(rbacQuery, one.siteId, by, "site.content.edit", ["sites:write"]);
    const tell = async (q: RbacQuery, reason: string) => {
      const [site] = await q("SELECT title,owner_id FROM sites WHERE id=$1", [one.siteId]);
      await notify(q, site?.owner_id as string | null, `The import "${one.name}" of "${site?.title}" stopped. ${reason}`, one.siteId, Date.now());
    };
    if (!await allowed()) {
      await rbacTransaction(async q => { await stopImport(q, one.id, "Its account or token may not do this any more"); await tell(q, "Its account or token may not do this any more."); });
      continue;
    }
    try {
      const items = await read(one);
      await rbacTransaction(async q => {
        await q("SELECT id FROM sites WHERE id=$1" + lockSuffix(true), [one.siteId]);
        const site = await allowed();
        if (!site?.ownerId) return;
        const result = await store({ q, now: Date.now(), caller: by }, { ...site, ownerId: site.ownerId }, one, items);
        await settleImport(q, one, { ok: true, ...result }, Date.now());
      });
    } catch (error) {
      if (!(error instanceof SiteError)) console.error("[sites] import:", (error as Error).message);
      const message = error instanceof SiteError ? error.message : "The import failed.";
      await rbacTransaction(async q => { if (await settleImport(q, one, { ok: false, message }, Date.now())) await tell(q, message); });
    }
  }
}
