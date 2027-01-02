import type { CommentScope } from "./discussions/contracts";

export const PREVIEW_INTERACTION_EVENT = "artifact:preview-interaction";
export const PREVIEW_SCROLL_EVENT = "artifact:preview-scroll";

export type BrowserNotificationTarget = {
  slug: string;
  title: string;
  scope: CommentScope;
  filePath: string;
  packagePaths: boolean;
  threadId: string;
  messageId: string;
};

export type BrowserAuthorization =
  | { kind: "invalid"; title: string; message: string }
  | { kind: "redirect"; location: string }
  | { kind: "login"; returnTo: string; guestSignInEnabled: boolean }
  | {
    kind: "consent";
    requestId: string;
    clientName: string;
    clientHost: string | null;
    accountLabel: string | null;
    /** Older servers do not send it. */
    accountEmail?: string | null;
    scopes: string[];
    returnHost: string;
    returnKind: "web" | "loopback" | "native";
  };

export interface BrowserIdentity {
  oidcEnabled: boolean;
  user: { displayName: string | null; email: string | null } | null;
}

/** Public profile and navigation privileges for the signed-in header. */
export interface BrowserAccount {
  oidcEnabled: boolean;
  /** The only account of a local server. There is nothing to sign out to and no other account. */
  localOwner?: boolean;
  isAdmin: boolean;
  user: { id: string; displayName: string | null; email: string | null; avatarUrl: string | null; guest?: boolean } | null;
}

export interface ReaderManagement {
  visibility: import("./shares").Visibility;
  viewerId: string | null;
  emailDomains: string[];
}

export interface ReaderDetails {
  visibility: import("./shares").Visibility;
  audience: import("./sharing-policy").SharingPolicy["audience"];
  tags: string[];
  tagGroups: { name: string; label: string }[];
  participants: import("./catalog/pages").DirectoryParticipant[];
  pinned: boolean;
}

export interface ReaderPermissions {
  canRename?: boolean;
  canDelete?: boolean;
  needsLogin?: boolean;
  canEditContent: boolean;
  canRollback: boolean;
  canReadSource?: boolean;
  canSaveTemplate?: boolean;
  canReadAudit?: boolean;
  canManageLifecycle?: boolean;
}

export interface ReaderVersion {
  id: string;
  number?: number;
  current: boolean;
  official?: boolean;
  fileCount: number;
  createdAt: number;
  source: "upload" | "edit" | "fork" | "rollback" | "build";
}

export interface ReaderDiscussion {
  siteId: string;
  filePath: string;
  packagePaths: boolean;
  shareId?: string;
  userId: string | null;
  oidcEnabled: boolean;
}

export interface ReaderVisit {
  entry: string;
  versionCount: number;
  createdAt: number;
  updatedAt: number;
  authorName?: string | null;
  pinnedVersionId?: string;
}

export interface ArtifactMetadata {
  slug: string;
  title: string;
  description: string | null;
  kind: "single" | "folder" | "document";
  visit?: ReaderVisit;
  details?: ReaderDetails;
  management?: ReaderManagement;
  permissions?: ReaderPermissions;
  status?: import("./artifact-status").ArtifactStatus;
  discussion?: ReaderDiscussion;
  dataLevel?: "admin" | "owner";
  liveSetup?: true;
  /** This account joined the app through an invitation. */
  appMember?: true;
  /** As in `PreviewAddress`. Missing from servers before 0.3.12. */
  uses?: string[];
  publicCard?: { description: string | null; imageKey: string | null };
  /** Where somebody without an account reads the artifact instead, when its owner opened the link on the share domain. */
  publicAddress?: string;
  version: { id: string };
}

/** Opens one version without cookies until `expiresAt`. Whoever has `url` can open it, so treat it as a secret. */
export interface PreviewAddress {
  /** Stable across slug changes. Older servers omit this. */
  artifactId?: string;
  url: string;
  versionId: string;
  /** Sent back to renew the address of a page that is already open. */
  binding: string;
  expiresAt: number;
  /** Names of the capabilities the version declares, which work only in the reader. Missing from servers before 0.3.9. */
  uses?: string[];
}

export type BrowserShare =
  | {
    kind: "read";
    slug: string;
    title: string;
    description: string | null;
    visit?: ReaderVisit;
    artifactKind: ArtifactMetadata["kind"];
    uses?: ArtifactMetadata["uses"];
    status?: ArtifactMetadata["status"];
    mode: "view" | "comment" | "edit";
    version: { id: string };
    publicCard: boolean;
    publicAddress?: string;
    cardImageKey?: string | null;
    discussion?: ReaderDiscussion;
  }
  | { kind: "invitation"; title: string; inviter: string | null; account: string; accountId: string; joined: boolean }
  | { kind: "forbidden"; account?: string }
  | { kind: "login" | "passcode" | "blocked" | "gone" };

export type CollectionReader = {
  state: "ready" | "login" | "empty" | "unavailable";
  folders?: { id: string; name: string; count: number }[];
  name?: string;
  owner?: string | null;
  items: {
    slug: string;
    folderId: string | null;
    title: string;
    tenantName: string | null;
    updatedAt: number;
    comments: boolean;
  }[];
};
