import { createHash, randomUUID } from "node:crypto";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { limits } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacTransaction } from "@/lib/db";
import { compareUploadSessionFiles, insertUploadSession, listUploadSessionsForTarget } from "@/lib/db-uploads";
import { createId } from "@/lib/metadata-model";
import { BadRequestError } from "@/lib/errors";
import { packageJobContext } from "@/lib/package-job-context";
import { packageJobStatus, readablePackageJob } from "@/lib/package-jobs";
import type { PackageProgress } from "@/lib/package-processing";
import { giveUpFailedJob } from "@/lib/packages/jobs";
import { OPERATION_RETENTION_MS } from "@/lib/publishing/operations";
import { getUploads, safeRelativePath } from "@/lib/storage";
import {
  assertUploadClaim, assertUploadComplete, claimUpload, discardUploadSession, getUploadSession, ownerKeyFor, recordUploadedFile, type UploadSession,
} from "@/lib/upload-session";
import { refusesContent, uploadBusy } from "@/lib/uploads";
import { chunkState, JOINED, SEALED } from "@/lib/uploads/chunks";
import { callApi, copyRequestContext, type DispatchOptions } from "./api-dispatch";
import type { PublicationInput } from "./publication-effects";
import { authorizeUpload } from "./upload-access";

export const CHUNK_BYTES = 256 * 1024;
export const ARCHIVE_CHUNK_BYTES = 4 * 1024 * 1024;
const missing = "Upload does not exist or has expired";
function fail(statusCode: number, message: string): never { throw Object.assign(new Error(message), { statusCode }); }
const owner = async (request: Request) => await ownerKeyFor(request) || fail(404, missing);
const open = async (id: string, key: string) => await getUploadSession(id, key) ?? fail(404, missing);
const parts = (upload: UploadSession) => listUploadSessionsForTarget("mcp-parts:" + upload.ownerKey, upload.versionId);
const checksum = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

async function fileDraft(parent: UploadSession, path: string) {
  const title = safeRelativePath(path, parent.packageOptions ? "package" : "website");
  const targetSlug = parent.versionId, ownerKey = "mcp-parts:" + parent.ownerKey;
  const versionId = "mcp_" + sha256hex(targetSlug + ":" + title);
  await open(targetSlug, parent.ownerKey); // The project can expire during authorization.
  const found = await getUploadSession(versionId, ownerKey);
  if (found) return found;
  const draft: UploadSession = { versionId, ownerKey, targetSlug, title, files: [], siteId: createId("site"), createdAt: Date.now() };
  try { await insertUploadSession(draft); return draft; }
  catch (error) {
    const winner = await getUploadSession(versionId, ownerKey);
    if (winner) return winner;
    throw error;
  }
}

async function append(file: UploadSession, receipt: UploadSession["files"][number]) {
  const updated = file.files.concat(receipt);
  if (await compareUploadSessionFiles(file.versionId, file.files, updated)) file.files = updated;
  else if (receipt !== JOINED || !chunkState((await getUploadSession(file.versionId, file.ownerKey))?.files ?? []).joined)
    fail(409, "Concurrent upload; retry the same chunk sequentially");
}

function streamParts(file: UploadSession, signal?: AbortSignal, progress?: PackageProgress, hash?: ReturnType<typeof createHash>) {
  const { chunks } = chunkState(file.files);
  let processed = 0, size = 0;
  return new ReadableStream<Uint8Array>({ async pull(out) {
    signal?.throwIfAborted();
    await progress?.({ stage: "assembling", processed, total: chunks.length });
    const item = chunks[processed++];
    if (!item) return out.close();
    const bytes = await getUploads().read(file.siteId, file.versionId, item.relpath);
    if (hash) {
      if (bytes.length !== item.bytes || (item.sha256 && checksum(bytes) !== item.sha256)) throw new BadRequestError("Stored upload chunk failed integrity verification; upload again");
      size += bytes.length;
      if (size > limits.archiveMaxBytes) throw new BadRequestError("Archive exceeds the compressed upload limit");
      hash.update(bytes);
    }
    out.enqueue(bytes);
  } });
}

export async function writeBinaryChunk(request: Request, versionId: string, path: string, index: number, data: Buffer, final: boolean) {
  if (data.length > ARCHIVE_CHUNK_BYTES || !Number.isSafeInteger(index) || index < 0) throw new BadRequestError("Invalid chunk index or size");
  const parent = await open(versionId, await owner(request));
  await authorizeUpload(request, parent, missing);
  const archive = parent.packageOptions?.source === "archive";
  if (archive && path !== "original") throw new BadRequestError("Archive chunks must use path original");
  async function receive() {
    if (archive && parent.files.length) throw new BadRequestError("The uploaded archive is immutable; start a new session to change it");
    const file = await fileDraft(parent, path);
    const { chunks, sealed, joined, bytes } = chunkState(file.files);
    const nextIndex = chunks.length;
    function reject(code: string, error: string): never {
      throw Object.assign(new Error(error), { statusCode: 409, data: { error, status: 409, code, nextIndex, retryable: false } });
    }
    const storage = getUploads();
    if (index < nextIndex) {
      const stored = await storage.read(file.siteId, file.versionId, chunks[index].relpath);
      if (!data.equals(stored)) reject("chunk_mismatch", "This chunk index already contains different bytes; cancel the upload and start over to change it");
    } else {
      const total = bytes + data.length;
      if (archive && total > limits.archiveMaxBytes) throw new BadRequestError("Archive exceeds the compressed upload limit");
      if (sealed) reject("file_finalized", "File already finalized in this upload; cancel the upload and start over to change it");
      if (index !== nextIndex) reject("chunk_index", "Wrong chunk index; send the next chunk at nextIndex");
      const cap = Math.max(2000, Math.ceil(Math.min(limits.maxBytes, limits.maxFileBytes) / CHUNK_BYTES));
      if (index >= cap) throw new BadRequestError(`Too many chunks for one file (limit ${cap}); cancel and restart using ${CHUNK_BYTES}-byte chunks`);
      if (total > limits.maxBytes) throw new BadRequestError("The whole project exceeds the deployment limit");
      if (total > limits.maxFileBytes) throw new BadRequestError("File exceeds the deployment limit");
      const relpath = randomUUID() + ".part";
      await storage.writeFileToVersion(file.siteId, file.versionId, relpath, data);
      await append(file, { relpath, bytes: data.length, sha256: checksum(data) });
    }
    const state = chunkState(file.files);
    if (final) {
      if (state.chunks.length !== index + 1) throw new BadRequestError("Chunk count mismatch");
      if (!sealed) await append(file, SEALED);
      if (!archive && !joined) {
        await callApi(request, "upload_file", { versionId, file: file.title!, raw: streamParts(file, request.signal) });
        await append(file, JOINED);
      }
    }
    return { path, nextIndex: state.chunks.length, bytes: state.bytes, complete: final };
  }
  return archive ? claimUpload(parent, receive) : receive();
}

export async function archiveParts(parent: UploadSession) {
  if (parent.packageOptions?.source !== "archive") return null;
  const file = (await parts(parent)).find(part => part.title === "original");
  if (file && !chunkState(file.files).sealed) throw new BadRequestError("The archive upload is incomplete; resume uploading before submitting");
  return file ?? null;
}

export async function assembleArchive(parent: UploadSession, progress?: PackageProgress) {
  const file = await archiveParts(parent);
  if (!file || parent.files.some(entry => entry.relpath === PACKAGE_ORIGINAL)) return;
  const digest = createHash("sha256");
  const stream = streamParts(file, undefined, progress, digest);
  const bytes = await getUploads("package").writeStreamToVersion(parent.siteId, parent.versionId, PACKAGE_ORIGINAL, stream);
  await recordUploadedFile(parent, PACKAGE_ORIGINAL, bytes, digest.digest("hex"));
}

export async function cancelUpload(request: Request, id: string) {
  const key = await owner(request);
  const assertIdle = async () => {
    const job = await packageJobStatus(id, key);
    if (job && job.status !== "failed") fail(409, "Submitted package processing cannot be cancelled; inspect upload_status");
  };
  await assertIdle();
  const upload = await open(id, key);
  // Only inside the context can an upload be claimed that has a job, here a failed one.
  return packageJobContext.run({ versionId: id, lease: "", publicationEffects: false }, () => claimUpload(upload, async () => {
    // Waits for a submission that is still being saved. No later one gets past the claim, and a retry comes first or not at all.
    await rbacTransaction(async q => {
      await assertUploadClaim(q);
      const operation = await giveUpFailedJob(q, id, key);
      await assertIdle();
      if (operation) await q("DELETE FROM publish_operations WHERE id=$1 AND lease=$2 AND state='running' AND owner_key=$3",
        [operation.id, operation.lease, key]);
      // Only an upload opening saves this exact answer. A published version also has a slug. The time only keeps the search short.
      await q(`DELETE FROM publish_operations WHERE expires_at BETWEEN $3 AND $4
        AND owner_key=$1 AND state='completed' AND http_status=201 AND result=$2`,
      [key, JSON.stringify({ versionId: id }), Date.now(), upload.createdAt + OPERATION_RETENTION_MS]);
    });
    if (!await discardUploadSession(id)) throw uploadBusy();
    return { cancelled: true };
  }));
}

type Commit = Pick<PublicationInput, "title" | "official" | "draft" | "visibility" | "capabilities"> & { expectedVersion?: string; targetSlug?: string | null };
export async function commitUpload(request: Request, versionId: string, options: Commit = {}, dispatch?: DispatchOptions) {
  const { expectedVersion, targetSlug, ...body } = options;
  const key = await owner(request);
  const upload = await packageJobStatus(versionId, key) ?? await open(versionId, key);
  if (targetSlug !== undefined && targetSlug !== (upload.targetSlug ?? null)) throw new BadRequestError("Upload target does not match this operation");
  if ("status" in upload) return readablePackageJob(request, upload);
  const query: Record<string, string> = expectedVersion ? { expected_version: expectedVersion } : {};
  if (upload.packageOptions) query.async = "1";
  if (upload.packageOptions?.source === "archive") await archiveParts(upload);
  else {
    const finished = new Set(upload.files.map(file => file.relpath));
    if ((await parts(upload)).some(part => !finished.has(part.title!) || !chunkState(part.files).joined))
      throw new BadRequestError("Every uploaded file must finish with final:true before publishing");
  }
  const [file] = upload.files;
  if (upload.packageOptions || upload.files.length !== 1 || !/\.(docx?|pptx?|zip)$/i.test(file.relpath))
    return callApi(request, "upload_commit", { versionId, body, query }, dispatch);

  const discard = () => discardUploadSession(versionId).catch(error => console.error("[upload] cleanup", error));
  try {
    return await claimUpload(upload, async () => {
      await assertUploadComplete(upload);
      if (file.bytes > limits.inlineUploadMaxBytes - 4096) throw new BadRequestError("Office/ZIP processing exceeds the single-request limit; the upload has been discarded. Convert Office to PDF or start a new upload with an unpacked web tree");
      const form = new FormData(), slug = upload.targetSlug ?? undefined;
      const bytes = await getUploads().read(upload.siteId, versionId, file.relpath);
      form.set("mode", /\.zip$/i.test(file.relpath) ? "zip" : "file");
      form.set("file", new Blob([Buffer.from(bytes)]), file.relpath.split("/").pop()!);
      const title = body.title ?? upload.title;
      if (title) form.set("title", title);
      for (const field of ["official", "draft", "capabilities"] as const) if (body[field] !== undefined) form.set(field, JSON.stringify(body[field]));
      const source = copyRequestContext(request, new Request(request.url, { headers: request.headers, signal: request.signal }));
      if (upload.tenantId) source.headers.set("x-artifact-tenant", upload.tenantId);
      const result = await callApi(source, slug ? "update" : "publish", { slug, body: form, query }, dispatch);
      await discard();
      return result;
    });
  } catch (error) {
    if (refusesContent(error) && !request.headers.has("idempotency-key")) await discard();
    throw error;
  }
}
