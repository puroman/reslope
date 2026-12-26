import type { Translator } from "@reslope/contracts/i18n";
import { archiveFormat, type PackageOptions } from "@reslope/contracts/package-contract";
import { BROWSER_INLINE_PAYLOAD_MAX_BYTES, supportsChunkedSingleFile, uploadFileKind } from "@reslope/contracts/upload-contract";
import { UploadProblem } from "./problem";

export interface PickedFile { path: string; file: File }
/** What a person chose: loose files, or a folder with the directories the browser told us about. A `site` opens at its own first page and not at a list of its files. */
export interface Picked { files: PickedFile[]; folder?: { name?: string; directories: string[]; site?: true } }

const SYSTEM_NAMES = [".DS_Store", "Thumbs.db", "__MACOSX"];
export const isSafePath = (path: string) => !path.includes("\\") && path.split("/").every(part => part && part !== "." && part !== "..");
const isSystemPath = (path: string) => isSafePath(path) && path.split("/").some(part => SYSTEM_NAMES.includes(part));

export const isEmpty = ({ files, folder }: Picked) => !files.length && !folder?.directories.length;
export const sizeOf = ({ files }: Picked) => files.reduce((sum, { file }) => sum + file.size, 0);

export function fmtBytes(bytes: number): string {
  const kilobytes = bytes / 1024;
  if (kilobytes < 1) return `${bytes} B`;
  return kilobytes < 1024 ? `${Math.round(kilobytes)} KB` : `${(kilobytes / 1024).toFixed(1)} MB`;
}

/** Drops system files. A single folder around everything becomes the name instead of a path. */
export function pickedFolder(files: PickedFile[], directories: string[] = []): Picked {
  const root = (files[0]?.path ?? directories[0] ?? "").split("/")[0];
  const wrapped = isSafePath(root) && files.every(({ path }) => path.startsWith(root + "/"))
    && directories.every(path => path === root || path.startsWith(root + "/"));
  const inner = (path: string) => wrapped ? path.slice(root.length + 1) : path;
  const kept = files.filter(({ path }) => !isSystemPath(path)).map(({ path, file }) => ({ path: inner(path), file }));
  const inside = directories.filter(path => !isSystemPath(path)).map(inner).filter(Boolean);
  if (wrapped && !kept.length && !inside.length) inside.push(root);
  return { files: kept, folder: { directories: inside, ...(wrapped && { name: root }) } };
}

/** Files from a file input. */
export const pickedFiles = (list: Iterable<File>): Picked => ({ files: Array.from(list, file => ({ path: file.name, file })) });

/** Files from a drop. A folder with an unreadable file is refused, because it would be published incomplete. */
export async function droppedFiles(transfer: Pick<DataTransfer, "items" | "files">, t: Translator): Promise<Picked> {
  async function walk(entry: FileSystemEntry): Promise<{ files: PickedFile[]; directories: string[] }> {
    const path = entry.fullPath.slice(1), children: FileSystemEntry[] = [];
    try {
      if (entry.isFile) {
        const file = await new Promise<File>((found, failed) => (entry as FileSystemFileEntry).file(found, failed));
        return { files: [{ path, file }], directories: [] };
      }
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (let batch; !batch || batch.length;) {
        batch = await new Promise<FileSystemEntry[]>((found, failed) => reader.readEntries(found, failed));
        children.push(...batch);
      }
    } catch { throw new UploadProblem("refused", t("{path} failed to upload", { path })); }
    const found = await Promise.all(children.filter(child => !SYSTEM_NAMES.includes(child.name)).map(walk));
    return { files: found.flatMap(({ files }) => files), directories: [path, ...found.flatMap(({ directories }) => directories)] };
  }
  // The browser empties the transfer once this function waits for anything.
  const loose = pickedFiles(transfer.files);
  const entries = Array.from(transfer.items).flatMap(item => item.kind === "file" && item.webkitGetAsEntry?.() || []);
  if (!entries.some(entry => entry.isDirectory)) return loose;
  const found = await Promise.all(entries.map(walk));
  return pickedFolder(found.flatMap(({ files }) => files), found.flatMap(({ directories }) => directories));
}

/** Folders, archives and loose files are sent as a package. A single page, a document or a site is not. */
export function packageFor({ files, folder }: Picked): PackageOptions | undefined {
  if (folder?.site) return;
  if (folder) return { source: "folder", directories: folder.directories, ...(folder.name && { name: folder.name }) };
  if (files.length === 1) {
    const [{ path, file }] = files;
    if (archiveFormat(path)) return { source: "archive", name: file.name };
    if (uploadFileKind(path)) return;
  }
  return { source: "folder", directories: [] };
}

/** The server holds a whole one-request upload in memory, so large pages and PDFs go in parts. It converts Office files in memory anyway. */
export const fitsOneRequest = ({ path, file }: PickedFile, limit = BROWSER_INLINE_PAYLOAD_MAX_BYTES) =>
  file.size <= limit || !supportsChunkedSingleFile(path);
