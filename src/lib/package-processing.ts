import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createGunzip } from "node:zlib";
import { readArchive } from "@/lib/archives/reader-output";
import { limits } from "@/lib/config";
import { BadRequestError } from "@/lib/errors";
import { packagePath, validatePackageEntries, writePackageDirectory } from "@/lib/package-directory";
import { assertFormat, packageTree } from "@/lib/packages/archive";
import type { Progress } from "@/lib/packages/jobs";
import { getStorage, getUploads } from "@/lib/storage";
import type { UploadSession } from "@/lib/upload-session";
import { assertComplete } from "@/lib/uploads";
import { translatorFor, type Locale } from "@reslope/contracts/i18n";
import { archiveFormat, isPackageInternal, PACKAGE_ORIGINAL, packageTitle, type ArchiveFormat, type PackageFile, type PackageMeta } from "@reslope/contracts/package-contract";

const SLICE_BYTES = 1024 * 1024;
const READER_TIMEOUT_MS = 120_000;
const MAX_UNPACKING = 2;
export type PackageProgress = (progress: Progress) => Promise<void>;
type LocalFile = PackageFile & { local: string };

/** Reads a stored file in slices, so that a large one never sits in memory. */
export function versionStream(siteId: string, versionId: string, file: string, size: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    async pull(controller) {
      if (sent >= size) return controller.close();
      const { bytes, total } = await getStorage("package").readRange(siteId, versionId, file, sent, Math.min(size, sent + SLICE_BYTES) - 1);
      if (!bytes.length || total !== size) throw new Error("Stored file changed during read");
      sent += bytes.length;
      controller.enqueue(bytes);
    },
  });
}

/** Stores the files of a package and its page. Running it again after a failure gives the same tree. */
export async function preparePackage(upload: UploadSession, locale: Locale = "en", progress: PackageProgress = async () => {}): Promise<PackageMeta> {
  await progress({ stage: "validating", processed: 0 });
  const meta = upload.packageOptions!.source === "folder" ? await checkFolder(upload, progress) : await unpack(upload, progress);
  if (!meta.files.length && !meta.directories.length) throw new BadRequestError(`The ${meta.source} contains no files or folders`);
  await progress({ stage: "publishing", processed: meta.files.length, total: meta.files.length });
  const t = translatorFor(locale);
  await writePackageDirectory(upload.siteId, upload.versionId, meta, upload.title || meta.archive?.name || packageTitle(meta.files.map(file => file.path), t("Files")), t);
  return meta;
}

async function checkFolder({ siteId, versionId, files: receipts, packageOptions }: UploadSession, progress: PackageProgress): Promise<PackageMeta> {
  const storage = getStorage("package"), files: PackageFile[] = [];
  for (const { relpath, bytes } of receipts) {
    if (await storage.sizeOf(siteId, versionId, relpath) !== bytes) throw new BadRequestError("Uploaded file does not match its receipt");
    files.push({ path: packagePath(relpath), size: bytes });
    await progress({ stage: "validating", processed: files.length, total: receipts.length });
  }
  assertComplete(receipts, (await storage.list(siteId, versionId)).filter(stored => !isPackageInternal(stored)));
  const directories = (packageOptions!.directories ?? []).map(packagePath);
  validatePackageEntries(files, directories);
  return { source: "folder", files, directories, ignored: [] };
}

let unpacking = 0;
async function unpack(upload: UploadSession, progress: PackageProgress): Promise<PackageMeta> {
  if (unpacking >= MAX_UNPACKING) throw Object.assign(new Error("Archive processing is busy; retry shortly"), { statusCode: 503 });
  unpacking++;
  let workspace: string | undefined;
  try {
    const receipt = upload.files.find(file => file.relpath === PACKAGE_ORIGINAL);
    if (!receipt?.sha256 || receipt.bytes > limits.archiveMaxBytes) throw new BadRequestError("Upload the original archive before committing");
    const name = upload.packageOptions!.name!, format = archiveFormat(name)!, { bytes: size, sha256 } = receipt;
    workspace = await mkdtemp(path.join(tmpdir(), "artifact-archive-"));
    const original = path.join(workspace, "input");
    await fetchOriginal(upload, original, size, sha256);
    await assertReadable(original, format, size);

    await progress({ stage: "extracting", processed: 0 });
    const { files, directories, ignored } = await extract(original, workspace, format);
    validatePackageEntries(files, directories);
    await storeFiles(upload, files, progress);
    return { source: "archive", files: files.map(file => ({ path: file.path, size: file.size })), directories, ignored, archive: { name, format, size, sha256 } };
  } finally {
    unpacking--;
    if (workspace) await rm(workspace, { recursive: true, force: true });
  }
}

const localCopy = (file: string) => createWriteStream(file, { flags: "wx", mode: 0o600 });

async function fetchOriginal({ siteId, versionId }: UploadSession, target: string, size: number, sha256: string): Promise<void> {
  const hash = createHash("sha256");
  const stored = versionStream(siteId, versionId, PACKAGE_ORIGINAL, size) as NodeReadableStream<Uint8Array>;
  await pipeline(Readable.fromWeb(stored), async function* (chunks: AsyncIterable<Uint8Array>) {
    for await (const chunk of chunks) { hash.update(chunk); yield chunk; }
  }, localCopy(target));
  if (hash.digest("hex") !== sha256) throw new BadRequestError("Original archive does not match its upload receipt");
}

async function assertReadable(original: string, format: ArchiveFormat, size: number): Promise<void> {
  const file = await open(original, "r");
  try {
    await assertFormat(format, size, async (offset, length) => (await file.read(Buffer.alloc(length), 0, length, offset)).buffer);
  } finally { await file.close(); }
  if (format !== "tar.gz") return;
  // The archive reader counts the files, not the padding between them.
  const cap = limits.maxBytes + limits.maxFiles * 2 * 4096 + SLICE_BYTES;
  let expanded = 0;
  const count = new Writable({ write(chunk: Buffer, _encoding, next) {
    expanded += chunk.length;
    next(expanded > cap ? new BadRequestError("Compressed TAR exceeds its container size limit") : null);
  } });
  await pipeline(createReadStream(original), createGunzip(), count, { signal: AbortSignal.timeout(READER_TIMEOUT_MS) }).catch(error => {
    throw error instanceof BadRequestError ? error : new BadRequestError("Invalid, truncated or timed-out gzip stream; recreate the TAR.GZ archive and try again");
  });
}

/** The archive reader is a separate process with nothing but the archive, its limits and a bare environment. */
function startReader(original: string, format: ArchiveFormat) {
  // Twice the number of files leaves room for the system files, which do not count.
  const args = [original, limits.maxFiles * 2, limits.maxFileBytes, limits.maxBytes, format].map(String);
  const reader = spawn(path.resolve(limits.archiveReader), args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, LANG: process.platform === "linux" ? "C.UTF-8" : "en_US.UTF-8" },
  });
  const timeout = setTimeout(() => reader.kill("SIGKILL"), READER_TIMEOUT_MS);
  let reason = "";
  reader.stderr.on("data", chunk => { reason = (reason + chunk).slice(0, 4096); });
  const finished = new Promise<void>((resolve, reject) => {
    reader.once("error", () => reject(new Error("Archive reader is unavailable; build scripts/archive/build.sh")));
    reader.once("close", code => code === 0 ? resolve() : reject(new BadRequestError(reason.trim() || "Archive extraction failed or exceeded its resource limit")));
  });
  const settled = finished.catch(() => {});
  return {
    output: reader.stdout, finished,
    async stop() {
      clearTimeout(timeout);
      reader.kill("SIGKILL");
      reader.stdout.destroy();
      reader.stderr.destroy();
      await Promise.race([settled, delay(5000, undefined, { ref: false })]);
    },
  };
}

async function extract(original: string, workspace: string, format: ArchiveFormat) {
  const reader = startReader(original, format), tree = packageTree<LocalFile>(limits.maxFiles);
  let entries = 0;
  try {
    for await (const entry of readArchive(reader.output, reader.finished, limits.maxFileBytes)) {
      const kept = tree.admit(entry.path, entry.directory);
      if (kept === null) continue;
      const local = path.join(workspace, `entry-${entries++}`);
      await pipeline(entry.body, localCopy(local));
      tree.add({ path: kept, size: entry.size, local });
    }
  } finally { await reader.stop(); }
  return tree.finish();
}

async function storeFiles({ siteId, versionId }: UploadSession, files: LocalFile[], progress: PackageProgress): Promise<void> {
  const stage = "uploading_preview_files", total = files.length, waiting = files.values();
  await progress({ stage, processed: 0, total });
  let processed = 0, failure: { error: unknown } | undefined;
  // Every worker ends before a failure is reported: the caller may remove the files right after.
  await Promise.all(Array.from({ length: limits.packageUploadConcurrency }, async () => {
    for (const { path: target, local } of waiting) {
      if (failure) return;
      const source = createReadStream(local);
      try {
        await getUploads("package").writeStreamToVersion(siteId, versionId, target, Readable.toWeb(source) as ReadableStream<Uint8Array>);
        await progress({ stage, processed: ++processed, total });
      } catch (error) { failure ??= { error }; } finally { source.destroy(); }
    }
  }));
  if (failure) throw failure.error;
}
