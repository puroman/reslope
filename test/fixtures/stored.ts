import { rbacQuery, rbacTransaction } from "@/lib/db";
import type { InsertSiteInput, InsertVersionInput } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { invite, revokeLinks, uninvite, type Person } from "@/lib/sharing/links";
import type { Visibility } from "@/lib/types";

// Single rows that the product writes only as part of a larger change. Without `q` they go to the running application's database.

export async function insertSite(site: InsertSiteInput, q: RbacQuery = rbacQuery): Promise<void> {
  await q(
    `INSERT INTO sites (id, slug, title, kind, edit_token, anon_owner_id, visibility, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
    [site.id, site.slug, site.title, site.kind, site.editToken, site.anonOwnerId ?? null, site.visibility, Date.now()]);
}

export async function insertVersion(version: InsertVersionInput, q: RbacQuery = rbacQuery): Promise<void> {
  await q(
    `INSERT INTO versions (id, site_id, entry, file_count, byte_size, source, capabilities, package_meta, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [version.id, version.siteId, version.entry, version.fileCount, version.byteSize, version.source,
      JSON.stringify(version.capabilities ?? {}), version.packageMeta ? JSON.stringify(version.packageMeta) : null, Date.now()]);
}

export async function updateSiteVisibility(siteId: string, visibility: Visibility, q: RbacQuery = rbacQuery): Promise<void> {
  await q("UPDATE sites SET visibility=$1 WHERE id=$2 AND deleted_at IS NULL", [visibility, siteId]);
}

export async function saveSetting(scope: string, key: string, value: string, updatedBy: string | null = null, at = Date.now(), q: RbacQuery = rbacQuery): Promise<void> {
  await q(
    `INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (scope, key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    [scope, key, value, updatedBy, at]);
}

/** The product's own revocation, for a test that knows only the link. */
export async function revokeShare(linkId: string, at = Date.now(), q: RbacQuery = rbacQuery): Promise<void> {
  const [link] = await q("SELECT site_id FROM site_shares WHERE id=$1", [linkId]);
  await revokeLinks(q, String(link.site_id), at, linkId);
}

/** The product's own invitation, in a transaction as its callers run it. */
export function inviteGuest(linkId: string, person: Partial<Person>, by: string | null = null, transaction = rbacTransaction): Promise<void> {
  return transaction(q => invite(q, linkId, { userId: null, email: null, displayName: null, ...person }, { by, now: Date.now() }));
}

export function uninviteGuest(linkId: string, person: Parameters<typeof uninvite>[2], transaction = rbacTransaction): Promise<void> {
  return transaction(q => uninvite(q, linkId, person));
}

export async function listGrants(linkId: string, q: RbacQuery = rbacQuery) {
  const rows = await q("SELECT user_id, email, granted_by, granted_at FROM share_grants WHERE share_id=$1 ORDER BY granted_at, COALESCE(user_id, email)", [linkId]);
  return rows.map(row => ({ userId: row.user_id as string | null, email: row.email as string | null, grantedBy: row.granted_by as string | null, grantedAt: Number(row.granted_at) }));
}
