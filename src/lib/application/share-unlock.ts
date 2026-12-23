import { limitGuesses, passcodeForm } from "@/lib/application/passcode-form";
import { AuthError } from "@/lib/auth";
import { getShareByTokenHash } from "@/lib/db-shares";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit } from "@/lib/ratelimit";
import { isSameOrigin } from "@/lib/session";
import { buildPasscodeCookie, hashToken, isLive, resolveShareAccess } from "@/lib/share";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  const page = new URL(`${requestBase(request)}/v/${encodeURIComponent(token)}`), form = passcodeForm(request, page);
  const version = new URL(request.url).searchParams.get("version");
  if (version && !form.scripted) page.searchParams.set("version", version);
  try {
    if ((request.headers.has("origin") && !isSameOrigin(request)) || request.headers.get("sec-fetch-site") === "cross-site")
      throw new AuthError("Cross-site request rejected");
    const share = await getShareByTokenHash(hashToken(token));
    if (!share || !isLive(share)) {
      checkRateLimit(request);
      return form.refuse("This link is no longer valid", 404);
    }
    limitGuesses(request, "share", share.id);
    if (share.policy !== "passcode") return form.refuse("This link does not need a passcode", 400, undefined, share.policy);
    const { passcode } = await form.read();
    if (!passcode) return form.refuse("Please enter the passcode", 400, "empty");
    const access = await resolveShareAccess(request, token, { passcodeAttempt: passcode, session: null });
    if (!access.ok) return form.refuse("Incorrect passcode", 403, "wrong", access.reason);
    return form.admit(await buildPasscodeCookie(request, access.share));
  } catch (error) {
    return form.failed(error);
  }
}
