import { requireAdmin, recordAdminAction } from "@/lib/admin";
import { errorResponse, json } from "@/lib/api-http";
import { sentVersion, siteMissing, versionMissing } from "@/lib/application/source-export";
import { managementReason } from "@/lib/management-reason";
import { checkRateLimit } from "@/lib/ratelimit";
import { tenantActive } from "@/lib/rbac-access";
import { getSiteView } from "@/lib/sites";

/**
 * Any artifact as it was uploaded, for an administrator of the server who gives a reason. The one download that serves a
 * personal token with a reason: the everyday address refuses it. Without a saved record nothing is sent.
 */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    checkRateLimit(request);
    const actor = await requireAdmin(request, "artifacts"), reason = managementReason(request);
    if (!reason) return json({ code: "reason_required", error: "Give a reason of at most 500 characters in X-Management-Reason" }, 400);
    const { slug } = await context.params, asked = new URL(request.url).searchParams.get("version");
    const current = await getSiteView(slug);
    if (!current || !await tenantActive(current.site.tenantId)) return siteMissing();
    const view = asked ? await getSiteView(slug, asked) : current;
    if (!view) return versionMissing();
    await recordAdminAction(request, actor, "site.download", { id: view.site.id, kind: "site" }, reason);
    return await sentVersion(view.site, view.version);
  } catch (error) {
    return errorResponse(error);
  }
}
