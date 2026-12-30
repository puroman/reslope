import { createHash } from "node:crypto";
import { z } from "zod";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import type { Illustration } from "@reslope/contracts/covers";
import { rbacQuery } from "@/lib/db";
import type { RbacQuery } from "@/lib/rbac-store";
import { BadRequestError } from "@/lib/errors";

export const PREVIEW_HTML_MAX_BYTES = 256 * 1024;
export const PREVIEW_PNG_MAX_BYTES = 2 * 1024 * 1024;
const IMAGE_MAX_BYTES = 512 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const legacyCard = z.object({
  headline: z.string().trim().min(1).max(90).describe("Large line: what the artifact is, in a few words. Defaults to the title."),
  summary: z.string().trim().max(220).optional().describe("One sentence on what it is for and who it helps. Defaults to the description."),
  facts: z.array(z.string().trim().min(1).max(48)).max(4).optional().describe("Up to four short facts shown as chips: area, date, status, key number."),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Accent colour as #rrggbb."),
  kind: z.string().trim().max(32).optional().describe("Small label above the headline, e.g. Report, Prototype, Design review."),
  image: z.string().max(Math.ceil(IMAGE_MAX_BYTES / 3) * 4).optional().describe("Optional base64 PNG or JPEG (up to 512 KiB) shown on the right: a key screen, chart or diagram."),
}).strict();
export const previewCardSchema = z.union([legacyCard.partial({ headline: true }), illustrationSchema]);
export type PreviewCard = z.infer<typeof legacyCard> & Partial<Illustration>;

export const previewInputSchema = z.union([
  z.object({ card: previewCardSchema }).strict(),
  z.object({ html: z.string().min(1) }).strict(),
  z.object({ png: z.string().min(1) }).strict(),
  z.object({ auto: z.literal(true) }).strict(),
  z.object({ page: z.literal(true) }).strict(),
]);
export type PreviewInput = z.infer<typeof previewInputSchema>;
export type PreviewSource = "default" | "card" | "auto" | "html" | "png" | "page";
export interface StoredPreview { source: PreviewSource; body: string; coverVersionId?: string; revision: number; updatedAt: number }

function imageMime(base64: string): "image/png" | "image/jpeg" {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > IMAGE_MAX_BYTES) throw new BadRequestError("card image is larger than 512 KiB");
  if (bytes.subarray(0, 8).equals(PNG_MAGIC)) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  throw new BadRequestError("card image must be a base64 PNG or JPEG");
}

export function toStored(input: PreviewInput): { source: PreviewSource; body: string } {
  if ("card" in input) {
    if ("image" in input.card && input.card.image) imageMime(input.card.image);
    return { source: "card", body: JSON.stringify(input.card) };
  }
  if ("html" in input) {
    if (Buffer.byteLength(input.html) > PREVIEW_HTML_MAX_BYTES) throw new BadRequestError("preview html is larger than 256 KiB");
    return { source: "html", body: input.html };
  }
  if ("png" in input) {
    const bytes = Buffer.from(input.png, "base64");
    if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) throw new BadRequestError("preview png must be base64 PNG bytes");
    if (bytes.length > PREVIEW_PNG_MAX_BYTES) throw new BadRequestError("preview png is larger than 2 MiB");
    return { source: "png", body: bytes.toString("base64") };
  }
  return { source: "auto" in input ? "auto" : "page", body: "" };
}

export async function getSitePreview(siteId: string, q: RbacQuery = rbacQuery): Promise<StoredPreview | null> {
  const [row] = await q("SELECT source, body, revision, updated_at, cover_version_id FROM site_previews WHERE site_id=$1", [siteId]);
  return row ? { coverVersionId: row.cover_version_id ? String(row.cover_version_id) : undefined, source: String(row.source) as PreviewSource, body: String(row.body), revision: Number(row.revision), updatedAt: Number(row.updated_at) } : null;
}

export async function putSitePreview(siteId: string, input: PreviewInput | null, userId: string | null, q: RbacQuery = rbacQuery): Promise<number> {
  const { source, body } = input ? toStored(input) : { source: "default" as const, body: "" };
  await q(
    `INSERT INTO site_previews(site_id, source, body, revision, updated_by, updated_at, cover_version_id) VALUES($1, $2, $3,
       COALESCE((SELECT t.preview_revision FROM site_thumbnails t WHERE t.site_id=$1), 0) + 1, $4, $5, CASE WHEN $6=1 THEN (SELECT current_version_id FROM sites WHERE id=$1) END)
     ON CONFLICT (site_id) DO UPDATE SET source = excluded.source, body = excluded.body, revision = site_previews.revision + 1,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at, cover_version_id = excluded.cover_version_id`,
    [siteId, source, body, userId, Date.now(), input && "card" in input && "template" in input.card ? 1 : 0],
  );
  const [row] = await q("SELECT revision FROM site_previews WHERE site_id=$1", [siteId]);
  return Number(row.revision);
}

export async function bumpDerivedPreview(siteId: string, q: RbacQuery): Promise<boolean> {
  const rows = await q("UPDATE site_previews SET revision = revision + 1, updated_at = $2 WHERE site_id = $1 AND source IN ('auto', 'card') RETURNING site_id", [siteId, Date.now()]);
  return Boolean(rows.length);
}

export async function refreshDerivedPreview(siteId: string): Promise<void> {
  if (await bumpDerivedPreview(siteId, rbacQuery)) await (await import("@/lib/thumbnails")).scheduleThumbnailForSite(siteId);
}

export function describePreview(preview: StoredPreview | null, versionId?: string, verifyImage = false) {
  if (!preview) return { source: "default" as const, revision: 0 };
  if (preview.source === "default") return { source: "default" as const, revision: preview.revision, updatedAt: preview.updatedAt };
  const card = preview.source === "card" ? JSON.parse(preview.body) : null;
  if (card?.template && (!preview.coverVersionId || preview.coverVersionId !== versionId)) {
    return { source: "default" as const, revision: preview.revision };
  }
  return {
    source: preview.source, revision: preview.revision, updatedAt: preview.updatedAt,
    ...(card && { card: { ...card, image: undefined } }),
    ...(card?.template && { coverVersionId: preview.coverVersionId }),
    // Editors can verify a replay without returning the embedded image to readers.
    ...(verifyImage && card && !card.template && {
      cardImageSha256: card.image ? createHash("sha256").update(card.image, "base64").digest("hex") : null,
    }),
  };
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function firstHeading(html: string): string {
  const match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) ?? html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return "";
  return match[1].replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().slice(0, 120);
}

export function autoCard(site: { title: string; description?: string | null; tags: readonly string[]; heading?: string }): PreviewCard {
  const type = site.tags.find((tag) => tag.startsWith("type:"))?.slice(5);
  const heading = site.heading && site.heading.toLowerCase() !== site.title.toLowerCase() ? site.heading : "";
  return {
    headline: site.title.slice(0, 90),
    summary: (site.description || heading || "").slice(0, 220) || undefined,
    facts: site.tags.filter((tag) => !tag.startsWith("type:")).map((tag) => tag.replace(/^project:/, "")).slice(0, 4).map((tag) => tag.slice(0, 48)),
    ...(type ? { kind: type.slice(0, 32) } : {}),
  };
}

export function renderCardHtml(card: PreviewCard): string {
  const accent = card.accent ?? "#3d5afe";
  const image = card.image ? `<figure class="visual"><img src="data:${imageMime(card.image)};base64,${card.image}" alt=""></figure>` : "";
  const facts = card.facts?.length ? `<ul class="facts">${card.facts.map((fact) => `<li>${escape(fact)}</li>`).join("")}</ul>` : "";
  const size = card.headline.length > 48 ? 52 : 68;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=1280"><style>
*{box-sizing:border-box}html,body{margin:0;background:#f6f5f1;color:#1c1b19;overflow:hidden}
body{font:400 22px/1.4 ui-sans-serif,-apple-system,"Segoe UI",system-ui,"Noto Sans",sans-serif}
.frame{width:1280px;height:800px;padding:80px 88px;display:grid;grid-template-columns:${image ? "1fr 1fr" : "1fr"};gap:64px;align-items:center;border-top:14px solid ${accent}}
.kind{font-size:20px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${accent}}
h1{margin:16px 0 24px;font-size:${size}px;line-height:1.05;font-weight:700;letter-spacing:-.02em;overflow-wrap:anywhere}
.summary{margin:0;font-size:30px;color:#55524b;max-width:${image ? 520 : 1000}px}
.facts{display:flex;flex-wrap:wrap;gap:12px;margin:40px 0 0;padding:0;list-style:none}
.facts li{padding:8px 18px;border:2px solid #e4e1d9;border-radius:999px;font-size:20px;color:#55524b}
.visual{margin:0;height:600px;border-radius:28px;background:#fff;border:1px solid #e4e1d9;overflow:hidden}
.visual img{width:100%;height:100%;object-fit:cover;object-position:top center}
</style></head><body><main class="frame"><section>${card.kind ? `<div class="kind">${escape(card.kind)}</div>` : ""}<h1>${escape(card.headline)}</h1>${card.summary ? `<p class="summary">${escape(card.summary)}</p>` : ""}${facts}</section>${image}</main></body></html>`;
}
