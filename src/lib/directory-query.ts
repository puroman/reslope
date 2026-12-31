import type { SiteKind, SiteSummary } from "@/lib/types";
import { normalizeTag } from "@reslope/contracts/tag-format";
import type { SitePermissions } from "@/lib/authz";
import type { FolderState } from "@reslope/contracts/folders";
import { parseDirectoryPageSize, type DirectoryPageSize, type EntryFilters, type FeedEntry } from "@reslope/contracts/directory";

export type DirectoryScope = "feed" | "pinned" | "owned" | "collab" | "public";
export type DirectoryKindFilter = "all" | SiteKind;

export interface DirectoryQuery extends EntryFilters {
  page: number;
  pageSize?: DirectoryPageSize;
  q: string;
  sort: "updated" | "title";
  scope: DirectoryScope;
  folder: string;
  kind?: DirectoryKindFilter;
  sharing?: "all" | "private" | "shared";
  tags?: string[];
  includeDrafts?: boolean;
  includeRetired?: boolean;
}

export function parseDirectoryScope(raw: string | null): DirectoryScope | null {
  if (raw === "feed" || raw === "pinned" || raw === "owned" || raw === "collab" || raw === "public") return raw;
  return null;
}

export function parseDirectoryQuery(
  params: URLSearchParams,
  scope?: DirectoryScope,
): DirectoryQuery {
  const fromParam = parseDirectoryScope(params.get("scope")) ?? parseDirectoryScope(params.get("tab"));
  const resolvedScope = scope ?? fromParam ?? "owned";
  const sharing = params.get("sharing");
  const rawKind = params.get("kind");
  const kind: DirectoryKindFilter =
    rawKind === "single" || rawKind === "folder" || rawKind === "document" ? rawKind : "all";
  const page = Number(params.get("page") ?? 0);
  const entries = params.get("entries");
  return {
    ...((entries === "mixed" || entries === "collections" || entries === "search") && { entries, cursor: params.get("cursor") ?? undefined }),
    page: Number.isSafeInteger(page) ? Math.max(0, Math.min(100000, page)) : 0,
    pageSize: parseDirectoryPageSize(params.get("pageSize")),
    q: (params.get("q") ?? "").trim().slice(0, 200),
    sort: params.get("sort") === "title" ? "title" : "updated",
    scope: resolvedScope,
    kind,
    sharing: (resolvedScope === "owned" || resolvedScope === "feed") && (sharing === "private" || sharing === "shared")
      ? sharing
      : "all",
    folder: (params.get("folder") ?? "all").slice(0, 100),
    tags: [...new Set(params.getAll("tag").map(normalizeTag).filter((tag): tag is string => Boolean(tag)))].slice(0, 10),
    ...(params.get("include_drafts") === "1" ? { includeDrafts: true } : {}),
    ...(params.get("include_retired") === "1" ? { includeRetired: true } : {}),
  };
}

export type FeedRelationship = "owned" | "shared" | "public";

export type DirectoryEntry = Exclude<FeedEntry, { kind: "collection" }>
  | Omit<Extract<FeedEntry, { kind: "collection" }>, "previews"> & { previews: string[] };

export interface DirectoryPage {
  entries?: DirectoryEntry[];
  nextCursor?: string | null;
  sites: SiteSummary[];
  feedRelationships?: Record<string, FeedRelationship>;
  permissions: Record<string, SitePermissions>;
  total: number;
  ownedTotal?: number;
  sharingCounts?: { all: number; private: number; shared: number };
  scopeCounts?: { all: number; pinned: number; owned: number; shared: number };
  kindCounts?: { single: number; folder: number; document: number };
  pinnedSlugs?: string[];
  pinnedSites?: SiteSummary[];
  tagCounts?: { tag: string; count: number }[];
  tagGroups?: { name: string; label: string }[];
  query: DirectoryQuery;
  counts: { all: number; unfiled: number; byId: Record<string, number> };
  folders: FolderState;
}
