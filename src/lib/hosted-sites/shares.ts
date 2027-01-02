// Shared links that their owner opened on the share domain. Each one has a name of its own, which is never given to anything else, also after it ended.
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { mainSharingActiveSql } from "@/lib/sharing-sql";
import { conflict, missing } from "./errors";
import { bump, type By } from "./publishing";

/** 130 random bits in lower case, because the DNS does not tell Ab from ab. */
export function shareName(bytes: Uint8Array) {
  let bits = 0, held = 0, name = "";
  for (const byte of bytes) {
    held = (held << 8 | byte) & 0xfff; bits += 8;
    for (; bits >= 5 && name.length < 26; bits -= 5) name += "abcdefghijklmnopqrstuvwxyz234567"[held >> (bits - 5) & 31];
  }
  if (name.length < 26) throw new Error("A share needs 17 random bytes");
  return name;
}

/** Every condition for one share in one place. Visitors, the redirect of the app and the list for the owner use the same one. */
export const shareStateSql = `SELECT h.*,s.slug,s.title,s.kind,s.owner_id,s.tenant_id,s.official_version_id,s.official_revision,s.draft,s.visibility,
  COALESCE(st.generation,0) AS generation,COALESCE(st.held,0) AS held,COALESCE(ss.comments,0) AS main_comments,ic.hash AS icon,
  CASE WHEN s.deleted_at IS NULL AND s.taken_down_at IS NULL AND s.purged_at IS NULL THEN 1 ELSE 0 END AS present,
  CASE WHEN t.disabled_at IS NULL AND u.id IS NOT NULL AND u.disabled_at IS NULL THEN 1 ELSE 0 END AS account_active,
  CASE WHEN s.visibility IN ('public','unlisted') AND ${mainSharingActiveSql} THEN 1 ELSE 0 END AS open,
  l.policy AS link_policy,l.mode AS link_mode,l.version_id AS link_version,l.expires_at AS link_expires,l.revoked_at AS link_revoked,l.revision AS link_revision,l.token AS link_token
  FROM hosted_sites_shares h JOIN sites s ON s.id=h.site_id JOIN tenants t ON t.id=s.tenant_id LEFT JOIN users u ON u.id=s.owner_id
  LEFT JOIN hosted_sites_state st ON st.site_id=s.id LEFT JOIN hosted_sites_icons ic ON ic.site_id=s.id LEFT JOIN site_sharing_state ss ON ss.site_id=s.id LEFT JOIN site_shares l ON l.id=h.share_id`;

/** Empty when visitors can see the share. */
export function whyClosed(row: Row, now: number): string[] {
  const main = row.share_id == null, reasons: [boolean, string][] = [
    [row.revoked_at != null, "switched_off"], [Number(row.present) === 0, "artifact_deleted"], [Number(row.account_active) === 0, "account_disabled"], [row.opted_by !== row.owner_id, "switched_off"],
    [main && !row.official_version_id, "no_official_version"], [main && (Number(row.open) === 0 || Boolean(Number(row.draft))), "not_public"], [main && Number(row.held) === 1, "opened_by_a_folder"],
    [!main && (row.link_policy !== "public" || row.link_revoked != null), "not_public"], [!main && row.link_expires != null && Number(row.link_expires) <= now, "expired"],
    [!main && (row.link_version == null || row.link_version !== row.version_id), "version_not_approved"],
  ];
  return [...new Set(reasons.filter(([holds]) => holds).map(([, name]) => name))];
}
/** The version that the share shows. The main link follows the official one, any other link stays at its own. */
export const shownVersion = (row: Row) => String(row.share_id == null ? row.official_version_id : row.version_id);

export const findShare = async (q: RbacQuery, name: string): Promise<Row | undefined> => (await q(`${shareStateSql} WHERE h.id=$1`, [name]))[0];
export const liveShares = (q: RbacQuery, siteId: string) => q(`${shareStateSql} WHERE h.site_id=$1 AND h.revoked_at IS NULL ORDER BY h.opted_at,h.id`, [siteId]);
/** The open share of one link, or of the main link. */
export const shareOf = async (q: RbacQuery, siteId: string, link: string | null) => (await liveShares(q, siteId)).find(row => (row.share_id ?? null) === link);

export async function openShare(q: RbacQuery, { name, siteId, link, version }: { name: string; siteId: string; link: string | null; version: string }, by: By & { userId: string }, now: number) {
  const [made] = await q("INSERT INTO hosted_sites_shares(id,site_id,share_id,version_id,opted_by,opted_with,opted_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id", [name, siteId, link, version, by.userId, by.credentialId, now]);
  if (!made) throw conflict("try_again", "Send the request again.");
  await bump(q, siteId);
}
export async function closeShare(q: RbacQuery, siteId: string, name: string, reason: string, now: number) {
  const [row] = await q("UPDATE hosted_sites_shares SET revoked_at=COALESCE(revoked_at,$3),revoked_reason=COALESCE(revoked_reason,$4) WHERE id=$1 AND site_id=$2 RETURNING id", [name, siteId, now, reason]);
  if (!row) throw missing("Share");
  await bump(q, siteId);
}
/** Ends the share of a link that now shows something else or to other people. Opening it again needs a new decision, and gives it a new name. */
export async function linkChanged(q: RbacQuery, siteId: string, link: string, reason: string, now: number) {
  const ended = await q("UPDATE hosted_sites_shares SET revoked_at=$3,revoked_reason=$4 WHERE site_id=$1 AND share_id=$2 AND revoked_at IS NULL RETURNING id", [siteId, link, now, reason]);
  if (ended.length) await bump(q, siteId);
}

interface Terms { versionId: string | null; policy: string }
/** Another version, or other people than everybody, need a new decision before the link is on the share domain again. */
export async function afterLinkChange(q: RbacQuery, before: { id: string; siteId: string } & Terms, after: Terms, now: number) {
  if (before.versionId !== after.versionId || before.policy !== after.policy) await linkChanged(q, before.siteId, before.id, "link_changed", now);
}
