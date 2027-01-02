import { createHash } from "node:crypto";
import path from "node:path";
import { AGENT_PREVIEW_IMAGE, agentPreviewImagePage, findAgentPreview } from "@/lib/agent-preview";
import { bundledPdfPage, missingPage, refreshDocumentWrapper, styleDocumentPage, unopenedPage } from "@/lib/documents/pages";
import { BadRequestError } from "@/lib/errors";
import { prepareRasterGallery, rasterBootstrap } from "@/lib/raster-gallery";
import { StorageError } from "@/lib/storage/rules/objects";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import type { SiteKind, Version } from "@/lib/types";
import { declaresComments } from "@reslope/contracts/capabilities";
import { mediaTag, opensAsText, PACKAGE_ENTRY, packageLandingPage } from "@reslope/contracts/package-contract";
import { rasterMediaType, rasterTypes } from "@reslope/contracts/raster-image";
import { refreshDirectory } from "./package-directory";
import { packageBase, packageCss, packageHtml } from "./package-links";
import { completeFragment, framePage, insertInHead, mediaPage, packageLocationScript, textPage, viewingPolicy, type PageFrame } from "./page";
import { stillPage } from "./still";

/** One version's stored files. */
export interface VersionFiles {
  stat(path: string): Promise<"file" | "directory" | "missing">;
  size(path: string): Promise<number | null>;
  read(path: string): Promise<Uint8Array>;
  readRange(path: string, start: number, end: number): Promise<{ bytes: Uint8Array; total: number }>;
  digest(path: string): Promise<string | undefined>;
}

export interface OpenVersion extends Pick<Version, "entry" | "packageMeta" | "capabilities"> {
  kind: SiteKind;
  files: VersionFiles;
}

/** What the browser asked for, on behalf of a reader who may see this version. */
export interface FileRequest extends Pick<PageFrame, "root" | "mount" | "reader" | "readerBinding" | "forApp" | "comment"> {
  styles?: string;
  /** Decoded path parts, not yet checked. None opens the entry page. */
  path?: string[];
  connectSrc?: readonly string[];
  /** The browser opens the file as a page of its own instead of loading it into one. */
  navigation?: boolean;
  /** The embedded browser reader needs PDF bytes, not another wrapper. */
  inlinePdf?: boolean;
  image?: boolean;
  download?: boolean;
  thumbnail?: boolean;
  /** Show a package's file list even when it has an index page. */
  listing?: boolean;
  /** Let the page load its pictures one by one through the reader. */
  gallery?: boolean;
  /** One of those pictures. */
  raster?: boolean;
  /** Added to the page while its picture is taken. */
  captureScript?: string;
  range?: string | null;
  ifRange?: string | null;
  ifNoneMatch?: string | null;
}

export interface ServedFile {
  status: number;
  body: string | Uint8Array | ReadableStream<Uint8Array>;
  headers: Record<string, string>;
}

const TYPES: Record<string, string> = {
  ...rasterTypes,
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".wav": "audio/wav",
  ".pdf": "application/pdf", ".doc": "application/msword", ".ppt": "application/vnd.ms-powerpoint",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const PAGE = /\.html?$/i, VIDEO = /\.(mp4|mov|webm)$/i, RANGED = /\.(mp[34]|mov|webm|m4a|ogg|wav|pdf)$/i;
/** What a page of a package may load. A person can also open text; everything else stays listed and unopened. */
const PACKAGE_FILE = /\.(html?|css|m?js|json|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp[34]|mov|m4a|webm|ogg|wav|wasm|pdf)$/i;
/** The rules of a site, next to the folder that holds its pages. */
const SITE_RULES = "reslope.site.json";
const SHARED = "public, max-age=60", REVALIDATE = "private, no-cache, must-revalidate", NEVER = "no-store";
const SLICE_BYTES = 1024 * 1024, MAX_RANGE_BYTES = 8 * SLICE_BYTES;

export function parseRangeHeader(header: string | null | undefined, total: number): { start: number; end: number } | null | "unsatisfiable" {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "") ?? [];
  if (!from && !to) return null;
  const start = from ? Number(from) : Math.max(0, total - Number(to)), end = from && to ? Number(to) : total - 1;
  if (start > end || start >= total) return "unsatisfiable";
  return { start, end: Math.min(end, total - 1, start + MAX_RANGE_BYTES - 1) };
}

/** Reads the next slice only when the browser asks for it, so a large video never sits in memory. */
function streamSlices(files: VersionFiles, target: string, total: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= total) return controller.close();
      const { bytes } = await files.readRange(target, offset, Math.min(offset + SLICE_BYTES, total) - 1);
      if (!bytes.byteLength) return controller.error(new Error("media file ended early"));
      offset += bytes.byteLength;
      controller.enqueue(bytes);
    },
  }, { highWaterMark: 0 });
}

/** The header carries the name twice: once in plain ASCII, once encoded for names in other scripts. */
function attachment(name: string): Record<string, string> {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "'");
  return { "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}` };
}

const policyHeaders = (connectSrc?: readonly string[], packaged?: boolean) => ({
  "content-security-policy": viewingPolicy(connectSrc, packaged),
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  // The page has no origin, so even its own files are foreign to it. No cookie travels with these requests.
  "access-control-allow-origin": "*",
});

export function refusal(status: number, error: string, policy = policyHeaders()): ServedFile {
  return { status, body: JSON.stringify({ error }), headers: { ...policy, "content-type": "application/json; charset=utf-8", "cache-control": NEVER } };
}

export async function openFile(version: OpenVersion, ask: FileRequest): Promise<ServedFile> {
  const { files, packageMeta, entry } = version, { root, mount, reader } = ask, packaged = Boolean(packageMeta);
  const policy = policyHeaders(ask.connectSrc, packaged);
  const send = (status: number, body: ServedFile["body"], headers: Record<string, string>): ServedFile => ({ status, body, headers: { ...policy, ...headers } });
  const refuse = (status: number, error: string) => refusal(status, error, policy);
  const sendPage = (html: string, frame: Partial<PageFrame> & { path: string }, headers = {}) => {
    const page = framePage(html, { root, mount, reader, packaged, comment: ask.comment, forApp: ask.forApp, ...frame });
    return send(200, ask.thumbnail ? stillPage(page) : ask.captureScript ? insertInHead(page, ask.captureScript) : page, { "content-type": TYPES[".html"], "cache-control": NEVER, ...headers });
  };
  const wrapper = (html: string) => styleDocumentPage(html, ask.styles);
  const listed = (name: string) => !packageMeta || packageMeta.files.some(file => file.path === name);

  async function open(): Promise<ServedFile> {
    const atEntry = !ask.path?.length;
    const cover = atEntry && ask.thumbnail && version.kind !== "document"
      ? await findAgentPreview(async name => listed(name) ? files.stat(name) : "missing") : null;
    if (cover === AGENT_PREVIEW_IMAGE) return sendPage(agentPreviewImagePage(), { path: cover });
    const index = packageMeta && entry === PACKAGE_ENTRY ? packageLandingPage(packageMeta) : null;
    const landing = atEntry && !ask.listing ? index : null;
    if (landing && !ask.thumbnail) return send(307, "", { location: root + encodeURIComponent(landing), "cache-control": "private, no-store" });

    // A package of one picture, video or sound opens on it.
    const only = atEntry && !ask.listing && packageMeta?.files.length === 1 && mediaTag(packageMeta.files[0].path) ? packageMeta.files[0].path : null;
    const asked = safeRelativePath(atEntry ? cover ?? landing ?? only ?? entry : ask.path!.join("/"), packaged ? "package" : "website");
    if (!packaged && /(^|\/)\./.test(asked)) throw new BadRequestError("dotfiles are not served");
    let target = asked, found = await files.stat(target);
    if (found === "directory") found = await files.stat(target = `${asked}/index.html`);
    // A single-page app owns its addresses: one without an extension opens the entry page.
    if (!packaged && found !== "file" && !path.extname(asked)) found = await files.stat(target = entry);
    const instead = (status: number, page: string) => send(status, wrapper(page), { "content-type": TYPES[".html"], "cache-control": NEVER });
    const missing = () => ask.navigation ? instead(404, missingPage(asked, root)) : refuse(404, "file not found");
    if (found !== "file") return missing();

    const shown = mediaTag(target) && (packaged && (ask.navigation || target === only) || ask.image && mediaTag(target) === "img");
    const directory = packaged && target === PACKAGE_ENTRY, extension = path.extname(target).toLowerCase();
    if (packaged && !directory) {
      if (!listed(target)) return missing();
      if (ask.navigation && !PAGE.test(target) && !shown && extension !== ".pdf") {
        const text = await readText(target);
        return text === null ? instead(415, unopenedPage(target, root)) : sendPage(insertInHead(wrapper(textPage(text)), packageLocationScript(false, reader)), { path: target });
      }
      if (!PACKAGE_FILE.test(target)) return refuse(415, "This package file is not a preview resource");
    }
    if (packaged && ask.download) return refuse(403, "Individual package downloads are not supported");
    const original = version.kind === "document" && target.startsWith("original/");
    const location = packaged ? packageLocationScript(directory, reader) : "";
    if (ask.navigation && extension === ".pdf" && !ask.inlinePdf && !ask.download && !original) {
      return sendPage(insertInHead(wrapper(bundledPdfPage(target, { thumbnail: ask.thumbnail, packaged, forApp: ask.forApp })), location), { path: target, document: true });
    }
    if (shown) return sendPage(insertInHead(wrapper(mediaPage(target)), location), { path: target });

    const headers: Record<string, string> = { "content-type": TYPES[extension] ?? "application/octet-stream", "cache-control": SHARED };
    if (ask.download || (original && !(ask.inlinePdf && extension === ".pdf"))) Object.assign(headers, attachment(path.posix.basename(target)));
    if (ask.raster) return target === asked && !original && rasterMediaType(target) ? sendPicture(target, headers) : refuse(404, "file not found");
    if (RANGED.test(target)) return sendRanged(target, headers);
    if (PAGE.test(target)) return sendArtifactPage(target, directory, index, location, headers);
    const bytes = await files.read(target);
    return send(200, packaged && extension === ".css" ? packageCss(Buffer.from(bytes).toString("utf8"), packageBase(target, root), root) : bytes, headers);
  }

  /** The text of a file in a package, or null if it is not one that opens. */
  async function readText(target: string): Promise<string | null> {
    if (!packageMeta!.files.some(file => file.path === target && opensAsText(file))) return null;
    const bytes = await files.read(target);
    return bytes.includes(0) ? null : new TextDecoder().decode(bytes);
  }

  async function sendArtifactPage(target: string, directory: boolean, index: string | null, location: string, headers: Record<string, string>) {
    let html = Buffer.from(await files.read(target)).toString("utf8"), base = root, extra = location;
    const document = version.kind === "document" && target === entry;
    const fragment = !ask.download && (target === entry || target === index) ? completeFragment(html) : null;
    if (fragment) html = fragment.html;
    if (directory) html = wrapper(refreshDirectory(html, packageMeta!.files));
    if (document) html = wrapper(refreshDocumentWrapper(html, ask.thumbnail, ask.forApp) ?? html);
    if (packaged && !directory) ({ html, base } = packageHtml(html, target, root));
    // On its own domain a page of a site finds its files from its own folder. The links stay as written, as a page can publish its own source.
    else if (!packaged && entry.includes("/") && target.includes("/") && await files.stat(SITE_RULES) === "file") base = packageBase(target, root);
    if (ask.gallery) html = prepareRasterGallery(html, base, root, () => { extra = rasterBootstrap(root) + location; });
    const page = sendPage(insertInHead(html, extra), {
      path: target, base, document, readerBinding: ask.readerBinding,
      database: Boolean(version.capabilities.db), comments: declaresComments(version.capabilities),
    }, { ...headers, "cache-control": NEVER });
    return fragment ? { ...page, body: insertInHead(page.body as string, fragment.defaults) } : page;
  }

  async function sendPicture(target: string, headers: Record<string, string>) {
    const digest = await files.digest(target), known = (value: string) => ({ etag: `"${value}"`, "cache-control": REVALIDATE });
    if (digest && ask.ifNoneMatch === `"${digest}"`) return send(304, "", known(digest));
    const bytes = await files.read(target), tag = known(digest ?? createHash("sha256").update(bytes).digest("hex"));
    return ask.ifNoneMatch === tag.etag ? send(304, "", tag) : send(200, bytes, { ...headers, ...tag });
  }

  async function sendRanged(target: string, headers: Record<string, string>) {
    const total = await files.size(target);
    if (total === null) return refuse(404, "file not found");
    headers["accept-ranges"] = "bytes";
    const digest = VIDEO.test(target) ? await files.digest(target) : undefined, etag = digest && `"${digest}"`;
    if (etag) {
      Object.assign(headers, { etag, "cache-control": REVALIDATE });
      const held = ask.ifNoneMatch?.split(",").map(value => value.trim().replace(/^W\//, ""));
      if (held?.includes(etag) || held?.includes("*")) return send(304, "", headers);
    }
    const range = !ask.ifRange || ask.ifRange === etag ? parseRangeHeader(ask.range, total) : null;
    if (range === "unsatisfiable") return send(416, new Uint8Array(), { "content-range": `bytes */${total}`, "accept-ranges": "bytes", "cache-control": NEVER });
    if (range) {
      const { bytes } = await files.readRange(target, range.start, range.end);
      return send(206, bytes, { ...headers, "content-range": `bytes ${range.start}-${range.end}/${total}`, "content-length": String(bytes.byteLength) });
    }
    // No range was asked for, so the answer is the whole file. A cache in front of the app may drop the
    // Range header; it would then repeat an uninvited 206 to every player, and none could seek.
    const whole = total > SLICE_BYTES && !target.toLowerCase().endsWith(".pdf") ? streamSlices(files, target, total) : await files.read(target);
    return send(200, whole, { ...headers, "content-length": String(total) });
  }

  try {
    return await open();
  } catch (error) {
    if (error instanceof BadRequestError) return refuse(400, error.message);
    // A backend's own message may name buckets, hosts or folders.
    console.error("[preview] file error:", error);
    return refuse(error instanceof StorageError || (error && typeof error === "object" && ("$metadata" in error || "syscall" in error)) ? 500 : 400,
      "This file could not be opened");
  }
}
