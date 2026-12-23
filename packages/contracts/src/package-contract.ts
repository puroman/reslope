/** The folder inside a package that holds its own records. */
export const PACKAGE_DIR = ".artifact-package";
export const PACKAGE_ENTRY = PACKAGE_DIR + "/directory.html";
export const PACKAGE_ORIGINAL = PACKAGE_DIR + "/original";
export const DEFAULT_ARCHIVE_MAX_BYTES = 100 * 1024 * 1024;

export type ArchiveFormat = "zip" | "rar" | "7z" | "tar" | "tar.gz";
export interface PackageFile { path: string; size: number }
export interface PackageOptions { source: "folder" | "archive"; name?: string; directories?: string[] }
export interface PackageMeta {
  source: PackageOptions["source"];
  files: PackageFile[];
  directories: string[];
  ignored: string[];
  archive?: { name: string; format: ArchiveFormat; size: number; sha256: string };
}

const EXTENSIONS: [extension: RegExp, format: ArchiveFormat][] = [[/\.(tar\.gz|tgz)$/i, "tar.gz"], [/\.tar$/i, "tar"], [/\.zip$/i, "zip"], [/\.rar$/i, "rar"], [/\.7z$/i, "7z"]];
export const archiveFormat = (name: string) => EXTENSIONS.find(([extension]) => extension.test(name))?.[1];
export const isPackageInternal = (path: string) => path === PACKAGE_DIR || path.startsWith(PACKAGE_DIR + "/");
/** The page a package opens on, or null when it only has its list of files. */
export const packageLandingPage = ({ files }: Pick<PackageMeta, "files">) => files.find(({ path }) => /^index\.html?$/i.test(path))?.path ?? null;
