import type { AdminRoute } from "./admin-routes";
import type { ArtifactMetadata, BrowserAuthorization, BrowserAccount, BrowserIdentity, BrowserNotificationTarget, BrowserShare } from "@reslope/contracts/browser";
import type { AnonymousFeedPage, ExplorePage, FeedPage, FeedSite, DirectoryCardDetails, FeedPermissions } from "@reslope/contracts/directory";
import type { PublicInstance } from "@reslope/contracts/instance";
import type { Locale } from "./i18n";

const accountRoutes = ["account", "authorization", "tenants"] as const;
export type AccountRoute = typeof accountRoutes[number];
export function isAccountRoute(name: string | undefined): name is AccountRoute {
  return accountRoutes.some(route => route === name);
}

export type PageName = "admin-console" | "notification-target" | AccountRoute | "agent-setup" | "agent-reference" | "home" | "authorize" | "activate" | "collection" | "share" | "artifact" | "not-found";

export type Presentation = {
  viewer?: { identityDigest: string; name: string | null; guest: boolean };
  anonymous?: AnonymousFeedPage;
  items: (Pick<FeedSite, "title" | "kind" | "status"> & Partial<Pick<FeedSite, "updatedAt" | "authorName" | "access" | "relationship" | "thumbnailVersion">
    & Pick<DirectoryCardDetails, "versionCount" | "officialVersionId" | "takenDownAt">> & {
    history?: { href: string; preview: string; unavailable?: import("@reslope/ui/feed/recent").RecentUnavailable };
    id: string; folderId?: string; pinned?: boolean; visibility?: FeedSite["visibility"];
    permissions?: Pick<FeedPermissions, "canManageSharing" | "canDelete">;
  })[];
  query: (FeedPage | ExplorePage)["query"];
  total: number;
  folders?: { id: string; name: string }[];
  tagCounts?: FeedPage["tagCounts"];
};

/** Someone without an account, where publishing needs one. */
export const isVisitor = (listing?: Presentation) => !listing?.viewer && !listing?.anonymous;

export type ShellPage = {
  locale: Locale;
  instance?: PublicInstance;
  errorStatus?: number;
  canonicalUrl?: string;
  robots?: "noindex" | "noindex, nofollow";
} & (
  /** `missed` is the part of the library that could not be loaded while this one was on the screen. */
  | { page: "home"; presentation?: Presentation; missed?: { search: string; stepped: boolean } }
  | { page: "admin-console"; view: AdminRoute["view"]; tenantId?: string; account: BrowserAccount }
  | { page: AccountRoute; account: BrowserAccount }
  | { page: "notification-target"; target: (BrowserNotificationTarget & { notificationId: string; userId: string; oidcEnabled: boolean }) | null }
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
  | { page: "not-found" | "forbidden" | "gone" | "unavailable" }
);

export type HomePage = Extract<ShellPage, { page: "home" }>;

export const SHELL_MEDIA_TYPE = "application/vnd.reslope.shell+json";
export const READER_NAVIGATION_HEADER = "x-reslope-reader-navigation";
