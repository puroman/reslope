import { errorResponse, json } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { commitSignedIn } from "@/lib/authorized-commit";
import { move } from "@/lib/catalog/filing";
import { assignUserSite, createUserFolder, deleteUserFolder, getFolderState, updateUserFolder } from "@/lib/filing-service";
import { checkRateLimit } from "@/lib/ratelimit";
import { csrfSafe, resolveSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import type { Session, Site } from "@/lib/types";
import { z } from "zod";

type Folder = { params: Promise<{ id: string }> };
export function operation<Args extends unknown[]>(write: boolean, run: (user: Session, request: Request, ...args: Args) => Promise<Response>) {
  return async (request: Request, ...args: Args) => {
    try {
      if (write) {
        checkRateLimit(request);
        if (!csrfSafe(request)) throw new AuthError("Cross-site request rejected");
      }
      const session = await resolveSession(request);
      if (!session) throw new AuthError("Please sign in first");
      return await run(session, request, ...args);
    } catch (error) { return errorResponse(error); }
  };
}

export const input = async (request: Request) => await request.json().catch(() => null) ?? {};
/** Not a visit, so an administrator's is not logged as one. */
export const readableTo = (request: Request, session: Session) => (site: Site) => canReadSite(request, site, session, false);
async function folderName(request: Request) {
  const { name } = await input(request);
  return typeof name === "string" ? name : "";
}

const tagList = z.string().max(200).array().max(100).optional();

export const GET = operation(false, async ({ userId: user }, request) => json(await getFolderState(user, new URL(request.url).searchParams.getAll("tag"))));
export const POST = operation(true, async (session, request) => {
  const name = await folderName(request);
  return json({ folder: await commitSignedIn(session, () => createUserFolder(session.userId, name)) }, 201);
});
export const PUT = operation(true, async (session, request) => {
  const target = move(await input(request));
  await commitSignedIn(session, () => assignUserSite(session.userId, target.slug, target.folderId, readableTo(request, session)));
  return json({ ok: true, ...target });
});
export const PATCH = operation(true, async (session, request, { params }: Folder) => {
  const { id } = await params, { name, tags: sent } = await input(request), tags = tagList.parse(sent);
  // Before tags, a missing name was a blank one.
  const change = { tags, ...((name !== undefined || !tags) && { name: typeof name === "string" ? name : "" }) };
  return json({ ok: true, folder: await commitSignedIn(session, () => updateUserFolder(session.userId, id, change)) });
});
export const DELETE = operation(true, async (session, _request, { params }: Folder) => {
  const { id } = await params;
  await commitSignedIn(session, () => deleteUserFolder(session.userId, id));
  return json({ deleted: true, id });
});
