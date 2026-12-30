import { canReadSite, canReadVersion } from "@/lib/share";
import { readyThumbnailSql } from "@/lib/thumbnail-sql";
import { rbacQuery } from "@/lib/db";
import { getSite, getVersion } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { tenantActive } from "@/lib/rbac-access";
import { getDescription } from "@/lib/site-details";
import { getStorage } from "@/lib/storage";
import { extractDescription } from "@/lib/upload";
import type { Site, Version } from "@/lib/types";

export * from "@reslope/contracts/brand-card";

export function anonymousRequest(base: string, path: string): Request {
  return new Request(`${base}${path}`);
}

export async function anonymousCanRead(base: string, site: Site, versionId: string): Promise<boolean> {
  const request = anonymousRequest(base, `/s/${site.slug}`);
  try {
    return (await canReadSite(request, site, null, false)) && (await canReadVersion(request, site, versionId, null));
  } catch {
    return false;
  }
}

export async function readCardDescription(site: Site, version: Version): Promise<string | null> {
  const description = await getDescription(site.id).catch(() => null);
  if (description) return description;
  try {
    const { bytes } = await getStorage(version.packageMeta ? "package" : "website").readRange(site.id, version.id, version.entry, 0, 64 * 1024 - 1);
    return extractDescription(Buffer.from(bytes).toString("utf8"));
  } catch {
    return null;
  }
}

export function thumbnailCardKey(versionId: string, previewRevision: number): string {
  return previewRevision > 0 ? `${versionId}.p${previewRevision}` : versionId;
}

export async function thumbnailKeyFor(siteId: string, versionId: string): Promise<string | null> {
  const [row] = await rbacQuery(`SELECT t.version_id, t.preview_revision ${readyThumbnailSql} AND t.site_id=$1`, [siteId]);
  if (!row || String(row.version_id) !== versionId) return null;
  return thumbnailCardKey(versionId, Number(row.preview_revision));
}

export async function shareTarget(siteId: string, versionId?: string | null): Promise<{ site: Site; version: Version } | null> {
  const site = await getSite(siteId);
  if (!site || site.deletedAt || site.takenDownAt || !(await tenantActive(site.tenantId)) || !site.currentVersionId) return null;
  const external = await publicationPolicy.externalSite(site);
  const version = await getVersion(versionId || external.currentVersionId);
  return version && version.siteId === site.id && await publicationPolicy.allowsVersion(site, version.id) ? { site: external, version } : null;
}
