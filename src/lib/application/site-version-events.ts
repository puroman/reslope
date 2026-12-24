// GET /api/v1/artifacts/:slug/events. The rules of the feed are in lib/live; this looks up the answers.
import { errorResponse, json } from "@/lib/api-http";
import { rateLimit } from "@/lib/config";
import { listVersions } from "@/lib/db-sites";
import { trackResponseWork } from "@/lib/deferred-work";
import { openFeed } from "@/lib/live/feed";
import { publicationPolicy } from "@/lib/publication-policy";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import { canReadSite, requestShareAccess } from "@/lib/share";
import { siteVersionListenerReady, subscribeSiteData, subscribeSiteVersion } from "@/lib/site-events";
import { getSiteView } from "@/lib/sites";
import { admittedDataActivity, dataDisabledResponse, hasData, runtimeAdmission } from "./artifact-data";

const HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "private, no-store, no-transform",
  "x-accel-buffering": "no",
  connection: "keep-alive",
};

const policyOf = ({ access, current: { capabilities } }: NonNullable<Awaited<ReturnType<typeof runtimeAdmission>>>) =>
  JSON.stringify([access.level, access.viewerId, capabilities.db?.rules ?? [], capabilities.user?.scopes ?? null]);

/** Versions are never removed, so a number stays right. Every open reader asks for the same one after a publish. */
const numbers = new Map<string, Promise<number | undefined>>();
function versionNumber(siteId: string, versionId: string): Promise<number | undefined> {
  let number = numbers.get(versionId);
  if (!number) {
    number = listVersions(siteId).then(newestFirst => newestFirst.reverse().findIndex(version => version.id === versionId) + 1 || undefined);
    number.catch(() => numbers.delete(versionId));
    if (numbers.size >= 200) numbers.delete(numbers.keys().next().value!);
    numbers.set(versionId, number);
  }
  return number;
}

export async function streamSiteVersions(request: Request, { params }: { params: Promise<{ slug: string }> }, shutdown?: AbortSignal): Promise<Response> {
  try {
    checkRateLimit(request, Date.now(), `events:${clientKey(request)}`, rateLimit.burst * 10);
    const { slug } = await params, query = new URL(request.url).searchParams, page = query.get("version_id");
    const view = await getSiteView(slug), missing = () => json({ error: "site not found" }, 404);
    if (!view) return missing();
    const siteId = view.site.id;
    let policy: string | undefined;
    if (page !== null) {
      const admission = await runtimeAdmission(request, siteId, page);
      if (!admission) return missing();
      if (!hasData(admission)) return dataDisabledResponse();
      policy = policyOf(admission);
    } else {
      if (!await canReadSite(request, view.site)) return missing();
      if ((await requestShareAccess(request, view.site))?.versionId) return json({ error: "Fixed-version links do not expose current-version events" }, 403);
    }
    if (request.method === "HEAD") return new Response(null, { headers: HEADERS });
    const signal = shutdown ? AbortSignal.any([request.signal, shutdown]) : request.signal;
    if (signal.aborted) return new Response(null, { status: 503 });
    return new Response(openFeed({
      async data() {
        const admission = await runtimeAdmission(request, siteId, page ?? undefined);
        if (!admission) return null;
        return hasData(admission) ? { policy: policyOf(admission), digest: async () => (await admittedDataActivity(request, admission))?.digest } : "disabled";
      },
      async version(shown) {
        const site = (await getSiteView(slug))?.site;
        if (!site || !await canReadSite(request, site, undefined, false) || (await requestShareAccess(request, site))?.versionId) return null;
        const id = site.currentVersionId;
        return id === shown || !await publicationPolicy.allowsRequestVersion(request, site, id) ? {} : { id, number: await versionNumber(siteId, id) };
      },
      subscribe: (topic, wake) => (topic === "version" ? subscribeSiteVersion : subscribeSiteData)(siteId, () => wake()),
      ready: siteVersionListenerReady,
    }, {
      slug, page, policy, signal, shown: query.get("version") || view.version.id,
      hasData: Boolean(view.version.capabilities.db), track: shutdown && trackResponseWork,
    }), { headers: HEADERS });
  } catch (error) {
    return errorResponse(error);
  }
}
