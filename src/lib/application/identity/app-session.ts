import { errorResponse, json } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { connections } from "@/lib/connected-apps";
import { getUser } from "@/lib/db-accounts";
import { parseScopeList, SCOPE_SESSION } from "@/lib/delegation/scopes";
import { requestBase } from "@/lib/public-base";
import { oauthAccessTokenFromRequest } from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { InsufficientScopeError } from "@/lib/sign-in/errors";

/** Turns the app's own access token into the session cookie of the window that asks. */
export async function openAppSession(request: Request) {
  try {
    checkRateLimit(request);
    // The app calls from outside any page. A page must never receive or replace a session here.
    if (request.headers.has("origin")) throw new AuthError("Open a session from the app itself");
    const secret = oauthAccessTokenFromRequest(request);
    const token = secret && await connections.access(secret, requestBase(request), "either");
    const user = token && await getUser(token.userId);
    if (!token || !user || user.disabledAt !== null) throw new AuthError("Connect the app again");
    const scopes = parseScopeList(token.scope);
    if (!scopes.includes(SCOPE_SESSION)) throw new InsufficientScopeError(SCOPE_SESSION, scopes);
    const { cookie, session } = await mintSession(request, user.id, {
      grant: { id: token.grantId, until: token.absoluteExpiresAt },
      ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent"),
    });
    const response = json({ account: { id: user.id }, expiresAt: session.expiresAt });
    response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) { return errorResponse(error); }
}
