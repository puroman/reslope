import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { OauthError } from "@/lib/delegation/scopes";
import { getPublishToken } from "@/lib/db-accounts";
import { scopeList, type TokenScope } from "@/lib/delegation/token-scopes";
import { isTokenSession } from "@/lib/publish-token";
import { INIT_TENANT } from "@/lib/rbac";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { isSameOrigin, resolveSession } from "@/lib/session";
import { auditor, personalTokenId, powerSession } from "@/lib/token-powers";
import type { Session } from "@/lib/types";

async function browserSession(request: Request, write = request.method !== "GET") {
  if (write && !isSameOrigin(request)) throw new AuthError("Use a browser on this site");
  const session = await resolveSession(request);
  if (!session || isTokenSession(session)) throw new AuthError("Sign in with a browser to continue");
  return session;
}
export const browserAccount = async (...args: Parameters<typeof browserSession>) => (await browserSession(...args)).userId;

/** Whose sign-ins a request is about: a person at a browser here, or one whose token was given `sign-ins`. */
export const signInsSession = async (request: Request) => await powerSession(request, "sign-ins") ?? browserSession(request);

/** What a personal token may hand on when it makes or approves a sign-in: its own powers, until its own end. */
export interface Limit { scopes: TokenScope[]; until: number }
/** Who makes a token, or approves a device or an app. `limit` is null for a person at a browser. */
export async function approver(request: Request): Promise<{ session: Session; limit: Limit | null }> {
  const session = await signInsSession(request), id = personalTokenId(session);
  if (id === null) return { session, limit: null };
  const token = await getPublishToken(id);
  // A token with powers always has an end.
  if (!token?.expiresAt) throw new AuthError("The credential has expired or been revoked");
  return { session, limit: { scopes: scopeList(token.scopes), until: token.expiresAt } };
}

const CHANGES = {
  "token.create": "SELECT name FROM publish_tokens WHERE id=$1",
  "device.approve": "SELECT name FROM device_grants WHERE user_code=$1",
  "app.approve": "SELECT client_name AS name FROM oauth_authorizations WHERE id=$1",
  "token.end": "SELECT name FROM publish_tokens WHERE id=$1",
  "app.disconnect": "SELECT client_name AS name FROM oauth_tokens WHERE grant_id=$1 LIMIT 1",
};

/** Notes in the person's default workspace which of their sign-ins was made, approved or ended, and by whose hand. */
export async function recordChange(q: RbacQuery, session: Session, action: keyof typeof CHANGES, id: string) {
  const [user] = await q("SELECT tenant_id FROM users WHERE id=$1", [session.userId]), [changed] = await q(CHANGES[action], [id]);
  await recordRbacAudit(q, String(user?.tenant_id ?? INIT_TENANT), auditor(session), action, id, JSON.stringify({ name: changed?.name ?? null }));
}

/** Approves or ends a sign-in and records it, unless the credential that asks has ended meanwhile. */
export function changeSignIn<T>(session: Session, action: keyof typeof CHANGES, id: string, change: (owner: string) => Promise<T>) {
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const changed = await change(session.userId);
    if (changed) await recordChange(q, session, action, id);
    return changed;
  });
}
export const endSignIn = async <T>(request: Request, ...ending: [keyof typeof CHANGES, string, (owner: string) => Promise<T>]) =>
  changeSignIn(await signInsSession(request), ...ending);

export async function smallBody(request: Request) {
  try {
    return (await readRequestBytes(request, 16384)).toString("utf8");
  } catch (error) {
    if (error instanceof PayloadTooLargeError) throw new OauthError("invalid_request", "Request exceeds 16 KiB");
    throw error;
  }
}
