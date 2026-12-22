import { createHash } from "node:crypto";
import { errorResponse, privateJson } from "@/lib/api-http";
import { projectStatuses } from "@/lib/artifact-status";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { keywords, windowFor } from "@/lib/catalog/queries";
import { withMainAccess } from "@/lib/listing-access";
import { searchSites } from "@/lib/lookup";
import { maintenanceTick } from "@/lib/maintenance";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { listViewerFromRequest } from "@/lib/sites";

export async function GET(request: Request) {
  try {
    checkRateLimit(request);
    maintenanceTick();
    const { searchParams } = new URL(request.url);
    const input = keywords(searchParams);
    const session = await resolveSession(request);
    await assertPresentedBearerAlive(request, session);
    const viewer = await listViewerFromRequest(request);
    const window = windowFor(searchParams, input, text => createHash("sha256").update(text).digest("base64url"));
    const base = requestBase(request);
    const { q, limit, tags } = input;
    const hits = await searchSites(viewer, q, limit, tags, window.filters, { base, offset: window.offset, passages: window.passages });
    const items = hits.slice(0, limit);
    const states = await projectStatuses(viewer, items.map(item => item.slug));
    const page = await withMainAccess(items.map(item => ({
      ...item, status: states.get(item.slug), url: q ? item.url : `${base}/s/${encodeURIComponent(item.slug)}`,
    })));
    return privateJson(window.answer(page, hits.length));
  } catch (error) { return errorResponse(error); }
}
