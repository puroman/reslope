import { anonymousEditToken } from "@/lib/anonymous-access";
import { config } from "@/lib/config";
import { safeEqual, sha256hex } from "@/lib/crypto";
import { oauthAccessTokenFromRequest, personalTokenIdOf, publishTokenFromRequest } from "@/lib/publish-token";
import { policy } from "@/lib/settings";
import { bearer } from "@/lib/sign-in/credentials";
import { AuthError, rejectBearer, TokenRejectedError } from "@/lib/sign-in/errors";
import { judgeSignIn, signInRefusal, signInRules } from "@/lib/sign-in-policy";
import type { Session } from "@/lib/types";

export { AuthError, EditForbiddenError, InsufficientScopeError, TokenRejectedError } from "@/lib/sign-in/errors";

export function editTokenFromRequest(request: Request) {
  const explicit = request.headers.get("x-edit-token");
  if (explicit) return explicit.trim();
  const url = URL.parse(request.url);
  return url ? url.searchParams.get("t")?.trim() || anonymousEditToken(request) : "";
}

export function isAdmin(request: Request) {
  const value = bearer(request.headers.get("authorization"));
  return !!(value && config.publishApiToken && safeEqual(value, config.publishApiToken));
}

export async function assertCanCreate(request: Request) {
  const mode = policy.createPolicy;
  if (mode === "open" || isAdmin(request)) return;
  if (mode === "token") {
    if (config.publishApiToken) throw new AuthError();
    return;
  }
  const { resolveSession } = await import("@/lib/session");
  if (!await resolveSession(request)) throw new AuthError("Sign in to create a site");
}

/** An ended token is an error at every address, not only where somebody has to be signed in. */
export async function assertTokenNotEnded(request: Request) {
  const personal = publishTokenFromRequest(request);
  if (!personal) return;
  const { getPublishToken } = await import("@/lib/db-accounts");
  const row = await getPublishToken(personalTokenIdOf(personal));
  if (row?.expiresAt != null && row.revokedAt == null && row.expiresAt <= Date.now()) rejectBearer(true, "expired");
}

/** The token is good, but the sign-in rules leave its person out. Only the holder of the token gets this far, so it may be said. */
async function assertAccountAdmitted(userId: string) {
  const { getUser } = await import("@/lib/db-accounts");
  if (judgeSignIn(await getUser(userId), signInRules()) === "refused")
    throw new TokenRejectedError("token_not_admitted", "This server knows the token, but does not admit its account. " + signInRefusal());
}

export async function assertPresentedBearerAlive(request: Request, session: Session | null) {
  if (session) return;
  const access = oauthAccessTokenFromRequest(request);
  if (access) {
    const { issuerFor, acceptedOauthAudience } = await import("@/lib/bearer");
    const { connections } = await import("@/lib/connected-apps");
    const result = await connections.inspect(access, issuerFor(request), acceptedOauthAudience(request));
    if (typeof result !== "string") await assertAccountAdmitted(result.userId);
    rejectBearer(false, typeof result === "string" ? result : "unknown");
  }
  const personal = publishTokenFromRequest(request);
  if (personal) {
    const { getPublishToken } = await import("@/lib/db-accounts");
    const row = await getPublishToken(personalTokenIdOf(personal));
    if (row && row.revokedAt == null) await assertAccountAdmitted(row.userId);
    rejectBearer(true, row?.revokedAt != null ? "revoked" : "unknown");
  }
}
