
import { afterResponse, flushAfterResponseForTests } from "@/lib/deferred-work";
import { createHash, randomUUID } from "node:crypto";
import { appPath } from "@/lib/app-path";
import { config } from "@/lib/config";
import { rbacQuery, siteDataTransaction } from "@/lib/db";
import { getSite, getVersion } from "@/lib/db-sites";
import type { RbacQuery } from "@/lib/rbac-store";
import { mintScopedPreviewKey, previewBaseHref } from "@/lib/preview-key";
import { getStorage, getThumbnails } from "@/lib/storage";
import { AGENT_PREVIEW_IMAGE, AGENT_PREVIEW_PAGE } from "@/lib/agent-preview";
import { autoCard, firstHeading, getSitePreview, renderCardHtml, type PreviewCard } from "@/lib/site-preview";
import { stillPage } from "@/lib/viewing/still";
import { readyThumbnailSql } from "@/lib/thumbnail-sql";
import { thumbnailCaptureCurrent } from "@/lib/thumbnail-grant";
import { pruneStaleDataThumbnail, readThumbnailSnapshot, thumbnailSnapshotIsCurrent, thumbnailSnapshotSql } from "@/lib/thumbnail-snapshot";
import { FRAME_CONTROL, FRAMED_EXPRESSION } from "@/lib/thumbnail-frame";

export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_HEIGHT = 800;
const RENDER_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 10 * 60 * 1000;
const BLANK_IMAGE_BYTES = 4096;

export type ThumbnailOutcome = "ready" | "failed" | "skipped";

export async function renderThumbnail(siteId: string, versionId: string): Promise<ThumbnailOutcome> {
  if (!config.thumbnailsEnabled) return "skipped";
  const [site, version] = await Promise.all([getSite(siteId), getVersion(versionId)]);
  if (!site || !version || version.siteId !== siteId || site.kind === "document" || !await thumbnailCaptureCurrent(site, versionId)) return "skipped";
  let dataSnapshot: string | null = null;
  try {
    await siteDataTransaction(siteId, q => pruneStaleDataThumbnail(q, siteId));
    const versionStorage = getStorage(version.packageMeta ? "package" : "website");
    const listed = version.packageMeta?.files.map((file) => file.path);
    const has = async (name: string) => (listed ? listed.includes(name) : (await versionStorage.stat(siteId, versionId, name)) === "file");
    let bytes: Uint8Array;
    let contentType: string;
    let dataCapture = false;
    const custom = await getSitePreview(siteId);
    // Illustrations are local and optional. Preserve the conventional thumbnail for
    // previous clients and readers who turn illustrations off.
    const fields = custom?.source === "card" ? (JSON.parse(custom.body) as Partial<PreviewCard>) : null;
    const card = fields?.template ? null : fields;
    const explicit = custom && (["html", "png"].includes(custom.source) || card?.image) ? custom : null;
    const pageMode = custom?.source === "page";
    const treeImage = !explicit && !pageMode && (await has(AGENT_PREVIEW_IMAGE));
    const treePage = !explicit && !pageMode && !treeImage && (await has(AGENT_PREVIEW_PAGE));
    if (explicit?.source === "png") {
      bytes = Buffer.from(explicit.body, "base64");
      contentType = "image/png";
    } else if (explicit) {
      bytes = await screenshotHtml(explicit.source === "html" ? stillPage(explicit.body) : renderCardHtml(await cardFor(site, versionStorage, versionId, card!)));
      contentType = "image/webp";
    } else if (treeImage) {
      bytes = await versionStorage.read(siteId, versionId, AGENT_PREVIEW_IMAGE);
      contentType = "image/png";
    } else {
      const readerBinding = version.capabilities.db ? randomUUID() : undefined;
      if (readerBinding) {
        dataSnapshot = await readThumbnailSnapshot(siteId, versionId);
        if (dataSnapshot === null) return "skipped";
      }
      const key = await mintScopedPreviewKey(site, {
        versionId, shareId: null, userId: null, anonOwnerHash: null, fingerprint: "renderer", renderer: "thumbnail", readerBinding,
        thumbnailSnapshot: dataSnapshot ?? undefined,
      });
      const base = config.thumbnailSourceUrl + (readerBinding
        ? appPath(`/api/thumbnail-render/${encodeURIComponent(site.slug)}~${key}`)
        : previewBaseHref(site.slug, key));
      const framed = !pageMode && !treePage;
      bytes = treePage ? await screenshot(base + (readerBinding ? "?entry=preview" : AGENT_PREVIEW_PAGE))
        : framed ? await screenshot(`${base}?${FRAME_CONTROL}=1`, true).catch(() => screenshot(base)) : await screenshot(base);
      dataCapture = readerBinding !== undefined;
      contentType = "image/webp";
      if (framed && bytes.byteLength < BLANK_IMAGE_BYTES && (custom?.source === "auto" || card)) {
        bytes = await screenshotHtml(renderCardHtml(await cardFor(site, versionStorage, versionId, card ?? {})));
        dataCapture = false;
      }
    }
    // Serialize replacement and cleanup with other replicas, data commits, and purge. Chromium
    // runs outside the lock. A capture that overlapped a commit must never reach storage.
    return (await siteDataTransaction<ThumbnailOutcome>(siteId, async q => {
      const fresh = await readThumbnailSnapshot(siteId, versionId, q);
      if (fresh === null || (dataSnapshot !== null && fresh !== dataSnapshot)) return "skipped";
      const [preview] = await q("SELECT revision FROM site_previews WHERE site_id=$1", [siteId]);
      if (Number(preview?.revision ?? 0) !== (custom?.revision ?? 0)) return "skipped";
      const storage = getThumbnails();
      await storage.writeThumbnail(siteId, bytes, contentType, dataCapture);
      await storage.removeThumbnail(siteId, !dataCapture);
      await storage.removeThumbnail(siteId, "legacy-data");
      await record(q, siteId, versionId, "ready", contentType, null, custom?.revision ?? 0,
        dataCapture ? thumbnailDigest(bytes) : null, dataSnapshot);
      return "ready";
    })) ?? "skipped";
  } catch (error) {
    console.error(`[thumbnails] ${site.slug}@${versionId}:`, error);
    const message = String((error as Error)?.message ?? error).slice(0, 500);
    await siteDataTransaction(siteId, async q => {
      const fresh = await readThumbnailSnapshot(siteId, versionId, q);
      if (fresh !== null && (dataSnapshot === null || dataSnapshot === fresh)) {
        await record(q, siteId, versionId, "failed", null, message, 0, null, fresh);
      }
    }).catch(() => {});
    return "failed";
  }
}

async function cardFor(site: { id: string; title: string; kind: string }, storage: ReturnType<typeof getStorage>, versionId: string, given: Partial<PreviewCard> = {}): Promise<PreviewCard> {
  const [{ getDescription }, { getSiteTags }] = await Promise.all([import("@/lib/site-details"), import("@/lib/tags")]);
  const [description, tags] = await Promise.all([getDescription(site.id), getSiteTags(site.id)]);
  let heading = "";
  if (!given.summary && !description && site.kind !== "document") {
    const version = await getVersion(versionId);
    const entry = version?.packageMeta ? null : version?.entry;
    if (entry) heading = firstHeading(Buffer.from(await storage.readRange(site.id, versionId, entry, 0, 64 * 1024 - 1).then((r) => r.bytes)).toString("utf8"));
  }
  const auto = autoCard({ title: site.title, description, tags, heading });
  return { ...auto, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)), headline: given.headline ?? auto.headline };
}

export const PREVIEW_HTML_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
export function withPreviewCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_HTML_CSP}">`;
  return `<!doctype html>${meta}${html.replace(/^\uFEFF?\s*(<!doctype[^>]*>)?/i, "")}`;
}
async function screenshotHtml(html: string): Promise<Uint8Array> {
  const form = new FormData();
  form.append("files", new Blob([withPreviewCsp(html)], { type: "text/html" }), "index.html");
  return gotenbergScreenshot(form, "html");
}

async function screenshot(url: string, framed = false): Promise<Uint8Array> {
  const form = new FormData();
  form.set("url", url);
  form.set("skipNetworkIdleEvent", "false");
  form.set("waitDelay", "1s");
  if (framed) form.set("waitForExpression", FRAMED_EXPRESSION);
  return gotenbergScreenshot(form, "url");
}

async function gotenbergScreenshot(form: FormData, route: "url" | "html"): Promise<Uint8Array> {
  form.set("width", String(THUMBNAIL_WIDTH));
  form.set("height", String(THUMBNAIL_HEIGHT));
  form.set("clip", "true");
  form.set("format", "webp");
  form.set("quality", "80");
  const response = await fetch(`${config.gotenbergUrl}/forms/chromium/screenshot/${route}`, { method: "POST", body: form, signal: AbortSignal.timeout(RENDER_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Gotenberg answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error("Gotenberg returned an empty image");
  return bytes;
}

async function record(q: RbacQuery, siteId: string, versionId: string, status: "ready" | "failed", contentType: string | null, error: string | null, previewRevision: number, dataDigest: string | null, dataSnapshot: string | null) {
  if (status === "ready") {
    await q(
      `INSERT INTO site_thumbnails(site_id, version_id, status, content_type, failed_version_id, attempts, error, updated_at, preview_revision, data_digest, data_snapshot)
       VALUES($1, $2, 'ready', $3, NULL, 0, NULL, $4, $5, $6, $7)
       ON CONFLICT (site_id) DO UPDATE SET version_id = excluded.version_id, status = 'ready', content_type = excluded.content_type,
         failed_version_id = NULL, attempts = 0, error = NULL, updated_at = excluded.updated_at, failed_data_snapshot = NULL, preview_revision = excluded.preview_revision, data_digest = excluded.data_digest, data_snapshot = excluded.data_snapshot`,
      [siteId, versionId, contentType, Date.now(), previewRevision, dataDigest, dataSnapshot],
    );
    return;
  }
  await q(
    `INSERT INTO site_thumbnails(site_id, version_id, status, content_type, failed_version_id, attempts, error, updated_at, failed_data_snapshot)
     VALUES($1, $2, 'failed', NULL, $2, 1, $3, $4, $5)
     ON CONFLICT (site_id) DO UPDATE SET
       attempts = CASE WHEN site_thumbnails.failed_version_id = excluded.failed_version_id
         AND COALESCE(site_thumbnails.failed_data_snapshot, '') = COALESCE(excluded.failed_data_snapshot, '') THEN site_thumbnails.attempts + 1 ELSE 1 END,
       version_id = CASE WHEN site_thumbnails.status = 'ready' THEN site_thumbnails.version_id ELSE excluded.version_id END,
       failed_version_id = excluded.failed_version_id, failed_data_snapshot = excluded.failed_data_snapshot, error = excluded.error, updated_at = excluded.updated_at`,
    [siteId, versionId, error, Date.now(), dataSnapshot],
  );
}

let chain: Promise<unknown> = Promise.resolve();
const queued = new Map<string, Promise<ThumbnailOutcome>>();
function enqueue(siteId: string, versionId: string, again = false): Promise<ThumbnailOutcome> {
  const key = `${siteId}:${versionId}`;
  const existing = queued.get(key);
  if (existing) return again ? existing.then(() => enqueue(siteId, versionId)) : existing;
  const run = chain.then(() => renderThumbnail(siteId, versionId)).catch((error): ThumbnailOutcome => {
    console.error("[thumbnails]", error);
    return "failed";
  });
  queued.set(key, run);
  chain = run.finally(() => queued.delete(key));
  return run;
}

export async function scheduleThumbnailForSite(siteId: string): Promise<void> {
  if (!config.thumbnailsEnabled) return;
  const site = await getSite(siteId);
  if (!site?.currentVersionId) return;
  await rbacQuery("UPDATE site_thumbnails SET attempts = 0, failed_version_id = NULL WHERE site_id = $1 AND failed_version_id IS NOT NULL", [siteId]);
  const versionId = site.currentVersionId;
  afterResponse(() => enqueue(siteId, versionId, true));
}

export function scheduleThumbnail(siteId: string, versionId: string): void {
  if (!config.thumbnailsEnabled) return;
  afterResponse(() => enqueue(siteId, versionId));
}

export async function flushThumbnailsForTests(): Promise<void> {
  await flushAfterResponseForTests();
  await chain;
}

export async function backfillThumbnails(opts: { limit?: number; budgetMs?: number; siteId?: string } = {}): Promise<{ rendered: number; failed: number }> {
  if (!config.thumbnailsEnabled) return { rendered: 0, failed: 0 };
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const rows = await rbacQuery(
    `SELECT s.id, s.current_version_id FROM sites s LEFT JOIN site_thumbnails t ON t.site_id = s.id LEFT JOIN site_previews p ON p.site_id = s.id
     LEFT JOIN site_data d ON d.site_id=s.id
     WHERE (CAST($4 AS TEXT) IS NULL OR s.id=$4)
       AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND s.current_version_id IS NOT NULL AND s.kind <> 'document'
       AND EXISTS (SELECT 1 FROM tenants rt WHERE rt.id = s.tenant_id AND rt.disabled_at IS NULL)
       AND (t.site_id IS NULL
            OR (NOT (t.status = 'ready' AND t.version_id = s.current_version_id AND t.preview_revision = COALESCE(p.revision, 0)
                     AND (COALESCE(t.data_snapshot, '') = (${thumbnailSnapshotSql})
                          OR (t.data_snapshot IS NULL AND t.data_digest IS NULL)))
                AND (COALESCE(t.failed_version_id, '') <> s.current_version_id
                     OR (t.failed_data_snapshot IS NOT NULL AND t.failed_data_snapshot <> (${thumbnailSnapshotSql}))
                     OR (t.attempts < $2 AND t.updated_at < $3))))
     ORDER BY s.updated_at DESC LIMIT $1`,
    [Math.max(1, opts.limit ?? 5), MAX_ATTEMPTS, Date.now() - RETRY_AFTER_MS, opts.siteId ?? null],
  );
  let rendered = 0, failed = 0;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    const outcome = await enqueue(String(row.id), String(row.current_version_id));
    if (outcome === "ready") rendered++; else if (outcome === "failed") failed++;
  }
  return { rendered, failed };
}

const CATCH_UP_INTERVAL_MS = 2 * 60_000;
let lastCatchUp = 0;
let catchingUp = false;
export function catchUpThumbnails(now: number = Date.now(), siteId?: string): void {
  if (!config.thumbnailsEnabled || catchingUp || now - lastCatchUp < CATCH_UP_INTERVAL_MS) return;
  lastCatchUp = now;
  catchingUp = true;
  afterResponse(() => backfillThumbnails({ limit: siteId ? 1 : 20, budgetMs: 90_000, siteId }).finally(() => { catchingUp = false; }));
}

export function __resetThumbnailCatchUpForTests(): void {
  lastCatchUp = 0;
  catchingUp = false;
}

function thumbnailDigest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function readThumbnail(siteId: string): Promise<{ bytes: Uint8Array; contentType: string; versionId: string; sourceVersionId: string; dataCapture: boolean; dataDigest: string | null; dataSnapshot: string | null } | null> {
  try {
    // The image slot is shared by all versions. Hold the writer's lock from
    // reading the key through reading the bytes, including across replicas.
    const picture = await siteDataTransaction(siteId, async q => {
      const [row] = await q(
        `SELECT t.version_id, t.content_type, t.preview_revision, t.data_digest, t.data_snapshot
         ${readyThumbnailSql} AND t.site_id=$1`, [siteId],
      );
      if (!row) return null;
      const sourceVersionId = String(row.version_id);
      const versionId = Number(row.preview_revision) > 0 ? sourceVersionId + ".p" + Number(row.preview_revision) : sourceVersionId;
      const dataDigest = typeof row.data_digest === "string" ? row.data_digest : null;
      const dataSnapshot = typeof row.data_snapshot === "string" ? row.data_snapshot : null;
      if (dataDigest && dataSnapshot === null) return null;
      const bytes = await getThumbnails().readThumbnail(siteId, dataDigest !== null);
      return { bytes, contentType: String(row.content_type ?? "image/webp"), versionId,
        sourceVersionId, dataCapture: dataDigest !== null, dataDigest, dataSnapshot };
    });
    if (!picture) return null;
    const { bytes, sourceVersionId, dataDigest, dataSnapshot } = picture;
    if (dataDigest && dataSnapshot !== null && (thumbnailDigest(bytes) !== dataDigest ||
        !await thumbnailSnapshotIsCurrent(siteId, sourceVersionId, dataDigest, dataSnapshot))) return null;
    return picture;
  } catch {
    return null;
  }
}
