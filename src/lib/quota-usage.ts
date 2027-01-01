import type { QuotaOwner } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

export function storedBytesSql(where: string): string {
  return `(
    (SELECT COALESCE(SUM(v.byte_size), 0) FROM sites s JOIN versions v ON v.site_id=s.id
      WHERE s.purged_at IS NULL AND (${where}))
    + (SELECT COALESCE(SUM(d.byte_size), 0) FROM sites s JOIN site_data d ON d.site_id=s.id
      WHERE s.purged_at IS NULL AND (${where}))
    + (SELECT COALESCE(SUM(m.bytes), 0) FROM sites s JOIN hosted_sites_media m ON m.site_id=s.id
      WHERE m.deleted_at IS NULL AND s.purged_at IS NULL AND (${where}))
    + (SELECT COALESCE(SUM(LENGTH(r.data)), 0) FROM sites s JOIN hosted_sites_revisions r ON r.site_id=s.id
      WHERE s.purged_at IS NULL AND (${where}))
  )`;
}

export async function readOwnerUsage(q: RbacQuery, owner: QuotaOwner): Promise<{ sites: number; bytes: number }> {
  const where = owner.userId ? "s.owner_id=$1" : "s.owner_id IS NULL AND s.anon_owner_id=$1";
  const [row] = await q(`
    SELECT (SELECT COUNT(*) FROM sites s WHERE ${where} AND s.deleted_at IS NULL) AS sites,
           ${storedBytesSql(where)} AS bytes`, [owner.userId ?? owner.anonId]);
  return { sites: Number(row.sites), bytes: Number(row.bytes) };
}
