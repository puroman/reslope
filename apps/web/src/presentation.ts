import type { AdminRoute } from "./admin-routes";
import type { EditorPage } from "@reslope/contracts/editor";
import type { ArtifactMetadata, BrowserAuthorization, BrowserAccount, BrowserIdentity, BrowserNotificationTarget, BrowserShare } from "@reslope/contracts/browser";
import type { AnonymousFeedPage, ExplorePage, FeedPage, FeedSite, DirectoryCardDetails, FeedPermissions } from "@reslope/contracts/directory";
import type { PublicInstance } from "@reslope/contracts/instance";
import type { Locale } from "./i18n";

const accountRoutes = ["account", "notifications", "sharing-preferences", "authorization", "claim", "tenants"] as const;
export type AccountRoute = typeof accountRoutes[number];
export function isAccountRoute(name: string | undefined): name is AccountRoute {
  return accountRoutes.some(route => route === name);
}

export type PageName = "admin-console" | "editor" | "notification-target" | "publish-from-page" | AccountRoute | "agent-setup" | "agent-reference" | "home" | "explore" | "authorize" | "activate" | "publish" | "collection" | "share" | "artifact" | "not-found";

export type Presentation = {
  pinnedSites?: Pick<FeedSite, "slug" | "title" | "kind" | "updatedAt" | "thumbnailVersion" | "status">[];
  viewer?: { identityDigest: string; name: string | null; guest: boolean };
  anonymous?: AnonymousFeedPage;
  items: (Pick<FeedSite, "title" | "description" | "kind" | "status"> & Partial<Pick<FeedSite, "updatedAt" | "tags" | "authorName" | "access" | "relationship" | "thumbnailVersion" | "dataUpdatedAt"> & DirectoryCardDetails> & {
    history?: { href: string; preview: string; unavailable?: import("@reslope/ui/feed/recent").RecentUnavailable };
    id: string; folderId?: string; pinned?: boolean; visibility?: FeedSite["visibility"];
    permissions?: Pick<FeedPermissions, "canManageSharing" | "canEditContent" | "canReadSource" | "canDelete" | "canManageLifecycle">;
  })[];
  query: (FeedPage | ExplorePage)["query"];
  total: number;
  publicCount?: number;
  folders?: { id: string; name: string }[];
  tagGroups?: FeedPage["tagGroups"];
  tagCounts?: FeedPage["tagCounts"];
  kindCounts?: FeedPage["kindCounts"];
  sharingCounts?: FeedPage["sharingCounts"];
  scopeCounts?: FeedPage["scopeCounts"];
  folderCounts?: FeedPage["counts"];
};

export type ShellPage = {
  locale: Locale;
  instance?: PublicInstance;
  errorStatus?: number;
  canonicalUrl?: string;
  robots?: "noindex" | "noindex, nofollow";
} & (
  | { page: "home" | "explore"; base: string; presentation?: Presentation }
  | { page: "admin-console"; view: AdminRoute["view"]; tenantId?: string; account: BrowserAccount }
  | { page: "publish-from-page"; account: BrowserAccount }
  | { page: AccountRoute; account: BrowserAccount; base: string }
  | { page: "notification-target"; target: (BrowserNotificationTarget & { notificationId: string; userId: string; oidcEnabled: boolean }) | null }
  | { page: "agent-setup"; account: BrowserAccount; base: string; dcrEnabled: boolean }
  | { page: "agent-reference"; account: BrowserAccount; html: string }
  | { page: "authorize"; authorization: Exclude<BrowserAuthorization, { kind: "redirect" }> }
  | { page: "activate"; identity: BrowserIdentity; code: string }
  | { page: "publish"; signedIn: boolean; signInEnabled: boolean }
  | { page: "collection"; token: string }
  | { page: "share"; share: BrowserShare; token: string; version?: string; readerBinding?: string; unlockError?: "wrong" | "empty" | "slow" }
  | { page: "editor"; editor: Exclude<EditorPage, { mode: "reader" }>; slug: string; account?: BrowserAccount }
  | { page: "artifact"; artifact: ArtifactMetadata; previewFile?: string; readerBinding: string }
  | { page: "reader-denied"; identity: BrowserIdentity }
  | { page: "reader-version-missing"; slug: string }
  | { page: "main-passcode"; slug: string; version?: string; error?: "wrong" | "empty" | "slow"; identity: BrowserIdentity }
  | { page: "not-found" | "forbidden" | "gone" | "unavailable" }
);

export const SHELL_MEDIA_TYPE = "application/vnd.reslope.shell+json";
export const READER_NAVIGATION_HEADER = "x-reslope-reader-navigation";
