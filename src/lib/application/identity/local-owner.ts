import { errorResponse, privateJson } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { safeEqual, secret, sha256hex } from "@/lib/crypto";
import { revokeUserSessions, upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";
import { bearer } from "@/lib/sign-in/credentials";

/** The only account of a local server, and the proof that opens its session once per start. The schema check admits no other account. */
export async function prepareLocalOwner() {
  const owner = await upsertUser({ authProvider: "local", providerSubject: "owner", displayName: "Owner" });
  if (owner.disabledAt !== null) throw new Error("The owner of this library is disabled, so nobody can open it.");
  const proof = secret(32);
  let expected: string | null = sha256hex(proof);

  async function open(request: Request) {
    try {
      // The parent process calls from outside any page. A page must never receive or replace a session here.
      if (request.headers.has("origin")) throw new AuthError("Open the session from the app itself");
      const given = bearer(request.headers.get("authorization"));
      if (!expected || !given || !safeEqual(sha256hex(given), expected)) throw new AuthError("Restart the app to open this library");
      expected = null; // Before the first await, so that two calls cannot both pass.
      const { cookie, session } = await mintSession(request, owner.id, { userAgent: request.headers.get("user-agent") });
      const response = privateJson({ account: { id: owner.id }, expiresAt: session.expiresAt });
      response.headers.append("set-cookie", cookie);
      return response;
    } catch (error) { return errorResponse(error); }
  }
  // A cookie from an earlier start may have reached another local server, because cookies ignore ports.
  const endEarlierSessions = () => revokeUserSessions(owner.id);
  return { proof, open, endEarlierSessions };
}
