// Checks an uploaded picture or document, makes its smaller versions and stores them. What visitors may see is decided in hosted-sites/media.ts.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { limits } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { invalid, SiteError } from "@/lib/hosted-sites/errors";
import { hasMedia, idsOfHashes, unusedMedia, type Media, type Variant } from "@/lib/hosted-sites/media";
import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { getMedia, getStorage } from "@/lib/storage";

const WIDTHS = [480, 960, 1600], PIXELS = 50_000_000;
/** What an upload may be, by its content and never by its name. */
const images: Record<string, [type: string, extension: string]> = { png: ["image/png", "png"], jpeg: ["image/jpeg", "jpg"], webp: ["image/webp", "webp"], gif: ["image/gif", "gif"], svg: ["image/svg+xml", "svg"] };
const office: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", epub: "application/epub+zip", zip: "application/zip",
};
export type Draft = Pick<Media, "id" | "siteId" | "hash" | "name" | "type" | "width" | "height" | "variants" | "bytes">;

const isAvif = (bytes: Uint8Array) => Buffer.from(bytes.subarray(4, 8)).toString("latin1") === "ftyp";
async function examine(bytes: Uint8Array, name: string) {
  const starts = (text: string) => Buffer.from(bytes.subarray(0, text.length)).toString("latin1") === text, given = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
  if (starts("%PDF-")) return { type: "application/pdf", extension: "pdf", image: null };
  if (starts("PK\x03\x04")) return Object.hasOwn(office, given) ? { type: office[given], extension: given, image: null } : { type: office.zip, extension: "zip", image: null };
  const wrong = () => new SiteError(415, "unsupported_media", "Send a PNG, JPEG, WebP, GIF, AVIF or SVG picture of up to 50 megapixels, or a PDF, ZIP, EPUB, Word, Excel or PowerPoint file.");
  // Without a size, all shapes of an SVG have to be drawn to find it, which a small file can make very long. Packed or UTF-16 text would hide that.
  if (!starts("\x89PNG") && !starts("\xff\xd8") && !starts("GIF8") && !starts("RIFF") && !isAvif(bytes)) {
    const text = Buffer.from(bytes.subarray(0, 64 * 1024)).toString("utf8"), root = /^\uFEFF?\s*(?:<\?[^?]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>\s*)*(<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>)/i.exec(text)?.[1] ?? "";
    if (text.includes("\0") || !root) throw wrong();
    if (!/\sviewBox\s*=/.test(root) && !(/\swidth\s*=\s*["']\s*[\d.]+(?:px)?\s*["']/.test(root) && /\sheight\s*=\s*["']\s*[\d.]+(?:px)?\s*["']/.test(root))) throw new SiteError(415, "unsupported_media", "The SVG needs a viewBox, or a width and a height, on its svg element.");
  }
  try {
    const { format, compression, width, height, pages = 1, orientation = 1 } = await sharp(bytes, { limitInputPixels: PIXELS, failOn: "error" }).metadata();
    const [type, extension] = format === "heif" && compression === "av1" ? ["image/avif", "avif"] : images[format ?? ""] ?? [];
    if (type && extension && width && height) return { type, extension, image: { width: orientation > 4 ? height : width, height: orientation > 4 ? width : height, still: pages === 1 && type !== "image/svg+xml" && type !== "image/gif" } };
  } catch { /* It is no picture that can be opened. */ }
  throw wrong();
}
async function smaller(bytes: Uint8Array, full: number): Promise<{ variant: Variant; body: Uint8Array }[]> {
  const made = [];
  for (const target of WIDTHS.filter(width => width < full)) {
    try {
      const { data, info } = await sharp(bytes, { limitInputPixels: PIXELS }).rotate().resize({ width: target }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
      made.push({ variant: { width: info.width, height: info.height, bytes: data.length }, body: data });
    } catch (error) {
      // The picture itself is fine. Visitors get it in full size.
      console.error("[sites] a smaller picture failed:", (error as Error).message);
      break;
    }
  }
  return made;
}

export async function storeMedia(siteId: string, { content, name = "" }: { content: string; name?: string }): Promise<Draft> {
  if (!/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(content)) throw invalid("invalid_input", "The content is not base64.");
  const bytes = Buffer.from(content, "base64"), most = limits.siteMediaBytes;
  if (!bytes.length) throw invalid("empty_file", "The file is empty.");
  if (bytes.length > most) throw new SiteError(413, "media_too_large", `A file may have up to ${Math.floor(most / 1024 ** 2)} MB.`);
  const { type, extension, image } = await examine(bytes, name), versions = image?.still ? await smaller(bytes, image.width) : [];
  const stem = name.replace(/^.*[/\\]/, "").replace(/\.[a-z0-9]+$/i, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || (image ? "image" : "file");
  const media: Draft = { id: createId("med"), siteId, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 32), name: `${stem}.${extension}`, type, width: image?.width ?? null, height: image?.height ?? null, variants: versions.map(one => one.variant), bytes: bytes.length + versions.reduce((sum, one) => sum + one.body.length, 0) };
  try {
    await getMedia().write(siteId, media.id, "original", bytes, type);
    for (const { variant, body } of versions) await getMedia().write(siteId, media.id, `${variant.width}.webp`, body, "image/webp");
  } catch (error) {
    await removeMedia(media).catch(() => {});
    throw error;
  }
  return media;
}
export const removeMedia = ({ siteId, id }: Pick<Draft, "siteId" | "id">) => getMedia().remove(siteId, id);
export const readMedia = ({ siteId, id }: Pick<Draft, "siteId" | "id">, width: number | null, range?: [number, number]) => getMedia().read(siteId, id, width ? `${width}.webp` : "original", range);

/** Removes what nothing names any more, after a while in which somebody can still use it. */
export async function sweepMedia(now: number) {
  for (const media of await unusedMedia(rbacQuery, now, limits.siteMediaDays * 86_400_000)) await removeMedia(media);
}

const mentioned = new Map<string, { ids: string[]; hashes: string[] }>();
/** The objects that the files of a version name, by ID in a template or by address in a page. The files never change, so they are read once. */
export async function mediaInVersion(q: RbacQuery, siteId: string, version: string): Promise<string[]> {
  if (!await hasMedia(q, siteId)) return [];
  const key = `${siteId}/${version}`, storage = getStorage();
  let found = mentioned.get(key);
  if (!found) {
    const ids = new Set<string>(), hashes = new Set<string>();
    for (const path of await storage.list(siteId, version)) {
      if (!/\.(?:html?|css|m?js|json|liquid|md|txt|xml|svg|webmanifest)$/i.test(path) || (await storage.sizeOf(siteId, version, path) ?? 0) > 2 * 1024 ** 2) continue;
      const text = Buffer.from(await storage.read(siteId, version, path)).toString("utf8");
      for (const [id] of text.matchAll(/\bmed_[A-Za-z0-9]+/g)) ids.add(id);
      for (const [, hash] of text.matchAll(/\/_media\/([a-f0-9]{32})\//g)) hashes.add(hash);
    }
    found = { ids: [...ids], hashes: [...hashes] };
    if (mentioned.size >= 500) mentioned.delete(mentioned.keys().next().value!);
    mentioned.set(key, found);
  }
  return [...new Set([...found.ids, ...await idsOfHashes(q, siteId, found.hashes)])];
}
