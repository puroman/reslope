import { commentSettingsSchema } from "@reslope/contracts/discussions/contracts";
import { assertNoCommentQuery, commentBody, commentResponse, type CommentRouteContext } from "../comments/http";
import { commentSettings } from "../comments/service";

const settings = (edit: boolean) => (request: Request, { params }: CommentRouteContext) => commentResponse(async () => {
  if (!edit) assertNoCommentQuery(request);
  const { slug } = await params;
  const input = edit ? commentSettingsSchema.parse(await commentBody(request)) : undefined;
  return commentSettings(request, slug, input);
});

export const GET = settings(false), PATCH = settings(true);
