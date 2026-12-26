import { errorResponse, privateJson } from "@/lib/api-http";
import { projectStatuses } from "@/lib/artifact-status";
import { AuthError } from "@/lib/auth";
import { mine } from "@/lib/catalog/mine";
import { listSitesByOwner, listSitesForCollaborator, pageOfMine } from "@/lib/db-sites";
import { withMainAccess } from "@/lib/listing-access";
import { parseListingPageParams } from "@/lib/listing-page";
import { resolveSession } from "@/lib/session";
import type { SiteSummary } from "@/lib/types";

export async function GET(request: Request) {
  try {
    const session = await resolveSession(request);
    if (!session) throw new AuthError("Please sign in first");
    const { userId } = session;
    const decorate = async (items: SiteSummary[]) => {
      const [states, rows] = await Promise.all([projectStatuses({ userId, session }, items.map(item => item.slug)), withMainAccess(items)]);
      return rows.map(row => ({ ...row, status: states.get(row.slug) }));
    };
    const params = parseListingPageParams(new URL(request.url).searchParams);
    if (params) return privateJson(await mine(await pageOfMine(userId, params), decorate));
    const [owned, shared] = await Promise.all([listSitesByOwner(userId), listSitesForCollaborator(userId)]);
    const all = await decorate(owned.concat(shared));
    return privateJson({ owned: all.slice(0, owned.length), collaborating: all.slice(owned.length) });
  } catch (error) { return errorResponse(error); }
}
