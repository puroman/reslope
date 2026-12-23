import { json } from "@/lib/api-http";
import {
  COMMENT_ATTACHMENT_MAX_BYTES, preflightCommentImage, readCommentAttachment, uploadCommentAttachment,
} from "@/lib/comments/attachments";
import { commentBytes } from "@/lib/comments/http";
import { fail } from "@/lib/comments/store";
import { CommentImageError } from "@/lib/errors";

export async function uploadImage(request: Request, { slug }: { slug: string }) {
  await preflightCommentImage(request);
  const body = await commentBytes(request, COMMENT_ATTACHMENT_MAX_BYTES, "Image required", () => {
    throw new CommentImageError(413, "image_too_large", "Image request is too large");
  });
  const form = await new Response(body, { headers: request.headers }).formData()
    .catch(() => fail(400, "Invalid multipart image upload"));
  const file = form.get("file"), scope = form.get("scope");
  if ([...form].length !== 2 || !(file instanceof File) || typeof scope !== "string")
    return fail(400, "Expected one image and discussion scope");
  let parsed: unknown;
  try { parsed = JSON.parse(scope); } catch { return fail(400, "Invalid discussion scope"); }
  let resized = false;
  const image = await uploadCommentAttachment(request, slug, parsed, file, value => { resized = value; });
  const response = json(image, 201);
  if (resized) response.headers.set("x-artifact-image-resized", "true");
  return response;
}

export async function downloadImage(request: Request, { slug, id }: { slug: string; id: string }) {
  const { attachment, bytes } = await readCommentAttachment(request, slug, id);
  return new Response(new Uint8Array(bytes), { headers: {
    "Content-Type": attachment.mimeType, "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
  } });
}
