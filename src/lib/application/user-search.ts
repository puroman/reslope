import { errorResponse, json } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { searchUsers } from "@/lib/db-accounts";
import { resolveSession } from "@/lib/session";

export async function GET(request: Request) {
  try {
    const viewer = await resolveSession(request);
    if (!viewer) throw new AuthError("Please sign in first");
    const term = new URL(request.url).searchParams.get("q")?.trim();
    if (!term || term.length < 2) return json({ error: "The search term must be at least 2 characters", users: [] }, 400);
    const matches = await searchUsers(term, viewer.userId, 10);
    return json({ users: matches.map(({ id, displayName, email, emailVerified }) =>
      ({ id, displayName, email: emailVerified ? email : null })) });
  } catch (error) { return errorResponse(error); }
}
