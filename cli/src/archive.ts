import { closeSync, mkdirSync, openAsBlob, openSync, writeFileSync } from "node:fs";
import { lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Unzip, UnzipInflate, zipSync } from "fflate";
import { t } from "./i18n.js";
import { DEFAULT_INLINE_BODY_MAX_BYTES, DEFAULT_UPLOAD_LIMITS, uploadFileKind, type UploadLimits } from "./upload-contract.js";
export { DEFAULT_UPLOAD_LIMITS, DOCUMENT_EXTENSIONS, type UploadLimits } from "./upload-contract.js";

export const oneShotLimit = () => Number(process.env.RESLOPE_ONE_SHOT_LIMIT) || DEFAULT_INLINE_BODY_MAX_BYTES;
export const REJECTED_DIRS = new Set(["node_modules"]);
export const IGNORED_NAMES = new Set(["__MACOSX", "Thumbs.db"]);
export interface WalkedFile { relpath: string; absPath: string; size: number; root?: string }
export const totalSize = (files: WalkedFile[]) => files.reduce((sum, file) => sum + file.size, 0);

export function safeRelativePath(input: string, packagePaths = false) {
  const name = input.normalize("NFC").replaceAll("\\", "/").replace(/^\.\//, "");
  const bad = name.split("/").some(p => !p || p === "." || p === ".." || Buffer.byteLength(p) > 255 ||
    (!packagePaths && (p.startsWith(".") || REJECTED_DIRS.has(p.toLowerCase()))));
  if (bad || /^[a-z]:/i.test(name) || /[\u0000-\u001f\u007f]/.test(name) || Buffer.byteLength(name) > 1024)
    throw new Error(t("Unsafe relative path: {input}", { input }));
  return name;
}

/** The link file and the working folder of a pull belong to this computer, so no server receives them. */
const LOCAL_ONLY = /^\.reslope(\.json$|-pull-)/;
const excluded = (part: string, packages: boolean) => IGNORED_NAMES.has(part) || part === ".DS_Store" || LOCAL_ONLY.test(part) ||
  (!packages && (part.startsWith(".") || REJECTED_DIRS.has(part.toLowerCase())));
/** Whether a directory upload would send this path. */
export const uploads = (relpath: string, packages: boolean) => !relpath.split("/").some(part => excluded(part, packages));

const checks = new WeakMap<Blob, () => Promise<void>>();
/** Rejects with NotReadableError when the file behind this blob has changed since fileBlob opened it. */
export async function assertUnchanged(source: unknown) {
  if (source instanceof Blob) await checks.get(source)?.();
}

// A blob in Bun returns whatever the file holds at that moment, so check around each read.
function guarded(blob: Blob, check: () => Promise<void>): Blob {
  const checked = <T>(read: () => Promise<T>) => async () => {
    await check();
    const value = await read();
    await check();
    return value;
  };
  const { size } = blob, slice = blob.slice.bind(blob), stream = blob.stream.bind(blob);
  Object.defineProperties(blob, Object.fromEntries(Object.entries({
    size,
    arrayBuffer: checked(blob.arrayBuffer.bind(blob)),
    bytes: checked(blob.bytes.bind(blob)),
    text: checked(blob.text.bind(blob)),
    slice: (start?: number, end?: number, type?: string) => guarded(slice(start, end, type), check),
    stream: () => stream().pipeThrough(new TransformStream({ start: check, flush: check })),
  }).map(([name, value]) => [name, { value }])));
  checks.set(blob, check);
  return blob;
}

export async function fileBlob(file: string, root?: string) {
  if (root && await realpath(file) !== file) throw new Error(t("Unsafe path in {root}", { root }));
  const opened = await lstat(file, { bigint: true });
  if (!opened.isFile()) throw new Error(t("Expected a regular file: {file}", { file }));
  return guarded(await openAsBlob(file), async () => {
    const now = await lstat(file, { bigint: true }).catch(() => undefined);
    if (now?.ino !== opened.ino || now.size !== opened.size || now.mtimeNs !== opened.mtimeNs)
      throw new DOMException("The file changed after it was opened", "NotReadableError");
  });
}

export const skippedLastWalk: string[] = [], directoriesLastWalk: string[] = [];
async function scan(root: string, packages: boolean) {
  const files: WalkedFile[] = [], directories: string[] = [], skipped: string[] = [];
  const base = await realpath(root);
  async function visit(dir: string, prefix: string) {
    if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) throw new Error(t("Unsafe directory: {dir}", { dir }));
    for (const name of (await readdir(dir)).sort((a, b) => a.localeCompare(b))) {
      const relpath = prefix + name, absPath = path.join(dir, name);
      if (excluded(name, packages)) { skipped.push(relpath); continue; }
      safeRelativePath(relpath, packages);
      const stat = await lstat(absPath);
      if (stat.isFile()) files.push({ relpath, absPath, size: stat.size, root: base });
      if (stat.isDirectory()) { directories.push(relpath); await visit(absPath, relpath + "/"); }
    }
  }
  await visit(base, "");
  skippedLastWalk.splice(0, Infinity, ...skipped);
  directoriesLastWalk.splice(0, Infinity, ...directories);
  return { files, directories, skipped };
}

export async function walkDir(root: string, packages = false) {
  if (!(await lstat(root)).isDirectory()) throw new Error(t("Expected a directory"));
  return (await scan(root, packages)).files;
}

export type LocalShape =
  | { type: "dir"; root: string; size: number; files: WalkedFile[]; directories?: string[]; skipped?: string[] }
  | { type: "html" | "document" | "zip" | "archive"; file: string; name: string; size: number };

export async function inspect(target: string, packages = false): Promise<LocalShape> {
  // The user may name a link. Links inside a folder are still left out.
  const named = path.resolve(target), file = await realpath(named), stat = await lstat(file);
  if (stat.isDirectory()) {
    const tree = await scan(file, packages);
    if (!tree.files.length && !tree.directories.length) throw new Error(t("{target} is an empty directory", { target }));
    return { type: "dir", root: file, size: totalSize(tree.files), ...tree };
  }
  const name = path.basename(named), ext = path.extname(name).toLowerCase();
  const type = /\.(rar|7z|tar|tar\.gz|tgz)$/i.test(name) ? "archive" : ext && uploadFileKind(name);
  if (type && stat.isFile()) return { type, file, name, size: stat.size };
  throw new Error(t("Unsupported file type {ext}: publish HTML, ZIP/RAR/7z/TAR/TAR.GZ/TGZ, a directory, or a pdf/pptx/ppt/docx/doc document", { ext: ext || "(none)" }));
}

export function preflightTree(files: WalkedFile[], limits: UploadLimits = DEFAULT_UPLOAD_LIMITS) {
  const { maxBytes, maxFileBytes, maxFiles } = limits;
  if (files.length > maxFiles || totalSize(files) > maxBytes || files.some(f => f.size > maxFileBytes))
    throw new Error(t("Project exceeds upload limits: {maxBytes} bytes total, {maxFileBytes} bytes per file, {maxFiles} files", { maxBytes, maxFileBytes, maxFiles }));
  const paths = files.map(f => safeRelativePath(f.relpath));
  if (paths.length === 1 && /\.pdf$/i.test(paths[0])) return;
  if (!paths.some(p => /(^|\/)index\.html$/i.test(p)) && paths.filter(p => /\.html$/i.test(p)).length !== 1)
    throw new Error(t("The project needs an unambiguous HTML entry (prefer index.html). Image-only folders cannot be published independently."));
}

export async function zipFiles(files: WalkedFile[], read = async (f: WalkedFile) => (await fileBlob(f.absPath, f.root)).bytes()) {
  const entries: Record<string, Uint8Array> = Object.create(null);
  for (const file of files) entries[safeRelativePath(file.relpath)] = await read(file);
  return zipSync(entries, { mtime: new Date(2000, 0, 1), level: 6 });
}

export async function extractZip(file: string, limits = DEFAULT_UPLOAD_LIMITS) {
  const root = await mkdtemp(path.join(tmpdir(), "artifact-upload-"));
  const cleanup = () => rm(root, { force: true, recursive: true });
  const files: WalkedFile[] = [], skipped: string[] = [], handles = new Set<number>(), names = new Set<string>();
  let expanded = 0;
  const unzip = new Unzip(entry => {
    const name = entry.name.replaceAll("\\", "/");
    const relpath = safeRelativePath(name.replace(/\/$/, ""), true);
    if (relpath.split("/").some(p => excluded(p, false))) { skipped.push(entry.name); return; }
    if (name.endsWith("/")) return;
    if (files.length >= limits.maxFiles) throw new Error(t("ZIP exceeds {n} files", { n: limits.maxFiles }));
    if (names.has(relpath)) throw new Error(t("Duplicate ZIP path: {relpath}", { relpath }));
    names.add(relpath);
    const item = { relpath, absPath: path.join(root, relpath), size: 0 };
    mkdirSync(path.dirname(item.absPath), { recursive: true });
    const fd = openSync(item.absPath, "wx", 0o600);
    handles.add(fd);
    files.push(item);
    entry.ondata = (error, bytes, final) => {
      if (error) throw error;
      expanded += bytes.length;
      item.size += bytes.length;
      if (expanded > limits.maxBytes || item.size > limits.maxFileBytes) throw new Error(t("ZIP expanded size exceeds upload limits"));
      writeFileSync(fd, bytes);
      if (final) { handles.delete(fd); closeSync(fd); }
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  try {
    for await (const chunk of (await fileBlob(file)).stream()) unzip.push(chunk);
    unzip.push(new Uint8Array(), true);
    if (handles.size) throw new Error(t("Truncated ZIP archive"));
    preflightTree(files, limits);
    return { root, files, skipped, cleanup };
  } catch (error) {
    for (const fd of handles) closeSync(fd);
    await cleanup();
    throw error;
  }
}
