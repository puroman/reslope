import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import sharp from "sharp";
import { getVersion, versionIcon } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { canReadSite, canReadVersion } from "@/lib/share";
import { getSiteView } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import type { Version } from "@/lib/types";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const EDGE = 128, MAX_ICON_BYTES = 64 * 1024, KEPT = 200;
const limits = { limitInputPixels: 16_000_000, failOn: "error", animated: false } as const;

/** Draws the file again, so no uploaded byte or markup leaves the server. An SVG cannot load another file here. */
export async function draw(file: Uint8Array): Promise<Buffer | null> {
  try {
    const { format, width, height } = await sharp(file, limits).metadata();
    if (!["png", "svg", "webp", "jpeg"].includes(format)) return null;
    const density = format === "svg" ? Math.min(2400, Math.max(1, 72 * EDGE / Math.max(width, height))) : undefined;
    const picture = await sharp(file, { ...limits, density }).rotate()
      .resize(EDGE, EDGE, { fit: "contain", background: tokens.transparent }).timeout({ seconds: 5 }).png().toBuffer();
    return picture.length > MAX_ICON_BYTES ? null : picture;
  } catch {
    return null;
  }
}

async function render({ id, siteId, packageMeta }: Version): Promise<Buffer | null> {
  const path = await versionIcon(id);
  if (!path) return null;
  const storage = getStorage(packageMeta ? "package" : "website");
  const size = await storage.sizeOf(siteId, id, path);
  return size && size <= MAX_FILE_BYTES ? draw(await storage.read(siteId, id, path)) : null;
}

/** A version never changes, so its picture is drawn once. The newest are at the end. */
const drawn = new Map<string, Promise<Buffer | null>>();
/** A file can be away for a moment, or the server too busy to draw in time. Until then one that never works costs nothing more. */
const TRY_AGAIN = 60_000;

function iconOf(version: Version): Promise<Buffer | null> {
  const { id } = version, kept = drawn.get(id), picture = kept ?? render(version);
  if (!kept) {
    const forget = () => { if (drawn.get(id) === picture) drawn.delete(id); };
    picture.then(found => { if (!found) setTimeout(forget, TRY_AGAIN).unref(); }, forget);
  }
  drawn.delete(id);
  drawn.set(id, picture);
  if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!);
  return picture;
}

/** The icon that `reslope.json` of a version names, as a small PNG. */
export async function versionPicture(id: string): Promise<Buffer | null> {
  const version = await getVersion(id);
  return version && iconOf(version);
}

/** The icon of exactly the version in `v`, for somebody who may read that version now. */
export async function GET(request: Request, slug: string): Promise<Response> {
  const nothing = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
  try {
    const id = new URL(request.url).searchParams.get("v");
    const view = id && await getSiteView(slug);
    if (!view || !await canReadSite(request, view.site)) return nothing(404);
    if (!await canReadVersion(request, await publicationPolicy.readerSite(request, view.site), id)) return nothing(404);
    const version = await getVersion(id), picture = version && await iconOf(version);
    if (!picture) return nothing(404);
    return new Response(picture as BodyInit, { headers: {
      "content-type": "image/png",
      "cache-control": "private, max-age=31536000, immutable",
      vary: "Cookie, Authorization",
      "x-icon-version": id,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    console.error("[icons] serve failed:", error);
    return nothing(500);
  }
}
