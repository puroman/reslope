import sharp from "sharp";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import { assertCanAttach, dropImage, finishImage, openImage, reserveImage, retireImages } from "@/lib/discussions/images";
import { fail, type DiscussionViewer } from "@/lib/discussions/model";
import { CommentImageError } from "@/lib/errors";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";
import { getAttachments } from "@/lib/storage";
import type { Session, Site } from "@/lib/types";
import { commentAttachmentSchema, commentScopeSchema } from "@reslope/contracts/discussions/contracts";
import { commentSite, discussionViewer } from "./viewer";

export { DRAFT_IMAGE_TTL_MS as COMMENT_ATTACHMENT_TTL_MS } from "@/lib/discussions/images";
export const COMMENT_ATTACHMENT_MAX_BYTES = commentAttachmentSchema.shape.byteSize.maxValue!;
const MAX_PIXELS = 16_000_000, MAX_EDGE = commentAttachmentSchema.shape.width.maxValue!;

function imageName(name: string, jpeg: boolean) {
  const safe = name.replace(/[\u0000-\u001f\u007f/\\]/g, "_");
  const dot = safe.lastIndexOf(".");
  const stem = safe.slice(0, dot < 0 ? 180 : Math.min(180, dot));
  return (stem || "image") + (jpeg ? ".jpg" : ".png");
}

/** Stores fresh pixels only: metadata, animation and anything hidden in the original file are gone. */
export async function normalizeCommentImage(bytes: Uint8Array, name: string) {
  if (!bytes.length || bytes.length > COMMENT_ATTACHMENT_MAX_BYTES) throw tooLarge("Images must be at most 5 MB");
  try {
    const source = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error", animated: false });
    const { format = "", pages = 1, width, height } = await source.metadata();
    if (!["png", "jpeg", "webp"].includes(format) || pages > 1) throw unusable("Only static PNG, JPEG and WebP images are supported");
    if (Math.max(width, height) > MAX_EDGE) throw unusable("Image dimensions are too large");
    const jpeg = format === "jpeg";
    // Start from the original pixels for each of the three possible reductions.
    let target: number | undefined;
    for (let attempt = 0; attempt <= 3; attempt++) {
      const pixels = source.clone().rotate();
      if (target) pixels.resize({ width: target });
      const output = jpeg ? pixels.jpeg({ quality: 85 }) : pixels.png();
      const { data, info } = await output.toBuffer({ resolveWithObject: true });
      if (data.length <= COMMENT_ATTACHMENT_MAX_BYTES) return {
        bytes: data, resized: attempt > 0, name: imageName(name, jpeg), width: info.width, height: info.height,
        mimeType: jpeg ? "image/jpeg" as const : "image/png" as const,
      };
      const ratio = Math.min(0.8, Math.sqrt(COMMENT_ATTACHMENT_MAX_BYTES / data.length) * 0.9);
      target = Math.max(1, Math.floor(info.width * ratio));
    }
    throw tooLarge("Decoded image is too large");
  } catch (error) {
    throw error instanceof CommentImageError ? error : unusable("Invalid or oversized image");
  }
}
const tooLarge = (message: string) => new CommentImageError(413, "image_too_large", message);
const unusable = (message: string) => new CommentImageError(400, "image_invalid", message);

async function imageSession(request: Request) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  return session;
}

async function signedIn(request: Request, message: string) {
  if (!csrfSafe(request)) fail(401, "Cross-site request rejected");
  return await imageSession(request) ?? fail(401, message);
}
export const preflightCommentImage = (request: Request) => signedIn(request, "Sign in to attach an image");

/** The session and the access are checked again inside every transaction. */
function change<T>(request: Request, site: Site, session: Session, work: (q: RbacQuery, viewer: DiscussionViewer) => Promise<T>) {
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    return work(q, discussionViewer(request, site, session));
  });
}

export async function uploadCommentAttachment(
  request: Request, slug: string, rawScope: unknown, file: File, onNormalized?: (resized: boolean) => void,
) {
  const session = await preflightCommentImage(request);
  checkRateLimit(request, Date.now(), `comment-image:${session.userId}`, 60, 20);
  const scope = commentScopeSchema.parse(rawScope), site = await commentSite(slug);
  await assertCanAttach(discussionViewer(request, site, session), scope);
  if (file.size > COMMENT_ATTACHMENT_MAX_BYTES) throw tooLarge("Images must be at most 5 MB");
  const { bytes, resized, ...image } = await normalizeCommentImage(new Uint8Array(await file.arrayBuffer()), file.name);
  const id = createId("cat");
  const reserved = await change(request, site, session, (q, viewer) => reserveImage(q, viewer, scope, { ...image, id, byteSize: bytes.length }, Date.now()));
  if (!reserved) throw new CommentImageError(429, "image_limit", "Too many pending image attachments");
  try {
    await getAttachments().writeCommentAttachment(id, bytes, image.mimeType);
    const stored = await change(request, site, session, (q, viewer) => finishImage(q, viewer, scope, id));
    onNormalized?.(resized);
    return stored;
  } catch (error) {
    await dropImage(rbacQuery, id, Date.now()).catch(() => {});
    throw error;
  }
}

export async function readCommentAttachment(request: Request, slug: string, id: string) {
  const session = await imageSession(request);
  const reader = session ? `user:${session.userId}` : `ip:${clientKey(request)}`;
  checkRateLimit(request, Date.now(), `comment-image-read:${reader}`, 240, 120);
  const { image, ready } = await openImage(rbacQuery, discussionViewer(request, await commentSite(slug), session), id, Date.now());
  if (!ready) fail(404, "Image not found");
  return { attachment: image, bytes: await getAttachments().readCommentAttachment(id) };
}

export async function discardCommentAttachment(request: Request, slug: string, id: string) {
  const session = await signedIn(request, "Sign in to remove an image");
  await change(request, await commentSite(slug), session, async (q, viewer) => {
    if (!(await openImage(q, viewer, id, Date.now())).draft) fail(404, "Image not found");
    await dropImage(q, id, Date.now());
  });
  return { deleted: true };
}

export async function sweepCommentAttachments(dryRun = false) {
  const ids = await rbacTransaction(q => retireImages(q, Date.now(), dryRun));
  let deleted = 0, errors = 0;
  if (!dryRun) for (const id of ids) {
    try {
      await getAttachments().removeCommentAttachment(id);
      await rbacQuery("DELETE FROM comment_attachments WHERE id=$1 AND deleted_at IS NOT NULL", [id]);
      deleted++;
    } catch { errors++; }
  }
  return { candidates: ids.length, deleted, errors };
}
