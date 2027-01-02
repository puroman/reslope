import type { FeedSite, PublicDirectorySite } from "@reslope/contracts/directory";
import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { errorResponse } from "@/lib/api-http";
import { projectStatuses } from "@/lib/artifact-status";
import { AuthError } from "@/lib/auth";
import { config } from "@/lib/config";
import { listSites, listViewerFromRequest } from "@/lib/sites";
import type { SiteSummary } from "@/lib/types";
import { GET as sitePermissions } from "./site-permissions";

const opensOfficial = ({ slug }: SiteSummary, status?: ArtifactStatus) => status?.recommended?.basis === "official" && status.recommended.slug === slug;

export function publicSite(site: SiteSummary, status?: ArtifactStatus): PublicDirectorySite {
  return {
    slug: site.slug,
    title: site.title,
    kind: site.kind,
    createdAt: site.createdAt,
    updatedAt: site.updatedAt,
    tags: site.tags ?? [],
    description: site.description,
    thumbnailVersion: site.thumbnailVersion,
    iconVersion: opensOfficial(site, status) ? site.officialIconVersion : site.iconVersion,
    status,
  };
}

export function feedSite(site: SiteSummary, relationship: FeedSite["relationship"] | undefined, status?: ArtifactStatus): FeedSite {
  if (!relationship) throw new Error("Missing relationship for a feed artifact");
  return {
    ...publicSite(site, status),
    authorName: site.authorName ?? null,
    relationship,
    pinned: site.pinned ?? false,
    visibility: site.visibility ?? "private",
    access: site.access,
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (config.oidcEnabled && Boolean(config.publicUrl)) return Response.json({ error: "Unavailable" }, { status: 404, headers: { "cache-control": "private, no-store" } });
    const viewer = await listViewerFromRequest(request);
    const [owned, publicSites] = await Promise.all([listSites(viewer, { ownedOnly: true }), listSites()]);
    const [ownedStatuses, publicStatuses] = await Promise.all([
      projectStatuses(viewer, owned.map(site => site.slug)),
      projectStatuses(undefined, publicSites.map(site => site.slug), true),
    ]);
    const permissions = Object.fromEntries((await Promise.all(owned.map(async site => {
      const response = await sitePermissions(request, { params: Promise.resolve({ slug: site.slug }) });
      if (response.status === 401) throw new AuthError();
      return response.ok ? [site.slug, (await response.json()).permissions] as const : null;
    }))).filter((entry): entry is readonly [string, unknown] => entry !== null));
    return Response.json({ permissions, owned: owned.map(site => feedSite(site, "owned", ownedStatuses.get(site.slug))), public: publicSites.filter(site => {
      const status = publicStatuses.get(site.slug);
      return status?.lifecycle.state === "active" && !status.draft;
    }).map(site => feedSite(site, "public", publicStatuses.get(site.slug))) },
      { headers: { "cache-control": "private, no-store", vary: "Cookie, Authorization" } });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("vary", "Cookie, Authorization");
    return response;
  }
}
