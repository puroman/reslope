import { isUtf8 } from "node:buffer";
import { BadRequestError } from "@/lib/errors";

export interface TreeLimits { readonly maxFiles: number; readonly maxBytes: number; readonly maxFileBytes: number }

/** Files that macOS and Windows add to every folder they touch. */
export const isSystemFile = (path: string) => /(^|[\\/])(__MACOSX|\.DS_Store|Thumbs\.db)([\\/]|$)/.test(path);

/** Older tools store names in the code page of the computer. Guessing it would break the links between pages. */
export function decodeName(bytes: Uint8Array): string {
  const name = Buffer.from(bytes).toString();
  if (!isUtf8(bytes)) throw new BadRequestError(`A file name in the archive is not UTF-8: ${name}. Rename the file, or create the archive with UTF-8 names`);
  return name;
}

/** The one folder that holds everything else, or null. */
export function wrappingFolder(files: readonly string[], directories: readonly string[] = []): string | null {
  const folder = files[0]?.split("/")[0];
  const inside = (path: string) => path.startsWith(`${folder}/`);
  return folder && files.every(inside) && directories.every(path => path === folder || inside(path)) ? folder : null;
}

/** Expects normalized paths. Refuses a tree that storage could not hold as described. */
export function checkTree(files: readonly { path: string; size: number }[], directories: readonly string[], limits: TreeLimits): void {
  if (files.length > limits.maxFiles || files.length + directories.length > limits.maxFiles * 2) {
    throw new BadRequestError(`Too many files or folders: the limit is ${limits.maxFiles} files`);
  }
  const names = new Set<string>(), folders = new Set<string>();
  let total = 0;
  for (const { path, size } of files) {
    if (names.has(path)) throw new BadRequestError(`Duplicate path: ${path}`);
    if (!Number.isSafeInteger(size) || size < 0 || size > limits.maxFileBytes) throw new BadRequestError(`Invalid or oversized file: ${path}`);
    names.add(path);
    total += size;
  }
  if (total > limits.maxBytes) throw new BadRequestError(`The files are too large in total: the limit is ${Math.round(limits.maxBytes / 1048576)}MB`);
  for (const path of directories) {
    if (folders.has(path)) throw new BadRequestError(`Duplicate directory: ${path}`);
    if (names.has(path)) throw new BadRequestError(`File/directory collision: ${path}`);
    folders.add(path);
  }
  for (const path of [...names, ...folders]) {
    for (let slash = path.indexOf("/"); slash > 0; slash = path.indexOf("/", slash + 1)) {
      const parent = path.slice(0, slash);
      if (names.has(parent)) throw new BadRequestError(`File/directory collision: ${parent}`);
    }
  }
}
