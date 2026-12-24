import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import type { DirectorySiteKind } from "@reslope/contracts/directory";

type Snapshot = {
  slug: string; title: string; entry: string; kind: DirectorySiteKind; authorName?: string | null;
  createdAt: number; updatedAt: number; versionCount: number;
};
type Entrance = { slug: string; versionId?: string; shareToken?: string };
export type RecentEntry = Snapshot & Entrance & { visitedAt: number };
export type RecentSummary = Snapshot & { status?: ArtifactStatus; takenDownAt?: number | null };
export type KnownSites = readonly (Partial<RecentSummary> & { slug: string })[];
export type RecentUnavailable = "taken_down" | "missing";
type Verdicts = ReadonlyMap<string, RecentUnavailable>;

export const RECENT_LIMIT = 50;
export const RECENT_KEY = "sites:recent:v1";
export const EMPTY_RECENT: RecentEntry[] = [];
const text = (input: unknown) => typeof input === "string" ? input : "";
const finite = (input: unknown, fallback: number) => typeof input === "number" && Number.isFinite(input) ? input : fallback;

export function parseRecent(input: string | null) {
  const records = new Map<string, RecentEntry>();
  let saved;
  try { saved = JSON.parse(input ?? "null"); } catch { return []; }
  const list = Array.isArray(saved) ? saved : saved?.items;
  if (!Array.isArray(list)) return [];
  for (const item of list) {
    const slug = text(item?.slug).trim();
    if (!slug || records.has(slug)) continue;
    const visitedAt = finite(item.visitedAt, 0);
    const visit: RecentEntry = {
      slug, visitedAt, title: text(item.title).trim() ? item.title : slug, entry: text(item.entry) || "index.html",
      kind: item.kind === "folder" || item.kind === "document" ? item.kind : "single",
      createdAt: finite(item.createdAt, visitedAt), updatedAt: finite(item.updatedAt, visitedAt),
      versionCount: Math.max(0, Math.trunc(finite(item.versionCount, 1))),
    };
    if (item.authorName === null || text(item.authorName).trim()) visit.authorName = item.authorName?.trim() ?? null;
    for (const key of ["shareToken", "versionId"] as const) if (text(item[key])) visit[key] = item[key];
    records.set(slug, visit);
    if (records.size === RECENT_LIMIT) break;
  }
  return Array.from(records.values());
}

export const serializeRecent = (items: readonly RecentEntry[]) => JSON.stringify({ v: 1, items });
export const removeRecent = (list: readonly RecentEntry[], slug: string) => list.filter(item => item.slug !== slug);
export const addRecent = (list: readonly RecentEntry[], visit: RecentEntry) => [visit].concat(removeRecent(list, visit.slug)).slice(0, RECENT_LIMIT);
export const dropMissingRecent = (list: readonly RecentEntry[], checks: Verdicts) => list.filter(item => checks.get(recentPreview(item)) !== "missing");

const encode = encodeURIComponent;
function route({ shareToken, slug }: Entrance) {
  return shareToken ? "/v/" + encode(shareToken) : "/s/" + encode(slug);
}
export const recentHref = (item: Entrance) => route(item) + (item.versionId ? "?version=" + encode(item.versionId) : "");
export function recentPreview({ slug, versionId, shareToken }: Entrance) {
  const params = new URLSearchParams("thumb=1");
  if (shareToken) params.append("share", shareToken);
  if (versionId) params.append("v", versionId);
  return "/api/preview/" + encode(slug) + "?" + params;
}
export function metadata({ slug, shareToken, versionId }: Entrance) {
  const path = shareToken ? "/api/v1/shares/" + encode(shareToken) : "/api/v1/artifacts/" + encode(slug);
  const params = new URLSearchParams("view=metadata");
  if (versionId) params.append("version", versionId);
  return path + "?" + params;
}

export function forgetRecentEntrance(list: readonly RecentEntry[], path: string, search: string) {
  const id = new URLSearchParams(search).get("version") || undefined;
  return list.filter(item => route(item) !== path || (!(item.shareToken && !id) && item.versionId !== id));
}

export function refreshRecent(list: readonly RecentEntry[], fresh: RecentEntry) {
  const href = recentHref(fresh);
  return list.map(item => {
    if (item.slug !== fresh.slug || recentHref(item) !== href) return item;
    const { visitedAt, shareToken, versionId } = item;
    return { ...fresh, visitedAt, shareToken, versionId };
  });
}

export function toSummary({ title, slug, authorName, kind, updatedAt, createdAt, entry, versionCount }: RecentEntry): RecentSummary {
  return { slug, title, kind, entry, versionCount, updatedAt, createdAt, ...(authorName !== undefined && { authorName }) };
}

// A live slug says nothing about a particular version or share link.
const direct = (item: Entrance) => !item.versionId && !item.shareToken;
export function recentShelfItems(list: readonly RecentEntry[], sites: KnownSites, checks: Verdicts = new Map()) {
  const current = new Map(sites.map(site => [site.slug, site]));
  return list.map(item => {
    const preview = recentPreview(item);
    const site = current.get(item.slug);
    const update = direct(item) ? site : { takenDownAt: site?.takenDownAt ?? null };
    return { summary: { ...toSummary(item), ...update }, visitedAt: item.visitedAt, href: recentHref(item), preview,
      unavailable: direct(item) && site ? undefined : checks.get(preview) };
  });
}

export const recentProbeVerdict = (code: number): RecentUnavailable | null =>
  code === 410 ? "taken_down" : code === 404 ? "missing" : null;

export async function probeRecent(list: readonly RecentEntry[], sites: KnownSites, read: (url: string) => Promise<number>,
  skip: ReadonlySet<string> = new Set(), concurrency = 3) {
  const known = new Set(sites.map(site => site.slug));
  const urls = new Set<string>();
  for (const item of list) {
    if (direct(item) && known.has(item.slug)) continue;
    const url = recentPreview(item);
    if (!skip.has(url)) urls.add(url);
  }
  const answers = new Map<string, RecentUnavailable>();
  const pending = urls.values();
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.size) }, async () => {
    for (const url of pending) {
      const issue = recentProbeVerdict(await read(url).catch(() => 0));
      if (issue) answers.set(url, issue);
    }
  }));
  return answers;
}
