import type { OauthToken, Session } from "@/lib/types";
import { parseScopeList, SCOPE_READ, SCOPE_WRITE } from "@/lib/delegation/scopes";
import { cookie, day, idle, names } from "./cookies";
import { tokenAccess } from "./credentials";
import { InsufficientScopeError, rejectBearer } from "./errors";

type Token = Pick<OauthToken, "id" | "userId" | "createdAt" | "revokedAt" | "lastUsedAt">;
type Details = Partial<Pick<Session, "oidcSid" | "ip" | "userAgent">> & { automatic?: boolean; grant?: { id: string; until: number } };
const updateAfter = 300_000;
const renew = (now: number) => now + idle * 1000;

export function sessions(store: {
  createSession(session: Session): Promise<void>;
  getSession(id: string): Promise<Session | null>;
  touchSession(id: string, expiry: number, now: number): Promise<void>;
  getPublishToken(id: string): Promise<(Token & { expiresAt: number | null; scopes: string | null }) | null>;
  touchPublishToken(id: string, now: number): Promise<void>;
}, now: () => number, secret: (size: number) => string, hash: (value: string) => string, personalId: (value: string) => string) {
  // A late silent response must never delete a newer manual sign-in. Bind the replacement
  // to the rejected credential instead. The stored hash covers the entire new cookie.
  const replacement = (stale: string) => "." + hash("replaces:" + stale);
  async function issue(secure: boolean, userId: string, { automatic, oidcSid = null, ip = null, userAgent = null, grant }: Details = {}, stale: string | null = null) {
    const value = secret(32) + (automatic && stale !== null ? replacement(stale) : "");
    const createdAt = now(), keys = names(secure);
    const session = {
      id: hash(value), userId, createdAt, lastSeenAt: createdAt, revokedAt: null, oidcSid, ip, userAgent,
      expiresAt: Math.min(renew(createdAt), grant?.until ?? Infinity),
      absoluteExpiresAt: grant?.until ?? createdAt + 90 * day * 1000, grantId: grant?.id ?? null,
    };
    await store.createSession(session);
    return { session, cookie: cookie(secure, automatic ? keys.automatic : keys.session, value, idle) };
  }

  async function browser(explicit: string | null, automatic: string | null, optedOut: boolean) {
    const manual = explicit ? await active(explicit) : null;
    if (manual || optedOut || !automatic) return manual;
    if (explicit !== null && !automatic.endsWith(replacement(explicit))) return null;
    return active(automatic);
  }

  async function active(value: string) {
    const row = await store.getSession(hash(value));
    const at = now();
    if (!row || row.revokedAt != null || Math.min(row.expiresAt, row.absoluteExpiresAt) <= at) return null;
    const expiresAt = Math.min(row.absoluteExpiresAt, renew(at));
    if (expiresAt - row.expiresAt <= updateAfter) return row;
    await store.touchSession(row.id, expiresAt, at);
    return { ...row, lastSeenAt: at, expiresAt };
  }

  async function personal(value: string, method: string, readOnly: boolean): Promise<Session | null> {
    const token = await store.getPublishToken(personalId(value));
    if (!token || token.revokedAt != null) return null;
    const at = now(), end = token.expiresAt ?? Infinity;
    // It throws, so that no address can take the request for a visitor's.
    if (end <= at) rejectBearer(true, "expired");
    if (!token.lastUsedAt || at - token.lastUsedAt > updateAfter) await store.touchPublishToken(token.id, at);
    // From here it is held to reading like an app that was only given `artifacts:read`.
    const reads = tokenAccess(token.scopes) === "read" && { scopes: [SCOPE_READ] };
    if (reads && !readOnly && !reading(method))
      throw new InsufficientScopeError(SCOPE_WRITE, reads.scopes, "This personal token can only read. Use one with full access for this.");
    return { ...identity("pt", token), ...reads, expiresAt: Math.min(end, renew(at)), absoluteExpiresAt: Math.min(end, renew(at)) };
  }
  return { issue, browser, personal };
}

function identity(kind: "pt" | "oat", token: Token) {
  return {
    id: kind + ":" + token.id, userId: token.userId, createdAt: token.createdAt, lastSeenAt: token.lastUsedAt,
    oidcSid: null, ip: null, userAgent: null, revokedAt: null,
  };
}

const reading = (method: string) => ["GET", "HEAD", "OPTIONS"].includes(method);

export function delegated(token: OauthToken | null, method: string, readOnly: boolean): Session | null {
  if (!token) return null;
  const scopes = parseScopeList(token.scope);
  if (!scopes.includes(SCOPE_WRITE)) {
    if (!scopes.includes(SCOPE_READ)) throw new InsufficientScopeError(SCOPE_READ, scopes);
    if (!readOnly && !reading(method)) throw new InsufficientScopeError(SCOPE_WRITE, scopes);
  }
  return { ...identity("oat", token), scopes, expiresAt: token.expiresAt, absoluteExpiresAt: token.absoluteExpiresAt };
}
