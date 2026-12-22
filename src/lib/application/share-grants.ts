import { errorResponse, json } from "@/lib/api-http";
import { openLink, readInput, type LinkContext } from "@/lib/application/shares";
import { findPerson, invite, listGuests, SharingRuleError, uninvite } from "@/lib/sharing/links";

export async function POST(request: Request, context: LinkContext): Promise<Response> {
  try {
    const { share, commit } = await openLink(request, context);
    const target = await readInput(request);
    if (target.email == null && !(typeof target.userId === "string" && target.userId.trim())) throw new SharingRuleError("email or userId is required");
    const person = await commit(async (q, _site, session) => {
      const found = await findPerson(q, target);
      if (!found) throw new SharingRuleError("User not found", 404, "user_not_found");
      await invite(q, share.id, found, { by: session?.userId ?? null, now: Date.now() });
      return found;
    });
    const pending = !person.userId, grant = { ...person, pending };
    return json(pending ? {
      status: "pending", code: "pending_email",
      message: "No user with this email has signed in here yet; the grant takes effect once they sign in with it", grant,
    } : { status: "linked", grant });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: LinkContext): Promise<Response> {
  try {
    const { share, commit } = await openLink(request, context);
    const query = new URL(request.url).searchParams, userId = query.get("userId")?.trim(), email = query.get("email")?.trim();
    if (!userId && !email) throw new SharingRuleError("userId or email is required");
    const grants = await commit(async (q, site) => {
      await uninvite(q, share.id, userId ? { userId } : { email: email! });
      return (await listGuests(q, site.id, share.id)).get(share.id) ?? [];
    });
    return json({ ok: true, grants });
  } catch (error) {
    return errorResponse(error);
  }
}
