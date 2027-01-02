import { z } from "zod";
import { InsufficientScopeError, TokenRejectedError } from "../auth";
import { RoleRequiredError } from "../sign-in/errors";
import { limits } from "../config";
import { AccessChangedError, CommentImageError, CommentQuoteError, QuotaExceededError, SourceChangedError, UploadConflictError } from "../errors";
import { SKILL_VERSION_HEADER, getSkillVersion } from "../publish-skill";
import { SiteError } from "../hosted-sites/errors";
import { withRetryAfter } from "../ratelimit";
import { PayloadTooLargeError, expectedVersion } from "../requests/limits";
import { SharingRuleError } from "../sharing/links";

export { PayloadTooLargeError };
export { assertContentLengthWithinLimit, assertOneAccess, parseUploadInput, readBodyWithinUploadLimit, readOptionalJson, readRequestBytes } from "./body";

function reply(data: unknown, status: number, privateCache: boolean) {
  const headers = new Headers({ [SKILL_VERSION_HEADER]: getSkillVersion() });
  if (privateCache) headers.set("cache-control", "private, no-store");
  return Response.json(data, { status, headers });
}
export const json = (data: unknown, status = 200) => reply(data, status, false);
export const privateJson = (data: unknown, status = 200) => reply(data, status, true);

// Only these errors publish fields beyond their message.
function details(cause: object) {
  if (cause instanceof UploadConflictError || cause instanceof SourceChangedError) return { code: cause.code, retryable: cause.retryable };
  if (cause instanceof AccessChangedError || cause instanceof CommentImageError || cause instanceof TokenRejectedError) return { code: cause.code };
  if (cause instanceof CommentQuoteError) return { code: cause.code, count: cause.count, places: cause.places };
  if (cause instanceof SiteError) return { code: cause.code, ...(Object.keys(cause.details).length && { details: cause.details }) };
  if (cause instanceof QuotaExceededError) return { code: cause.code, details: cause.details };
  if (cause instanceof InsufficientScopeError || cause instanceof RoleRequiredError) return { code: cause.code, scope: cause.scope };
  if (cause instanceof SharingRuleError) return { code: cause.code, revision: cause.revision };
  if (cause instanceof PayloadTooLargeError)
    return cause.limit !== undefined ? { limitBytes: cause.limit } : { code: "inline_upload_too_large", limitBytes: limits.inlineUploadMaxBytes, effect: "none", recovery: "upload_files" };
  return {};
}

export function errorResponse(cause: unknown) {
  if (cause instanceof z.ZodError) return json({ error: "invalid request body", issues: cause.issues }, 400);
  if (cause && typeof cause === "object" && "statusCode" in cause) {
    const status = cause.statusCode;
    if (typeof status === "number") {
      const error = cause instanceof Error ? cause.message : String(cause);
      return withRetryAfter(json({ error, ...details(cause) }, status), cause);
    }
  }
  if (cause instanceof SyntaxError) return json({ error: "invalid request body: " + cause.message }, 400);
  console.error("[api] internal error:", cause);
  return json({ error: "internal error" }, 500);
}

export function parseExpectedVersion(input: Request): { value?: string; rejection?: Response } {
  const { value, problem } = expectedVersion(new URL(input.url).searchParams);
  if (problem) return { rejection: json(problem, 400) };
  return value ? { value } : {};
}

export const versionConflictResponse = (currentVersionId: string) => json({
  error: "Version conflict: the site was updated while you were editing. Export the current version again, apply your changes on top of it, and submit once more.",
  code: "version_conflict", currentVersionId,
}, 409);
