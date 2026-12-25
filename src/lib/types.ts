import type { AdminAction as LabelledAdminAction, AdminLogEntry as LabelledLogEntry, AdminSiteListItem, AdminUserListItem } from "@reslope/contracts/admin";
import type { LifecycleState } from "@reslope/contracts/artifact-status";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import type { DirectoryCardDetails, DirectoryParticipant, DirectorySiteKind, FeedSite } from "@reslope/contracts/directory";
import type { PackageMeta } from "@reslope/contracts/package-contract";
import type { PatchEdit } from "@reslope/contracts/retrieval";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import type { Share, SiteOpen, Visibility } from "@reslope/contracts/shares";

export * from "@reslope/contracts/shares";
export type { AdminActorKind, AdminOverview, AdminSiteState } from "@reslope/contracts/admin";
/** What a server administrator did to a workspace. Its own record has the same names. */
type TenantAction = "tenant.create" | "tenant.update" | "tenant.member.change" | "authorization.grant" | "authorization.revoke" | "sharing.defaults" | "sharing.viewer-access";
/** The web app has no label for the added ones and shows their names. */
export type AdminAction = LabelledAdminAction | TenantAction | "site.versions_view" | "user.default_tenant.change";
export interface AdminLogEntry extends Omit<LabelledLogEntry, "action" | "targetKind"> { action: AdminAction; targetKind: LabelledLogEntry["targetKind"] | "tenant" }
export type NewAdminLogEntry = Omit<AdminLogEntry, "token"> & { tokenId?: string | null };

interface Created { id: string; createdAt: number }
interface Tracked extends Created { updatedAt: number }
type RequestInfo = Pick<SiteOpen, "ip" | "userAgent">;

export type SiteKind = DirectorySiteKind;
export interface Site extends Tracked {
  tenantId: string; slug: string; title: string; kind: SiteKind;
  visibility: Visibility;
  ownerId: string | null; anonOwnerId: string | null; editToken: string;
  currentVersionId: string; draft?: boolean;
  officialVersionId?: string | null; officialRevision?: number;
  officialSetAt?: number | null; officialSetBy?: string | null;
  lifecycleState?: LifecycleState; lifecycleRevision?: number;
  lifecycleReason?: string | null; lifecycleReplacementId?: string | null;
  takenDownAt: number | null; takenDownReason: string | null;
  deletedAt: number | null; purgedAt: number | null;
}

export type VersionSource = "upload" | "edit" | "fork" | "rollback" | "build";
export interface Version extends Created {
  siteId: string; source: VersionSource; entry: string;
  fileCount: number; byteSize: number;
  capabilities: CapabilityDeclaration;
  packageMeta?: PackageMeta;
}
export type VersionInfo = Version & { current: boolean; official?: boolean; number?: number };

export interface SiteParticipant extends Pick<DirectoryParticipant, "name" | "role" | "avatarUrl"> { id: string }
export interface SiteSummary extends Pick<Site, "slug" | "title" | "kind" | "createdAt" | "updatedAt">,
  Partial<Pick<FeedSite, "authorName" | "pinned" | "tags" | "thumbnailVersion" | "description" | "visibility" | "access">>,
  Pick<DirectoryCardDetails, "versionCount" | "officialVersionNumber" | "officialVersionId" | "takenDownAt"> {
  entry: string;
  participants?: SiteParticipant[];
  relationship?: "owned" | "shared";
  totalViews?: number;
  sharingStatus?: { shared: boolean; audience: SharingPolicy["audience"]; members: boolean; links: boolean };
}
export interface SiteViewStats { opens: number; uniqueViewers: number; lastViewedAt: number | null }

interface ShareSecrets {
  token?: string | null;
  tokenHash: string; passcodeHash: string | null;
}
export interface ShareRow extends Share, ShareSecrets {}
export interface InsertShareInput extends ShareSecrets,
  Pick<Share, "source" | "id" | "siteId" | "policy" | "label" | "createdBy" | "createdAnonId" | "expiresAt">,
  Partial<Pick<Share, "mode" | "versionId">> {}

export interface User extends Tracked {
  tenantId: string | null;
  authProvider: string; providerSubject: string;
  email: string | null; emailVerified: boolean;
  displayName: string | null; avatarUrl: string | null;
  lastLoginAt: number | null;
  disabledAt: number | null; disabledReason: string | null;
}

interface Credential extends Created {
  userId: string;
  expiresAt: number; absoluteExpiresAt: number;
  revokedAt: number | null;
}
export interface Session extends Credential, RequestInfo {
  oidcSid: string | null; lastSeenAt: number | null;
  scopes?: readonly string[];
  guest?: boolean;
}

export type OauthTokenEndpointAuthMethod = "none" | "client_secret_post" | "client_secret_basic";
export interface OauthClientRecord extends Created {
  name: string; secretHash: string | null;
  redirectUris: string[];
  tokenEndpointAuthMethod: OauthTokenEndpointAuthMethod;
  lastUsedAt: number | null;
}

interface ClientAccess { clientId: string; clientName: string; scope: string }
export interface OauthAuthorization extends Created, ClientAccess {
  userId: string; resource: string; redirectUri: string;
  state: string | null; codeChallenge: string;
  codeHash: string | null; grantId: string | null;
  expiresAt: number; approvedAt: number | null; consumedAt: number | null;
}
export interface OauthToken extends Credential, ClientAccess {
  kind: "access" | "refresh";
  grantId: string; grantCreatedAt: number;
  resource: string; lastUsedAt: number | null;
}
export interface OauthConnection extends ClientAccess {
  id: string; connectedAt: number; lastUsedAt: number | null;
}

export type EditorKind = "user" | "anon" | "legacy-token" | "admin";
export type EditMethod = "source" | "visual" | "api";
export type AuditAction = "create" | "fork" | "edit" | "rename" | "rollback" | "delete"
  | "share" | "collab" | "claim" | "transfer" | "disown"
  | "official.set" | "official.clear" | "lifecycle.retire" | "lifecycle.supersede" | "lifecycle.restore";

/** A shared legacy token can identify several editors as one actor. */
export interface Actor { kind: EditorKind; userId: string | null; anonId: string | null }
export interface AuditEntry extends Created, RequestInfo {
  siteId: string; versionId: string | null;
  action: AuditAction; method: EditMethod | null;
  editorKind: EditorKind; actorUserId: string | null; actorAnonId: string | null;
}

export type DocumentFormat = "pdf" | "pptx" | "ppt" | "docx" | "doc";
export interface DocumentMeta { format: DocumentFormat; originalName: string; originalRelpath: string }
export interface UploadFile { relpath: string; bytes: Uint8Array }
export interface NormalizedUpload {
  title: string; kind: SiteKind; entry: string;
  files: UploadFile[]; document?: DocumentMeta;
}

type UploadSource =
  | { mode: "paste"; html: string }
  | { mode: "file"; filename: string; bytes: Uint8Array }
  | { mode: "folder"; files: UploadFile[] }
  | { mode: "zip"; bytes: Uint8Array };
export type UploadInput = UploadSource & {
  title?: string; draft?: boolean; official?: boolean; capabilities?: CapabilityDeclaration;
};

type FileChange =
  | { path?: string; content: string; edits?: never }
  | { path: string; edits: PatchEdit[]; content?: never };
export type EditInput =
  | (FileChange & { capabilities?: CapabilityDeclaration })
  | { capabilities: CapabilityDeclaration; path?: never; content?: never; edits?: never };

export interface AdminUserRow extends User, Pick<AdminUserListItem, "siteCount" | "byteTotal"> {}
export interface AdminSiteRow extends Site, Pick<AdminSiteListItem, "ownerEmail" | "ownerName" | "versionCount" | "byteTotal"> {}
export interface SettingRow {
  scope: string; key: string; value: string;
  updatedAt: number; updatedBy: string | null;
}
