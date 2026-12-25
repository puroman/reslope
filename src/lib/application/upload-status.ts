import { errorResponse, json } from "@/lib/api-http";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { listUploadSessionsForTarget } from "@/lib/db-uploads";
import { packageJobStatus, readablePackageJob } from "@/lib/package-jobs";
import { OperationError } from "@/lib/publish-operation";
import { resolveSession } from "@/lib/session";
import { getUploadSession, ownerKeyFor, UPLOAD_SESSION_TTL_MS, type UploadSession } from "@/lib/upload-session";
import { chunkState } from "@/lib/uploads/chunks";
import { cancelUpload } from "./staged-upload";
import { assertUploadOrigin } from "./upload-access";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";

/** What a client needs to continue a file that it was sending in chunks. */
function partialFile({ title: path, files }: UploadSession) {
  const { chunks, bytes, sealed, joined } = chunkState(files);
  return { chunks: chunks.map(({ bytes, sha256 }) => ({ bytes, sha256 })), path, nextIndex: chunks.length, bytes, sealed, finalized: joined };
}

export async function GET(request: Request, context: { params: Promise<{ versionId: string }> }): Promise<Response> {
  try {
    await assertPresentedBearerAlive(request, await resolveSession(request));
    const { versionId } = await context.params, owner = await ownerKeyFor(request);
    const job = await packageJobStatus(versionId, owner);
    if (job) return json(await readablePackageJob(request, job));
    const upload = await getUploadSession(versionId, owner);
    if (!upload) return json({ error: "Upload session not found or expired", code: "upload_not_found" }, 404);
    const parts = await listUploadSessionsForTarget(`mcp-parts:${upload.ownerKey}`, versionId);
    return json({
      partialFiles: parts.map(partialFile), versionId, status: "uploading",
      files: upload.files.map(file => file.relpath === PACKAGE_ORIGINAL ? { ...file, relpath: "original" } : file),
      expiresAt: upload.createdAt + UPLOAD_SESSION_TTL_MS,
    });
  } catch (error) {
    return error instanceof OperationError ? json({ error: error.message, code: error.code }, error.statusCode) : errorResponse(error);
  }
}

/** Gives up an open upload. Where this caller has none, the answer is the same whether or not someone else does. */
export async function DELETE(request: Request, context: { params: Promise<{ versionId: string }> }): Promise<Response> {
  try {
    const { versionId } = await context.params, owner = await ownerKeyFor(request);
    const upload = await getUploadSession(versionId, owner), job = await packageJobStatus(versionId, owner);
    await assertUploadOrigin(request, upload ?? job ?? {});
    if (job?.status === "completed") return json({ cancelled: false });
    return json(await cancelUpload(request, versionId).catch(error => {
      if (error.statusCode === 404) return { cancelled: false };
      throw error;
    }));
  } catch (error) { return errorResponse(error); }
}
