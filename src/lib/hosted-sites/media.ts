// The pictures and documents of a site: what is stored, and what published content shows them. It runs inside the transaction of its caller.
import type { PublicMedia } from "@reslope/contracts/hosted-sites";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { missing } from "./errors";

export interface Variant { width: number; height: number; bytes: number }
export interface Media {
  id: string; siteId: string;
  /** The first half of the SHA-256 of the file. It is part of the address, so an address always means the same bytes. */
  hash: string; name: string; type: string; width: number | null; height: number | null; alt: string; variants: Variant[];
  /** With all variants. */
  bytes: number; replacedBy: string | null; createdAt: number; userId: string | null; credentialId: string | null; deletedAt: number | null;
}
export const toMedia = (row: Row): Media => ({
  id: String(row.id), siteId: String(row.site_id), hash: String(row.hash), name: String(row.name), type: String(row.type), width: row.width == null ? null : Number(row.width), height: row.height == null ? null : Number(row.height), alt: String(row.alt),
  variants: JSON.parse(String(row.variants)) as Variant[], bytes: Number(row.bytes), replacedBy: row.replaced_by as string | null, createdAt: Number(row.created_at), userId: row.user_id as string | null, credentialId: row.credential_id as string | null, deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
});
const marks = (values: readonly unknown[], from: number) => values.map((_, index) => `$${index + from}`).join(",");

export async function insertMedia(q: RbacQuery, media: Omit<Media, "replacedBy" | "deletedAt">) {
  await q("INSERT INTO hosted_sites_media(id,site_id,hash,name,type,bytes,width,height,alt,variants,user_id,credential_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    [media.id, media.siteId, media.hash, media.name, media.type, media.bytes, media.width, media.height, media.alt, JSON.stringify(media.variants), media.userId, media.credentialId, media.createdAt]);
}
export async function mediaById(q: RbacQuery, siteId: string, id: string): Promise<Media> {
  const [row] = await q("SELECT * FROM hosted_sites_media WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL", [siteId, id]);
  if (!row) throw missing("Media object");
  return toMedia(row);
}
export async function mediaByIds(q: RbacQuery, siteId: string, ids: readonly string[]): Promise<Map<string, Media>> {
  const found = new Map<string, Media>();
  for (let start = 0; start < ids.length; start += 200) {
    const part = ids.slice(start, start + 200);
    for (const row of await q(`SELECT * FROM hosted_sites_media WHERE site_id=$1 AND deleted_at IS NULL AND id IN (${marks(part, 2)})`, [siteId, ...part])) found.set(String(row.id), toMedia(row));
  }
  return found;
}
export async function listMedia(q: RbacQuery, siteId: string, { search = null, limit, cursor }: { search?: string | null; limit: number; cursor?: string }) {
  const [at, id] = cursor?.split(":") ?? [], rows = await q(`SELECT m.*,(SELECT COUNT(*) FROM hosted_sites_media_uses u WHERE u.site_id=m.site_id AND u.media_id=m.id AND u.live=1) AS used FROM hosted_sites_media m
    WHERE m.site_id=$1 AND m.deleted_at IS NULL AND (CAST($2 AS TEXT) IS NULL OR LOWER(m.name) LIKE $2 ESCAPE '!' OR LOWER(m.alt) LIKE $2 ESCAPE '!') AND ($3=0 OR m.created_at<$3 OR (m.created_at=$3 AND m.id<$4))
    ORDER BY m.created_at DESC,m.id DESC LIMIT ${Number(limit) + 1}`, [siteId, search && `%${search.toLowerCase().replace(/[!%_]/g, "!$&")}%`, Number(at) || 0, id ?? ""]);
  const last = rows.length > limit ? rows[limit - 1] : null;
  return { items: rows.slice(0, limit).map(row => ({ media: toMedia(row), used: Number(row.used) })), nextCursor: last ? `${last.created_at}:${last.id}` : null };
}
export const hasMedia = async (q: RbacQuery, siteId: string) => (await q("SELECT id FROM hosted_sites_media WHERE site_id=$1 LIMIT 1", [siteId])).length > 0;

/** Who shows an object to visitors: `record:posts/hello` or `version:<id>`. */
export const livingUses = async (q: RbacQuery, siteId: string, id: string) =>
  (await q("SELECT source FROM hosted_sites_media_uses WHERE site_id=$1 AND media_id=$2 AND live=1 ORDER BY source", [siteId, id])).map(row => String(row.source));
export async function setUses(q: RbacQuery, siteId: string, source: string, ids: readonly string[], live = true) {
  await q("DELETE FROM hosted_sites_media_uses WHERE site_id=$1 AND source=$2", [siteId, source]);
  await addUses(q, siteId, ids.map(id => ({ id, source })), live);
}
async function addUses(q: RbacQuery, siteId: string, uses: { id: string; source: string }[], live: boolean) {
  for (let start = 0; start < uses.length; start += 200) {
    const part = uses.slice(start, start + 200);
    await q(`INSERT INTO hosted_sites_media_uses(site_id,media_id,source,live) VALUES ${part.map((_, index) => `($1,$${index * 2 + 2},$${index * 2 + 3},${Number(live)})`).join(",")} ON CONFLICT(site_id,media_id,source) DO UPDATE SET live=excluded.live`, [siteId, ...part.flatMap(({ id, source }) => [id, source])]);
  }
}
/** Another version is the live one: what its files name, and what the records show through the fields that it makes public. */
export async function showVersion(q: RbacQuery, siteId: string, version: string, ids: readonly string[], records: { id: string; source: string }[]) {
  await q("UPDATE hosted_sites_media_uses SET live=0 WHERE site_id=$1 AND source LIKE 'version:%'", [siteId]);
  await q("DELETE FROM hosted_sites_media_uses WHERE site_id=$1 AND source LIKE 'record:%'", [siteId]);
  await addUses(q, siteId, [...ids.map(id => ({ id, source: "version:" + version })), ...records], true);
}
export const idsOfHashes = async (q: RbacQuery, siteId: string, hashes: readonly string[]) => hashes.length
  ? (await q(`SELECT id FROM hosted_sites_media WHERE site_id=$1 AND deleted_at IS NULL AND hash IN (${marks(hashes, 2)})`, [siteId, ...hashes])).map(row => String(row.id)) : [];

export const fileOf = ({ name }: Pick<Media, "name">, width?: number) => width ? `${name.replace(/\.[a-z0-9]+$/, "")}-${width}.webp` : name;
export const addressOf = (media: Pick<Media, "hash" | "name">, width?: number) => `/_media/${media.hash}/${fileOf(media, width)}`;
export const publicMedia = (media: Media): PublicMedia => ({ id: media.id, url: addressOf(media), type: media.type, width: media.width, height: media.height, alt: media.alt, variants: media.variants.map(({ width, height }) => ({ url: addressOf(media, width), width, height })) });
/** The object behind an address, while something public shows it. `width` is null for the file itself. */
export async function shownAt(q: RbacQuery, siteId: string, path: string, drafts = false): Promise<{ media: Media; width: number | null } | null> {
  const [hash, name, ...rest] = path.split("/");
  if (!/^[a-f0-9]{32}$/.test(hash) || !name || rest.length) return null;
  const rows = await q(`SELECT m.* FROM hosted_sites_media m WHERE m.site_id=$1 AND m.hash=$2 AND m.deleted_at IS NULL${drafts ? "" : " AND EXISTS (SELECT 1 FROM hosted_sites_media_uses u WHERE u.site_id=m.site_id AND u.media_id=m.id AND u.live=1)"} ORDER BY m.id`, [siteId, hash]);
  for (const media of rows.map(toMedia)) {
    if (media.name === name) return { media, width: null };
    const variant = media.variants.find(one => fileOf(media, one.width) === name);
    if (variant) return { media, width: variant.width };
  }
  return null;
}

/** Objects that nothing names, neither live content nor any kept revision or version. The first look only notes the time. */
export async function unusedMedia(q: RbacQuery, now: number, retention: number): Promise<Media[]> {
  const unused = `deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM hosted_sites_media_uses u WHERE u.site_id=hosted_sites_media.site_id AND u.media_id=hosted_sites_media.id)
    AND NOT EXISTS (SELECT 1 FROM hosted_sites_revisions r WHERE r.site_id=hosted_sites_media.site_id AND r.data LIKE '%' || hosted_sites_media.id || '%')`;
  await q(`UPDATE hosted_sites_media SET unused_since=NULL WHERE unused_since IS NOT NULL AND NOT (${unused})`);
  await q(`UPDATE hosted_sites_media SET unused_since=$1 WHERE unused_since IS NULL AND created_at<$2 AND ${unused}`, [now, now - 86_400_000]);
  return (await q(`UPDATE hosted_sites_media SET deleted_at=$1 WHERE unused_since<$2 AND ${unused} RETURNING *`, [now, now - retention])).map(toMedia);
}
