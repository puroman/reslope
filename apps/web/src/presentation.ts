import type { ArtifactMetadata, BrowserAuthorization, BrowserAccount, BrowserIdentity, BrowserNotificationTarget, BrowserShare } from "@reslope/contracts/browser";
import type { AnonymousFeedPage, ExplorePage, FeedPage, FeedSite, DirectoryCardDetails, FeedPermissions } from "@reslope/contracts/directory";
import type { FolderState } from "@reslope/contracts/folders";
import type { PublicInstance } from "@reslope/contracts/instance";
import type { TemplateSummary } from "@reslope/contracts/templates";
import type { Locale } from "./i18n";
import type { ShortcutIcon } from "./shortcut-icons";

export type LaunchResult = { state: "checking" | "offline" } | { state: "denied"; signedIn: boolean; canSignIn: boolean }
  | { state: "ready"; artifact: ArtifactMetadata; readerBinding: string };

export type PageName = "launch" | "administration" | "notification-target" | "inbox" | "account" | "agent-setup" | "agent-reference" | "home" | "authorize" | "activate" | "collection" | "share" | "artifact" | "not-found";

/** A folder. People see it as a collection. */
export type Collection = { id: string; name: string; count?: number; tags?: string[] };
export type PinnedArtifact = Pick<FeedSite, "slug" | "title" | "kind" | "status" | "iconVersion">;

const pinnedArtifact = ({ slug, title, kind, status, iconVersion }: FeedSite): PinnedArtifact => ({ slug, title, kind, status, iconVersion });

/** What the sidebar shows of somebody's library beside every page. */
export const sidebarOf = ({ pinnedSites = [], scopeCounts, folders, counts }: Pick<FeedPage, "pinnedSites" | "scopeCounts" | "folders" | "counts">) => ({
  pinned: pinnedSites.map(pinnedArtifact), pinnedTotal: scopeCounts?.pinned,
  folders: folders.folders.map(({ id, name, tags }) => ({ id, name, tags, count: counts.byId[id] ?? 0 })),
});

/** The same without accounts, where pins and collections live in this browser. */
export function localSidebar({ owned, public: open }: AnonymousFeedPage, slugs: string[], { folders, assign }: Pick<FolderState, "folders" | "assign">) {
  const all = new Map([...open, ...owned].map(site => [site.slug, site])), pinned = slugs.flatMap(slug => all.get(slug) ?? []).map(pinnedArtifact);
  return { pinned: pinned.slice(0, 12), pinnedTotal: pinned.length,
    folders: folders.map(({ id, name }) => ({ id, name, count: owned.filter(({ slug }) => assign[slug] === id).length })) };
}

/** A collection as one entry of a list, with its newest artifacts for the picture. */
export type Stack = { folder: Collection; items: Presentation["items"] };
export type FoundTemplate = { template: TemplateSummary; workspaceId: string };

export type Presentation = {
  viewer?: { identityDigest: string; name: string | null; guest: boolean };
  anonymous?: AnonymousFeedPage;
  items: (Pick<FeedSite, "title" | "kind" | "status"> & Partial<Pick<FeedSite, "updatedAt" | "authorName" | "access" | "relationship" | "thumbnailVersion">
    & Pick<DirectoryCardDetails, "versionCount" | "officialVersionId" | "takenDownAt">> & {
    history?: { href: string; preview: string; unavailable?: import("@reslope/ui/feed/recent").RecentUnavailable };
    id: string; folderId?: string; pinned?: boolean; visibility?: FeedSite["visibility"];
    permissions?: Pick<FeedPermissions, "canManageSharing" | "canDelete">;
  })[];
  /** The page in its order, from a server that counts a collection as one: the id of an item, a collection or a template that a search found. Without it the browser puts them together. */
  entries?: (string | Stack | FoundTemplate)[];
  query: (FeedPage | ExplorePage)["query"];
  /** Of the entries where there are some, otherwise of the artifacts. */
  total: number;
  folders?: Collection[];
  /** What this person pinned, wherever the list on the screen is. The server sends the first ones. */
  pinned?: PinnedArtifact[];
  pinnedTotal?: number;
  tagCounts?: FeedPage["tagCounts"];
};

/** Someone without an account, where publishing needs one. */
export const isVisitor = (listing?: Presentation) => !listing?.viewer && !listing?.anonymous;

/** Only somebody with an account of their own has templates. */
export const hasTemplates = (page: Pick<ShellPage, "instance"> | undefined, { viewer }: Pick<Presentation, "viewer">) =>
  Boolean(viewer && !viewer.guest && page?.instance?.features?.includes("template-library"));

export type ShellPage = {
  locale: Locale;
  instance?: PublicInstance;
  appConnected?: boolean;
  errorStatus?: number;
  canonicalUrl?: string;
  robots?: "noindex" | "noindex, nofollow";
} & (
  /** `missed` is the part of the library that could not be loaded while this one was on the screen. */
  | { page: "home"; presentation?: Presentation; missed?: { search: string; stepped: boolean } }
  | { page: "launch"; address: string; icon: ShortcutIcon; result: LaunchResult }
  | { page: "account"; account: BrowserAccount }
  | { page: "inbox"; account: BrowserAccount }
  | { page: "notification-target"; target: (BrowserNotificationTarget & { notificationId: string; userId: string; oidcEnabled: boolean;
    /** As the reader gets it. Without it this person may read the discussion and its version, which came with a link, but not the artifact itself. */
    artifact?: ArtifactMetadata; readerBinding?: string }) | null }
  | { page: "agent-setup"; account: BrowserAccount; base: string }
  | { page: "agent-reference"; account: BrowserAccount; base: string; html: string }
  | { page: "authorize"; authorization: Exclude<BrowserAuthorization, { kind: "redirect" }> }
  | { page: "activate"; identity: BrowserIdentity; identityDigest: string | null; code: string }
  | { page: "collection"; token: string }
  | { page: "share"; share: BrowserShare; token: string; version?: string; readerBinding?: string; unlockError?: "wrong" | "empty" | "slow" }
  | { page: "artifact"; artifact: ArtifactMetadata; previewFile?: string; readerBinding: string }
  | { page: "reader-denied"; identity: BrowserIdentity }
  | { page: "reader-version-missing"; slug: string }
  | { page: "main-passcode"; slug: string; version?: string; error?: "wrong" | "empty" | "slow"; identity: BrowserIdentity }
  | { page: "administration" | "not-found" | "forbidden" | "gone" | "unavailable" }
);

export type HomePage = Extract<ShellPage, { page: "home" }>;

export const SHELL_MEDIA_TYPE = "application/vnd.reslope.shell+json";
export const READER_NAVIGATION_HEADER = "x-reslope-reader-navigation";
