import { errorResponse, json } from "@/lib/api-http";
import { BadRequestError } from "@/lib/errors";
import { checkUploadRateLimit } from "@/lib/ratelimit";
import { getUploadSession, ownerKeyFor } from "@/lib/upload-session";
import { timeUpload, traceUpload, uploadBytes } from "@/lib/upload-timing";
import { ARCHIVE_CHUNK_BYTES, writeBinaryChunk } from "./staged-upload";
import { assertUploadOrigin } from "./upload-access";

const tooLarge = () => Object.assign(new Error("Upload chunk exceeds 4 MiB"), { statusCode: 413 });

export async function PUT(request: Request, context: { params: Promise<{ versionId: string }> }): Promise<Response> {
  const { versionId } = await context.params;
  return traceUpload(request, versionId, () => receiveChunk(request, versionId).catch(errorResponse));
}

async function receiveChunk(request: Request, versionId: string): Promise<Response> {
  checkUploadRateLimit(request);
  const upload = await timeUpload("auth", async () => getUploadSession(versionId, await ownerKeyFor(request)));
  if (!upload) return json({ error: "Upload session not found or expired", code: "upload_not_found" }, 404);
  await assertUploadOrigin(request, upload);
  if (upload.packageOptions?.source !== "archive") throw new BadRequestError("Chunk uploads require an archive package");
  const query = new URL(request.url).searchParams, index = query.get("index") ?? "", final = query.get("final") ?? "";
  if (!/^\d+$/.test(index) || !/^[01]$/.test(final)) throw new BadRequestError("Invalid chunk index or final flag");
  if (Number(request.headers.get("content-length")) > ARCHIVE_CHUNK_BYTES) throw tooLarge();
  const { body } = request;
  if (!body) throw new BadRequestError("The request has no body");
  const chunk = await timeUpload("body", async () => {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of body) {
      size += part.length;
      uploadBytes(size);
      if (size > ARCHIVE_CHUNK_BYTES) throw tooLarge();
      parts.push(part);
    }
    return Buffer.concat(parts);
  });
  return json(await timeUpload("receive", () => writeBinaryChunk(request, versionId, "original", Number(index), chunk, final === "1")));
}
