import { z } from "zod";
import { resolveCommentAccess } from "@/lib/comments/access";
import { commentResponse, commentBody, type CommentRouteContext } from "@/lib/comments/http";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { fail, loadThread } from "@/lib/comments/store";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { toSite } from "@/lib/metadata-model";
import { isFollowing, setFollowing } from "@/lib/notifications/events";
import { rememberShareAccess } from "@/lib/notifications/receipts";
import { isTokenSession } from "@/lib/publish-token";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";

type Context = CommentRouteContext<{ slug: string; threadId: string }>;

async function follower(request: Request) {
  return await resolveSession(request) ?? fail(401, "Sign in to follow discussions");
}
async function readableDiscussion(q: RbacQuery, request: Request, { params }: Context, session: Awaited<ReturnType<typeof follower>>) {
  const { slug, threadId } = await params;
  const found = await loadThread(threadId, q);
  const [row] = found ? await q("SELECT * FROM sites WHERE id=$1 AND slug=$2", [found.space.siteId, slug]) : [];
  if (!found || !row) return fail(404, "Discussion not found");
  const site = toSite(row), scope = found.space;
  if (!describeCommentPermissions(await resolveCommentAccess(request, site, scope, session)).canRead)
    return fail(404, "Discussion not found");
  return { threadId, site, scope };
}

export function GET(request: Request, context: Context) {
  return commentResponse(async () => {
    const session = await follower(request);
    const { threadId } = await readableDiscussion(rbacQuery, request, context, session);
    return { following: await isFollowing(rbacQuery, threadId, session.userId) };
  });
}
export function POST(request: Request, context: Context) {
  return commentResponse(async () => {
    const { following } = z.object({ following: z.boolean() }).strict().parse(await commentBody(request));
    const session = await follower(request);
    if (!isTokenSession(session) && !csrfSafe(request)) fail(403, "Invalid request origin");
    return rbacTransaction(async q => {
      const { threadId, site, scope } = await readableDiscussion(q, request, context, session);
      await setFollowing(q, threadId, session.userId, following);
      if (following) await rememberShareAccess(q, request, site, scope, session);
      return { following };
    });
  });
}
