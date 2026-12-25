import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { fileBlob, safeRelativePath, uploads, walkDir } from "./archive.js";
import { ApiError, type ReslopeClient } from "./client.js";
import { t } from "./i18n.js";
import { fileHash } from "./recovery.js";

/** Ties a local folder to one remote artifact. Uploads leave it out, so the link stays local. */
export const LINK_FILE = ".reslope.json";
export interface Link {
  base: string; slug: string; versionId: string; kind?: string;
  /** SHA-256 of each file at the last push or pull. The CLI up to 0.3.0 did not write it. */
  files?: Record<string, string>;
}
export type LocalFiles = Map<string, { absPath: string; sha256: string }>;
export type ZipEntries = Map<string, Uint8Array>;
export interface Changes { changed: string[]; added: string[]; removed: string[] }

export async function readLink(dir: string): Promise<Link | undefined> {
  let text: string;
  try { text = await readFile(path.join(dir, LINK_FILE), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  const link = JSON.parse(text) as Partial<Link>;
  if (typeof link.base !== "string" || typeof link.slug !== "string" || typeof link.versionId !== "string" ||
      (link.files !== undefined && (typeof link.files !== "object" || !link.files || Array.isArray(link.files))))
    throw new Error(t("{file} is not a valid link file", { file: path.join(dir, LINK_FILE) }));
  return link as Link;
}

const serialize = (link: Link) => JSON.stringify(link, null, 2) + "\n";
export const writeLink = (dir: string, link: Link) => writeFile(path.join(dir, LINK_FILE), serialize(link));

/** Whether `pull [name]` means a folder that is already linked. A slug never contains a slash or starts with a dot. */
export async function inPlace(name?: string) {
  if (name === undefined || /^\.|[\\/]/.test(name)) return true;
  return (await lstat(path.join(name, LINK_FILE)).catch(() => undefined))?.isFile() ?? false;
}

/** Files a push sends: the folder itself, or its only file for a document artifact. */
export async function pushTarget(dir: string, kind?: string) {
  if (kind !== "document") return dir;
  const visible = async (folder: string) => (await readdir(folder, { withFileTypes: true })).filter(entry => !entry.name.startsWith("."));
  // A pulled document has the server's viewer page beside it and the document itself in original/.
  const pulled = (await visible(dir)).some(entry => entry.isDirectory() && entry.name === "original");
  const folder = pulled ? path.join(dir, "original") : dir;
  const files = (await visible(folder)).filter(entry => entry.isFile());
  if (files.length !== 1) throw new Error(t("A document artifact needs exactly one file in {dir}", { dir: folder }));
  return path.join(folder, files[0].name);
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** Whether the server takes hidden files and node_modules in a folder of this kind. */
export const packagePaths = async (c: ReslopeClient, kind = "folder") => kind === "folder" && (await c.uploadLimits()).packagePaths === 1;

/** The files a push would send, with their digests. */
export async function localFiles(dir: string, packages: boolean): Promise<LocalFiles> {
  const files: LocalFiles = new Map();
  for (const { relpath, absPath, root } of await walkDir(await realpath(dir), packages))
    files.set(safeRelativePath(relpath, packages), { absPath, sha256: await fileHash(absPath, await fileBlob(absPath, root)) });
  return files;
}

/** `limit`: the most bytes that all files together may take. It is checked before a file is unpacked. One that is stored as it is has its packed size, whatever the archive says, and each counts as a kilobyte or more. */
export function unzip(zip: Uint8Array, limit = Infinity): ZipEntries {
  const entries: ZipEntries = new Map();
  let total = 0;
  const filter = ({ size, originalSize }: { size: number; originalSize: number }) => {
    if ((total += Math.max(size, originalSize, 1000)) > limit) throw new Error(t("The files in the ZIP are too large"));
    return true;
  };
  for (const [name, bytes] of Object.entries(unzipSync(zip, { filter }))) {
    if (name.endsWith("/")) continue;
    const relpath = safeRelativePath(name, true);
    if (entries.has(relpath)) throw new Error(t("Duplicate ZIP path: {relpath}", { relpath }));
    entries.set(relpath, bytes);
  }
  return entries;
}

export const sentFiles = <T>(files: Map<string, T>, packages: boolean) => new Map([...files].filter(([relpath]) => uploads(relpath, packages)));
export const digests = (files: LocalFiles | ZipEntries): Record<string, string> =>
  Object.fromEntries([...files].map(([relpath, file]) => [relpath, file instanceof Uint8Array ? sha256(file) : file.sha256]));

/** What the folder held at the last push or pull. A link file without that record is compared with the linked version itself. */
export async function baseline(c: ReslopeClient, link: Link, packages: boolean) {
  if (link.files) return link.files;
  try { return digests(sentFiles(unzip((await c.export(link.slug, link.versionId)).zip), packages)); }
  catch (error) {
    if (!(error instanceof ApiError && [403, 404].includes(error.status))) throw error;
    throw new Error(t("An older reslope linked this folder without recording its files, and version {id} cannot be downloaded to compare. Whether the folder changed is unknown: {message}", { id: link.versionId, message: error.message }), { cause: error });
  }
}

export function changesIn(local: Map<string, { sha256: string }>, recorded: Record<string, string>): Changes {
  const before = new Map(Object.entries(recorded)), names = [...local.keys()];
  return {
    changed: names.filter(name => before.has(name) && before.get(name) !== local.get(name)!.sha256),
    added: names.filter(name => !before.has(name)),
    removed: [...before.keys()].filter(name => !local.has(name)),
  };
}

/** Writes an export into a new or empty folder. */
export async function unpack(entries: ZipEntries, dir: string) {
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw new Error(t("{dir} is not empty: choose a new folder", { dir }));
  for (const [relpath, bytes] of entries) {
    const file = path.join(dir, relpath);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
  }
}

const isHidden = (relpath: string) => relpath.split("/").some(part => part.startsWith("."));
const existing = (file: string) => lstat(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });

/**
 * Makes a linked folder hold `incoming`, and its link name that version. Everything is written next to the old files
 * first and then renamed, so a failure can be undone. Returns the hidden files left in place that `incoming` lacks.
 */
export async function replaceFiles(dir: string, local: LocalFiles, incoming: ZipEntries, link: Link): Promise<string[]> {
  const root = await realpath(dir), files = digests(incoming);
  const write = [...incoming.keys()].filter(name => local.get(name)?.sha256 !== files[name]);
  const gone = [...local.keys()].filter(name => !incoming.has(name)), kept = gone.filter(isHidden);
  const working = await mkdtemp(path.join(root, ".reslope-pull-"));
  const fresh = path.join(working, "new"), old = path.join(working, "old"), undo: (() => Promise<unknown>)[] = [];
  async function setAside(name: string) {
    const from = local.get(name)!.absPath, to = path.join(old, name);
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
    undo.push(async () => { await mkdir(path.dirname(from), { recursive: true }); await rename(to, from); });
    for (let folder = path.dirname(from); folder !== root; folder = path.dirname(folder))
      if (!await rmdir(folder).then(() => true, () => false)) break;
  }
  async function place(name: string) {
    const parts = name.split("/"), target = path.join(root, name);
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = path.join(root, ...parts.slice(0, depth)), found = await existing(folder);
      // A link could lead out of the folder.
      if (found && !found.isDirectory()) throw new Error(t("{path} is in the way", { path: folder }));
      if (!found) { await mkdir(folder); undo.push(() => rmdir(folder)); }
    }
    if (await existing(target)) throw new Error(t("{path} is in the way", { path: target }));
    await rename(path.join(fresh, name), target);
    undo.push(() => rm(target));
  }
  try {
    await unpack(new Map(write.map(name => [name, incoming.get(name)!])), fresh);
    await writeLink(working, { ...link, files });
    for (const name of [...gone.filter(name => !isHidden(name)), ...write.filter(name => local.has(name))]) await setAside(name);
    for (const name of write) await place(name);
    await rename(path.join(working, LINK_FILE), path.join(root, LINK_FILE));
  } catch (error) {
    const reason = (error as Error).message;
    try { for (const step of undo.reverse()) await step(); }
    catch (failure) {
      throw new Error(t("The pull failed ({reason}) and could not be undone ({failure}). The folder holds files of both versions. Your earlier files that are missing from it are in {old}. The link still names the earlier version.", { reason, failure: (failure as Error).message, old }));
    }
    await rm(working, { recursive: true, force: true });
    throw new Error(t("The pull failed and the folder is as it was: {reason}", { reason }));
  }
  await rm(working, { recursive: true, force: true }).catch(() => {});
  return kept;
}
