import type { Row } from "@/lib/metadata-model";
import { assertNotWorkspaceSnapshot } from "@/lib/template-library/snapshot";
import type { RbacQuery } from "@/lib/rbac-store";
import { safeRelativePath } from "@/lib/storage/rules/paths";

export interface SiteDataSnapshot {
  objectKey: string;
  sha256: string;
  byteSize: number;
  docCount: number;
  updatedBy: string | null;
}

export interface SiteDataPointer extends SiteDataSnapshot {
  siteId: string;
  generation: number;
  updatedAt: number;
}

export type UploadSiteDataSnapshot = (
  current: SiteDataPointer | null,
  nextGeneration: number,
) => Promise<SiteDataSnapshot | null>;

export type AuthorizeSiteDataCommit = (q: RbacQuery) => Promise<void>;

function toSiteDataPointer(row: Row): SiteDataPointer {
  return {
    siteId: row.site_id as string,
    generation: Number(row.generation),
    objectKey: row.object_key as string,
    sha256: row.sha256 as string,
    byteSize: Number(row.byte_size),
    docCount: Number(row.doc_count),
    updatedAt: new Date(row.updated_at as Date | string).getTime(),
    updatedBy: row.updated_by as string | null,
  };
}

async function findLiveSitePointer(q: RbacQuery, siteId: string): Promise<Row | undefined> {
  const [row] = await q(
    "SELECT d.*, s.owner_id, s.anon_owner_id FROM sites s LEFT JOIN site_data d ON d.site_id=s.id WHERE s.id=$1 AND s.deleted_at IS NULL",
    [siteId],
  );
  return row;
}

export async function readSiteDataPointer(q: RbacQuery, siteId: string): Promise<SiteDataPointer | null> {
  const row = await findLiveSitePointer(q, siteId);
  return row?.site_id != null ? toSiteDataPointer(row) : null;
}

export async function markSiteDataUpload(q: RbacQuery, siteId: string): Promise<void> {
  await q("UPDATE sites SET has_data_upload=TRUE WHERE id=$1 AND NOT has_data_upload", [siteId]);
}

function validateSnapshot(siteId: string, generation: number, snapshot: SiteDataSnapshot): void {
  const prefix = `sites/${siteId}/_data/${generation}-`;
  const key = snapshot.objectKey;
  if (siteId.includes("/") || !key.startsWith(prefix) || safeRelativePath(key, "package") !== key ||
      !/^[a-zA-Z0-9_-]+\.sqlite$/.test(key.slice(prefix.length))) {
    throw new Error("Invalid site data snapshot key");
  }
  if (!Number.isSafeInteger(snapshot.byteSize) || snapshot.byteSize < 0) {
    throw new Error("Invalid site data snapshot byte size");
  }
  if (!Number.isInteger(snapshot.docCount) || snapshot.docCount < 0 || snapshot.docCount > 2_147_483_647) {
    throw new Error("Invalid site data snapshot document count");
  }
  if (!/^[a-f0-9]{64}$/.test(snapshot.sha256)) throw new Error("Invalid site data snapshot SHA-256");
}

export async function advanceSiteDataPointer(
  q: RbacQuery,
  dialect: "postgres" | "sqlite",
  siteId: string,
  upload: UploadSiteDataSnapshot,
  { authorize, markFirstUpload }: {
    authorize?: AuthorizeSiteDataCommit;
    markFirstUpload?: () => Promise<void>;
  } = {},
): Promise<SiteDataPointer | null> {
  const row = await findLiveSitePointer(q, siteId);
  if (!row) return null;
  // Shared by ordinary writes, connector imports and restores. Reject before staging bytes.
  await assertNotWorkspaceSnapshot(q, siteId);
  const current = row.site_id != null ? toSiteDataPointer(row) : null;
  if (!current) await markFirstUpload?.();
  const generation = (current?.generation ?? 0) + 1;
  if (!Number.isSafeInteger(generation)) throw new Error("Site data generation is out of range");
  const snapshot = await upload(current, generation);
  if (snapshot) validateSnapshot(siteId, generation, snapshot);

  let owner = row;
  if (dialect === "postgres") {
    if (snapshot) await q("SELECT pg_advisory_xact_lock(4127714)");
    const [site] = await q("SELECT owner_id, anon_owner_id FROM sites WHERE id=$1 AND deleted_at IS NULL FOR NO KEY UPDATE", [siteId]);
    if (!site) return null;
    owner = site;
    const [locked] = await q("SELECT generation FROM site_data WHERE site_id=$1 FOR UPDATE", [siteId]);
    if (Number(locked?.generation ?? 0) !== generation - 1) throw new Error("Site data pointer changed during upload");
  }

  if (!snapshot) return current;
  await authorize?.(q);
  const { assertQuotaRoom, quotaOwnerFor } = await import("@/lib/quota");
  await assertQuotaRoom(quotaOwnerFor({
    ownerId: owner.owner_id as string | null,
    anonOwnerId: owner.anon_owner_id as string | null,
  }), { bytes: snapshot.byteSize - (current?.byteSize ?? 0) }, q);

  return savePointer(q, siteId, generation, snapshot);
}

export async function insertInitialSiteDataPointer(q: RbacQuery, siteId: string, snapshot: SiteDataSnapshot) {
  validateSnapshot(siteId, 1, snapshot);
  await savePointer(q, siteId, 1, snapshot);
  await markSiteDataUpload(q, siteId);
}

async function savePointer(q: RbacQuery, siteId: string, generation: number, snapshot: SiteDataSnapshot) {
  const [saved] = await q(
    `INSERT INTO site_data (site_id, generation, object_key, sha256, byte_size, doc_count, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (site_id) DO UPDATE SET
       generation=excluded.generation, object_key=excluded.object_key, sha256=excluded.sha256, byte_size=excluded.byte_size,
       doc_count=excluded.doc_count, updated_at=excluded.updated_at, updated_by=excluded.updated_by
     RETURNING *`,
    [siteId, generation, snapshot.objectKey, snapshot.sha256, snapshot.byteSize, snapshot.docCount, new Date().toISOString(), snapshot.updatedBy],
  );
  return toSiteDataPointer(saved);
}
