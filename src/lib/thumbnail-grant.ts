import { config } from "@/lib/config";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { readScopedPreviewKey } from "@/lib/preview-key";
import { tenantActive } from "@/lib/rbac-access";
import { readThumbnailSnapshot } from "@/lib/thumbnail-snapshot";
import type { Site } from "@/lib/types";

export async function thumbnailCaptureCurrent(site: Site, versionId: string): Promise<boolean> {
  return !site.deletedAt && !site.takenDownAt && site.currentVersionId === versionId &&
    await tenantActive(site.tenantId);
}

export async function thumbnailDataAdmission(slug: string, key: string | null) {
  if (!key || !config.thumbnailsEnabled) return null;
  const site = await getSiteBySlug(slug);
  if (!site) return null;
  const grant = await readScopedPreviewKey(key, site);
  if (grant?.renderer !== "thumbnail" || !grant.readerBinding || typeof grant.thumbnailSnapshot !== "string" ||
      grant.thumbnailSnapshot !== await readThumbnailSnapshot(site.id, grant.versionId)) return null;
  const current = await getVersion(grant.versionId);
  if (!current?.capabilities.db || current.siteId !== site.id) return null;
  return { site, served: current, current, binding: grant.readerBinding };
}
