// The whole content of a site as one file, for a copy elsewhere and for the export of an artifact.
import { rbacQuery } from "@/lib/db";
import { invalid, SiteError } from "@/lib/hosted-sites/errors";
import { addressOf, insertMedia, mediaById, toMedia, type Media } from "@/lib/hosted-sites/media";
import { liveHosts } from "@/lib/hosted-sites/publishing";
import { findRecord, recordOf, revisionsById, toItem, type Data } from "@/lib/hosted-sites/records";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertQuotaRoom } from "@/lib/quota";
import { readMedia, removeMedia, storeMedia, type Draft } from "@/lib/site-media";
import { adopt, assertRoom, liveVersion, publishOne } from "@/lib/site-records";
import { spokenLocale, versionRules } from "@/lib/site-rules";
import type { Site } from "@/lib/types";
import { openArtifact } from "./artifact";
import { handle } from "./context";
import { takeQuota } from "./cloud";
import { openFor, rulesOf, write } from "./records";

const MOST = 30 * 1024 ** 2;
export async function contentOf(q: RbacQuery, site: Site) {
  const items = (await q("SELECT * FROM hosted_sites_records WHERE site_id=$1 ORDER BY collection,id", [site.id])).map(toItem), revisions = await revisionsById(q, site.id, items.flatMap(item => [item.workingId, ...(item.publishedId ? [item.publishedId] : [])]));
  const rules = await versionRules(site.id, liveVersion(site)), media = (await q("SELECT * FROM hosted_sites_media WHERE site_id=$1 AND deleted_at IS NULL ORDER BY created_at,id", [site.id])).map(toMedia);
  return {
    media,
    content: {
      format: "reslope-site-content" as const, formatVersion: 1 as const,
      records: items.map(item => ({
        collection: item.collection, id: item.id, state: item.state, locale: spokenLocale(rules, item.locale) || null, translationOf: revisions.get(item.workingId)!.translationOf, data: revisions.get(item.workingId)!.data,
        published: item.publishedId ? revisions.get(item.publishedId)!.data : null, firstPublishedAt: item.firstPublishedAt,
      })),
      redirects: (await q("SELECT collection,locale,slug,record_id FROM hosted_sites_slugs WHERE site_id=$1 AND redirect=1 ORDER BY collection,slug", [site.id])).map(row => ({ collection: String(row.collection), locale: spokenLocale(rules, String(row.locale)) || null, slug: String(row.slug), record: String(row.record_id) })),
      media: media.map(({ id, name, type, alt, width, height, ...one }) => ({ id, name, type, alt, width, height, path: addressOf({ ...one, name }) })),
    },
  };
}
const original = (media: Media) => media.bytes - media.variants.reduce((sum, one) => sum + one.bytes, 0);
/** The files that the export of an artifact adds for a site. Empty for every other artifact. */
export async function contentFiles(site: Site): Promise<{ path: string; size: number; read(): Promise<Uint8Array> }[]> {
  const { content, media } = await contentOf(rbacQuery, site), text = Buffer.from(JSON.stringify(content, null, 2));
  if (!content.records.length && !media.length) return [];
  return [{ path: "site/content.json", size: text.length, read: async () => text }, ...media.map(one => ({ path: `site/media/${one.id}/${one.name}`, size: original(one), read: async () => (await readMedia(one, null)).bytes }))];
}

/** Names the new objects in the place of the old ones, wherever a record has them. */
const renamed = (data: Data, names: ReadonlyMap<string, string>): Data => JSON.parse(JSON.stringify(data).replace(/\bmed_[A-Za-z0-9]+/g, id => names.get(id) ?? id)) as Data;

export const transferHandlers = {
  content_export: handle("content_export", {
    async run({ q, caller }, { slug, media: withFiles }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), { content, media } = await contentOf(q, site);
      if (!withFiles) return content;
      if (media.reduce((sum, one) => sum + original(one), 0) > MOST) throw new SiteError(413, "export_too_large", "The media store is too large for one answer. Leave the files out and read them one by one, or export the artifact with its data.");
      const files = await Promise.all(media.map(async one => Buffer.from((await readMedia(one, null)).bytes).toString("base64")));
      return { ...content, media: content.media.map((one, index) => ({ ...one, base64: files[index] })) };
    },
  }),
  content_import: handle("content_import", {
    async prepare({ caller }, { slug, content }) {
      const site = await openArtifact({ q: rbacQuery, caller }, slug, "write"), stored: { old: string; alt: string; draft: Draft }[] = [];
      try {
        for (const { id, name, alt, base64 } of content.media) if (base64) stored.push({ old: id, alt, draft: await storeMedia(site.id, { content: base64, name }) });
      } catch (error) {
        await Promise.all(stored.map(({ draft }) => removeMedia(draft).catch(() => {})));
        throw error;
      }
      return stored;
    },
    async undo(stored) { await Promise.all(stored.map(({ draft }) => removeMedia(draft))); },
    async run(context, { slug, content, publish }, stored) {
      const { q, caller, now, record, notify } = context, site = await openFor(context, slug, { publish }), rules = await rulesOf(site), by = { userId: caller!.userId!, credentialId: caller!.credentialId };
      const bytes = stored.reduce((sum, { draft }) => sum + draft.bytes, 0);
      await assertQuotaRoom({ userId: site.ownerId }, { bytes }, q);
      if (bytes) await takeQuota(q, site.tenantId, "mediaBytes", bytes, now);
      for (const { draft, alt } of stored) await insertMedia(q, { ...draft, alt, ...by, createdAt: now });
      await adopt(q, site, rules.version, rules.rules, [...new Set(content.records.map(one => one.collection))], by, now);
      const names = new Map(stored.map(({ old, draft }) => [old, draft.id])), problems: { collection: string; id: string; message: string }[] = [];
      // An original comes before its translations, whatever the order of the file.
      const records = [...content.records].sort((a, b) => Number(!!a.translationOf) - Number(!!b.translationOf));
      let published = 0;
      for (const { collection, id, locale, translationOf, data, published: shown } of records) {
        const key = { siteId: site.id, collection, id };
        try {
          const one = { collection, id, locale: locale ?? undefined, translationOf: translationOf ?? null };
          if (publish && shown) {
            const revision = await write(context, site, rules, await findRecord(q, key), { ...one, data: renamed(shown, names) });
            await publishOne(q, site, await recordOf(q, key), revision, { rules: await versionRules(site.id, liveVersion(site)), by, now });
            published++;
          }
          if (!publish || JSON.stringify(shown) !== JSON.stringify(data)) await write(context, site, rules, await findRecord(q, key), { ...one, data: renamed(data, names) });
        } catch (error) {
          if (!(error instanceof SiteError)) throw error;
          problems.push({ collection, id, message: error.message });
        }
      }
      if (problems.length) throw invalid("invalid_records", `${problems.length} of ${records.length} records cannot be saved, so nothing was imported. ${problems.slice(0, 3).map(({ collection, id, message }) => `${collection}/${id}: ${message}`).join(" ")}`, { records: problems });
      await assertRoom(q, site.id, 0);
      const hosts = await liveHosts(q, site.id);
      await record({ site, target: `${records.length} records`, after: { records: records.length, published, media: stored.length, hosts } });
      if (published) await notify(site.ownerId, `${published} imported records on "${site.title}" were published.`, site.id);
      return { records: records.length, published, media: await Promise.all(stored.map(async ({ old, draft }) => ({ from: old, id: (await mediaById(q, site.id, draft.id)).id }))) };
    },
  }),
};
