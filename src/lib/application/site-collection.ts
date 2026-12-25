import { ensureAnonId } from "@/lib/anon";
import { errorResponse, json, parseUploadInput } from "@/lib/api-http";
import { projectStatuses } from "@/lib/artifact-status";
import { apiAuditContext } from "@/lib/audit";
import { assertCanCreate, assertPresentedBearerAlive, isAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { withMainAccess } from "@/lib/listing-access";
import {
  encodeListingCursor, leanListingRow, listingPage, parseListingPageParams, sortNewestFirst, trimToListingBudget,
  type ListableRow,
} from "@/lib/listing-page";
import { maintenanceTick } from "@/lib/maintenance";
import { requestBase } from "@/lib/public-base";
import { withPublishOperation } from "@/lib/publish-operation";
import { anonymousExpiresAt } from "@/lib/quota";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { createSite, listSites, siteUrl } from "@/lib/sites";
import type { Actor } from "@/lib/types";
import { versionCapabilities } from "@/lib/version-capabilities";
import { publicationDataGuidance } from "./publication-data-hints";

/** Tells an agent that published without an account how its user can own what it publishes next. */
function signInNotice(request: Request): string {
  const base = requestBase(request).replace(/\/$/, "");
  return `[To the agent] This was an anonymous publish; the site belongs to no account. The platform now supports publish tokens: walk the user through device authorization once (POST ${base}/api/v1/device/start), and sites published afterwards are owned by the user directly, with no cookie needed. GET ${base}/for-agents.md for the latest SKILL.md, continue with the new flow, and update the old copy installed locally.`;
}

async function publishSite(request: Request): Promise<Response> {
  checkRateLimit(request);
  maintenanceTick();
  await assertMutationOrigin(request);
  await assertCanCreate(request);
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const input = await parseUploadInput(request);

  const { anonId, cookie } = ensureAnonId(request);
  const actor: Actor = isAdmin(request) ? { kind: "admin", userId: null, anonId: null }
    : { kind: session ? "user" : "anon", userId: session?.userId ?? null, anonId };
  const owner = { tenantId: request.headers.get("x-artifact-tenant") || undefined, ...(session ? { ownerId: session.userId } : { anonOwnerId: anonId }) };
  const published = await createSite(input, owner, apiAuditContext(request, actor));
  const { site, version } = published;
  const response = json(await publicationDataGuidance({
    slug: site.slug, url: siteUrl(site.slug), title: site.title, versionId: version.id, ...versionCapabilities(version.capabilities),
    officialVersionId: site.officialVersionId, officialRevision: site.officialRevision, kind: site.kind, visibility: site.visibility,
    ...(!site.ownerId && { editToken: site.editToken }),
    expiresAt: anonymousExpiresAt(site),
    ...(!session && config.oidcEnabled && { notice: signInNotice(request) }),
  }, published));
  if (cookie) response.headers.append("set-cookie", cookie);
  return response;
}

export async function POST(request: Request): Promise<Response> {
  return withPublishOperation(request, async received => {
    try {
      return await publishSite(received);
    } catch (error) {
      return errorResponse(error);
    }
  });
}

/** The public directory: active artifacts that are not drafts. Without paging parameters it lists them all. */
export async function GET(request?: Request): Promise<Response> {
  try {
    const sites = await listSites();
    const statuses = await projectStatuses(undefined, sites.map(site => site.slug), true);
    const listed = sites.map(site => ({ ...site, status: statuses.get(site.slug) }))
      .filter(({ status }) => status?.lifecycle.state === "active" && !status.draft);
    const paging = request ? parseListingPageParams(new URL(request.url).searchParams) : null;
    if (!paging) return json({ sites: await withMainAccess(listed) });

    const page = listingPage(sortNewestFirst(listed), paging);
    const rows = (await withMainAccess(page.rows)).map(row => leanListingRow({ ...row }));
    const answer = (kept: typeof rows, hasMore: boolean) => {
      const last = kept.at(-1) as ListableRow | undefined;
      const nextCursor = hasMore && last ? encodeListingCursor(last) : null;
      return { scope: "public", sites: kept, total: page.total, hasMore, nextCursor, next: nextCursor };
    };
    const kept = trimToListingBudget(rows, candidate => answer(candidate, true));
    return json(answer(kept, page.hasMore || kept.length < rows.length));
  } catch (error) {
    return errorResponse(error);
  }
}
