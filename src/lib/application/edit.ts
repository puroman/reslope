import { patchRequestSchema, RETRIEVAL_ERROR_HINTS, type PatchAnswer, type PatchEdit, type RetrievalError } from "@reslope/contracts/retrieval";
import { z } from "zod";
import { ensureAnonId } from "@/lib/anon";
import { errorResponse, json, parseExpectedVersion, readBodyWithinUploadLimit, versionConflictResponse } from "@/lib/api-http";
import { publicationDataGuidance } from "@/lib/application/publication-data-hints";
import { auditRequestMeta } from "@/lib/audit";
import { requirePermission, requireVisiblePermission } from "@/lib/authz";
import { withPublishOperation } from "@/lib/publish-operation";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { PatchMatchError, PatchSizeError } from "@/lib/retrieval/patch";
import { canReadVersion } from "@/lib/share";
import { editSite, getSiteView, siteUrl } from "@/lib/sites";
import type { EditInput } from "@/lib/types";
import { capabilityField, versionCapabilities } from "@/lib/version-capabilities";

type Context = { params: Promise<{ slug: string }> };

const editSchema = z.object({
  content: z.string().optional(),
  edits: (z.fromJSONSchema(patchRequestSchema.properties.edits) as z.ZodType<PatchEdit[]>).optional(),
  capabilities: capabilityField,
  baseVersionId: z.string().min(1).optional(),
  path: z.string().optional(),
  method: z.enum(["source", "visual", "api"]).optional(),
});
type EditBody = z.infer<typeof editSchema>;

/** A request replaces one file, patches one file, or changes declared capabilities alone. */
function rejectShape({ content, edits, path, capabilities, baseVersionId }: EditBody): string | null {
  if (edits !== undefined) {
    return content !== undefined || !path || baseVersionId !== undefined
      ? "Patch edits require path and edits. Omit content and baseVersionId." : null;
  }
  return content === undefined && (capabilities === undefined || path !== undefined || baseVersionId !== undefined)
    ? "Supply content for a file edit, or capabilities alone for a declaration edit" : null;
}

/** Only a whole-file write may leave the expected version out, for clients that predate it. */
function rejectUnpinned({ content, edits, baseVersionId }: EditBody): string | null {
  if (edits !== undefined) return "expected_version is required for a patch edit";
  if (content === undefined) return "expected_version is required for a capabilities-only edit";
  return baseVersionId ? "expected_version is required with baseVersionId" : null;
}

function unmatchedPatch(error: PatchMatchError, slug: string, versionId?: string): Response {
  const match = error.count === 0 ? { code: "edit_not_found" as const } : { code: "edit_ambiguous" as const, count: error.count };
  return json({
    ...match, message: error.message, hint: RETRIEVAL_ERROR_HINTS[match.code],
    next: { op: "read", args: { slug, file: error.path, version_id: versionId, offset: 0 } },
  } satisfies RetrievalError, 400);
}

async function saveEdit(request: Request, slug: string): Promise<Response> {
  checkRateLimit(request);
  const view = await getSiteView(slug);
  if (!view) return json({ error: "site not found" }, 404);
  const { anonId, cookie } = ensureAnonId(request);
  const { actor } = await requireVisiblePermission(request, view.site, "site.content.edit");
  // Only a cookie travels without the caller's intent. A token or bearer header needs no matching origin.
  await assertMutationOrigin(request, view.site);

  const body = editSchema.parse(await (await readBodyWithinUploadLimit(request)).json());
  const shape = rejectShape(body);
  if (shape) return json({ error: shape }, 400);
  const { value: expected, rejection } = parseExpectedVersion(request);
  if (rejection) return rejection;
  const unpinned = expected ? null : rejectUnpinned(body);
  if (unpinned) return json({ error: unpinned }, 400);
  const { content, edits, path, capabilities, baseVersionId, method = "source" } = body;
  // A failed patch match reports on the file, so it needs the right to read the source.
  if (edits) await requirePermission(request, view.site, "site.source.export", undefined, false);
  if (baseVersionId && !await canReadVersion(request, view.site, baseVersionId)) return json({ error: "version not found" }, 404);

  const edit: EditInput = edits ? { path: path!, edits, capabilities }
    : content === undefined ? { capabilities: capabilities! } : { path, content, capabilities };
  const result = await editSite(slug, edit, {
    authorizationRequest: request, actor: { ...actor, anonId: actor.anonId ?? anonId }, method, ...auditRequestMeta(request),
  }, expected, baseVersionId).catch(error => {
    if (error instanceof PatchMatchError) return unmatchedPatch(error, slug, expected);
    throw error;
  });
  if (result instanceof Response) return result;
  if (!result) return json({ error: "site not found" }, 404);
  if ("conflict" in result) return versionConflictResponse(result.currentVersionId);

  const { site, version, patchLocations } = result;
  const response = json(patchLocations ? { versionId: version.id, edits: patchLocations } satisfies PatchAnswer
    : await publicationDataGuidance({
      slug: site.slug, url: siteUrl(site.slug), title: site.title, kind: site.kind,
      versionId: version.id, version, ...versionCapabilities(version.capabilities),
    }, result));
  if (cookie) response.headers.append("set-cookie", cookie);
  return response;
}

export async function POST(request: Request, context: Context): Promise<Response> {
  return withPublishOperation(request, async pinned => {
    try {
      return await saveEdit(pinned, (await context.params).slug);
    } catch (error) {
      if (error instanceof PatchSizeError) {
        return json({ message: error.message, hint: "Use update to upload a complete new version." }, 413);
      }
      return errorResponse(error);
    }
  });
}
