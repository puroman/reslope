import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { first, rbacQuery } from "@/lib/db";
import { toUploadSession, type Row, type UploadSessionRow } from "@/lib/metadata-model";

export async function insertUploadSession(upload: UploadSessionRow): Promise<void> {
  await rbacQuery(
    "INSERT INTO upload_sessions (version_id, site_id, tenant_id, target_slug, title, owner_key, files, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [upload.versionId, upload.siteId, upload.tenantId ?? null, upload.targetSlug ?? null, upload.title ?? null, upload.ownerKey, JSON.stringify(upload.files), upload.createdAt]);
}

// A null revision denotes a pre-upgrade list. Read the revision and its receipts in one snapshot.
function columns(cached = false) {
  if (config.dbDriver !== "postgres") return "u.*";
  return `u.*, CASE WHEN u.receipt_revision IS NULL THEN u.files
    ${cached ? "WHEN u.receipt_revision=$4 THEN NULL" : ""}
    ELSE (SELECT '[' || COALESCE(string_agg(receipt, ',' ORDER BY position), '') || ']'
      FROM upload_receipts r WHERE r.version_id=u.version_id) END AS receipts`;
}

const session = (row: Row) => toUploadSession({ ...row, files: row.receipts ?? row.files });

// Keep one immutable list for successive requests. A different writer changes the revision,
// so the next read gets its list from PostgreSQL instead. Never cache lease or publication state.
type Snapshot = { id: string; revision: string | null; files: string };
let recent: Snapshot | undefined;

export function getUploadSessionRow(versionId: string): Promise<UploadSessionRow | null> {
  return first(session, `SELECT ${columns()} FROM upload_sessions u WHERE version_id=$1`, versionId);
}

/** An upload as it stands: its version may be live already, and another change may hold it. `lease` is the caller's own claim. */
export async function findUpload(versionId: string, lease = ""): Promise<{ upload: UploadSessionRow; published: boolean; free: boolean } | null> {
  const cached = config.dbDriver === "postgres" && recent?.id === versionId ? recent : undefined;
  const [row] = await rbacQuery(`SELECT ${columns(Boolean(cached))}, EXISTS (SELECT 1 FROM versions v WHERE v.id=u.version_id) AS published,
    (package_lease IS NULL OR package_lease_until<$2 OR package_lease=$3) AS free FROM upload_sessions u WHERE version_id=$1`,
  [versionId, Date.now(), lease, ...(cached ? [cached.revision] : [])]);
  if (row && config.dbDriver === "postgres") {
    row.files = row.receipts ?? cached!.files;
    recent = { id: versionId, revision: row.receipt_revision as string | null, files: String(row.files) };
  }
  return row ? { upload: toUploadSession(row), published: Boolean(row.published), free: Boolean(row.free) } : null;
}

/** Swaps the file list only while it still equals `before`. With a `lease`, also only while nobody else holds the upload and it is not published. */
export async function compareUploadSessionFiles(versionId: string, before: UploadSessionRow["files"], after: UploadSessionRow["files"], lease?: string): Promise<boolean> {
  const known = JSON.stringify(before);
  if (config.dbDriver === "postgres") {
    let saved = recent;
    if (saved?.id !== versionId || saved.files !== known) {
      const [row] = await rbacQuery(`SELECT ${columns()} FROM upload_sessions u WHERE version_id=$1`, [versionId]);
      if (!row || !isDeepStrictEqual(JSON.parse(String(row.receipts)), JSON.parse(known))) return false;
      saved = { id: versionId, revision: row.receipt_revision as string | null, files: String(row.receipts) };
    }
    return swapReceipts(saved, before, after, lease);
  }
  const open = lease === undefined ? "" : `AND (package_lease IS NULL OR package_lease_until<$4 OR package_lease=$5)
    AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=upload_sessions.version_id)`;
  const swap = async (stored: string) => (await rbacQuery(`UPDATE upload_sessions SET files=$1 WHERE version_id=$2 AND files=$3 ${open} RETURNING version_id`,
    [JSON.stringify(after), versionId, stored, ...lease === undefined ? [] : [Date.now(), lease]])).length > 0;
  if (await swap(known)) return true;
  // The same list may be stored with its keys in another order.
  const [saved] = await rbacQuery("SELECT files FROM upload_sessions WHERE version_id=$1", [versionId]);
  return Boolean(saved) && isDeepStrictEqual(JSON.parse(String(saved.files)), JSON.parse(known)) && swap(String(saved.files));
}

// Claim the exact revision and change its suffix in one statement. A lost swap
// produces no rows in won, so neither the delete nor the insert can touch receipts.
async function swapReceipts(saved: Snapshot, before: UploadSessionRow["files"], after: UploadSessionRow["files"], lease?: string) {
  // Uploads drop old receipts and append new ones. Keep the surviving subsequence
  // in place, even when a replacement removes the first file of a large upload.
  let keep = 0;
  const removed: number[] = [];
  if (saved.revision !== null) {
    for (const [index, file] of before.entries()) {
      if (file === after[keep] || isDeepStrictEqual(file, after[keep])) keep++;
      else removed.push(index);
    }
  }
  const revision = randomUUID();
  // Positions can have gaps. Only a removal needs to translate list indices to positions.
  const trim = removed.length ? `, trimmed AS (
    DELETE FROM upload_receipts r USING won WHERE r.version_id=won.version_id AND r.position IN (
      SELECT position FROM (SELECT position, row_number() OVER (ORDER BY position) - 1 AS idx
        FROM upload_receipts WHERE version_id=$2) numbered
      WHERE idx IN (SELECT value::bigint FROM json_array_elements_text($8::text::json)))
  )` : "";
  const [won] = await rbacQuery(`WITH won AS (
    UPDATE upload_sessions SET receipt_revision=$1, files='[]'
    WHERE version_id=$2 AND receipt_revision IS NOT DISTINCT FROM $3::text
      AND ($3::text IS NOT NULL OR files=$4)
      AND ($5::text IS NULL OR ((package_lease IS NULL OR package_lease_until<$6 OR package_lease=$5)
        AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=upload_sessions.version_id)))
    RETURNING version_id
  )${trim}, written AS (
    INSERT INTO upload_receipts(version_id,position,receipt)
    SELECT version_id, (SELECT COALESCE(max(position), -1) FROM upload_receipts WHERE version_id=$2) + n, item
    FROM won, json_array_elements_text($7::text::json) WITH ORDINALITY AS delta(item,n)
  ) SELECT version_id FROM won`, [revision, saved.id, saved.revision, saved.revision === null ? saved.files : null,
    lease ?? null, Date.now(), JSON.stringify(after.slice(keep)), ...(removed.length ? [JSON.stringify(removed)] : [])]);
  if (!won) return false;
  recent = { id: saved.id, revision, files: JSON.stringify(after) };
  return true;
}

export async function deleteUploadSession(versionId: string): Promise<void> {
  await rbacQuery("DELETE FROM upload_sessions WHERE version_id=$1", [versionId]);
}

export async function listUploadSessionsForTarget(ownerKey: string, targetSlug: string): Promise<UploadSessionRow[]> {
  return (await rbacQuery(`SELECT ${columns()} FROM upload_sessions u WHERE owner_key=$1 AND target_slug=$2`, [ownerKey, targetSlug])).map(session);
}

export async function listOpenUploads(owner: string, since: number) {
  const rows = await rbacQuery(`WITH open_uploads AS (
    SELECT * FROM upload_sessions u WHERE owner_key=$1 AND created_at>$2
      AND NOT EXISTS (SELECT 1 FROM package_jobs j WHERE j.version_id=u.version_id)
      AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.id=u.version_id)
    ORDER BY created_at DESC, version_id LIMIT 50)
    SELECT ${columns()} FROM open_uploads u UNION ALL
    SELECT ${columns()} FROM upload_sessions u WHERE owner_key=$3 AND target_slug IN (SELECT version_id FROM open_uploads)
    ORDER BY created_at DESC, version_id`, [owner, since, "mcp-parts:" + owner]);
  const sessions = rows.map(session), parts = sessions.filter(row => row.ownerKey !== owner);
  return sessions.filter(row => row.ownerKey === owner).map(upload => ({
    upload, parts: parts.filter(row => row.targetSlug === upload.versionId),
  }));
}

export async function listUploadSessionsBefore(createdBefore: number): Promise<UploadSessionRow[]> {
  return (await rbacQuery(`SELECT ${columns()} FROM upload_sessions u WHERE created_at<$1`, [createdBefore])).map(session);
}
