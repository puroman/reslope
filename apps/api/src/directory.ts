import { anonymousTypeTags, directoryCovers } from "@/lib/directory-covers";
import { participantTone } from "@reslope/contracts/directory";
import type { ExplorePage, FeedPage, FeedSite, PublicDirectorySite } from "@reslope/contracts/directory";
import { errorResponse } from "@/lib/api-http";
import { projectStatuses } from "@/lib/artifact-status";
import { assertPresentedBearerAlive, AuthError } from "@/lib/auth";
import { traceFeed } from "@/lib/upload-timing";
import { getUser } from "@/lib/db-accounts";
import { trackResponseWork } from "@/lib/deferred-work";
import { config } from "@/lib/config";
import { backgroundShare } from "@/lib/background-session";
import { shareTokenFromRequest } from "@/lib/share";
import { cardTimeReader } from "@/lib/application/artifact-data";
import { GET as sitePermissions } from "@/lib/application/site-permissions";
import { listSites, listViewerFromRequest } from "@/lib/sites";
import { readDirectory, type CardCandidate } from "@/lib/browse-service";
import { parseDirectoryQuery, parseDirectoryScope, type DirectoryPage } from "@/lib/directory-query";
import { resolveSession } from "@/lib/session";
import type { SiteSummary } from "@/lib/types";
import type { ArtifactStatus } from "@reslope/contracts/artifact-status";

const kindCounts = (directory: DirectoryPage) => directory.kindCounts ?? { single: 0, folder: 0, document: 0 };

function publicSite(site: SiteSummary, status?: ArtifactStatus): PublicDirectorySite {
  // A failed capture can leave an older image on disk. Only offer a picture
  // of the version this card opens, whether pinned as official or latest.
  const target = status?.recommended;
  const version = target?.slug === site.slug && target.basis !== "replacement" ? target.versionId : undefined;
  const capture = site.thumbnailVersion;
  const fits = version && (capture === version || capture?.startsWith(version + ".p"));
  return {
    slug: site.slug,
    title: site.title,
    kind: site.kind,
    createdAt: site.createdAt,
    updatedAt: site.updatedAt,
    tags: site.tags ?? [],
    description: site.description,
    thumbnailVersion: !site.takenDownAt && fits ? capture : undefined,
    status,
  };
}

function feedSite(site: SiteSummary, relationship: FeedSite["relationship"] | undefined, status?: ArtifactStatus): FeedSite {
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

// Cold snapshots may require object storage. Bound optional work across requests,
// including reads that are still warming the cache after the response.
export const cardTimeBudget = { ms: 200 };
const MAX_CARD_READS = 4;
let activeCardReads = 0;

async function cardTimes(request: Request, candidates: CardCandidate[]) {
  const times = new Map<string, number>();
  if (!candidates.length) return times;
  const count = candidates.length;
  const budget = cardTimeBudget.ms;
  let completed = 0;
  let startedReads = 0;
  const readTime = cardTimeReader(request);
  if (!shareTokenFromRequest(request) && !backgroundShare(request) && !new URL(request.url).searchParams.has("version_id")) {
    candidates = candidates.filter(row => !(row.snapshotTime < row.publishedTime));
  }
  const skipped = count - candidates.length;
  const started = performance.now();
  const expired = () => request.signal.aborted || performance.now() - started >= budget;
  async function load() {
    async function worker() {
      while (candidates.length && !expired() && activeCardReads < MAX_CARD_READS) {
        const row = candidates.shift()!;
        activeCardReads++;
        try {
          startedReads++;
          const time = await readTime(row.id);
          if (!expired()) completed++;
          if (time !== undefined && !expired()) times.set(String(row.slug), time);
        } finally {
          activeCardReads--;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAX_CARD_READS, candidates.length) }, worker));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => {
    timer = setTimeout(resolve, budget);
  });
  try {
    const loading = load().finally(() => {
      const durationMs = Math.round(performance.now() - started);
      if (config.perfLogMs > 0 && (durationMs >= config.perfLogMs || completed + skipped < count)) {
        console.info("[performance]", JSON.stringify({ operation: "feed.cardTimes", durationMs,
          candidates: count, skipped, started: startedReads, completed, timestamps: times.size,
          deadlineMisses: performance.now() - started >= budget ? count - skipped - completed : 0,
          aborted: request.signal.aborted }));
      }
    });
    trackResponseWork(loading);
    await Promise.race([loading, deadline]);
  } finally {
    clearTimeout(timer);
  }
  return times;
}

async function signedInFeed(request: Request, mark: (stage: string) => void): Promise<Response> {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const user = session ? await getUser(session.userId) : null;
  if (!session || !user || user.disabledAt != null) {
    return Response.json({ error: "Please sign in to read the feed", code: "authentication_required" }, { status: 401 });
  }
  mark("auth");
  const params = new URL(request.url).searchParams;
  const cards = params.get("controls") === "cards";
  const scope = parseDirectoryScope(params.get("scope") ?? params.get("tab")) ?? "feed";
  let pendingTimes: Promise<Map<string, number>> | undefined;
  const directory = await readDirectory({ userId: session.userId, session }, parseDirectoryQuery(params, scope), {
    countOnlyReadablePins: true,
    includeFeedRelationships: true,
    onCardCandidates: cards ? candidates => {
      pendingTimes = cardTimes(request, candidates).catch(() => new Map());
    } : undefined,
    scheduleThumbnailBackfill: false,
  });
  mark("directory");
  const { query } = directory;
  const statuses = await projectStatuses({ userId: session.userId, session }, [...directory.sites, ...(directory.pinnedSites ?? [])].map(site => site.slug));
  const covers = await directoryCovers(statuses);
  mark("statuses");
  const dataTimes = await pendingTimes;
  mark("cards");
  const siteForViewer = (site: SiteSummary): FeedSite => {
    const dataUpdatedAt = dataTimes?.get(site.slug);
    return { ...covers.get(site.slug), ...feedSite(site, directory.feedRelationships?.[site.slug], statuses.get(site.slug)), ...(dataUpdatedAt !== undefined && { dataUpdatedAt }) };
  };
  const page: FeedPage = {
    ...(cards ? { cards: Object.fromEntries(directory.sites.map(site => [site.slug, {
      audience: site.sharingStatus?.audience,
      participants: (site.participants ?? []).map(({ id, name, role, avatarUrl }) => ({ name, role, avatarUrl, tone: participantTone(id) })),
      versionCount: site.versionCount, officialVersionId: site.officialVersionId, officialVersionNumber: site.officialVersionNumber,
      takenDownAt: site.takenDownAt,
    }])) } : {}),
    viewer: { userId: user.id, displayName: user.displayName, guest: session.guest ?? false },
    sites: directory.sites.map(siteForViewer),
    total: directory.total,
    query: { ...query, kind: query.kind ?? "all", sharing: query.sharing ?? "all", tags: query.tags ?? [] },
    counts: directory.counts,
    folders: directory.folders,
    permissions: directory.permissions,
    kindCounts: kindCounts(directory),
    ownedTotal: directory.ownedTotal,
    sharingCounts: directory.sharingCounts,
    scopeCounts: directory.scopeCounts,
    pinnedSites: directory.pinnedSites?.map(siteForViewer),
    tagCounts: directory.tagCounts,
    tagGroups: directory.tagGroups,
  };
  const response = Response.json(page);
  mark("serialize");
  return response;
}

export async function readFeed(request: Request): Promise<Response> {
  const response = await traceFeed(config.perfLogMs, mark => signedInFeed(request, mark).catch(errorResponse));
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("vary", "Cookie, Authorization");
  return response;
}

export async function readExplore(request: Request): Promise<Response> {
  try {
    const directory = await readDirectory({}, parseDirectoryQuery(new URL(request.url).searchParams, "public"), {
      scheduleThumbnailBackfill: false,
    });
    const { page, pageSize, q, sort, kind, tags } = directory.query;
    const statuses = await projectStatuses(undefined, directory.sites.map(site => site.slug), true);
    const covers = await directoryCovers(statuses);
    const result: ExplorePage = {
      sites: directory.sites.map(site => ({ ...publicSite(site, statuses.get(site.slug)), ...covers.get(site.slug) })),
      total: directory.total,
      query: { page, pageSize, q, sort, kind: kind ?? "all", tags: tags ?? [], scope: "public",
        includeDrafts: directory.query.includeDrafts, includeRetired: directory.query.includeRetired },
      kindCounts: kindCounts(directory),
    };
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function readAnonymousFeed(request: Request): Promise<Response> {
  try {
    if (config.oidcEnabled && Boolean(config.publicUrl)) return Response.json({ error: "Unavailable" }, { status: 404, headers: { "cache-control": "private, no-store" } });
    const viewer = await listViewerFromRequest(request);
    const [owned, publicSites] = await Promise.all([listSites(viewer, { ownedOnly: true }), listSites()]);
    const [ownedStatuses, publicStatuses] = await Promise.all([
      projectStatuses(viewer, owned.map(site => site.slug)),
      projectStatuses(undefined, publicSites.map(site => site.slug), true),
    ]);
    const [ownedCovers, publicCovers, types] = await Promise.all([
      directoryCovers(ownedStatuses), directoryCovers(publicStatuses),
      anonymousTypeTags([...ownedStatuses.values(), ...publicStatuses.values()]),
    ]);
    const withType = (site: SiteSummary) => ({ ...site, tags: types.get(site.slug) ?? [] });
    const permissions = Object.fromEntries((await Promise.all(owned.map(async site => {
      const response = await sitePermissions(request, { params: Promise.resolve({ slug: site.slug }) });
      if (response.status === 401) throw new AuthError();
      return response.ok ? [site.slug, (await response.json()).permissions] as const : null;
    }))).filter((entry): entry is readonly [string, unknown] => entry !== null));
    return Response.json({ permissions, owned: owned.map(site => ({ ...feedSite(withType(site), "owned", ownedStatuses.get(site.slug)), ...ownedCovers.get(site.slug) })), public: publicSites.filter(site => {
      const status = publicStatuses.get(site.slug);
      return status?.lifecycle.state === "active" && !status.draft;
    }).map(site => ({ ...feedSite(withType(site), "public", publicStatuses.get(site.slug)), ...publicCovers.get(site.slug) })) },
      { headers: { "cache-control": "private, no-store", vary: "Cookie, Authorization" } });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("vary", "Cookie, Authorization");
    return response;
  }
}
