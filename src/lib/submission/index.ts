import { AGENT_PREVIEW_PAGE } from "@/lib/agent-preview";
import { checkTree, isSystemFile, wrappingFolder, type TreeLimits } from "@/lib/archives/tree";
import { unzip } from "@/lib/archives/zip";
import { documentFormatOf, documentTitleOf, looksLikeOpcPackage, sniffsAsDocument } from "@/lib/documents/formats";
import { buildDocumentFiles, DOCUMENT_ENTRY, ORIGINAL_DIR } from "@/lib/documents/pages";
import { BadRequestError } from "@/lib/errors";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import type { DocumentFormat, NormalizedUpload, SiteKind, UploadFile, UploadInput } from "@/lib/types";

/** `mount` is the path the application is served under. Document pages link to its scripts. */
export interface Settings { limits: TreeLimits; mount: string }
export interface UploadDocumentTarget { format: DocumentFormat; name: string; relpath: string }
export interface UploadTarget { entry: string; document?: UploadDocumentTarget }

const ENTRY = "index.html";
const UNTITLED = "Untitled site";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString();
const oneLine = (value = "") => value.replace(/\s+/g, " ").trim();
const baseName = (path: string) => path.split("/").pop()!;
const megabytes = (bytes: number) => bytes / 1048576;

const titleOf = (html: string) => oneLine(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);

/** What the page says about itself. Never fall back to our own words: readers would take them as the author's. */
export function extractDescription(html: string): string | null {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\b(name\s*=\s*["']?|property\s*=\s*["']?og:)description["']?/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"/i.exec(tag) ?? /\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const description = oneLine(content?.[1]);
    if (description) return description;
  }
  return null;
}

export function detectEntry(paths: string[]): string {
  if (paths.includes(ENTRY)) return ENTRY;
  let pages = paths.filter(path => /\.html$/i.test(path));
  if (pages.length > 1) pages = pages.filter(path => path !== AGENT_PREVIEW_PAGE);
  if (!pages.length) throw new BadRequestError("No HTML file found: the site entry must be an .html file");
  const entry = pages.length === 1 ? pages[0] : pages.find(path => /\/index\.html$/i.test(path));
  if (!entry) throw new BadRequestError("Could not determine the entry file: put an index.html at the root, or keep only one .html file");
  return entry;
}

/** What a finished upload becomes. `siteKind` is given when it replaces the content of a site. */
export function resolveUploadTarget(paths: string[], siteKind?: SiteKind): UploadTarget {
  const format = paths.length === 1 ? documentFormatOf(paths[0]) : null;
  if (format && siteKind && siteKind !== "document") {
    throw new BadRequestError("This is a web site; its content cannot be replaced with a document. Create a new site for the document, or re-upload the whole file to a document site");
  }
  if (format === "pdf") return { entry: DOCUMENT_ENTRY, document: { format, name: baseName(paths[0]), relpath: paths[0] } };
  if (format) throw new BadRequestError("Chunked upload currently supports a single PDF document only; for Office documents use single-request file mode (within the per-request limit), or convert to PDF first");
  const entry = detectEntry(paths);
  if (siteKind === "document") throw new BadRequestError("A new version of a document site must still be a single PDF file: upload just that one .pdf in the session, then commit (create a new site for web content)");
  return { entry };
}

function page(bytes: Uint8Array, title: string): NormalizedUpload {
  return { kind: "single", entry: ENTRY, title: title || UNTITLED, files: [{ relpath: ENTRY, bytes }] };
}

function document(format: DocumentFormat, name: string, bytes: Uint8Array, title: string, { limits, mount }: Settings): NormalizedUpload {
  if (!bytes.length) throw new BadRequestError("The uploaded document is an empty file");
  if (bytes.length > limits.maxFileBytes) {
    throw new BadRequestError(`The document exceeds the per-file limit (${Math.round(megabytes(limits.maxFileBytes))}MB): this file is about ${Math.ceil(megabytes(bytes.length))}MB`);
  }
  if (!sniffsAsDocument(format, bytes)) {
    throw new BadRequestError(`The file content is not a valid .${format} document: the base64 may have been corrupted in transit, or the extension does not match the content`);
  }
  const meta = { format, originalName: name, originalRelpath: safeRelativePath(`${ORIGINAL_DIR}/${name}`) };
  return { kind: "document", entry: DOCUMENT_ENTRY, title: title || documentTitleOf(name) || UNTITLED, files: buildDocumentFiles(mount, meta, bytes, null), document: meta };
}

function tree(sent: UploadFile[], title: string, { limits }: Settings): NormalizedUpload {
  let files = sent.filter(({ relpath }) => relpath && !/[\\/]$/.test(relpath) && !isSystemFile(relpath))
    .map(({ relpath, bytes }) => ({ relpath: safeRelativePath(relpath), bytes }));
  if (!files.length) throw new BadRequestError("The upload is empty");
  checkTree(files.map(({ relpath, bytes }) => ({ path: relpath, size: bytes.length })), [], limits);
  const folder = wrappingFolder(files.map(file => file.relpath));
  if (folder) files = files.map(({ relpath, bytes }) => ({ relpath: relpath.slice(folder.length + 1), bytes }));
  const entry = detectEntry(files.map(file => file.relpath));
  return { kind: "folder", entry, files, title: title || titleOf(text(files.find(file => file.relpath === entry)!.bytes)) || UNTITLED };
}

/** Turns whatever was sent in one request into the files of a version. */
export function normalizeUpload(input: UploadInput, settings: Settings): NormalizedUpload {
  const title = input.title?.trim() ?? "";
  if (input.mode === "folder") return tree(input.files, title, settings);
  if (input.mode === "paste") {
    if (!input.html.trim()) throw new BadRequestError("The pasted HTML is empty");
    return page(new Uint8Array(Buffer.from(input.html)), title || titleOf(input.html));
  }
  if (input.mode === "file") {
    const format = documentFormatOf(input.filename), name = baseName(input.filename);
    if (format) return document(format, name, input.bytes, title, settings);
    if (!/\.html$/i.test(name)) throw new BadRequestError("A single-file site's entry must be an .html file, or a .pdf / .pptx / .ppt / .docx / .doc document");
    return page(input.bytes, title || titleOf(text(input.bytes)) || name.slice(0, -".html".length));
  }
  const files = unzip(input.bytes, settings.limits, name => !isSystemFile(name)).map(({ name, bytes }) => ({ relpath: name, bytes }));
  if (!files.length) throw new BadRequestError("The archive contains no files");
  if (looksLikeOpcPackage(files.map(file => file.relpath))) {
    throw new BadRequestError("This is an Office document (pptx/docx files are zip containers themselves); upload it directly as a file rather than as an archive");
  }
  return tree(files, title, settings);
}
