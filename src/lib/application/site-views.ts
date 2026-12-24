import { errorResponse, json } from "@/lib/api-http";
import { requireVisiblePermission } from "@/lib/authz";
import { getUser } from "@/lib/db-accounts";
import { getSiteViewStats, listSiteOpens } from "@/lib/db-shares";
import { listAudienceExcludedUserIds } from "@/lib/db-sites";
import { getSiteView } from "@/lib/sites";

const DEFAULT_LIMIT = 200, MAX_LIMIT = 500, WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** GET /api/v1/artifacts/:slug/views lists who opened an artifact, and counts the last week without the people who run it. */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    const site = (await getSiteView((await context.params).slug))?.site;
    if (!site) return json({ error: "site not found" }, 404);
    await requireVisiblePermission(request, site, "site.audit.read");

    const limit = Math.min(Math.ceil(Number(new URL(request.url).searchParams.get("limit"))), MAX_LIMIT);
    const opens = await listSiteOpens(site.id, limit > 0 ? limit : DEFAULT_LIMIT);
    const ids = [...new Set(opens.flatMap(open => open.userId ?? []))];
    const users = new Map(await Promise.all(ids.map(async id => [id, await getUser(id)] as const)));
    const views = opens.map(open => {
      const user = open.userId ? users.get(open.userId) : null;
      return { ...open, displayName: user?.displayName ?? null, email: user?.emailVerified ? user.email : null };
    });
    const summary = await getSiteViewStats(site.id, Date.now() - WEEK_MS, {
      userIds: [...site.ownerId ? [site.ownerId] : [], ...await listAudienceExcludedUserIds(site.id)],
      anonIds: site.anonOwnerId ? [site.anonOwnerId] : [],
    });
    return json({ views, summary: { windowMs: WEEK_MS, ...summary } }, 200);
  } catch (error) {
    return errorResponse(error);
  }
}
