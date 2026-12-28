import { describeCommentPermissions, sameCommentScope } from "@/lib/comments/permissions";
import type { CommentAttachment, CommentScope } from "@reslope/contracts/discussions/contracts";
import { attachmentDTO, fail, parameters, type DiscussionViewer, type Query, type Row } from "./model";

/** How long an uploaded image waits for its comment. */
export const DRAFT_IMAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DRAFTS_PER_AUTHOR = 40, IMAGES_PER_MESSAGE = 4, SWEEP = 100;

const scopeOf = (row: Row): CommentScope => ({
  siteId: String(row.site_id), versionId: String(row.version_id),
  entry: row.share_id == null ? { kind: "main" } : { kind: "share", shareId: String(row.share_id) },
});
const isDraft = (row: Row, now: number) => row.message_id == null && Number(row.created_at) > now - DRAFT_IMAGE_TTL_MS;

export async function assertCanAttach(viewer: DiscussionViewer, scope: CommentScope) {
  if (!describeCommentPermissions(await viewer.access(scope)).canReply) fail(403, "Image attachments are not allowed");
}

/** Records an image before its bytes are stored, so that a failed upload is still cleaned up. */
export async function reserveImage(q: Query, viewer: DiscussionViewer, scope: CommentScope, image: CommentAttachment, now: number) {
  await assertCanAttach(viewer, scope);
  const [{ count }] = await q("SELECT COUNT(*) AS count FROM comment_attachments WHERE owner_id=$1 AND message_id IS NULL AND deleted_at IS NULL AND created_at>$2",
    [viewer.userId, now - DRAFT_IMAGE_TTL_MS]);
  if (Number(count) >= DRAFTS_PER_AUTHOR) return false;
  await q("INSERT INTO comment_attachments(id,site_id,version_id,share_id,owner_id,name,mime_type,byte_size,width,height,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [image.id, scope.siteId, scope.versionId, scope.entry.kind === "share" ? scope.entry.shareId : null, viewer.userId, image.name, image.mimeType, image.byteSize, image.width, image.height, now]);
  return true;
}

export async function finishImage(q: Query, viewer: DiscussionViewer, scope: CommentScope, id: string) {
  await assertCanAttach(viewer, scope);
  const [row] = await q("UPDATE comment_attachments SET ready=1 WHERE id=$1 AND deleted_at IS NULL RETURNING *", [id]);
  return row ? attachmentDTO(row) : fail(409, "Image upload expired");
}

/** A draft belongs to its author. A posted image belongs to everyone who can read the discussion. */
export async function openImage(q: Query, viewer: DiscussionViewer, id: string, now: number) {
  const [row] = await q(`SELECT a.* FROM comment_attachments a WHERE a.id=$1 AND a.site_id=$2 AND a.deleted_at IS NULL
    AND (a.message_id IS NULL OR EXISTS (SELECT 1 FROM comment_messages m WHERE m.id=a.message_id AND m.deleted_at IS NULL))`, [id, viewer.site.id]);
  const draft = row?.message_id == null;
  if (!row || (draft && row.owner_id !== viewer.userId) || !describeCommentPermissions(await viewer.access(scopeOf(row))).canRead) return fail(404, "Image not found");
  return { draft, ready: Number(row.ready) === 1 && (!draft || isDraft(row, now)), image: attachmentDTO(row) };
}

export const dropImage = (q: Query, id: string, now: number) =>
  q("UPDATE comment_attachments SET deleted_at=$2 WHERE id=$1 AND deleted_at IS NULL", [id, now]);

/** Makes `ids` the images of a message. False when one of them is not this author's to use here. */
export async function claimImages(q: Query, scope: CommentScope, authorId: string, messageId: string, ids: string[], now: number) {
  if (ids.length > IMAGES_PER_MESSAGE || new Set(ids).size !== ids.length) fail(400, "Choose up to four distinct images");
  for (const [place, id] of ids.entries()) {
    const [row] = await q("SELECT * FROM comment_attachments WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL AND ready=1", [id, authorId]);
    if (!row || !sameCommentScope(scopeOf(row), scope) || (row.message_id !== messageId && !isDraft(row, now))) return false;
    // A message shows its images by this time, so it now says their place in `ids`. When they arrived only matters for a draft.
    await q("UPDATE comment_attachments SET message_id=$2,created_at=$3 WHERE id=$1", [id, messageId, now + place]);
  }
  const { params, list } = parameters(messageId, now);
  await q(`UPDATE comment_attachments SET deleted_at=$2 WHERE message_id=$1 AND deleted_at IS NULL${ids.length ? ` AND id NOT IN (${list(ids)})` : ""}`, params);
  return true;
}

/** Images nobody can see any more. The order is random, so files that cannot be removed never block the rest. */
export async function retireImages(q: Query, now: number, dryRun: boolean): Promise<string[]> {
  const rows = await q(`SELECT a.id FROM comment_attachments a WHERE a.deleted_at IS NOT NULL OR (a.message_id IS NULL AND a.created_at<$1)
    OR (a.message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM comment_messages m WHERE m.id=a.message_id AND m.deleted_at IS NULL))
    OR NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=a.version_id AND v.site_id=a.site_id) ORDER BY RANDOM() LIMIT ${SWEEP}`, [now - DRAFT_IMAGE_TTL_MS]);
  const ids = rows.map(row => String(row.id));
  if (!dryRun) for (const id of ids) await dropImage(q, id, now);
  return ids;
}
