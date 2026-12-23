import { isSystemFile, wrappingFolder } from "@/lib/archives/tree";
import { ZIP_TAIL_BYTES, zipDirectory } from "@/lib/archives/zip";
import { BadRequestError } from "@/lib/errors";
import { packagePath } from "@/lib/viewing/package-directory";
import type { ArchiveFormat, PackageFile, PackageMeta } from "@reslope/contracts/package-contract";

/** First bytes in hex. A TAR has none; the archive reader checks its format. */
const SIGNATURES: Record<ArchiveFormat, string> = { zip: "504b", "7z": "377abcaf271c", rar: "526172211a07", "tar.gz": "1f8b08", tar: "" };

/** Refuses an archive under a wrong name, and a ZIP that the archive reader would open although it is split or uses ZIP64. */
export async function assertFormat(format: ArchiveFormat, size: number, read: (offset: number, length: number) => Promise<Buffer>): Promise<void> {
  if (!(await read(0, 8)).toString("hex").startsWith(SIGNATURES[format])) throw new BadRequestError("Archive contents do not match the filename format");
  if (format !== "zip") return;
  const tail = Math.min(size, ZIP_TAIL_BYTES);
  zipDirectory(await read(size - tail, tail), true);
}

/** Collects the entries of an archive as the reader lists them. */
export function packageTree<File extends PackageFile>(maxFiles: number) {
  const files: File[] = [], directories: string[] = [], ignored: string[] = [];
  return {
    /** The path of a file to keep, or null when there is nothing to store. */
    admit(name: string, directory: boolean): string | null {
      const path = packagePath(name);
      if (isSystemFile(path)) ignored.push(path);
      else if (directory) directories.push(path);
      else if (files.length < maxFiles) return path;
      else throw new BadRequestError(`Too many files in the archive: the limit is ${maxFiles}`);
      return null;
    },
    add(file: File) { files.push(file); },
    /** Without the one folder that wraps everything, as when someone compresses a folder. */
    finish(): Pick<PackageMeta, "directories" | "ignored"> & { files: File[] } {
      const folder = wrappingFolder(files.map(file => file.path), directories);
      if (!folder) return { files, directories, ignored };
      const inner = (path: string) => packagePath(path.slice(folder.length + 1));
      return {
        files: files.map(file => ({ ...file, path: inner(file.path) })),
        directories: directories.filter(path => path !== folder).map(inner), ignored,
      };
    },
  };
}
