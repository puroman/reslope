import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { OauthError } from "@/lib/delegation/scopes";
import { isTokenSession } from "@/lib/publish-token";
import { INIT_TENANT } from "@/lib/rbac";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { isSameOrigin, resolveSession } from "@/lib/session";
import { auditor, powerSession } from "@/lib/token-powers";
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

const ENDINGS = {
  "token.end": "SELECT name FROM publish_tokens WHERE id=$1",
  "app.disconnect": "SELECT client_name AS name FROM oauth_tokens WHERE grant_id=$1 LIMIT 1",
};

/** Notes in the person's default workspace which of their sign-ins ended, and by whose hand. */
async function recordEnd(q: RbacQuery, session: Session, action: keyof typeof ENDINGS, id: string) {
  const [user] = await q("SELECT tenant_id FROM users WHERE id=$1", [session.userId]), [ended] = await q(ENDINGS[action], [id]);
  await recordRbacAudit(q, String(user?.tenant_id ?? INIT_TENANT), auditor(session), action, id, JSON.stringify({ name: ended?.name ?? null }));
}

/** Ends a sign-in and records it, unless the credential that asks has ended meanwhile. */
export function endSignInOf<T>(session: Session, action: keyof typeof ENDINGS, id: string, end: (owner: string) => Promise<T>) {
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const ended = await end(session.userId);
    if (ended) await recordEnd(q, session, action, id);
    return ended;
  });
}
export const endSignIn = async <T>(request: Request, ...ending: [keyof typeof ENDINGS, string, (owner: string) => Promise<T>]) =>
  endSignInOf(await signInsSession(request), ...ending);

export async function smallBody(request: Request) {
  try {
    return (await readRequestBytes(request, 16384)).toString("utf8");
  } catch (error) {
    if (error instanceof PayloadTooLargeError) throw new OauthError("invalid_request", "Request exceeds 16 KiB");
    throw error;
  }
}
