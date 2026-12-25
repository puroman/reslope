import { errorResponse, json } from "@/lib/api-http";
import { AuthError, InsufficientScopeError } from "@/lib/auth";
import { searchUsers } from "@/lib/db-accounts";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { checkRateLimit } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";

export async function GET(request: Request) {
  try {
    const viewer = await resolveSession(request);
    if (!viewer) throw new AuthError("Please sign in first");
    // Reading a person's artifacts does not include looking up their colleagues. Sharing does.
    if (viewer.scopes && !viewer.scopes.includes(SCOPE_WRITE)) throw new InsufficientScopeError(SCOPE_WRITE, viewer.scopes);
    checkRateLimit(request, Date.now(), "people:" + viewer.userId);
    const term = new URL(request.url).searchParams.get("q")?.trim();
    if (!term || term.length < 2) return json({ error: "The search term must be at least 2 characters", users: [] }, 400);
    const matches = await searchUsers(term, viewer.userId, 10);
    return json({ users: matches.map(({ id, displayName, email, emailVerified }) =>
      ({ id, displayName, email: emailVerified ? email : null })) });
  } catch (error) { return errorResponse(error); }
}
