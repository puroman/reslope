// The picture an artifact shows in the feed: read it, choose one, or go back to the automatic one.
import { errorResponse, json, privateJson } from "@/lib/api-http";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { describePermissions, requireVisiblePermission } from "@/lib/authz";
import { BadRequestError } from "@/lib/errors";
import { checkPreviewLayout } from "@/lib/preview-layout";
import { publicationEffect } from "@/lib/publication-effect-context";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { canReadSite, canReadVersion } from "@/lib/share";
import { describePreview, getSitePreview, previewInputSchema, putSitePreview } from "@/lib/site-preview";
import { getSiteView } from "@/lib/sites";
import { scheduleThumbnailForSite } from "@/lib/thumbnails";
import { publicationPreview } from "./publication-preview";

type Context = { params: Promise<{ slug: string }> };
const CONFLICT = { error: "The artifact or feed preview changed. Inspect the current preview before replacing it.", code: "preview_conflict" };

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params, view = await getSiteView(slug);
    if (!view || !await canReadSite(request, view.site)) return json({ error: "site not found" }, 404);
    const stored = await getSitePreview(view.site.id);
    const readable = stored?.coverVersionId && !view.site.takenDownAt && await canReadVersion(request, view.site, view.version.id);
    const verifyImage = stored?.source === "card" && !stored.coverVersionId &&
      (await describePermissions(request, view.site)).canRename;
    const preview = describePreview(stored, readable ? view.version.id : undefined, verifyImage);
    const versionId = new URL(request.url).searchParams.get("publication_version");
    if (versionId) return privateJson({ ...preview, previewNextStep: await publicationPreview({ slug, versionId }) });
    return verifyImage ? privateJson(preview) : json(preview);
  } catch (error) {
    return errorResponse(error);
  }
}

/** The state the caller last saw. A caller that names none accepts whatever is there. */
function expectedState(request: Request): (versionId: string, revision: number) => boolean {
  const query = new URL(request.url).searchParams, version = query.get("expected_version"), revision = query.get("expected_preview_revision");
  if (revision !== null && !(/^\d+$/.test(revision) && Number.isSafeInteger(Number(revision)))) {
    throw new BadRequestError("expected_preview_revision must be a nonnegative integer");
  }
  return (currentVersion, currentRevision) => (version ?? currentVersion) === currentVersion && Number(revision ?? currentRevision) === currentRevision;
}

async function change(request: Request, context: Context): Promise<Response> {
  const view = await getSiteView((await context.params).slug);
  if (!view) return json({ error: "site not found" }, 404);
  const siteId = view.site.id;
  await requireVisiblePermission(request, view.site, "site.rename");
  await assertMutationOrigin(request, view.site);
  if (view.site.kind === "document") throw new BadRequestError("documents keep their cover; a custom preview is for pages, sites and packages");
  const chosen = request.method === "DELETE" ? null : previewInputSchema.parse(await request.json());
  const expected = expectedState(request), effect = publicationEffect.getStore();
  const recommendation = new URL(request.url).searchParams.get("expected_recommendation");
  const result = await withPermissionCommit(request, siteId, "site.rename", async (q, site, session) => {
    // The library can start showing a different version without a publication or preview edit.
    // Compare again under the site lock. Publishing tools can still prepare a cover for a draft.
    if (recommendation !== null && (site.draft || site.takenDownAt || (site.lifecycleState ?? "active") !== "active" ||
      recommendation !== site.currentVersionId || (site.officialVersionId && site.officialVersionId !== recommendation))) return null;
    await effect?.check(q, site.currentVersionId);
    const existing = await getSitePreview(siteId, q);
    if (!expected(site.currentVersionId, existing?.revision ?? 0)) return null;
    if (effect?.implicitPreview && existing) return { preview: describePreview(existing, site.currentVersionId), changed: false };
    await putSitePreview(siteId, chosen, session?.userId ?? null, q);
    const preview = describePreview(await getSitePreview(siteId, q), site.currentVersionId);
    await effect?.record(q, { preview: { source: preview.source, revision: preview.revision } });
    return { preview, changed: true };
  }, { lockSite: true });
  if (!result) return json(CONFLICT, 409);
  if (result.changed) await scheduleThumbnailForSite(siteId);
  const layout = result.changed && chosen && "html" in chosen && typeof chosen.html === "string" ? await checkPreviewLayout(chosen.html) : undefined;
  return json({ ...result.preview, thumbnail: "scheduled", ...(layout && { layout }) });
}

async function mutate(request: Request, context: Context): Promise<Response> {
  try {
    checkRateLimit(request);
    return await change(request, context);
  } catch (error) {
    return errorResponse(error);
  }
}
export { mutate as PUT, mutate as DELETE };
