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
const TEXT = /\.(txt|text|log|md|markdown|csv|tsv|json|jsonl|ndjson|xml|ya?ml|toml|css|scss|less|[cm]?[jt]s|[jt]sx|vue|svelte|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|r|lua|sql|sh|bash|zsh|ps1|diff|patch|tex|rst|srt|vtt|graphql|proto)$/i;
/** Whether a file of a package opens as plain text. Hidden files do not, because secrets are kept in them; a long one would be slow. */
export const opensAsText = ({ path, size }: PackageFile) => TEXT.test(path) && !/(^|\/)\./.test(path) && size <= 2 * 1024 * 1024;
/** The file of a package that somebody asks to save by itself, or null. Hidden files come only with the whole download, and so do names with control characters or marks that turn text around: the question would show another name. */
export const savedFile = (path: unknown) => typeof path === "string" && path.length <= 2048 && !/[\\\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|(^|\/)(\.|\/|$)/.test(path) ? path : null;
/** What a question calls that file. A row of blanks could push the end of its name, and with it the type, out of sight. */
export const savedFileName = (path: string) => path.split("/").pop()!.replace(/[\s\u115f\u1160\u2800\u3164\uffa0]+/g, " ");
/** Whether a file of a package has a page of its own, so that a link to it leads somewhere. */
export const opensAsPage = (file: PackageFile) => /\.(html?|pdf)$/i.test(file.path) || Boolean(mediaTag(file.path)) || opensAsText(file);
/** What a package is called when neither a person nor its folder or archive gives it a name. */
export const packageTitle = (paths: readonly string[], others = "Files") => paths.length === 1 ? paths[0].split("/").pop()! : others;
/** The page a package opens on, or null when it only has its list of files. */
export const packageLandingPage = ({ files }: Pick<PackageMeta, "files">) => files.find(({ path }) => /^index\.html?$/i.test(path))?.path ?? null;
