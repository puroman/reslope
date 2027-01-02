// What an agent token may do. Every use reads it again, so a change or a revocation counts from the next request.
import type { AdminOption, GrantLimit, SiteScope } from "@reslope/contracts/site-operations";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

export interface Grant {
  id: string;
  userId: string;
  name: string;
  /** The connected app that uses it with its own token. Null for a token of its own. */
  connectionId: string | null;
  scopes: SiteScope[];
  /** Ids of artifacts, not their slugs, so a new artifact with an old name is never included. */
  artifacts: string[];
  allowCreate: boolean;
  hostnames: string[];
  adminOptions: Partial<Record<AdminOption, boolean>>;
  /** The only host that the app may move to with this token. */
  limits: Partial<Record<GrantLimit, number>>;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}
export type NewGrant = Omit<Grant, "lastUsedAt" | "revokedAt"> & { secretHash: string | null };

const number = (value: unknown) => value == null ? null : Number(value);
export const toGrant = (row: Row): Grant => ({
  id: String(row.id), userId: String(row.user_id), name: String(row.name), connectionId: row.connection_id as string | null,
  scopes: JSON.parse(String(row.scopes)), artifacts: JSON.parse(String(row.artifacts)), allowCreate: Number(row.allow_create) === 1,
  hostnames: JSON.parse(String(row.hostnames)), adminOptions: JSON.parse(String(row.admin_options)), limits: JSON.parse(String(row.limits)),
  createdAt: Number(row.created_at), expiresAt: Number(row.expires_at), lastUsedAt: number(row.last_used_at), revokedAt: number(row.revoked_at),
});

/** For a query on hosted_sites_grants g. The grant of an app ends with its connection, whichever way that ends. */
export const alive = (now: string) => `g.revoked_at IS NULL AND g.expires_at>${now} AND EXISTS (SELECT 1 FROM users u WHERE u.id=g.user_id AND u.disabled_at IS NULL)
  AND (g.connection_id IS NULL OR EXISTS (SELECT 1 FROM oauth_tokens o WHERE o.grant_id=g.connection_id AND o.revoked_at IS NULL AND o.expires_at>${now}))`;
/** `lock` keeps a revocation waiting until the change that uses the grant is saved, or refuses the change after it. */
async function find(q: RbacQuery, column: "id" | "secret_hash", value: string, now: number, lock: string) {
  const [row] = await q(`SELECT g.* FROM hosted_sites_grants g WHERE g.${column}=$1 AND ${alive("$2")}${lock}`, [value, now]);
  return row ? toGrant(row) : null;
}
export const grantBySecret = (q: RbacQuery, hash: string, now: number) => find(q, "secret_hash", hash, now, "");
export const liveGrant = (q: RbacQuery, id: string, now: number, lock = "") => find(q, "id", id, now, lock);

/** The grant of a connected app. An app that is disconnected has no session that could ask here. */
export async function grantOfConnection(q: RbacQuery, connectionId: string, userId: string, now: number) {
  const [row] = await q(`SELECT g.* FROM hosted_sites_grants g WHERE g.connection_id=$1 AND ${alive("$2")} AND g.user_id=$3 ORDER BY g.created_at DESC LIMIT 1`, [connectionId, now, userId]);
  return row ? toGrant(row) : null;
}

export async function insertGrant(q: RbacQuery, grant: NewGrant) {
  await q(`INSERT INTO hosted_sites_grants(id,user_id,name,secret_hash,connection_id,scopes,artifacts,allow_create,hostnames,admin_options,limits,created_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [grant.id, grant.userId, grant.name, grant.secretHash, grant.connectionId, JSON.stringify(grant.scopes),
    JSON.stringify(grant.artifacts), Number(grant.allowCreate), JSON.stringify(grant.hostnames), JSON.stringify(grant.adminOptions), JSON.stringify(grant.limits),
    grant.createdAt, grant.expiresAt]);
}

export async function saveGrant(q: RbacQuery, grant: Grant) {
  await q(`UPDATE hosted_sites_grants SET name=$2,scopes=$3,artifacts=$4,allow_create=$5,hostnames=$6,admin_options=$7,limits=$8,expires_at=$9 WHERE id=$1`,
    [grant.id, grant.name, JSON.stringify(grant.scopes), JSON.stringify(grant.artifacts), Number(grant.allowCreate), JSON.stringify(grant.hostnames),
      JSON.stringify(grant.adminOptions), JSON.stringify(grant.limits), grant.expiresAt]);
}

/** Everything that still hangs on the grant ends with it. What is published stays. */
export async function revokeGrant(q: RbacQuery, id: string, by: string, now: number) {
  const revoked = await q("UPDATE hosted_sites_grants SET revoked_at=$2,revoked_by=$3 WHERE id=$1 AND revoked_at IS NULL RETURNING id", [id, now, by]);
  return revoked.length > 0;
}

/** What a token asked for and has not got yet ends with it. What it published stays until somebody takes it back. */
export async function endGrantWork(q: RbacQuery, grant: Pick<Grant, "id">, now: number) {
  const credential = "agt:" + grant.id;
  await q("UPDATE hosted_sites_schedules SET state='cancelled',reason='token_revoked',decided_at=$2 WHERE credential_id=$1 AND state='waiting'", [credential, now]);
  await q("UPDATE hosted_sites_previews SET revoked_at=$2 WHERE credential_id=$1 AND revoked_at IS NULL", [credential, now]);
}

export const coversHost = (grant: Grant, host: string) => grant.hostnames.includes(host);
export const describeGrant = ({ userId: _, artifacts, ...grant }: Grant, slugs: Map<string, string>) => ({
  ...grant, artifacts: artifacts.flatMap(id => slugs.get(id) ?? []),
});
