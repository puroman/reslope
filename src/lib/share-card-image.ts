import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { readyThumbnailSql } from "@/lib/thumbnail-sql";
import { siteDataTransaction } from "@/lib/db";
import { thumbnailCardKey } from "@/lib/share-card";
import { getThumbnails } from "@/lib/storage";
import { config } from "@/lib/config";
import { BRAND_CARD_SIZE, SITE_NAME } from "@reslope/contracts/brand-card";

let badge: Promise<Buffer> | null = null;
let icon: Promise<Buffer> | null = null;
function badgeImage() {
  if (config.instanceDisplayName === SITE_NAME) return badge ??= readFile(join(process.cwd(), "public/brand/og-badge.png"));
  return icon ??= sharp(join(process.cwd(), "public/icon.png")).resize(64, 64).png().toBuffer();
}

export async function composeCardImage(preview?: Uint8Array): Promise<Buffer> {
  const { width, height } = BRAND_CARD_SIZE;
  const image = preview
    ? sharp(await sharp(preview).resize(width, height, { fit: "cover", position: "top" }).flatten({ background: "#ffffff" }).toBuffer())
    : sharp({ create: { width, height, channels: 3, background: "#ffffff" } });
  const mark = await badgeImage().catch(() => null);
  if (mark) {
    if (preview) {
      const { height: markHeight } = await sharp(mark).metadata();
      image.composite([{ input: mark, left: 20, top: height - 20 - markHeight! }]);
    } else image.composite([{ input: mark, gravity: "centre" }]);
  }
  return image.png({ compressionLevel: 8 }).toBuffer();
}

export async function externalThumbnailCard(siteId: string, key: string): Promise<Response> {
  // Match the key and read its bytes under the same lock as the thumbnail writer.
  const result = await siteDataTransaction(siteId, async q => {
    const [row] = await q(
      `SELECT t.version_id, t.preview_revision, t.data_digest ${readyThumbnailSql} AND t.site_id=$1`, [siteId],
    );
    if (!row || key !== thumbnailCardKey(String(row.version_id), Number(row.preview_revision))) return null;
    return { preview: row.data_digest === null ? await getThumbnails().readThumbnail(siteId) : undefined };
  });
  if (!result) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(await composeCardImage(result.preview)), { headers: CARD_IMAGE_HEADERS });
}

export const CARD_IMAGE_HEADERS = {
  "content-type": "image/png",
  "cache-control": "public, max-age=300",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;
