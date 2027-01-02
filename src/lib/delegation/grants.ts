import type { OauthAuthorization, OauthToken, User } from "@/lib/types";
import type { Client, Secrets } from "./clients";
import { matchesResource, normalizeResource, OauthError, parseScopeList, type Audience } from "./scopes";

type Grant = Pick<OauthToken, "userId" | "scope" | "resource" | "grantId" | "grantCreatedAt" | "absoluteExpiresAt" | "clientName">;
type Claim = Pick<Grant, "scope" | "resource"> & { account(): Promise<Pick<User, "id">> };
type Assertion = { assertion: string | null; resource: string | null; scope: string | null };
export interface Revocations {
  revokeOauthGrant(grant: string, when: number): Promise<number>;
  revokeOauthGrantsForClient(user: string, client: string, when: number, except: string): Promise<number>;
}
interface Ledger extends Secrets, Revocations {
  atomic<T>(work: (writes: Revocations) => Promise<T>): Promise<T>;
  now(): number;
  accessPrefix: string;
  challenge(verifier: string): string;
  callback(value: unknown): string | null;
  noteClientUse(client: Client, when: number): Promise<void> | undefined;
  getUser(id: string): Promise<User | null>;
  getOauthToken(id: string): Promise<OauthToken | null>;
  redeemOauthCode(hash: string, when: number): Promise<{ authorization: OauthAuthorization; reused: boolean } | null>;
  consumeOauthRefreshToken(hash: string, when: number): Promise<{ token: OauthToken; reused: boolean } | null>;
  repeatOauthRefreshToken(hash: string, when: number): Promise<boolean>;
  insertOauthTokens(rows: OauthToken[]): Promise<void>;
  touchOauthToken(id: string, when: number): Promise<boolean>;
  revokeOauthToken(id: string, when: number): Promise<boolean>;
  assertionType(): string | null;
  verify(client: Client, data: Assertion, issuer: string, when: number): Promise<Claim>;
}

const hour = 3_600_000, day = 24 * hour;
const denied = (reason: string) => new OauthError("invalid_grant", reason);

function checkTarget(granted: string, issuer: string, requested: string | null) {
  if (!matchesResource(granted, issuer)) throw denied("Wrong issuer for this grant");
  if (requested && normalizeResource(requested, issuer) !== granted) throw new OauthError("invalid_target", "Keep the original resource");
}

export function grants(db: Ledger) {
  async function active(userId: string) {
    const user = await db.getUser(userId);
    if (!user || user.disabledAt !== null) throw denied("Account unavailable");
  }

  function exchange(client: Client, form: URLSearchParams, issuer: string) {
    const type = form.get("grant_type");
    const run = (writes: Revocations) => redeem(client, form, issuer, type, writes);
    return type === "authorization_code" || type === "refresh_token" ? db.atomic(run) : run(db);
  }

  async function redeem(client: Client, form: URLSearchParams, issuer: string, type: string | null, writes: Revocations) {
    const now = db.now(), resource = form.get("resource"), scope = form.get("scope");

    // The app's name says on which kind of device it was approved. Other clients can change theirs.
    const nameOf = (approved: { clientName: string }) => client.kind === "app" ? approved.clientName : client.name;

    async function issue(grant: Grant, renewable = true) {
      await db.noteClientUse(client, now);
      const rows: OauthToken[] = [];
      function mint(kind: OauthToken["kind"], prefix: string, lifetime: number) {
        const value = prefix + db.random(32);
        rows.push({ ...grant, kind, id: db.hash(value), clientId: client.id,
          createdAt: now, expiresAt: Math.min(grant.absoluteExpiresAt, now + lifetime), revokedAt: null, lastUsedAt: null });
        return value;
      }
      const access_token = mint("access", db.accessPrefix, hour);
      const refresh_token = renewable ? mint("refresh", "ahr_", 30 * day) : undefined;
      await db.insertOauthTokens(rows);
      return { token_type: "Bearer", access_token, refresh_token, scope: grant.scope,
        expires_in: Math.max(1, Math.floor((rows[0].expiresAt - now) / 1000)) };
    }

    if (type === "authorization_code") {
      const code = form.get("code"), proof = form.get("code_verifier");
      if (!code || !proof) throw new OauthError("invalid_request", "Provide both code and code_verifier");
      const redemption = await db.redeemOauthCode(db.hash(code), now);
      if (!redemption?.authorization.grantId) throw denied("Code unavailable");
      const { clientId, redirectUri, codeChallenge, userId, approvedAt, grantId, grantExpiresAt } = redemption.authorization;
      if (redemption.reused) {
        await writes.revokeOauthGrant(grantId, now);
        throw denied("Code replay ended this connection");
      }
      if (client.id !== clientId || db.callback(form.get("redirect_uri")) !== redirectUri) throw denied("Client or callback mismatch");
      if (!/^[\w.~-]{43,128}$/.test(proof) || !db.equal(db.challenge(proof), codeChallenge)) throw denied("Invalid S256 proof");
      if (grantExpiresAt !== null && now >= grantExpiresAt) throw denied("Grant expired");
      checkTarget(redemption.authorization.resource, issuer, resource);
      await active(userId);
      if (client.kind === "registered") await writes.revokeOauthGrantsForClient(userId, clientId, now, grantId);
      return issue({ userId, grantId, grantCreatedAt: approvedAt ?? now, absoluteExpiresAt: Math.min(now + 90 * day, grantExpiresAt ?? Infinity),
        clientName: nameOf(redemption.authorization),
        scope: redemption.authorization.scope, resource: redemption.authorization.resource });
    }

    if (type === "refresh_token") {
      const value = form.get("refresh_token");
      if (!value?.startsWith("ahr_")) throw denied("Expected a refresh token");
      const hash = db.hash(value);
      // A client using a different resource can retry without losing its token.
      const original = await db.getOauthToken(hash);
      if (original) checkTarget(original.resource, issuer, original.clientId === client.id ? resource : null);
      const rotation = await db.consumeOauthRefreshToken(hash, now);
      if (!rotation) throw denied("Refresh token unavailable");
      const { token, reused } = rotation;
      const { grantId, userId, grantCreatedAt, absoluteExpiresAt } = token;
      const sameClient = token.clientId === client.id;
      checkTarget(token.resource, issuer, sameClient ? resource : null);
      const recent = token.revokedAt !== null && now - token.revokedAt < 30_000;
      // The answer can get lost, so a repeat replaces the pair nobody used. Two holders never share one.
      // Clients other than the app can renew twice at once. Soon after the first, only that one counts.
      const repeated = reused && (client.kind === "app" || !recent) && await db.repeatOauthRefreshToken(hash, now);
      if (!sameClient || (reused && !repeated)) {
        if (sameClient && recent) throw denied("Use the latest token pair");
        await writes.revokeOauthGrant(grantId, now);
        throw denied("Refresh replay or client mismatch ended the grant");
      }
      if (now >= absoluteExpiresAt) throw denied("Grant expired");
      await active(userId);
      const requested = scope ? parseScopeList(scope) : null;
      const held = parseScopeList(token.scope);
      if (requested && (!requested.length || requested.some(name => !held.includes(name)))) {
        throw new OauthError("invalid_scope", "Choose a subset of the existing permissions");
      }
      // A pair that a repeat replaces must not look like the one before the new pair, or it could be repeated too.
      await writes.revokeOauthGrant(grantId, repeated ? now - 1 : now);
      return issue({ grantId, userId, grantCreatedAt, absoluteExpiresAt, clientName: nameOf(token), resource: token.resource, scope: requested ? requested.join(" ") : token.scope });
    }

    if (!type || type !== db.assertionType()) throw new OauthError("unsupported_grant_type", "Choose an advertised grant type");
    const claim = await db.verify(client, { assertion: form.get("assertion"), resource, scope }, issuer, now);
    return db.atomic(async () => {
      const { id: userId } = await claim.account();
      await active(userId);
      return issue({ userId, clientName: client.name, resource: claim.resource, scope: claim.scope, grantCreatedAt: now,
        absoluteExpiresAt: now + hour, grantId: "grant_" + db.random(16) }, false);
    });
  }

  async function inspect(secret: string, issuer: string, audience: Audience) {
    const now = db.now(), token = await db.getOauthToken(db.hash(secret));
    if (token?.kind !== "access") return "unknown";
    if (token.revokedAt !== null) return "revoked";
    if (now >= token.expiresAt) return "expired";
    if (!matchesResource(token.resource, issuer, audience)) return "foreign";
    return token;
  }

  async function access(secret: string, issuer: string, audience: Audience) {
    const row = await inspect(secret, issuer, audience);
    if (typeof row === "string") return null;
    const now = db.now();
    const noted = row.lastUsedAt && now - row.lastUsedAt <= 300_000 || await db.touchOauthToken(row.id, now);
    return noted ? row : null;
  }

  async function revoke(client: Client, value: string | null) {
    if (!value) return;
    const now = db.now(), row = await db.getOauthToken(db.hash(value));
    // The app may sign out with a used refresh token, when the answer with the next one was lost.
    if (row?.clientId !== client.id || (row.revokedAt !== null && !(client.kind === "app" && row.kind === "refresh"))) return;
    if (row.kind === "access") await db.revokeOauthToken(row.id, now);
    else await db.revokeOauthGrant(row.grantId, now);
  }

  async function profile(secret: string | null, issuer: string) {
    const row = secret && await access(secret, issuer, "either");
    const user = row && await db.getUser(row.userId);
    if (!row || !user || user.disabledAt !== null) return "invalid_token";
    const permissions = parseScopeList(row.scope);
    if (!permissions.includes("openid")) return "insufficient_scope";
    const show = permissions.includes("email") && user.emailVerified && user.email;
    return { sub: user.id, ...(show && { email: user.email, email_verified: true }) };
  }

  return { exchange, inspect, access, revoke, profile };
}
