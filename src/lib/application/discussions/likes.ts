import { z } from "zod";
import { json } from "../../api-http";
import { commentBody, commentResponse, type CommentRouteContext } from "../../comments/http";
import { siteLikes } from "../../comments/likes";

const change = z.strictObject({ liked: z.boolean(), activity: z.boolean().optional() });
const likes = (write: boolean) => (request: Request, { params }: CommentRouteContext) => commentResponse(async () => {
  const body = write ? change.parse(await commentBody(request)) : undefined;
  const include = body?.activity ?? new URL(request.url).searchParams.has("activity");
  const { count, liked, activity, cookie } = await siteLikes(request, (await params).slug, body?.liked, include);
  const response = json({ count, liked, activity });
  if (cookie) response.headers.set("set-cookie", cookie);
  return response;
});

export const GET = likes(false), PUT = likes(true);
