// Asks for approvals, shows what would change and decides. Also the comments on records, which a reviewer and an author share.
import { conflict, forbidden, invalid, missing } from "@/lib/hosted-sites/errors";
import { addNote, listNotes, noteOf, settleNote } from "@/lib/hosted-sites/notes";
import { recordOf, revisionOf, setRecordState, type Data } from "@/lib/hosted-sites/records";
import { askReview, decideReview, findReview, listReviews, withdrawReview, wroteOther, type Review } from "@/lib/hosted-sites/reviews";
import { versionExists } from "@/lib/site-content";
import { versionManifest } from "@/lib/site-rules";
import { getStorage } from "@/lib/storage";
import type { Site } from "@/lib/types";
import { lockSuffix, openArtifact } from "./artifact";
import { decideNew, openForReview } from "./cloud";
import { handle, type Context } from "./context";
import { byOf } from "./records";

interface Subject { version?: string; collection?: string; record?: string; revision?: string }
/** What the request names. It has to exist, so that nobody approves something that somebody makes later. */
async function subjectOf(q: Context["q"], site: Site, { version, collection, record, revision }: Subject, lock = "") {
  if (version && !collection && !record && !revision) {
    if (!await versionExists(site.id, version, q)) throw missing("Version");
    return { name: "version:" + version, label: `A version of "${site.title}"`, target: version, item: null, revision: null };
  }
  if (version || !collection || !record || !revision) throw invalid("invalid_input", "Name either a version, or a collection, a record and a revision.");
  const key = { siteId: site.id, collection, id: record }, item = await recordOf(q, key, lock);
  return { name: "revision:" + revision, label: `${collection}/${record} on "${site.title}"`, target: `${collection}/${record}`, item, revision: await revisionOf(q, key, revision) };
}
const shown = ({ subject, ...review }: Review) => { const [kind, id] = subject.split(":"); return { ...review, kind, [kind]: id }; };

const TEXT = /\.(?:html?|css|m?js|json|liquid|md|txt|xml|svg|webmanifest|csv)$/i, MOST_TEXT = 200_000, MOST_FILES = 50;
async function compareVersions(siteId: string, before: string | null, after: string) {
  const storage = getStorage(), old = new Set(before ? (await versionManifest(siteId, before)).files : []), names = (await versionManifest(siteId, after)).files, changed: string[] = [];
  const size = (version: string, path: string) => storage.sizeOf(siteId, version, path), read = async (version: string, path: string) => Buffer.from(await storage.read(siteId, version, path));
  const common = names.filter(name => old.has(name));
  for (let start = 0; start < common.length; start += 16) {
    const same = await Promise.all(common.slice(start, start + 16).map(async path => await size(before!, path) === await size(after, path) && (await read(before!, path)).equals(await read(after, path))));
    changed.push(...common.slice(start, start + 16).filter((_, index) => !same[index]));
  }
  const added = names.filter(name => !old.has(name)), removed = [...old].filter(name => !names.includes(name));
  const text = async (version: string | null, path: string) => version && TEXT.test(path) && (await size(version, path) ?? MOST_TEXT + 1) <= MOST_TEXT ? (await read(version, path)).toString("utf8") : null;
  const files = [];
  for (const path of [...changed, ...added].slice(0, MOST_FILES)) files.push({ path, live: old.has(path) ? await text(before, path) : null, proposed: await text(after, path) });
  return { live: before, proposed: after, added, removed, changed, files, filesLeftOut: Math.max(0, changed.length + added.length - MOST_FILES) };
}
function compareFields(live: Data | null, proposed: Data) {
  return [...new Set([...Object.keys(live ?? {}), ...Object.keys(proposed)])].filter(name => JSON.stringify(live?.[name]) !== JSON.stringify(proposed[name]))
    .map(field => ({ field, live: live?.[field] ?? null, proposed: proposed[field] ?? null }));
}

export const reviewHandlers = {
  review_submit: handle("review_submit", {
    async run(context, { slug, note, ...input }) {
      const { q, now, record, notify } = context, site = await openArtifact(context, slug, "write", { lock: true }), { name, label, target, item, revision } = await subjectOf(q, site, input, lockSuffix(true));
      const review = await askReview(q, site.id, name, note ?? null, byOf(context), now);
      if (item && revision && item.workingId === revision.id && item.state === "draft" && review.state === "waiting") await setRecordState(q, item, "review");
      await record({ site, target, after: { [name.split(":")[0]]: name.split(":")[1], state: review.state } });
      if (review.state === "waiting") await notify(site.ownerId, `${label} waits for an approval${note ? `: ${note}` : ""}.`, site.id);
      return { review: shown(review) };
    },
  }),
  review_withdraw: handle("review_withdraw", {
    async run(context, { slug, ...input }) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "write", { lock: true }), { name, target, item, revision } = await subjectOf(q, site, input, lockSuffix(true)), review = await withdrawReview(q, site.id, name, now);
      if (item?.state === "review" && item.workingId === revision!.id) await setRecordState(q, item, "draft");
      await record({ site, target, after: { state: review.state } });
      return { review: shown(review) };
    },
  }),
  review_list: handle("review_list", {
    async run(context, { slug, state, limit, cursor }) {
      const { q } = context;
      const { items, nextCursor } = await listReviews(q, (await openForReview(context, slug, "drafts")).site.id, { state, limit, cursor });
      return { reviews: items.map(({ review, collection, record }) => ({ ...shown(review), ...(collection && { collection, record }) })), nextCursor };
    },
  }),
  review_compare: handle("review_compare", {
    async run(context, { slug, ...input }) {
      const { q } = context, { site } = await openForReview(context, slug, "drafts"), { item, revision } = await subjectOf(q, site, input);
      if (!item || !revision) return compareVersions(site.id, site.officialVersionId ?? null, input.version!);
      const live = item.publishedId ? await revisionOf(q, item, item.publishedId) : null;
      return { live: live && { id: live.id, number: live.number, data: live.data }, proposed: { id: revision.id, number: revision.number, data: revision.data }, changed: [...compareFields(live?.data ?? null, revision.data), ...((live?.translationOf ?? null) !== revision.translationOf ? [{ field: "translationOf", live: live?.translationOf ?? null, proposed: revision.translationOf }] : [])] };
    },
  }),
  review_decide: handle("review_decide", {
    async run(context, { slug, decision, note, ...input }) {
      const { q, caller, now, record, notify } = context, { site, server, own } = await openForReview(context, slug, "owner", true), { name, label, target, item, revision } = await subjectOf(q, site, input, lockSuffix(true));
      // The management credential is the owner. A token can only answer for the work of somebody else.
      if (decision === "approve" && caller!.kind !== "manager") {
        const other = await wroteOther(q, site.id, name, caller!.credentialId);
        if (other === false || (other === null && !server)) throw forbidden(other === null ? "author_unknown" : "own_work", other === null ? "Nobody knows which credential wrote this, so the owner has to approve it with the management credential." : "This token wrote it, so another one has to approve it.");
      }
      // Somebody who only answers for the server lets a new site in. The approval that the site itself asks for stays open.
      const asked = server && !own && decision === "approve" ? await findReview(q, site.id, name) : null;
      if (server && !own && decision === "approve" && !asked) throw conflict("not_waiting", "Nobody asked for an approval of this version.");
      const review = asked ? { ...asked, state: "approved" as const } : await decideReview(q, site.id, name, decision === "approve" ? "approved" : "rejected", note ?? null, byOf(context), now);
      if (decision === "reject" && item?.state === "review" && item.workingId === revision!.id) await setRecordState(q, item, "draft");
      if (server && name.startsWith("version:")) await decideNew(q, site.id, name.slice(8), decision === "approve");
      await record({ site, target, after: { [name.split(":")[0]]: name.split(":")[1], state: review.state } });
      await notify(site.ownerId, `${label} was ${review.state}${note ? `: ${note}` : ""}.`, site.id);
      return { review: shown(review) };
    },
  }),
  comment_create: handle("comment_create", {
    async run(context, { slug, collection, record: id, body, field = null, quote = null, replyTo = null, revision }) {
      const { q, now, record, notify } = context, site = await openArtifact(context, slug, "drafts"), key = { siteId: site.id, collection, id }, item = await recordOf(q, key), by = byOf(context);
      const read = await revisionOf(q, key, revision ?? item.workingId), parent = replyTo ? await noteOf(q, site.id, replyTo) : null;
      if (parent && (parent.collection !== collection || parent.record !== id)) throw invalid("unknown_comment", "replyTo must name a comment on the same record.");
      if (parent?.parentId) throw conflict("answer_to_an_answer", "Answer the first comment of the thread.", { comment: parent.parentId });
      if (field && !Object.hasOwn(read.data, field)) throw invalid("unknown_field", `This revision has no field "${field}".`);
      if (quote && (!field || !JSON.stringify(read.data[field]).includes(JSON.stringify(quote).slice(1, -1)))) throw invalid("unknown_quote", "Name the field that holds these words, as the revision has them.");
      const comment = await addNote(q, key, { field, quote, parentId: replyTo, revision: read.id, body, ...by }, now);
      await record({ site, target: `${collection}/${id}`, after: { comment: comment.id } });
      await notify(site.ownerId, `New comment on ${collection}/${id} of "${site.title}".`, site.id);
      return { comment };
    },
  }),
  comment_list: handle("comment_list", {
    async run({ q, caller }, { slug, ...input }) {
      const { notes, nextCursor } = await listNotes(q, (await openArtifact({ q, caller }, slug, "drafts")).id, input);
      return { comments: notes, nextCursor };
    },
  }),
  comment_resolve: handle("comment_resolve", {
    async run(context, { slug, comment: id, resolved, revision }) {
      const { q, caller, now, record } = context, site = await openArtifact(context, slug, "drafts"), note = await noteOf(q, site.id, id);
      if (note.parentId) throw conflict("answer_to_an_answer", "Resolve the first comment of the thread.", { comment: note.parentId });
      if (revision) {
        const { createdAt } = await revisionOf(q, { siteId: site.id, collection: note.collection, id: note.record }, revision);
        if (createdAt < note.createdAt) throw conflict("earlier_revision", "This revision is older than the comment, so it cannot answer it.");
      }
      const comment = await settleNote(q, site.id, id, resolved ? { credentialId: caller!.credentialId, revision: revision ?? null } : null, now);
      await record({ site, target: `${note.collection}/${note.record}`, after: { comment: id, resolved, ...(revision && { revision }) } });
      return { comment };
    },
  }),
};
