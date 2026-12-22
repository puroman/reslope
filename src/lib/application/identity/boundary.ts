import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { OauthError } from "@/lib/delegation/scopes";
import { isTokenSession } from "@/lib/publish-token";
import { isSameOrigin, resolveSession } from "@/lib/session";

export async function browserAccount(request: Request, write = request.method !== "GET") {
  if (write && !isSameOrigin(request)) throw new AuthError("Use a browser on this site");
  const session = await resolveSession(request);
  if (!session || isTokenSession(session)) throw new AuthError("Sign in with a browser to continue");
  return session.userId;
}

export async function smallBody(request: Request) {
  try {
    return (await readRequestBytes(request, 16384)).toString("utf8");
  } catch (error) {
    if (error instanceof PayloadTooLargeError) throw new OauthError("invalid_request", "Request exceeds 16 KiB");
    throw error;
  }
}
