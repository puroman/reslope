import { errorResponse, json, PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { returnsByLink } from "@/lib/notifications/receipts";
import { resolveSession } from "@/lib/session";
import { couldReadSite } from "@/lib/share";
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

/** Tells what is missing or refused in a discussion only to people who can open the artifact. Others get the answer for an unknown address. */
export async function forReaders<T>(request: Request, slug: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (![400, 403, 404].includes((error as { statusCode?: number }).statusCode ?? 500)) throw error;
    const session = await resolveSession(request), site = await getSiteBySlug(slug);
    await assertSessionCurrent(rbacQuery, session);
    if (site && !site.deletedAt && (await couldReadSite(request, site, session) || await returnsByLink(site, session))) throw error;
    return fail(404, "Site not found");
  }
}

export const siteCommentResponse = <P extends { slug: string }>(request: Request, params: Promise<P>, work: (params: P) => Promise<unknown>) =>
  commentResponse(async () => {
    const place = await params;
    return forReaders(request, place.slug, () => work(place));
  });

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
