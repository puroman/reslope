import { lifecycleChangeSchema } from "@reslope/contracts/artifact-status";
import { errorResponse, privateJson } from "@/lib/api-http";
import { LifecycleConflict, setArtifactLifecycle } from "@/lib/artifact-lifecycle";
import { projectStatus } from "@/lib/artifact-status";
import { apiAuditContext } from "@/lib/audit";
import { requireVisiblePermission } from "@/lib/authz";
import { getSiteBySlug } from "@/lib/db-sites";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";

export async function PUT(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    checkRateLimit(request);
    const { slug } = await context.params;
    const site = await getSiteBySlug(slug);
    if (!site?.currentVersionId || site.deletedAt) return privateJson({ error: "Site not found" }, 404);
    const { actor, viewer: { session } } = await requireVisiblePermission(request, site, "site.lifecycle.manage", "Site not found");
    await assertMutationOrigin(request, site);
    const change = lifecycleChangeSchema.parse(await request.json());
    const saved = await setArtifactLifecycle(site.id, change, apiAuditContext(request, actor)).catch(error => {
      if (error instanceof LifecycleConflict) return error;
      throw error;
    });
    if (!(saved instanceof LifecycleConflict)) return privateJson({ slug, status: await projectStatus(request, saved, session) });
    // The caller gets the state that won, so it can decide again.
    return privateJson({ error: saved.message, code: "lifecycle_conflict", status: await projectStatus(request, saved.site, session) }, 409);
  } catch (error) {
    return errorResponse(error);
  }
}
