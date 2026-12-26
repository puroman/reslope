import { createHash } from "node:crypto";
import { errorResponse, json } from "@/lib/api-http";
import { limits } from "@/lib/config";
import { listUploadSessionsForTarget } from "@/lib/db-uploads";
import { BadRequestError } from "@/lib/errors";
import { packagePath } from "@/lib/package-directory";
import { checkUploadRateLimit } from "@/lib/ratelimit";
import { getUploads, safeRelativePath } from "@/lib/storage";
import {
  admitUploadedFile, assertSessionRoom, beginUploadedFile, claimUpload, getUploadSession, ownerKeyFor, recordUploadedFile, type UploadSession,
} from "@/lib/upload-session";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { assertUploadOrigin, authorizeUpload, uploadGone } from "./upload-access";

export async function PUT(request: Request, context: { params: Promise<{ versionId: string; relpath: string[] }> }): Promise<Response> {
  try {
    checkUploadRateLimit(request);
    const { versionId, relpath } = await context.params;
    const upload = await getUploadSession(versionId, await ownerKeyFor(request));
    if (!upload) throw uploadGone();
    await assertUploadOrigin(request, upload);
    await authorizeUpload(request, upload);
    if (!request.body) return json({ error: "The request has no body" }, 400);
    return await receiveUploadedFile(request, upload, relpath.join("/"));
  } catch (error) { return errorResponse(error); }
}

/** The caller has checked who sends the file. */
export async function receiveUploadedFile(request: Request, upload: UploadSession, requested: string): Promise<Response> {
  const { packageOptions } = upload, body = request.body!, declared = Number(request.headers.get("content-length"));
  if (!packageOptions) return json(await storeFile(upload, safeRelativePath(requested), body, declared));
  if (packageOptions.source === "folder") return json(await claimUpload(upload, () => storeFile(upload, packagePath(requested), body, declared)));
  return json(await claimUpload(upload, async () => {
    if (requested !== "original") throw new BadRequestError("Use the original archive upload path");
    if ((await listUploadSessionsForTarget(`mcp-parts:${upload.ownerKey}`, upload.versionId)).length) {
      throw new BadRequestError("This archive uses chunk uploads; resume its chunks or start a new session");
    }
    return upload.files.length ? repeatArchive(upload, body) : storeFile(upload, PACKAGE_ORIGINAL, body, declared);
  }));
}

function meter(cap: number, refusal: string) {
  const hash = createHash("sha256");
  let bytes = 0;
  return {
    add(chunk: Uint8Array) {
      bytes += chunk.byteLength;
      if (bytes > cap) throw new BadRequestError(refusal);
      hash.update(chunk);
    },
    bytes: () => bytes,
    sha256: () => hash.digest("hex"),
  };
}

async function storeFile(upload: UploadSession, relpath: string, body: ReadableStream<Uint8Array>, declared: number) {
  const { siteId, versionId, packageOptions } = upload;
  const archive = packageOptions?.source === "archive", tooLarge = "The uploaded file exceeds its size limit";
  const cap = archive ? limits.archiveMaxBytes : limits.maxFileBytes;
  if (declared > cap) throw new BadRequestError(tooLarge);
  if (!archive && declared > 0) assertSessionRoom({ files: upload.files.filter(file => file.relpath !== relpath) }, declared);
  await beginUploadedFile(upload, relpath);
  const received = meter(cap, tooLarge);
  const checked = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) { received.add(chunk); out.enqueue(chunk); },
    flush: () => admitUploadedFile(upload, relpath, received.bytes(), !!packageOptions),
  }));
  const bytes = await getUploads(packageOptions ? "package" : "website").writeStreamToVersion(siteId, versionId, relpath, checked);
  await recordUploadedFile(upload, relpath, bytes, received.sha256());
  return { relpath, bytes };
}

/** A client that lost the answer sends the archive again. The same bytes get the same answer. */
async function repeatArchive({ files }: UploadSession, body: ReadableStream<Uint8Array>) {
  const stored = files.find(file => file.relpath === PACKAGE_ORIGINAL)!;
  const received = meter(limits.archiveMaxBytes, "Archive exceeds its size limit");
  for await (const chunk of body) received.add(chunk);
  if (stored.bytes !== received.bytes() || stored.sha256 !== received.sha256()) {
    throw new BadRequestError("The uploaded archive is immutable; start a new session to change it");
  }
  return { relpath: PACKAGE_ORIGINAL, bytes: stored.bytes };
}
