import { first, joinTransaction, rbacQuery, rbacTransaction } from "@/lib/db";
import {
  createId, toDeviceGrant, toOauthAuthorization, toOauthClient, toOauthConnection, toOauthToken, toOidcFlow, toPublishToken, toSession, toUser, tuples,
  UserCodeConflictError, type CreateOidcFlowInput, type CreateSessionInput, type DeviceGrant, type PublishToken, type UpsertUserInput,
} from "@/lib/metadata-model";
import { SCOPE_SESSION } from "@/lib/delegation/scopes";
import { initializeUserTenant, searchTenantUsers, type RbacQuery } from "@/lib/rbac-store";
import { AuthError } from "@/lib/sign-in/errors";
import type { OauthAuthorization, OauthClientRecord, OauthConnection, OauthToken, Session, User } from "@/lib/types";

const DAY = 24 * 60 * 60 * 1000;

/** A name that others may see: never an address or the provider's id. */
function shownName(value: string | null | undefined, { providerSubject, email }: UpsertUserInput): string | null {
  const name = value?.trim();
  return name && !name.includes("@") && name !== providerSubject && name.toLowerCase() !== email?.toLowerCase() ? name : null;
}

/** Saves a sign-in. With `migrateVerifiedEmail`, an unknown subject takes over the oldest account with that verified email. */
export async function upsertUser(input: UpsertUserInput): Promise<User & { created: boolean }> {
  const { authProvider, providerSubject, email = null, emailVerified = false } = input;
  const now = Date.now(), newId = createId("usr");
  const { row, matches } = await joinTransaction(async q => {
    const matches = input.migrateVerifiedEmail && emailVerified && email ? await q(
      `SELECT id, provider_subject FROM users
       WHERE auth_provider=$1 AND email_verified AND lower(email)=lower($2)
         AND NOT EXISTS (SELECT 1 FROM users known WHERE known.auth_provider=$1 AND known.provider_subject=$3)
       ORDER BY created_at, id LIMIT 2`, [authProvider, email, providerSubject]) : [];
    if (matches.length) await q("UPDATE users SET provider_subject=$1 WHERE id=$2", [providerSubject, String(matches[0].id)]);
    const [{ id }] = await q(
      `INSERT INTO users (id, auth_provider, provider_subject, email, email_verified, display_name, avatar_url, created_at, updated_at, last_login_at)
       VALUES ($1, $2, $3, $4, $5=1, $6, $7, $8, $8, $8)
       ON CONFLICT (auth_provider, provider_subject) DO UPDATE SET
         email=excluded.email, email_verified=excluded.email_verified, display_name=excluded.display_name,
         avatar_url=excluded.avatar_url, updated_at=excluded.updated_at, last_login_at=excluded.last_login_at
       RETURNING id`,
      [newId, authProvider, providerSubject, email, Number(emailVerified), shownName(input.displayName, input), input.avatarUrl ?? null, now]);
    if (input.publicDisplayName !== undefined) await q("UPDATE users SET public_display_name=$2 WHERE id=$1", [String(id), shownName(input.publicDisplayName, input)]);
    await initializeUserTenant(q, String(id));
    const [row] = await q("SELECT * FROM users WHERE id=$1", [String(id)]);
    return { row, matches };
  });
  if (matches.length) {
    const moved = JSON.stringify({
      userId: row.id, oldSubject: matches[0].provider_subject, newSubject: providerSubject, matchedUserIds: matches.map(match => match.id),
    });
    console.info("[oidc-account-migration]", moved);
    if (matches.length > 1) console.warn("[oidc-account-migration] Duplicate email; selected earliest account", moved);
  }
  return { ...toUser(row), created: row.id === newId };
}

export function getUser(id: string): Promise<User | null> {
  return first(toUser, "SELECT * FROM users WHERE id=$1", id);
}

/** Several accounts can have verified one address. Without `id` the oldest counts, with it only that account. */
export function getUserByVerifiedEmail(email: string, id: string | null = null): Promise<User | null> {
  return first(toUser, `SELECT * FROM users WHERE email_verified AND lower(email)=lower($1) AND id=COALESCE(CAST($2 AS TEXT),id)
    ORDER BY created_at, id LIMIT 1`, email, id);
}

export async function searchUsers(q: string, viewerId: string, limit = 10): Promise<User[]> {
  return (await searchTenantUsers(rbacQuery, q, viewerId, limit)).map(toUser);
}

/** `at` null enables the account again. False when it already is in the asked state. */
export async function setUserDisabled(id: string, at: number | null, reason: string | null): Promise<boolean> {
  const changed = await joinTransaction(q => q(
    `UPDATE users SET disabled_at=$1, disabled_reason=$2, updated_at=$3
     WHERE id=$4 AND disabled_at IS ${at === null ? "NOT NULL" : "NULL"} RETURNING id`,
    [at, at === null ? null : reason, at ?? Date.now(), id]));
  return changed.length > 0;
}

/** How many were still valid. Takes the shared lock: a change that already checked this access commits first. */
async function revoke(table: "sessions" | "publish_tokens" | "oauth_tokens", at: number, which: string, ...params: (string | null)[]): Promise<number> {
  const revoked = await joinTransaction(q => q(
    `UPDATE ${table} SET revoked_at=$1 WHERE revoked_at IS NULL AND ${which} RETURNING id`, [at, ...params]));
  return revoked.length;
}

/** Adds a credential for an active account. Disabling takes the same lock, so it always finds the ones issued before it. */
function issue(userId: string, add: (q: RbacQuery) => Promise<unknown>): Promise<void> {
  return joinTransaction(async q => {
    const active = await q("SELECT id FROM users WHERE id=$1 AND disabled_at IS NULL", [userId]);
    if (!active.length) throw new AuthError("Account unavailable");
    await add(q);
  });
}

/** Ends everything an account signed in with, in the transaction that disables it. */
export async function revokeCredentials(q: RbacQuery, userId: string, now: number): Promise<void> {
  for (const table of ["sessions", "publish_tokens", "oauth_tokens"]) {
    await q(`UPDATE ${table} SET revoked_at=$1 WHERE user_id=$2 AND revoked_at IS NULL`, [now, userId]);
  }
  await q("DELETE FROM device_grants WHERE user_id=$1 AND status='approved'", [userId]);
  // Also requests nobody answered yet, so that an answer already on its way finds nothing to approve.
  await q("DELETE FROM oauth_authorizations WHERE user_id=$1 AND consumed_at IS NULL", [userId]);
}

// Settings lists a connection while its refresh token is live. An app's session follows the same token,
// so it never outlasts the point where its owner can still see and disconnect it.
const renewable = (grant: string) => `SELECT 1 FROM oauth_tokens t
  WHERE t.grant_id=${grant} AND t.kind='refresh' AND t.revoked_at IS NULL AND t.expires_at>$2`;
const opensSession = (scope: string) => `' '||${scope}||' ' LIKE '% ${SCOPE_SESSION} %'`;
const opener = (grant: string) => `${renewable(grant)} AND ${opensSession("t.scope")}`;

/** For a query on sessions whose $2 is the time. Browser sessions have no grant. */
export const connectionLives = `(grant_id IS NULL OR EXISTS (${opener("sessions.grant_id")}))`;

export function createSession(session: CreateSessionInput): Promise<void> {
  const now = Date.now(), grant = session.grantId ?? null;
  return issue(session.userId, async q => {
    if (grant) {
      if (!(await q(opener("$1"), [grant, now])).length) throw new AuthError("Connect the app again");
      // One connection holds one window session. A new one replaces it.
      await q("UPDATE sessions SET revoked_at=$1 WHERE grant_id=$2 AND revoked_at IS NULL", [now, grant]);
    }
    await q(
      `INSERT INTO sessions (id, user_id, oidc_sid, created_at, last_seen_at, expires_at, absolute_expires_at, ip, user_agent, grant_id)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8, $9)`,
      [session.id, session.userId, session.oidcSid ?? null, now, session.expiresAt, session.absoluteExpiresAt,
        session.ip ?? null, session.userAgent ?? null, grant]);
  });
}

export function getSession(id: string): Promise<Session | null> {
  return first(toSession, `SELECT * FROM sessions WHERE id=$1 AND ${connectionLives}`, id, Date.now());
}

export async function touchSession(id: string, expiresAt: number, lastSeenAt: number): Promise<void> {
  await rbacQuery("UPDATE sessions SET last_seen_at=$1, expires_at=$2 WHERE id=$3 AND revoked_at IS NULL", [lastSeenAt, expiresAt, id]);
}

export async function revokeBrowserSessions(ids: string[]): Promise<void> {
  if (ids.length) await revoke("sessions", Date.now(), `id IN (${ids.map((_, i) => `$${i + 2}`)})`, ...ids);
}

export function revokeUserSessions(userId: string, exceptId: string | null = null): Promise<number> {
  return revoke("sessions", Date.now(), "user_id=$2 AND id<>$3", userId, exceptId ?? "");
}

export function revokeSessionsByOidcSid(sid: string): Promise<number> {
  return revoke("sessions", Date.now(), "oidc_sid=$2", sid);
}

/** Also clears flows that ended over a day ago. */
export async function createOidcFlow(flow: CreateOidcFlowInput): Promise<void> {
  const now = Date.now();
  await rbacQuery("DELETE FROM oidc_flows WHERE expires_at<$1", [now - DAY]);
  await rbacQuery("INSERT INTO oidc_flows (flow_id, verifier, nonce, return_to, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [flow.flowId, flow.verifier, flow.nonce, flow.returnTo, now, flow.expiresAt]);
}

export function consumeOidcFlow(flowId: string, now = Date.now()): Promise<CreateOidcFlowInput | null> {
  return first(toOidcFlow, "UPDATE oidc_flows SET consumed_at=$2 WHERE flow_id=$1 AND consumed_at IS NULL AND expires_at>$2 RETURNING *", flowId, now);
}

type NewPublishToken = { id: string; userId: string; name: string; createdAt: number; scopes?: string | null; expiresAt?: number | null };
const addPublishToken = (q: RbacQuery, { id, userId, name, createdAt, scopes = null, expiresAt = null }: NewPublishToken) =>
  q("INSERT INTO publish_tokens (id, user_id, name, created_at, scopes, expires_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [id, userId, name, createdAt, scopes, expiresAt]);

export function insertPublishToken(token: NewPublishToken): Promise<void> {
  return issue(token.userId, q => addPublishToken(q, token));
}

export function getPublishToken(id: string): Promise<PublishToken | null> {
  return first(toPublishToken, "SELECT * FROM publish_tokens WHERE id=$1", id);
}

export async function touchPublishToken(id: string, lastUsedAt: number): Promise<void> {
  await rbacQuery("UPDATE publish_tokens SET last_used_at=$1 WHERE id=$2 AND revoked_at IS NULL", [lastUsedAt, id]);
}

export async function listPublishTokens(userId: string): Promise<PublishToken[]> {
  return (await rbacQuery(`SELECT * FROM publish_tokens WHERE user_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$2)
    ORDER BY created_at DESC, id`, [userId, Date.now()])).map(toPublishToken);
}

export async function revokePublishToken(id: string, userId: string): Promise<boolean> {
  return await revoke("publish_tokens", Date.now(), "id=$2 AND user_id=$3", id, userId) > 0;
}

export async function insertOauthClient(client: OauthClientRecord): Promise<void> {
  await rbacQuery(
    `INSERT INTO oauth_clients (id, secret_hash, name, redirect_uris, token_endpoint_auth_method, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [client.id, client.secretHash, client.name, JSON.stringify(client.redirectUris), client.tokenEndpointAuthMethod, client.createdAt, client.lastUsedAt]);
}

export function getOauthClient(id: string): Promise<OauthClientRecord | null> {
  return first(toOauthClient, "SELECT * FROM oauth_clients WHERE id=$1", id);
}

export async function touchOauthClient(id: string, now = Date.now()): Promise<void> {
  await rbacQuery("UPDATE oauth_clients SET last_used_at=$1 WHERE id=$2", [now, id]);
}

export async function insertOauthAuthorization(request: OauthAuthorization): Promise<void> {
  await rbacQuery(
    `INSERT INTO oauth_authorizations (id, client_id, client_name, redirect_uri, scope, state, code_challenge, resource,
       user_id, code_hash, grant_id, created_at, expires_at, approved_at, consumed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [request.id, request.clientId, request.clientName, request.redirectUri, request.scope, request.state, request.codeChallenge, request.resource,
      request.userId, request.codeHash, request.grantId, request.createdAt, request.expiresAt, request.approvedAt, request.consumedAt]);
}

export function getOauthAuthorization(id: string): Promise<OauthAuthorization | null> {
  return first(toOauthAuthorization, "SELECT * FROM oauth_authorizations WHERE id=$1", id);
}

export async function approveOauthAuthorization(
  id: string, userId: string, code: { codeHash: string; grantId: string; expiresAt: number; grantExpiresAt?: number | null }, now = Date.now(),
): Promise<boolean> {
  const approved = await rbacQuery(
    `UPDATE oauth_authorizations SET code_hash=$3, grant_id=$4, expires_at=$5, approved_at=$6, grant_expires_at=$7
     WHERE id=$1 AND user_id=$2 AND approved_at IS NULL AND consumed_at IS NULL AND expires_at>$6 RETURNING id`,
    [id, userId, code.codeHash, code.grantId, code.expiresAt, now, code.grantExpiresAt ?? null]);
  return approved.length > 0;
}

export async function consumeOauthAuthorization(id: string, now = Date.now()): Promise<boolean> {
  return (await rbacQuery("UPDATE oauth_authorizations SET consumed_at=$1 WHERE id=$2 AND consumed_at IS NULL RETURNING id", [now, id])).length > 0;
}

/** Only the first call gets `reused: false`. Null for a code that is unknown or ran out unused. */
export async function redeemOauthCode(codeHash: string, now = Date.now()): Promise<{ authorization: OauthAuthorization; reused: boolean } | null> {
  const fresh = await first(toOauthAuthorization,
    "UPDATE oauth_authorizations SET consumed_at=$2 WHERE code_hash=$1 AND consumed_at IS NULL AND expires_at>$2 RETURNING *", codeHash, now);
  const authorization = fresh ?? await first(toOauthAuthorization,
    "SELECT * FROM oauth_authorizations WHERE code_hash=$1 AND consumed_at IS NOT NULL", codeHash);
  return authorization && { authorization, reused: !fresh };
}

/** All of them or none. */
export async function insertOauthTokens(tokens: OauthToken[]): Promise<void> {
  const rows = tokens.map(t => [t.id, t.kind, t.grantId, t.userId, t.clientId, t.clientName, t.scope, t.resource,
    t.grantCreatedAt, t.createdAt, t.expiresAt, t.absoluteExpiresAt, t.lastUsedAt, t.revokedAt]);
  await rbacQuery(
    `INSERT INTO oauth_tokens (id, kind, grant_id, user_id, client_id, client_name, scope, resource,
       grant_created_at, created_at, expires_at, absolute_expires_at, last_used_at, revoked_at) VALUES ${tuples(rows)}`, rows.flat());
}

export function getOauthToken(id: string): Promise<OauthToken | null> {
  return first(toOauthToken, "SELECT * FROM oauth_tokens WHERE id=$1", id);
}

/** False if the token has ended meanwhile. */
export async function touchOauthToken(id: string, now = Date.now()): Promise<boolean> {
  return (await rbacQuery("UPDATE oauth_tokens SET last_used_at=$1 WHERE id=$2 AND revoked_at IS NULL RETURNING id", [now, id])).length > 0;
}

/** Same answers as `redeemOauthCode`. A revoked token counts as reused. */
export async function consumeOauthRefreshToken(id: string, now = Date.now()): Promise<{ token: OauthToken; reused: boolean } | null> {
  const fresh = await first(toOauthToken,
    "UPDATE oauth_tokens SET revoked_at=$2 WHERE id=$1 AND kind='refresh' AND revoked_at IS NULL AND expires_at>$2 RETURNING *", id, now);
  const token = fresh ?? await first(toOauthToken, "SELECT * FROM oauth_tokens WHERE id=$1 AND kind='refresh' AND revoked_at IS NOT NULL", id);
  return token && { token, reused: !fresh };
}

/**
 * Lets a used refresh token be used again if nobody has used the pair it was exchanged for, and ends that access token.
 * A renewal gives its new tokens the time at which it ends the old one, and that is how the pair is found.
 */
export async function repeatOauthRefreshToken(id: string, now = Date.now()): Promise<boolean> {
  const unused = await rbacQuery(
    `UPDATE oauth_tokens SET revoked_at=$2 WHERE kind='access' AND revoked_at IS NULL AND last_used_at IS NULL
       AND EXISTS (SELECT 1 FROM oauth_tokens used WHERE used.id=$1 AND used.kind='refresh' AND used.grant_id=oauth_tokens.grant_id AND used.revoked_at=oauth_tokens.created_at)
       AND EXISTS (SELECT 1 FROM oauth_tokens next WHERE next.kind='refresh' AND next.grant_id=oauth_tokens.grant_id AND next.created_at=oauth_tokens.created_at
         AND next.revoked_at IS NULL AND next.expires_at>$2) RETURNING id`, [id, now]);
  if (!unused.length) return false;
  await rbacQuery("UPDATE oauth_tokens SET revoked_at=$2 WHERE id=$1", [id, now]);
  return true;
}

export async function revokeOauthToken(id: string, now = Date.now()): Promise<boolean> {
  return await revoke("oauth_tokens", now, "id=$2", id) > 0;
}

/** With `userId`, only when the grant is theirs. */
export function revokeOauthGrant(grantId: string, now = Date.now(), userId: string | null = null): Promise<number> {
  return revoke("oauth_tokens", now, "grant_id=$2 AND user_id=COALESCE($3, user_id)", grantId, userId);
}

export function revokeOauthGrantsForClient(userId: string, clientId: string, now: number, exceptGrantId: string): Promise<number> {
  return revoke("oauth_tokens", now, "user_id=$2 AND client_id=$3 AND grant_id<>$4", userId, clientId, exceptGrantId);
}

/** One per grant that can still be refreshed, with the last use of any of its tokens. */
export async function listOauthConnections(userId: string, now = Date.now()): Promise<OauthConnection[]> {
  const rows = await rbacQuery(
    `SELECT live.grant_id AS id, live.client_id, live.client_name, live.scope, live.grant_created_at AS connected_at,
       (SELECT MAX(used.last_used_at) FROM oauth_tokens used WHERE used.grant_id=live.grant_id) AS last_used_at
     FROM oauth_tokens live WHERE live.user_id=$1 AND live.kind='refresh' AND live.revoked_at IS NULL AND live.expires_at>$2
     ORDER BY live.grant_created_at DESC, live.grant_id`, [userId, now]);
  return rows.map(toOauthConnection);
}

/** Revoked tokens stay a week, and a code that opened an app stays as long as its connection, so that a replayed one is still recognised. */
export async function pruneOauth(now = Date.now()): Promise<number> {
  const requests = await rbacQuery(
    `DELETE FROM oauth_authorizations WHERE expires_at<$1
       AND NOT (${opensSession("scope")} AND EXISTS (${renewable("oauth_authorizations.grant_id")})) RETURNING id`, [now - DAY, now]);
  // A renewal can be repeated for as long as the tokens are here that show nobody used its answer.
  const tokens = await rbacQuery("DELETE FROM oauth_tokens WHERE expires_at<$1 OR revoked_at<$1 RETURNING id", [now - 7 * DAY]);
  const clients = await rbacQuery(
    `DELETE FROM oauth_clients WHERE (last_used_at IS NULL AND created_at<$1)
       OR (last_used_at<$2 AND NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.client_id=oauth_clients.id)) RETURNING id`,
    [now - DAY, now - 90 * DAY]);
  return requests.length + tokens.length + clients.length;
}

type NewDeviceGrant = { deviceCode: string; userCode: string; createdAt: number; expiresAt: number; name?: string | null; scopes?: string | null };
export async function insertDeviceGrant(grant: NewDeviceGrant): Promise<void> {
  const saved = await rbacQuery(
    `INSERT INTO device_grants (device_code, user_code, created_at, expires_at, name, scopes) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_code) DO NOTHING RETURNING device_code`,
    [grant.deviceCode, grant.userCode, grant.createdAt, grant.expiresAt, grant.name ?? null, grant.scopes ?? null]);
  if (!saved.length) throw new UserCodeConflictError();
}

export function getDeviceGrant(deviceCode: string): Promise<DeviceGrant | null> {
  return first(toDeviceGrant, "SELECT * FROM device_grants WHERE device_code=$1", deviceCode);
}

export function getPendingDeviceGrant(userCode: string, now = Date.now()): Promise<DeviceGrant | null> {
  return first(toDeviceGrant, "SELECT * FROM device_grants WHERE user_code=$1 AND status='pending' AND expires_at>$2", userCode, now);
}

/** Extra powers have to be named here. Without them it approves an ordinary request only. A token that approves also sets an end.
 *  Takes the shared lock: disabling the account finds the approval, or comes first and there is none. */
export async function approveDeviceGrant(userCode: string, userId: string, now = Date.now(), extra?: { scopes: string; expiresAt: number | null }): Promise<boolean> {
  const approved = await joinTransaction(q => q(
    `UPDATE device_grants SET status='approved', user_id=$1, token_expires_at=$4
     WHERE user_code=$2 AND status='pending' AND expires_at>$3 AND COALESCE(scopes,'')=$5
       AND EXISTS (SELECT 1 FROM users u WHERE u.id=$1 AND u.disabled_at IS NULL) RETURNING device_code`,
    [userId, userCode, now, extra?.expiresAt ?? null, extra?.scopes ?? ""]));
  return approved.length > 0;
}

/** Trades an approved sign-in for a publishing token, once, while the account is active. Returns whose it is.
 *  An older release can approve without showing the powers. That sets no end, and such a sign-in gives no token. One that can only read has no end. */
export function redeemDeviceGrant(deviceCode: string, token: { id: string; name: string }, now = Date.now()): Promise<string | null> {
  return rbacTransaction(async q => {
    const [grant] = await q(
      `UPDATE device_grants SET status='consumed', consumed_at=$1 WHERE device_code=$2 AND status='approved' AND expires_at>$1
         AND (scopes IS NULL OR scopes='read' OR token_expires_at IS NOT NULL)
         AND EXISTS (SELECT 1 FROM users u WHERE u.id=device_grants.user_id AND u.disabled_at IS NULL) RETURNING *`, [now, deviceCode]);
    if (!grant) return null;
    const userId = String(grant.user_id), { name, scopes, tokenExpiresAt: expiresAt } = toDeviceGrant(grant);
    await addPublishToken(q, { ...token, ...(name && { name }), userId, createdAt: now, scopes, expiresAt });
    return userId;
  });
}
