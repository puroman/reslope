import { commentSettingsSchema } from "@reslope/contracts/discussions/contracts";
import { assertNoCommentQuery, commentBody, siteCommentResponse, type CommentRouteContext } from "../comments/http";
import { commentSettings } from "../comments/service";

const settings = (edit: boolean) => (request: Request, { params }: CommentRouteContext) => siteCommentResponse(request, params, async ({ slug }) => {
  if (!edit) assertNoCommentQuery(request);
  const input = edit ? commentSettingsSchema.parse(await commentBody(request)) : undefined;
  return commentSettings(request, slug, input);
});

export const GET = settings(false), PATCH = settings(true);
