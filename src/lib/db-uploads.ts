import { isDeepStrictEqual } from "node:util";
import { first, rbacQuery } from "@/lib/db";
import { toUploadSession, type UploadSessionRow } from "@/lib/metadata-model";

export async function insertUploadSession(upload: UploadSessionRow): Promise<void> {
  await rbacQuery(
    "INSERT INTO upload_sessions (version_id, site_id, tenant_id, target_slug, title, owner_key, files, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [upload.versionId, upload.siteId, upload.tenantId ?? null, upload.targetSlug ?? null, upload.title ?? null, upload.ownerKey, JSON.stringify(upload.files), upload.createdAt]);
}

export function getUploadSessionRow(versionId: string): Promise<UploadSessionRow | null> {
  return first(toUploadSession, "SELECT * FROM upload_sessions WHERE version_id=$1", versionId);
}

/** An upload as it stands: its version may be live already, and another change may hold it. `lease` is the caller's own claim. */
export async function findUpload(versionId: string, lease = ""): Promise<{ upload: UploadSessionRow; published: boolean; free: boolean } | null> {
  const [row] = await rbacQuery(`SELECT u.*, EXISTS (SELECT 1 FROM versions v WHERE v.id=u.version_id) AS published,
    (package_lease IS NULL OR package_lease_until<$2 OR package_lease=$3) AS free FROM upload_sessions u WHERE version_id=$1`,
  [versionId, Date.now(), lease]);
  return row ? { upload: toUploadSession(row), published: Boolean(row.published), free: Boolean(row.free) } : null;
}

/** Swaps the file list only while it still equals `before`. With a `lease`, also only while nobody else holds the upload and it is not published. */
export async function compareUploadSessionFiles(versionId: string, before: UploadSessionRow["files"], after: UploadSessionRow["files"], lease?: string): Promise<boolean> {
  const known = JSON.stringify(before);
  const open = lease === undefined ? "" : `AND (package_lease IS NULL OR package_lease_until<$4 OR package_lease=$5)
    AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=upload_sessions.version_id)`;
  const swap = async (stored: string) => (await rbacQuery(`UPDATE upload_sessions SET files=$1 WHERE version_id=$2 AND files=$3 ${open} RETURNING version_id`,
    [JSON.stringify(after), versionId, stored, ...lease === undefined ? [] : [Date.now(), lease]])).length > 0;
  if (await swap(known)) return true;
  // The same list may be stored with its keys in another order.
  const [saved] = await rbacQuery("SELECT files FROM upload_sessions WHERE version_id=$1", [versionId]);
  return Boolean(saved) && isDeepStrictEqual(JSON.parse(String(saved.files)), JSON.parse(known)) && swap(String(saved.files));
}

export async function deleteUploadSession(versionId: string): Promise<void> {
  await rbacQuery("DELETE FROM upload_sessions WHERE version_id=$1", [versionId]);
}

export async function listUploadSessionsForTarget(ownerKey: string, targetSlug: string): Promise<UploadSessionRow[]> {
  return (await rbacQuery("SELECT * FROM upload_sessions WHERE owner_key=$1 AND target_slug=$2", [ownerKey, targetSlug])).map(toUploadSession);
}

export async function listOpenUploads(owner: string, since: number) {
  const rows = await rbacQuery(`WITH open_uploads AS (
    SELECT * FROM upload_sessions u WHERE owner_key=$1 AND created_at>$2
      AND NOT EXISTS (SELECT 1 FROM package_jobs j WHERE j.version_id=u.version_id)
      AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=u.version_id)
    ORDER BY created_at DESC, version_id LIMIT 50)
    SELECT * FROM open_uploads UNION ALL
    SELECT * FROM upload_sessions WHERE owner_key=$3 AND target_slug IN (SELECT version_id FROM open_uploads)
    ORDER BY created_at DESC, version_id`, [owner, since, "mcp-parts:" + owner]);
  const sessions = rows.map(toUploadSession), parts = sessions.filter(row => row.ownerKey !== owner);
  return sessions.filter(row => row.ownerKey === owner).map(upload => ({
    upload, parts: parts.filter(row => row.targetSlug === upload.versionId),
  }));
}

export async function listUploadSessionsBefore(createdBefore: number): Promise<UploadSessionRow[]> {
  return (await rbacQuery("SELECT * FROM upload_sessions WHERE created_at<$1", [createdBefore])).map(toUploadSession);
}
