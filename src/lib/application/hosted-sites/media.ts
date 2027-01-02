// The media store of a site: pictures and documents that records and pages name by an ID.
import { rbacQuery } from "@/lib/db";
import { conflict, invalid } from "@/lib/hosted-sites/errors";
import { addressOf, insertMedia, listMedia, livingUses, mediaById, type Media } from "@/lib/hosted-sites/media";
import { bump, readState } from "@/lib/hosted-sites/publishing";
import { assertQuotaRoom } from "@/lib/quota";
import { readMedia, removeMedia, storeMedia, type Draft } from "@/lib/site-media";
import type { Site } from "@/lib/types";
import { openArtifact } from "./artifact";
import { takeQuota } from "./cloud";
import { handle, type Context } from "./context";

const view = (media: Media, more: object = {}) => ({
  id: media.id, name: media.name, type: media.type, width: media.width, height: media.height, alt: media.alt, size: media.bytes - media.variants.reduce((sum, one) => sum + one.bytes, 0),
  path: addressOf(media), variants: media.variants.map(({ width, height, bytes }) => ({ path: addressOf(media, width), width, height, size: bytes })), replacedBy: media.replacedBy, createdAt: media.createdAt, ...more,
});
async function keep(context: Context, site: Site & { ownerId: string }, draft: Draft, alt: string) {
  const { q, caller, now } = context;
  await assertQuotaRoom({ userId: site.ownerId }, { bytes: draft.bytes }, q);
  await takeQuota(q, site.tenantId, "mediaBytes", draft.bytes, now);
  await insertMedia(q, { ...draft, alt, userId: caller!.userId, credentialId: caller!.credentialId, createdAt: now });
  return mediaById(q, site.id, draft.id);
}

export const mediaHandlers = {
  media_upload: handle("media_upload", {
    async prepare({ caller }, { slug, content, name }) { return storeMedia((await openArtifact({ q: rbacQuery, caller }, slug, "write")).id, { content, name }); },
    undo: draft => removeMedia(draft),
    async run(context, { slug, alt }, draft) {
      const site = await openArtifact(context, slug, "write", { lock: true }), media = await keep(context, site, draft, alt ?? "");
      await context.record({ site, target: media.id, after: { name: media.name, type: media.type, size: media.bytes } });
      return { media: view(media, { usedBy: [] }) };
    },
  }),
  media_list: handle("media_list", {
    async run({ q, caller }, { slug, search, limit, cursor }) {
      const { items, nextCursor } = await listMedia(q, (await openArtifact({ q, caller }, slug, "drafts")).id, { search, limit, cursor });
      return { media: items.map(({ media, used }) => view(media, { public: used > 0 })), nextCursor };
    },
  }),
  media_get: handle("media_get", {
    async run({ q, caller }, { slug, media: id }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), media = await mediaById(q, site.id, id);
      return { media: view(media, { usedBy: await livingUses(q, site.id, id) }) };
    },
  }),
  media_read: handle("media_read", {
    async run({ q, caller }, { slug, media: id, width }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), media = await mediaById(q, site.id, id);
      if (width && !media.variants.some(one => one.width === width)) throw invalid("no_such_width", "The object has no version of this width.", { widths: media.variants.map(one => one.width) });
      const { bytes } = await readMedia(media, width ?? null);
      return { id, name: media.name, type: width ? "image/webp" : media.type, size: bytes.byteLength, base64: Buffer.from(bytes).toString("base64") };
    },
  }),
  media_update: handle("media_update", {
    async run(context, { slug, media: id, alt }) {
      const { q } = context, site = await openArtifact(context, slug, "write", { lock: true }), before = await mediaById(q, site.id, id), uses = await livingUses(q, site.id, id);
      // Visitors see the description at once, so a change of it is a publication.
      if (uses.length && before.alt !== alt) throw conflict("media_in_use", "Published content shows this object. Replace it with a new one that has the new description, and publish that.", { usedBy: uses });
      // An approval of a page or a record is also one of the words in it.
      if (before.alt !== alt && (await readState(q, site.id)).requireReview) throw conflict("review_required", "This site needs approvals, so the description of an object stays as it was approved. Replace the object with a new one that has the new description.");
      await q("UPDATE hosted_sites_media SET alt=$3 WHERE site_id=$1 AND id=$2", [site.id, id, alt]);
      await context.record({ site, target: id, before: { alt: before.alt }, after: { alt } });
      return { media: view({ ...before, alt }, { usedBy: uses }) };
    },
  }),
  media_replace: handle("media_replace", {
    async prepare({ caller }, { slug, content, name, media: id }) {
      const site = await openArtifact({ q: rbacQuery, caller }, slug, "write");
      return storeMedia(site.id, { content, name: name ?? (await mediaById(rbacQuery, site.id, id)).name });
    },
    undo: draft => removeMedia(draft),
    async run(context, { slug, media: id, alt }, draft) {
      const { q } = context, site = await openArtifact(context, slug, "write", { lock: true }), before = await mediaById(q, site.id, id), media = await keep(context, site, draft, alt ?? before.alt);
      await q("UPDATE hosted_sites_media SET replaced_by=$3 WHERE site_id=$1 AND id=$2", [site.id, id, media.id]);
      await context.record({ site, target: id, after: { replacedBy: media.id } });
      return { media: view(media, { usedBy: [] }), replaces: view({ ...before, replacedBy: media.id }, { usedBy: await livingUses(q, site.id, id) }) };
    },
  }),
  media_delete: handle("media_delete", {
    async run(context, { slug, media: id }) {
      const { q, now } = context, site = await openArtifact(context, slug, "write", { lock: true }), media = await mediaById(q, site.id, id), uses = await livingUses(q, site.id, id);
      if (uses.length) throw conflict("media_in_use", "Published content shows this object. Unpublish it or publish a revision without the object first.", { usedBy: uses });
      await q("UPDATE hosted_sites_media SET deleted_at=$3 WHERE site_id=$1 AND id=$2", [site.id, id, now]);
      await q("DELETE FROM hosted_sites_media_uses WHERE site_id=$1 AND media_id=$2", [site.id, id]);
      await bump(q, site.id);
      await context.record({ site, target: id, before: { name: media.name } });
      context.after(() => removeMedia(media));
      return { deleted: true, id };
    },
  }),
};
