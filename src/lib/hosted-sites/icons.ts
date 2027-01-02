// The icon that somebody set for a site. Each function works inside the transaction of its caller.
import type { RbacQuery } from "@/lib/rbac-store";
import type { By } from "./publishing";

export interface SiteIcon { picture: Buffer; hash: string; updatedAt: number }

export async function readIcon(q: RbacQuery, siteId: string): Promise<SiteIcon | null> {
  const [row] = await q("SELECT picture,hash,updated_at FROM hosted_sites_icons WHERE site_id=$1", [siteId]);
  return row ? { picture: Buffer.from(String(row.picture), "base64"), hash: String(row.hash), updatedAt: Number(row.updated_at) } : null;
}
export async function writeIcon(q: RbacQuery, siteId: string, { picture, hash }: Pick<SiteIcon, "picture" | "hash">, by: By, now: number) {
  await q(`INSERT INTO hosted_sites_icons(site_id,picture,hash,user_id,credential_id,updated_at) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(site_id) DO UPDATE SET picture=excluded.picture,hash=excluded.hash,user_id=excluded.user_id,credential_id=excluded.credential_id,updated_at=excluded.updated_at`,
  [siteId, picture.toString("base64"), hash, by.userId, by.credentialId, now]);
}
/** Returns the name of the icon that was there. With a credential, only an icon that this one set is removed. */
export async function dropIcon(q: RbacQuery, siteId: string, credentialId?: string): Promise<string | null> {
  const [row] = await q(`DELETE FROM hosted_sites_icons WHERE site_id=$1${credentialId ? " AND credential_id=$2" : ""} RETURNING hash`, [siteId, ...(credentialId ? [credentialId] : [])]);
  return row ? String(row.hash) : null;
}
