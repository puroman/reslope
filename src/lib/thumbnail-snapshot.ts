import { rbacQuery } from "@/lib/db";
import type { RbacQuery } from "@/lib/rbac-store";
import { getThumbnails } from "@/lib/storage";

export const thumbnailSnapshotSql = "CAST(s.thumbnail_data_epoch AS TEXT) || ':' || COALESCE(d.object_key, '')";
const activeCaptureSql = `s.deleted_at IS NULL AND s.taken_down_at IS NULL AND s.purged_at IS NULL
  AND EXISTS (SELECT 1 FROM tenants rt WHERE rt.id=s.tenant_id AND rt.disabled_at IS NULL)`;

export async function readThumbnailSnapshot(siteId: string, versionId: string, q: RbacQuery = rbacQuery): Promise<string | null> {
  const [row] = await q(
    `SELECT ${thumbnailSnapshotSql} AS snapshot FROM sites s LEFT JOIN site_data d ON d.site_id=s.id
      WHERE s.id=$1 AND s.current_version_id=$2 AND ${activeCaptureSql}`, [siteId, versionId],
  );
  return typeof row?.snapshot === "string" ? row.snapshot : null;
}

export async function thumbnailSnapshotIsCurrent(siteId: string, versionId: string, digest: string, snapshot: string): Promise<boolean> {
  const [row] = await rbacQuery(
    `SELECT 1 FROM site_thumbnails t JOIN sites s ON s.id=t.site_id LEFT JOIN site_data d ON d.site_id=s.id
      WHERE t.site_id=$1 AND t.version_id=$2 AND s.current_version_id=$2 AND t.status='ready'
       AND t.data_digest=$3 AND t.data_snapshot=$4 AND t.data_snapshot=(${thumbnailSnapshotSql}) AND ${activeCaptureSql}`,
    [siteId, versionId, digest, snapshot],
  );
  return Boolean(row);
}

const removedSnapshot = "removed";

export async function pruneStaleDataThumbnail(q: RbacQuery, siteId: string, sweepOrphan = false): Promise<void> {
  const [row] = await q(
    `SELECT t.data_snapshot, s.current_version_id, t.version_id, ${thumbnailSnapshotSql} AS snapshot
       FROM site_thumbnails t JOIN sites s ON s.id=t.site_id LEFT JOIN site_data d ON d.site_id=s.id
       WHERE t.site_id=$1 AND t.data_digest IS NOT NULL`, [siteId],
  );
  if (!row || row.data_snapshot === removedSnapshot) {
    if (sweepOrphan) await removeDataSlots(siteId);
    return;
  }
  if (row.data_snapshot === row.snapshot && row.version_id === row.current_version_id) return;
  await removeDataSlots(siteId);
  await q("UPDATE site_thumbnails SET data_snapshot=$2 WHERE site_id=$1", [siteId, removedSnapshot]);
}

async function removeDataSlots(siteId: string) {
  const storage = getThumbnails();
  await storage.removeThumbnail(siteId, true);
  await storage.removeThumbnail(siteId, "legacy-data");
}
