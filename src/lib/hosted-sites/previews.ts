// Private previews: one site, one choice of revisions and one person each. An address is used for one preview and never again.
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Shown } from "./public-records";

export interface Choice {
  /** The latest draft of each record at that moment. Otherwise what is published. */
  drafts: boolean; at: number;
  /** Exactly these revisions, by `posts/hello`. */
  records: Record<string, string>;
}
export interface Preview {
  id: string;
  /** Null for the sandbox of the app, which has no address of its own. */
  host: string | null;
  siteId: string; version: string; choice: Choice; userId: string; credentialId: string; createdAt: number; linkUntil: number; expiresAt: number; opened: boolean;
}
const toPreview = (row: Row): Preview => ({
  id: String(row.id), host: row.host as string | null, siteId: String(row.site_id), version: String(row.version_id), choice: JSON.parse(String(row.revisions)) as Choice, userId: String(row.user_id), credentialId: String(row.credential_id),
  createdAt: Number(row.created_at), linkUntil: Number(row.link_until), expiresAt: Number(row.expires_at), opened: row.session_hash !== null,
});
const live = "revoked_at IS NULL AND expires_at>";

export async function insertPreview(q: RbacQuery, { id, host, siteId, version, choice, userId, credentialId, createdAt, linkUntil, expiresAt }: Omit<Preview, "opened">, linkHash: string) {
  await q("INSERT INTO hosted_sites_previews(id,host,link_hash,site_id,version_id,revisions,user_id,credential_id,created_at,link_until,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [id, host, linkHash, siteId, version, JSON.stringify(choice), userId, credentialId, createdAt, linkUntil, expiresAt]);
}
/** The first one to open the link gets the session. The database decides, so of two at once only one does. */
export async function openLink(q: RbacQuery, host: string | null, linkHash: string, sessionHash: string, now: number): Promise<Preview | null> {
  const [row] = await q(`UPDATE hosted_sites_previews SET session_hash=$3 WHERE link_hash=$1 AND ${host === null ? "host IS NULL AND CAST($4 AS TEXT) IS NULL" : "host=$4"} AND session_hash IS NULL AND link_until>$2 AND ${live}$2 RETURNING *`, [linkHash, now, sessionHash, host]);
  return row ? toPreview(row) : null;
}
export async function previewBySession(q: RbacQuery, host: string | null, sessionHash: string, now: number): Promise<Preview | null> {
  const [row] = await q(`SELECT * FROM hosted_sites_previews WHERE session_hash=$1 AND ${live}$2`, [sessionHash, now]);
  return row && row.host === host ? toPreview(row) : null;
}
export async function previewById(q: RbacQuery, siteId: string, id: string, now: number): Promise<Preview | null> {
  const [row] = await q(`SELECT * FROM hosted_sites_previews WHERE id=$1 AND site_id=$2 AND ${live}$3`, [id, siteId, now]);
  return row ? toPreview(row) : null;
}
export const livePreviews = async (q: RbacQuery, siteId: string, now: number) => (await q(`SELECT * FROM hosted_sites_previews WHERE site_id=$1 AND ${live}$2 ORDER BY created_at DESC,id LIMIT 200`, [siteId, now])).map(toPreview);
export const endPreview = (q: RbacQuery, id: string, now: number) => q("UPDATE hosted_sites_previews SET revoked_at=$2 WHERE id=$1 AND revoked_at IS NULL", [id, now]);

/** The revision of each record that the preview shows, for the query of the records. Every value in it was checked to be a plain name. */
export function shownIn({ drafts, at, records }: Choice): Shown {
  const plain = (value: string) => { if (!/^[A-Za-z0-9_.~:@+/-]+$/.test(value)) throw new Error("Invalid name in a preview"); return `'${value}'`; };
  const named = Object.entries(records).map(([record, revision]) => [plain(record), plain(revision)]);
  return r => {
    const latest = `(SELECT d.id FROM hosted_sites_revisions d WHERE d.site_id=${r}.site_id AND d.collection=${r}.collection AND d.record_id=${r}.id AND d.created_at<=${Number(at)} ORDER BY d.number DESC LIMIT 1)`;
    return `(CASE ${named.map(([record, revision]) => `WHEN ${r}.collection || '/' || ${r}.id=${record} THEN ${revision}`).join(" ")} WHEN ${Number(!drafts)}=1 OR ${r}.state='archived' THEN ${r}.published_id ELSE ${latest} END)`;
  };
}
