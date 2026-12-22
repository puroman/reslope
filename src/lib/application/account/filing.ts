import { errorResponse, json } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { move } from "@/lib/catalog/filing";
import { assignUserSite, createUserFolder, deleteUserFolder, getFolderState, renameUserFolder } from "@/lib/filing-service";
import { checkRateLimit } from "@/lib/ratelimit";
import { csrfSafe, resolveSession } from "@/lib/session";
import type { Session } from "@/lib/types";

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
async function folderName(request: Request) {
  const { name } = await input(request);
  return typeof name === "string" ? name : "";
}

export const GET = operation(false, async ({ userId: user }) => json(await getFolderState(user)));
export const POST = operation(true, async ({ userId: user }, request) =>
  json({ folder: await createUserFolder(user, await folderName(request)) }, 201));
export const PUT = operation(true, async ({ userId: user }, request) => {
  const target = move(await input(request));
  await assignUserSite(user, target.slug, target.folderId);
  return json({ ok: true, ...target });
});
export const PATCH = operation(true, async ({ userId: user }, request, { params }: Folder) => {
  await renameUserFolder(user, (await params).id, await folderName(request));
  return json({ ok: true });
});
export const DELETE = operation(true, async ({ userId: user }, _request, { params }: Folder) => {
  const { id } = await params;
  await deleteUserFolder(user, id);
  return json({ deleted: true, id });
});
