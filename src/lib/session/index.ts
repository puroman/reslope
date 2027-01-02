import { ACCOUNT_HEADER, VISITOR } from "@reslope/contracts/features";
import { AuthError, isAdmin } from "@/lib/auth";
import { backgroundSession } from "@/lib/background-session";
import { acceptedOauthAudience, issuerFor } from "@/lib/bearer";
import { connections } from "@/lib/connected-apps";
import { safeEqual, secret, sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import * as accounts from "@/lib/db-accounts";
import { isGuestIdentity } from "@/lib/email-domain";
import { syncGuestMarker } from "@/lib/guest-markers";
import { isSecureRequest, requestCookies } from "@/lib/http";
import { captureApiRequest } from "@/lib/product-analytics";
import { requestBase } from "@/lib/public-base";
import { cookie as readCookieField } from "@/lib/requests/address";
import { oauthAccessTokenFromRequest, personalTokenIdOf, publishTokenFromRequest } from "@/lib/publish-token";
import { judgeSignIn, signInRules, signInRulesKey, type SignInVerdict } from "@/lib/sign-in-policy";
import { cookie } from "@/lib/sign-in/cookies";
import { delegated, sessions } from "@/lib/sign-in/sessions";
import type { Session } from "@/lib/types";

const credentialsStore = sessions(accounts, () => Date.now(), secret, sha256hex, personalTokenIdOf);
export function mintSession(request: Request, userId: string, options?: Parameters<typeof credentialsStore.issue>[2]) {
  const stale = options?.automatic ? requestCookies(request).explicit : null;
  return credentialsStore.issue(isSecureRequest(request), userId, options, stale);
}
export type MintedSession = Awaited<ReturnType<typeof mintSession>>;

export function clearSessionCookies(request: Request, action: "all" | "login" | "silent" = "all") {
  const { sessions, current, old } = requestCookies(request);
  const secure = isSecureRequest(request);
  const expired = action === "all" ? sessions : [old.session, old.automatic];
  if (action === "login") expired.push(current.automatic);
  return expired.map(key => cookie(secure, key, "", 0));
}

export function endSession(request: Request, scope: "all" | "automatic" = "all") {
  const { sessions, current, old } = requestCookies(request);
  const names = scope === "all" ? sessions : [current.automatic, old.automatic];
  const ids = new Set<string>();
  // Sign-in rejects duplicate names. Revocation must cover every value independently.
  for (const field of request.headers.get("cookie")?.split(";") ?? []) {
    const key = field.trim().split("=", 1)[0];
    if (!names.includes(key)) continue;
    const value = readCookieField(field, key);
    if (value) ids.add(sha256hex(value));
  }
  return accounts.revokeBrowserSessions([...ids]);
}

async function identify(request: Request, readOnly: boolean) {
  const job = backgroundSession(request);
  if (job) {
    const { assertSessionCurrent } = await import("@/lib/authorized-commit");
    await assertSessionCurrent(rbacQuery, job.session);
    return job.session;
  }
  const access = oauthAccessTokenFromRequest(request), personal = publishTokenFromRequest(request);
  // Agent tokens open the operations of Sites alone. They are never a session, and never fall back to one.
  if (/^Bearer\s+rs[gm]_/.test(request.headers.get("authorization") ?? "")) return null;
  // A failed bearer must end the lookup even when a browser cookie would work.
  if (!access && !personal) {
    const { explicit, automatic, lookup } = requestCookies(request);
    return credentialsStore.browser(explicit, automatic, !!lookup("optOut").value);
  }
  const session = access
    ? delegated(await connections.access(access, issuerFor(request), acceptedOauthAudience(request)), request.method, readOnly)
    : await credentialsStore.personal(personal!, request.method, readOnly);
  if (session) captureApiRequest(request, session.userId);
  return session;
}

const decisions = new Map<string, { policy: string; until: number; verdict: SignInVerdict }>();
/** Who is asking. A request that names its account is for that person or for nobody at all, and one for a visitor is not for anybody who is signed in. Any other result is an error. */
export async function resolveSession(request: Request, { readOnly = false } = {}): Promise<Session | null> {
  const session = await admittedSession(request, readOnly), account = request.headers.get(ACCOUNT_HEADER);
  if (account === VISITOR && session) throw new AuthError("This request is for a visitor, and somebody is signed in. Load the page again.");
  if (account !== null && account !== (session?.userId ?? VISITOR)) throw new AuthError("The session of this account has ended. Sign in again.");
  return session;
}

async function admittedSession(request: Request, readOnly: boolean): Promise<Session | null> {
  const session = await identify(request, readOnly);
  if (!session) return null;
  const rules = signInRules();
  if (rules.mode === "open" && !rules.companyDomains.length) return session;
  const { userId } = session, policy = signInRulesKey(rules), at = Date.now();
  let decision = decisions.get(userId);
  if (decision?.policy !== policy || decision.until <= at) {
    const user = await accounts.getUser(userId);
    decision = { policy, until: at + 60_000, verdict: user ? judgeSignIn(user, rules) : "refused" };
    if (user) await syncGuestMarker(rbacQuery, userId, isGuestIdentity(user, rules.companyDomains));
    if (decisions.size > 5000) decisions.clear();
    decisions.set(userId, decision);
  }
  switch (decision.verdict) {
    case "member": return session;
    case "guest": return { ...session, guest: true };
    default: return null;
  }
}

export function isSameOrigin(request: Request) {
  const value = request.headers.get("origin");
  if (!value || value === "null") return false;
  try { return safeEqual(value, new URL(requestBase(request)).origin); }
  catch { return false; }
}

export function csrfSafe(request: Request) {
  return !!(isAdmin(request) || publishTokenFromRequest(request) || oauthAccessTokenFromRequest(request) || isSameOrigin(request));
}
