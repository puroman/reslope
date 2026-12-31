import type { ArtifactStatus } from "../artifact-status";
import type { SharingPolicy } from "../sharing-policy";
import type { FolderState } from "./filing";

export const DIRECTORY_PAGE_SIZES = [12, 24, 48] as const;
export const [DIRECTORY_PAGE_SIZE] = DIRECTORY_PAGE_SIZES;
export type DirectoryPageSize = typeof DIRECTORY_PAGE_SIZES[number];
export const parseDirectoryPageSize = (input: string | null) =>
  DIRECTORY_PAGE_SIZES.find(n => input === n.toString()) ?? DIRECTORY_PAGE_SIZE;

export type DirectorySort = "title" | "updated";
export type DirectorySiteKind = "document" | "folder" | "single";
export type SharingFilter = "private" | "shared" | "all";
export type FeedScope = "owned" | "collab" | "feed" | "pinned" | "public";

type Selection = {
  page: number; pageSize?: DirectoryPageSize;
  kind: DirectorySiteKind | "all"; sort: DirectorySort;
  q: string; tags: string[];
  includeDrafts?: boolean; includeRetired?: boolean;
};
type Location = { folder: string; sharing: SharingFilter; scope: FeedScope };
export type ExploreFilters = Partial<Omit<Selection, "tags">> & { tags?: readonly string[] };
export type EntryFilters = { entries?: "mixed" | "collections" | "search"; cursor?: string };
export type FeedFilters = ExploreFilters & Partial<Location> & EntryFilters;

type Audience = SharingPolicy["audience"];
export type DirectoryAccess = "link" | "team" | "signed_in" | "passcode" | "public" | "private";
export function accessFromAudience(value: Audience, organization: boolean): DirectoryAccess {
  switch (value) {
    case "anyone": return "link";
    case "login": return organization ? "signed_in" : "team";
    case "tenant": return "team";
    default: return value;
  }
}

export type DirectoryParticipant = {
  role: "commenter" | "committer" | "author";
  name: string; tone: number; avatarUrl?: string | null;
};
export function participantTone(id: string) {
  // Use UTF-16 units so existing avatars keep their color.
  const value = id.split("").reduce((n, unit) => (Math.imul(n, 31) + unit.charCodeAt(0)) | 0, 0);
  return Math.abs(value) % 8;
}

export type DirectoryCardDetails = {
  versionCount: number; officialVersionNumber?: number | null; officialVersionId?: string | null;
  participants: DirectoryParticipant[]; audience?: Audience; takenDownAt?: number | null;
};
export type PublicDirectorySite = {
  title: string; slug: string; kind: DirectorySiteKind; tags: string[];
  description?: string; status?: ArtifactStatus; thumbnailVersion?: string;
  /** The version with an icon of its own that this artifact opens on. `GET /api/icons/<slug>?v=` has the picture. */
  iconVersion?: string;
  updatedAt: number; createdAt: number;
};
export type FeedSite = PublicDirectorySite & {
  visibility: "public" | "private" | "unlisted"; access?: DirectoryAccess;
  relationship: "shared" | "owned" | "public"; authorName: string | null;
  pinned: boolean; dataUpdatedAt?: number;
};
export type FeedPermissions = {
  needsLogin: boolean; reason: string | null;
  canRename: boolean; canDelete: boolean; canRollback: boolean; canEditContent: boolean;
  canManageSharing: boolean; canManageGrants: boolean;
  canReadSource?: boolean; canManageAdmins?: boolean; canManageLifecycle?: boolean;
};

type Page<Item, Where> = {
  query: Selection & Where;
  total: number; sites: Item[]; kindCounts: Record<DirectorySiteKind, number>;
};
type Permissions = { permissions: Record<string, FeedPermissions> };
export type ExplorePage = Page<PublicDirectorySite, { scope: "public" }>;
export type AnonymousFeedPage = Permissions & Record<"owned" | "public", FeedSite[]>;
export type LibraryEntry =
  | { kind: "artifact"; slug: string }
  | { kind: "collection"; id: string; name: string; count: number; updatedAt: number; previews: FeedSite[] };
export type LibraryPage = Page<FeedSite, Location & EntryFilters> & Permissions & {
  nextCursor?: string | null;
  viewer: { guest: boolean; displayName: string | null; userId: string };
  cards?: Record<string, DirectoryCardDetails>;
  folders: FolderState;
  counts: { unfiled: number; byId: Record<string, number>; all: number };
  pinnedSites?: FeedSite[]; ownedTotal?: number;
  sharingCounts?: Record<SharingFilter, number>;
  scopeCounts?: Record<"owned" | "shared" | "pinned" | "all", number>;
  tagGroups?: Array<{ label: string; name: string }>;
  tagCounts?: Array<{ count: number; tag: string }>;
};
