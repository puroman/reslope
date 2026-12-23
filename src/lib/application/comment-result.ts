import { associateCommentSchema } from "@reslope/contracts/discussions/contracts";
import { assertNoCommentQuery, commentBody, commentResponse, type CommentRouteContext } from "../comments/http";
import { commentResultOptions, associateCommentResult } from "../comments/service";

type Thread = CommentRouteContext<{ slug: string; threadId: string }>;
const result = (edit: boolean) => (request: Request, { params }: Thread) => commentResponse(async () => {
  if (!edit) assertNoCommentQuery(request);
  const { slug, threadId } = await params;
  if (!edit) return commentResultOptions(request, slug, threadId);
  const input = associateCommentSchema.parse(await commentBody(request));
  return associateCommentResult(request, slug, threadId, input);
});

export const GET = result(false), PATCH = result(true);
