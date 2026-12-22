import { errorResponse, json, PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { fail } from "./store";

export type CommentRouteContext<T extends Record<string, string> = { slug: string }> = { params: Promise<T> };

export async function commentResponse(work: () => Promise<unknown>) {
  let response: Response;
  try {
    const data = await work();
    response = data instanceof Response ? data : json(data);
  } catch (error) {
    response = errorResponse(error);
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export function queryObject({ url }: Request) {
  const params = new URL(url).searchParams;
  const fields = Object.fromEntries(params);
  if (Object.keys(fields).length !== params.size) fail(400, "Duplicate query parameter");
  Object.setPrototypeOf(fields, null);
  return fields;
}

export function assertNoCommentQuery({ url }: Request) {
  if (new URL(url).searchParams.size > 0) fail(400, "Unknown query parameter");
}

/** The multipart envelope gets the same allowance as a JSON request. */
export async function commentBytes(request: Request, extraBytes: number, missing: string, overflow: () => never) {
  const limit = 64 * 1024 + extraBytes;
  if (Number(request.headers.get("content-length")) > limit) return overflow();
  if (!request.body) return fail(400, missing);
  try {
    return await readRequestBytes(request, limit);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return overflow();
    throw error;
  }
}

export async function commentBody(request: Request) {
  assertNoCommentQuery(request);
  const bytes = await commentBytes(request, 0, "Request body required", () => fail(413, "Comment request is too large"));
  return JSON.parse(bytes.toString("utf8"));
}
