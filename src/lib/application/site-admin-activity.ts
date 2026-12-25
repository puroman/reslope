import { requireVisiblePermission } from "@/lib/authz";
import { listAdminLog } from "@/lib/db-admin";
import { getSiteBySlug } from "@/lib/db-sites";
import { checkRateLimit } from "@/lib/ratelimit";
import { errorResponse, json } from "@/lib/api-http";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    checkRateLimit(request);
    const site = await getSiteBySlug((await context.params).slug);
    if (!site) return json({ error: "site not found" }, 404);
    await requireVisiblePermission(request, site, "site.audit.read");
    const limit = 200;
    const events = await listAdminLog({ limit: limit + 1, targetId: site.id });
    const entries = events.slice(0, limit).map(({ id, action, createdAt: at, reason }) => ({ id, action, at, reason }));
    return json({ entries, truncated: events.length > limit, limit });
  } catch (cause) { return errorResponse(cause); }
}
