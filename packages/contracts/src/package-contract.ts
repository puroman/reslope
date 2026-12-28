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
const MEDIA: [tag: "img" | "video" | "audio", names: RegExp][] = [["img", /\.(png|jpe?g|gif|webp|avif|svg)$/i], ["video", /\.(mp4|mov|webm)$/i], ["audio", /\.(mp3|m4a|ogg|wav)$/i]];
/** The element that shows a picture, a video or a sound, if the file is one. */
export const mediaTag = (path: string) => MEDIA.find(([, names]) => names.test(path))?.[0];
/** What a package is called when neither a person nor its folder or archive gives it a name. */
export const packageTitle = (paths: readonly string[], others = "Files") => paths.length === 1 ? paths[0].split("/").pop()! : others;
/** The page a package opens on, or null when it only has its list of files. */
export const packageLandingPage = ({ files }: Pick<PackageMeta, "files">) => files.find(({ path }) => /^index\.html?$/i.test(path))?.path ?? null;
