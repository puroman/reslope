import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { OauthError } from "@/lib/delegation/scopes";
import { isTokenSession } from "@/lib/publish-token";
import { isSameOrigin, resolveSession } from "@/lib/session";
import { powerSession } from "@/lib/token-powers";

async function browserSession(request: Request, write = request.method !== "GET") {
  if (write && !isSameOrigin(request)) throw new AuthError("Use a browser on this site");
  const session = await resolveSession(request);
  if (!session || isTokenSession(session)) throw new AuthError("Sign in with a browser to continue");
  return session;
}
export const browserAccount = async (...args: Parameters<typeof browserSession>) => (await browserSession(...args)).userId;

/** Whose sign-ins a request is about: a person at a browser here, or one whose token was given `sign-ins`. */
export const signInsSession = async (request: Request) => await powerSession(request, "sign-ins") ?? browserSession(request);

/** Ends one of them, unless the credential that asks has ended meanwhile. */
export async function endSignIn<T>(request: Request, end: (owner: string) => Promise<T>) {
  const session = await signInsSession(request);
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    return end(session.userId);
  });
}

export async function smallBody(request: Request) {
  try {
    return (await readRequestBytes(request, 16384)).toString("utf8");
  } catch (error) {
    if (error instanceof PayloadTooLargeError) throw new OauthError("invalid_request", "Request exceeds 16 KiB");
    throw error;
  }
}
