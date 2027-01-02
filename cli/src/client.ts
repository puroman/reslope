import { renderRetrievalHttpCall, type FindAnswer, type FindRequest, type Hit, type OutlineRow, type GrepAnswer, type GrepRequest, type PatchAnswer, type PatchRequest } from "./retrieval-contract.js";
import { DEFAULT_UPLOAD_LIMITS, type UploadLimits } from "./upload-contract.js";
import { matches } from "./connections/server.js";
import type { TemplateCopy, TemplateDetail, TemplateList, TemplateSave, TemplateScope, TemplateUse } from "./template-contract.js";
import type { ArtifactStatus, LifecycleChange } from "./artifact-status.js";
import { API_VERSION_HEADER, previousApiPath } from "./api-paths.js";
import { managementReasonHeaders } from "./management-reason.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type {
  DataCollection, DataDescription, DataExportOptions, DataGet, DataPage, DataProfiles, DataReadOptions, DataReadRequest,
  DataDocument, DataRestore, DataSnapshots, DataWriteRequest, DataWriteResult, PersonalChange, PersonalReview, RuntimeQuestion,
} from "./data-contract.js";
import { t } from "./i18n.js";
import type { CommentMention } from "./mention-types.js";
import { setTimeout as delay } from "node:timers/promises";
import { assertUnchanged, fileBlob, safeRelativePath } from "./archive.js";

export interface PackageJob {
  versionId: string; status: "queued" | "processing" | "failed" | "completed";
  stage: string; processedFiles: number; totalFiles: number | null; retryable: boolean;
  error?: string; result?: VersionResult;
  title?: string; targetSlug?: string | null; attempts?: number; expiresAt?: number;
}
export type SiteKind = "single" | "folder" | "document";
export type SharePolicy = "public" | "login" | "people" | "email" | "passcode";

export type Visibility = "private" | "unlisted" | "public";
export type AccessLevel = Visibility | "team";
export interface PreviewNextStep {
  message: string;
  arguments: { slug: string; expected_version: string; expected_preview_revision: number };
}
/** An address that opens one version without cookies or a token, until `expiresAt`. */
export interface PreviewAddress { artifactId?: string; url: string; versionId: string; binding: string; expiresAt: number; uses?: string[] }
export interface SitePreview { source: "default" | "card" | "auto" | "html" | "png" | "page"; revision: number; card?: Record<string, unknown>; previewNextStep?: PreviewNextStep }
export interface VisibilityResult { visibility: AccessLevel; url: string; access?: AccessLevel | "signed_in" | "passcode"; mainAudience?: string; audienceLabel?: string; viewerAccess?: { choice: ViewerAccess; effective: "edit" | "view"; source: string } }
export type ViewerAccess = "inherit" | "edit" | "view";
export type CapabilityDeclaration = Record<string, unknown>;
export interface CapabilityWarning {
  capability: string;
  option?: string;
  code: string;
  message?: string;
}
interface VersionCapabilities {
  capabilities?: CapabilityDeclaration;
  capabilityWarnings?: CapabilityWarning[];
}
export interface DataNextStep {
  code: string;
  message: string;
  tool: string;
  arguments: Record<string, unknown>;
}
export interface ConnectorStatus {
  name: string;
  state: string;
  lastRunAt: number | null;
  lastResult: string | null;
  nextRunAt: number | null;
  lastTrigger: string | null;
}
export interface LiveNextSteps {
  code: "live_setup" | "live_unavailable";
  message: string;
  setupUrl?: string;
  connectors?: { name: string; host: string; state: "needs_key" | "needs_approval" }[];
}
interface Artifact {
  slug: string;
  url: string;
  title: string;
  kind: SiteKind;
}

interface PublicationEffects extends Artifact, VersionCapabilities {
  officialVersionId?: string | null;
  officialRevision?: number;
  dataNextSteps?: DataNextStep[];
  liveNextSteps?: LiveNextSteps;
  access?: VisibilityResult["access"];
  description?: string | null;
  descriptionError?: string;
  visibilityError?: string;
  /** Not from the server: what a repeated publication could not confirm. */
  unconfirmed?: string[];
}

export interface CreatedSite extends PublicationEffects {
  visibility?: Visibility;
  versionId?: string;
  editToken?: string;
  notice?: string;
}

/** What a copy gets of the shared data. Only "ready" has numbers. */
export interface ForkData { state: "empty" | "disabled" | "ready"; documents?: number; collections?: number }

export interface VersionResult extends PublicationEffects {
  visibility?: AccessLevel;
  versionId: string;
}

export interface SiteInfo extends Artifact {
  description?: string | null;
  status?: ArtifactStatus;
  site: Record<string, unknown> & { visibility?: string; access?: string; expiresAt?: number | null; updatedAt?: number; createdAt?: number };
  version: VersionCapabilities & { id: string; createdAt?: number; source?: string; fileCount?: number;
    packageMeta?: { source: "folder" | "archive"; directories: string[]; ignored?: string[] } };
  files?: string[];
  sourceAccess?: boolean;
}

export interface SearchResult extends Partial<Pick<Hit, "versionId" | "matched" | "missing" | "matches" | "stale">> { relationship?: "owned" | "collaborating" | "team" | "anonymous" | "public"; slug: string; title: string; kind: SiteKind; visibility?: string; access?: string; takenDownAt?: number | null; updatedAt?: number; url: string; snippet: string; snippetVersionId?: string; tags?: string[]; status?: ArtifactStatus }
export interface SiteText { outline?: OutlineRow[]; slug: string; url: string; title: string; kind: SiteKind; versionId: string; file: string | null; chars: number; truncated?: boolean; text: string; status?: ArtifactStatus; at?: string; next?: string; total?: number; changed?: boolean; notice?: string }

/** `actor` is who made it, for signed-in readers who ask. */
export interface VersionRow extends VersionCapabilities { id: string; createdAt: number; source?: string; fileCount?: number; bytes?: number; actor?: { name: string | null } }

export interface SiteRow { slug: string; title: string; kind: SiteKind; visibility?: string; access?: string; updatedAt?: number; createdAt?: number; status?: ArtifactStatus }

export interface ListingPage {
  scope?: string; sites?: SiteRow[]; owned?: SiteRow[]; collaborating?: SiteRow[];
  total?: number; hasMore?: boolean; nextCursor?: string | null; next?: string | null;
}

/** An artifact in the library as the website lists it. The server's word for work of others is "shared", or "public" if only that opens it. */
export interface FeedRow extends SiteRow { relationship: "owned" | "shared" | "public"; authorName: string | null; pinned: boolean; description?: string; tags?: string[]; thumbnailVersion?: string }
export interface FeedAnswer { sites: FeedRow[]; total: number; query: { page: number; folder: string }; folders: FolderState }
/** What a visitor may see of a shared folder or library. Only "ready" has a name and items. */
export interface SharedCollection {
  state: "ready" | "empty" | "login" | "unavailable"; name?: string; owner?: string | null; folders?: { id: string; name: string; count: number }[];
  items: { slug: string; title: string; folderId: string | null; tenantName: string | null; updatedAt: number; comments: boolean }[];
}

export type CommentPolicy = "off" | "login" | "members";
/** `readerAccess`: everyone who can open the artifact may read its comments, unless only members may. */
export interface CommentSettings { mainPolicy: CommentPolicy; readerAccess: boolean }
export interface SiteViews {
  views: { viewedAt: number; shareId: string | null; userId: string | null; displayName: string | null; email: string | null }[];
  summary: { windowMs: number; opens: number; uniqueViewers: number; lastViewedAt: number | null };
}

export interface CommentMessage {
  id: string; isRoot: boolean; revision: number; createdAt: number; authorUserId: string; authorDisplayName?: string | null;
  content: { state: "visible"; body: string; format?: "plain" | "lightweight"; mentions?: CommentMention[] } | { state: "deleted" };
  attachments?: { id: string; name?: string; byteSize?: number }[]; reactions?: { emoji: string; count: number; reacted: boolean }[];
}
export interface CommentThread {
  thread: { id: string; revision: number; resolution: { status: "open" | "resolved" }; createdBy: string; createdAt: number; updatedAt: number; resultVersionId?: string | null;
    /** Empty if the reader cannot open that version. */
    resultVersionNumber?: number | null; resultAssociation?: { userId: string; at: number; actorKind: "user" | "agent" } | null;
    anchor: { filePath: string; page?: number }; context: { excerpt: string | null } };
  space: { id: string; siteId: string; versionId: string; entry: { kind: "main" } | { kind: "share"; shareId: string }; createdAt: number };
  originalVersion?: { number: number };
  messages: { items: CommentMessage[]; nextCursor: string | null };
  permissions: { canResolve: boolean; canReopen: boolean; canAssociateResult?: boolean; messages: Record<string, { canEdit: boolean; canDelete: boolean }> };
}
/** The main discussion, or the one of a separate link. */
export type CommentEntry = { kind: "main" } | { kind: "share"; shareId: string };
export interface CommentScope { siteId: string; versionId: string; entry: CommentEntry }
/** What a comment has besides its text. */
export interface CommentExtras { mentions?: CommentMention[]; attachmentIds?: string[] }
export interface Picture { file: string; name: string; type: string; bytes: Uint8Array }
export interface ThreadPage { items: CommentThread[]; nextCursor: string | null; total?: number; counts?: { open: number; resolved: number } }
/** At most 1000 messages, the oldest first. `initialized` is false as long as this account has no reading mark there: then nothing counts as unread. */
export interface UnreadComments { initialized: boolean; snapshotAt: number; hasMore: boolean; messages: { id: string; threadId: string; createdAt: number }[] }
/** `activity`, the last 100, is only for signed-in people who open the artifact without a separate link. */
export interface Likes { count: number; liked: boolean; activity?: { id: string; name: string | null; createdAt: number; own: boolean }[] }

export type LinkMode = "view" | "comment" | "edit";
/** `pending`: invited by address, not by account. It opens the link for whoever signs in with that verified address. */
export interface LinkPerson { userId: string | null; email: string | null; displayName: string | null; pending?: boolean }
/** An independent link as its managers see it. The address in `url` is a secret. */
export interface ShareLink {
  id: string; label: string | null; policy: SharePolicy; mode: LinkMode; versionId: string | null; expiresAt: number | null;
  status: "live" | "expired" | "revoked"; hasPasscode: boolean; createdAt: number; revision: number; grants: LinkPerson[]; url?: string | null;
}
export interface LinkChange {
  label?: string | null; policy?: SharePolicy; mode?: LinkMode; versionId?: string | null; expiresInDays?: number | null; passcode?: string;
  /** Everybody the link is for. Whoever is missing here is taken off. */
  grants?: ({ userId: string } | { email: string })[];
}

export interface ShareResult {
  share: ShareLink;
  token: string;
  url: string;
  passcode?: string;
}

export interface DeviceStart {
  device_code: string;
  user_code: string;
  verification_url: string;
  verification_url_manual: string;
  user_message: string;
  interval: number;
  expires_in: number;
}

export type DevicePoll =
  | { status: "pending" }
  | { status: "expired" }
  | DeviceApproval;
export interface DeviceApproval { status: "approved"; token: string; user: { email?: string; id?: string }; access?: "full" | "read"; scopes?: string[]; expiresAt?: number | null }

/** `tags` needs the feature `folder-tags`. */
/** `account` tells the accounts of a server apart for this artifact. It grants no access. */
export interface Shortcut { id: string; account: string; slug: string; versionId: string }
export interface Folder { id: string; name: string; createdAt: number; tags?: string[] }
/** My folders, and the folder of each artifact that is in one. */
export interface FolderState { folders: Folder[]; assign: Record<string, string> }
/** `audience` is the server's word, see audience.ts. */
export interface FollowedPolicy { audience: string; comments: boolean }
interface Followed { source: string; sourceName: string | null }
/** What a change does to the sharing of each artifact. `source` is what it follows afterwards. */
export interface SharingPreview {
  confirmation: string; items: ({ slug: string; title: string; tenantName?: string; before: FollowedPolicy; after: FollowedPolicy } & Followed)[];
  unchanged: number; excluded: number; applied?: boolean;
}
/** What a change does to each of several artifacts. `source` is what it follows now. */
export interface AccessPreview {
  confirmation: string; items: ({ slug: string; title: string; policy: FollowedPolicy; after: FollowedPolicy; changed: boolean } & Followed)[]; canSelectOrganization: boolean; applied?: boolean;
}
/** `policy` is what my new artifacts start with: my own choice, or if `inherited` the one of the workspace, `tenantPolicy`. */
export interface SharingDefaults { policy: FollowedPolicy; tenantPolicy: FollowedPolicy; inherited: boolean }
/** What new artifacts of a workspace start with. If `inherited`, it is the default of the server. */
export type WorkspacePolicy = Pick<SharingDefaults, "policy" | "inherited">;
/** Whether viewers may edit the artifacts of a workspace that have no setting of their own. */
export interface WorkspaceViewers { choice: ViewerAccess; effective: "edit" | "view"; /** What the server says for all workspaces. */ inherited: "edit" | "view" }
/** What a server says about itself to everybody. Nothing here is checked yet. */
export type ServerInstance = Partial<Record<"displayName" | "release" | "signInEnabled" | "signInProvider" | "signInDomains" | "guestSignInEnabled" | "features", unknown>>;
/** `status` is null without an answer, `says` without one in the server's own words. */
export interface Health { url: string; status: number | null; says: string | null }
/** `scope` is the sharing that the preview starts from. */
interface ScopePreview extends SharingPreview { scope: { enabled: boolean; revision: number } }
/** How a folder, or without a `folderId` the whole library, is shared, and how many of its artifacts follow what. */
export interface ScopeSettings {
  enabled: boolean; revision: number; policy: FollowedPolicy; url: string | null; name: string; folderId: string | null; canSelectOrganization: boolean;
  eligible: number; following: number; custom: number; folders: number; excluded: number;
}
/** The main link of one artifact, as whoever manages it sees it. `follow` is what it would follow, null without an owner. */
export interface MainLink extends Followed {
  policy: FollowedPolicy; sourceId: string | null; revision: number; passcode?: string | null; viewerAccess?: { choice?: ViewerAccess; effective: string }; organization?: { canSelect: boolean };
  follow: (Followed & Pick<MainLink, "policy" | "sourceId">) | null; links: number; members: number; canStop: boolean;
  /** With `workspace-admin-sharing`, and only at the addresses for administrators. */
  artifact?: Pick<AdminArtifact, "title" | "tenantId" | "ownerId" | "takenDownAt">;
}
export interface MainLinkChange {
  action: "custom" | "follow" | "stop" | "reset-passcode"; expectedRevision: number; policy?: FollowedPolicy;
  /** Only for a server with the feature `sharing-confirmation`. */
  expectedFollow?: Pick<MainLink, "policy" | "source" | "sourceId">;
}
/** What I may do with an artifact. `sources` are my roles and through whom I have them. */
export interface Effective { permissions: Partial<Record<"canEditContent" | "canManageSharing" | "canManageGrants" | "canManageAdmins" | "canReadAudit" | "canReadSource" | "canDelete", boolean>>; sources: { subject_type: string; role: string }[] }
export type RoleId = "viewer" | "commenter" | "editor" | "site-admin";
type RoleSubject = { type: "user" | "tenant" | "everyone"; id?: string };
/** `email` is only there if the person has confirmed it, and only for whoever may change roles. */
export interface RolePerson { id: string; name: string | null; email: string | null }
/** What somebody has besides a role of their own. */
export interface OtherAccess { inheritedRole: RoleId | "owner" | "tenant-admin" | null; opensMainLink: boolean }
export interface RoleRow { id: string; subject: RoleSubject; subjectName: string | null; roleId: RoleId; revision: number; person: RolePerson | null; access: OtherAccess | null }
/** The Share dialog. `owner` and `bindings` are only there for whoever may see the people of the artifact. */
export interface SharePanel {
  appMember?: boolean;
  appInvitations?: { id: string; email: string; joined: boolean; expiresAt?: number }[];
  siteId: string; viewerId: string | null; owner: RolePerson | null; audience: string; canManageSharing: boolean; canManageMembers: boolean; canManageAdmins: boolean;
  bindings: RoleRow[]; bindingCount: number; nextCursor: string | null;
}
/** For the shared data of one artifact. */
export interface DataLimits { maxBytes: number; maxDocs: number; keepGenerations: number }
/** A personal token as its owner sees it: never the secret. */
/** Servers without the feature `token-read` leave out `access`: every token there has full access. */
export interface TokenRow { id: string; name: string; createdAt: number; lastUsedAt: number | null; access?: "full" | "read"; scopes: string[]; expiresAt: number | null }
/** An app that works for me. `clientHost` is where its description comes from; without one it chose its own name. */
export interface AppRow { id: string; clientName: string; clientHost: string | null; scope: string; connectedAt: number; lastUsedAt: number | null }
/** An app that asks to be connected. `redirect` carries a refusal that the app should hear. */
export type AppRequest = { kind: "invalid"; title: string; message: string } | { kind: "redirect"; location: string } | { kind: "login" } | {
  kind: "consent"; requestId: string; clientName: string; clientHost: string | null; returnHost: string; returnKind: string; scopes: string[] };
/** `addedAt` is null when no key or connection is stored. The answer also has `hint`, the last characters of the key, and `addedBy`: never show them. */
export interface ConnectorConsent { declarationHash: string; confirmedHost?: string }
export interface ConnectorKey extends Partial<ConnectorStatus> { name: string; host: string; state: string; addedAt: number | null; declaration?: Record<string, unknown>; stoppedReason?: string | null }
/** Without `available`, the discussion cannot be opened any more, and the texts are missing. */
export type Notification = { id: string; createdAt: number; readAt: number | null } & ({ available: false; notice?: string } | {
  available: true; threadId: string; messageId: string; author: string | null; agent: boolean; mentioned: boolean; excerpt: string;
  siteTitle: string; versionNumber: number; shared: boolean; shareLabel: string | null;
  /** From servers with `notification-artifact`, while I can open the artifact at its main address. */
  artifact?: { slug: string; versionId: string } });
export interface NotificationTarget {
  slug: string; title: string; filePath: string; packagePaths: boolean; threadId: string; messageId: string;
  scope: { siteId: string; versionId: string; entry: { kind: "main" } | { kind: "share"; shareId: string } };
}
export interface Me { token?: { id?: string; access?: "full" | "read"; scopes?: string[]; expiresAt?: number | null }; operator?: boolean; isAdmin?: boolean; uploadLimits?: UploadLimits; dataLimits?: DataLimits; user: { id: string; email?: string; displayName?: string; guest?: boolean } | null; oidcEnabled: boolean }

/**
 * Why the server does not accept a token, or null when it does. Undefined when it does not say: servers before 0.2.0
 * leave out `operator`, and then an operator's token looks like one that belongs to nobody.
 */
export const refusedToken = ({ user, operator }: Pick<Me, "user" | "operator">) =>
  user || operator ? null : operator === false ? "token_unknown" : undefined;

/** The token is good, but the sign-in rules of the server do not let its account in, so a new sign-in would not help. */
export const NOT_ADMITTED = "token_not_admitted";
/** Whether the server refused a token for good. One whose account is not admitted works again when it is. */
export const tokenEnded = (error: unknown) => error instanceof ApiError && error.status === 401 && !!error.code?.startsWith("token_") && error.code !== NOT_ADMITTED;

export interface AdminAccount {
  id: string; email: string | null; emailVerified: boolean; displayName: string | null; isAdmin: boolean;
  tenantId: string | null; memberships: { id: string; name: string }[]; siteCount: number; byteTotal: number;
  lastLoginAt: number | null; disabledAt: number | null; disabledReason: string | null;
}
/** Whether the server refused for certain. After any other failure it may have done its work: a redirect that was not followed says nothing either. */
export const isRefusal = (status?: number) => status !== undefined && status >= 400 && status < 500 && status !== 408;
/** What an administrative change of an artifact answers. */
export interface AdminArtifactState { deletedAt: number | null; takenDownAt: number | null; takenDownReason: string | null; updatedAt: number | null }
export interface AdminArtifact extends AdminArtifactState {
  id: string; slug: string; title: string; kind: string; visibility: string; tenantId: string;
  ownerId: string | null; ownerEmail: string | null; ownerName: string | null; versionCount: number; byteTotal: number;
}
export interface AdminLogRow {
  id: string; createdAt: number; action: string; actorKind: "user" | "token" | "system"; actorUserId: string | null;
  targetKind: string; targetId: string; reason: string | null; ip: string | null;
}
export interface AdminOverview {
  overview: Record<"users" | "disabledUsers" | "sites" | "anonymousSites" | "takenDownSites" | "deletedSites" | "byteTotal", number>;
  runtime: Record<"lines" | "warnings" | "errors", string[]>; recent: AdminLogRow[];
}
/** The operator token gets every workspace, with numbers. A person gets their own, with their role. */
export interface Workspace {
  id: string; name: string; slug: string; disabledAt: number | null; role: "admin" | "member" | "platform-admin";
  defaultUserCount?: number; siteCount?: number;
}
export interface WorkspaceDetails {
  sites: { id: string; slug: string; title: string; owner_id: string | null; deleted_at: number | null; taken_down_at: number | null }[];
  audit: { actor_id: string | null; action: string; target_id: string; reason: string | null; created_at: number }[];
}
export interface WorkspaceMember {
  user_id: string; role: "admin" | "member"; display_name: string | null; email: string | null; disabled_at: number | null; is_default: boolean; site_count: number;
}
export interface AdminSetting {
  key: string; kind: "enum" | "int" | "list"; options?: string[]; value: string | number; source: "console" | "environment";
  env: string; envValue: string | number; updatedAt: number | null;
}
export interface TagGroup { name: string; label: string }
/** The secret itself is never in an answer. */
export interface PreviewKey { revision: string; updatedAt: number }

export class ApiError extends Error {
  override name = "ApiError";
  /** What stays true when somebody replaces the message. */
  note?: string;
  /** `explained` says that the message is the server's own. */
  constructor(readonly status: number, message: string, readonly body: unknown = null, readonly explained = false, /** In milliseconds. */ readonly retryAfter?: number) { super(message); }
  private get fields() { return this.body as Record<string, unknown> | null; }
  get code() { return typeof this.fields?.code === "string" ? this.fields.code : undefined; }
  get currentVersionId() { return typeof this.fields?.currentVersionId === "string" ? this.fields.currentVersionId : undefined; }
  get currentDataVersion() { return typeof this.fields?.current_version === "number" ? this.fields.current_version : undefined; }
}

/** The server gave up on an accepted package and published nothing. */
export class PackageError extends Error { override name = "PackageError"; }

/** What the server gives for a passcode. It goes only with requests about what is named in `for`: a slug, or the token of a link. */
export interface PasscodeProof { cookie: string; for: string[] }
/** The cookie that proves what was published without an account, if there is one yet. `keep` stores a first one and returns the one that counts. */
export interface AnonymousProof { cookie: string | null; keep?(cookie: string): Promise<string> }
/** What a separate link opens, or what is missing. */
export interface SharedArtifact { kind: "read" | "login" | "forbidden" | "passcode" | "gone" | "invitation" | "blocked"; accountId?: string; slug?: string; mode?: LinkMode }
/** The artifact that a path of the server names. */
const named = (pathname: string) => /\/(?:artifacts|sites|s)\/([^/]+)/.exec(pathname)?.[1];
/** Whether a path of the server is about one of these. */
const concerns = (names: string[], pathname: string) => pathname.split("/").some((part, i, parts) =>
  ["artifacts", "sites", "shares", "s", "v"].includes(parts[i - 1]) && names.some(name => encodeURIComponent(name) === part));

export interface ClientOptions {
  tenantId?: string;
  shareToken?: string;
  baseUrl: string;
  token?: string | null;
  fetch?: typeof fetch;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}
export type PublicationSource =
  | { upload_id: string }
  | { html: string }
  | { files: { path: string; content: string; encoding: "base64" | "utf8" }[] };

type Query = Record<string, string | number | boolean | undefined>;
type Options = {
  query?: Query; body?: object; receipt?: string; retry?: false; chunk?: boolean;
  mcp?: RequestInit;
  /** Holds a reason, which leaves this computer once. */
  headers?: Record<string, string>;
  /** Asks for the first proof or has it, so it does not wait for one. */
  first?: true;
  /** The body holds a passcode: it leaves once, for one address, whatever the answer is. Without Origin, which a server behind another address would refuse. */
  secret?: true;
  /** Is about no single workspace, or names it itself, so it goes out without the one of the call. The server reads that only where something is created. */
  anywhere?: true;
};
export type PackageInput = { source: "folder" | "archive"; name?: string; directories?: string[] };
type UploadStatus = {
  files: { relpath: string; bytes: number; sha256?: string }[]; expiresAt: number;
  partialFiles?: { path: string; sealed?: boolean; finalized?: boolean; chunks: { bytes: number; sha256?: string }[] }[];
};
/** What a server with `upload-list` says of an open upload. For single files `source` is null. */
export interface UploadSummary {
  versionId: string; source: "folder" | "archive" | null; name: string | null; title: string | null; targetSlug: string | null;
  receivedFiles: number; receivedBytes: number; createdAt: number; expiresAt: number;
}
/** An upload that nobody has submitted yet. */
export type OpenUpload = UploadStatus & Partial<UploadSummary> & { status: "uploading" };
/** The ticket is a credential for this one upload. */
export interface UploadTicket { headers: Record<string, string>; archiveName: string; maxBytes: number; expiresAt: string }
type PackageFailure = (job: PackageJob) => Error;
/** Stopped on this computer, so it is certain that the server did nothing. */
export class NotSent extends Error {}
/** One part of an address. Dots alone would lead to the address above it, such as from a link to its artifact. */
function enc(part: string) {
  if (/^\.{1,2}$/.test(part)) throw new NotSent(t("{part} is no identifier, so nothing was sent.", { part }));
  return encodeURIComponent(part);
}
const ROLES = "/api/v1/authorization/bindings";
/** All that an administrator can ask of somebody else's artifact. */
const ADMINISTERED = /^((GET|PUT) \/(sharing|main-sharing)|(GET|POST) \/(shares|bindings)|(PATCH|DELETE) \/(shares|bindings)\/(?!(\.|%2e){1,2}$)[^/?#]+)$/i;
const artifact = (resourceId: string) => ({ resourceType: "site", resourceId });
const template = (id: string) => "/api/v1/templates/" + enc(id);
const site = (slug: string) => "/api/v1/artifacts/" + enc(slug);
const session = (id: string) => "/api/v1/uploads/" + enc(id);
const filePath = (id: string, name: string) => session(id) + "/files/" + safeRelativePath(name, true).split("/").map(enc).join("/");
const version = (expected_version?: string) => ({ expected_version });
const shared = (token: string) => "/api/v1/shares/" + enc(token);
/** How long the server asks to wait, in milliseconds. */
function retryAfter({ headers }: Response) {
  const after = headers.get("retry-after");
  return after ? Math.max(0, Number(after) * 1000 || Date.parse(after) - Date.now() || 0) : undefined;
}
const bytesOf = (res: Response) => res.bytes();
function decoded(value?: string) { try { return value && decodeURIComponent(value); } catch { return undefined; } }

const downloaded = async (res: Response) => {
  const name = /filename\*=UTF-8''([^;\s]+)/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
  return { bytes: await bytesOf(res), versionId: res.headers.get("x-artifact-version"), name: decoded(name), type: res.headers.get("content-type") };
};

function form(mode: "file" | "zip", name: string, bytes: Uint8Array, official?: boolean, capabilities?: CapabilityDeclaration, title?: string, draft?: boolean) {
  const data = new FormData();
  data.set("mode", mode);
  data.set("file", new Blob([bytes as BlobPart]), name);
  if (title) data.set("title", title);
  for (const [key, value] of Object.entries({ draft, official, capabilities }))
    if (value !== undefined) data.set(key, JSON.stringify(value));
  return data;
}

export class ReslopeClient {
  readonly baseUrl: string;
  private readonly operation = new AsyncLocalStorage<string>();
  private identity?: Promise<Me>;
  private cookie?: string;
  /** Another proof than the one that was sent. It is not used and not stored. */
  private otherCookie?: string;
  /** The passcode this client sent last. */
  private passcode?: string;
  /** The server is 0.2, which only knows the addresses from before /api/v1/artifacts. False once it has shown that it is not. */
  private before03?: boolean;
  private context: Pick<ClientOptions, "tenantId" | "shareToken"> & { passcode?: string; proof?: PasscodeProof; anonymous?: AnonymousProof; findTenant?: () => Promise<string | undefined> };
  constructor(private readonly options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.context = options;
  }
  get authenticated() { return !!this.options.token; }
  /** Works without an account on purpose, and keeps the proof. */
  get anonymous() { return !!this.context.anonymous?.keep; }
  get proven() { return this.anonymous && !!this.cookie; }
  get otherProof() { return this.anonymous && !!this.otherCookie; }
  setContext(context: typeof this.context) {
    if (context.tenantId !== this.context.tenantId || context.shareToken !== this.context.shareToken) this.identity = undefined;
    this.context = context;
    if (context.anonymous) this.cookie ??= context.anonymous.cookie ?? undefined;
    return this;
  }
  absolute(link: string) {
    if (/^https?:\/\//.test(link)) return link;
    const { origin, pathname } = new URL(this.baseUrl);
    if (pathname !== "/" && (link === pathname || link.startsWith(pathname + "/"))) return origin + link;
    return this.baseUrl + (link.startsWith("/") ? link : "/" + link);
  }
  withOperation<T>(key: string, work: () => Promise<T>) { return this.operation.run(key, work); }
  redact(text: string) {
    const { shareToken, proof, passcode } = this.context;
    for (const secret of [this.options.token, shareToken, this.cookie?.split("=")[1], this.otherCookie?.split("=")[1], this.passcode, proof?.cookie.split("=")[1], passcode, passcode?.toUpperCase()])
      // Also as it looks inside JSON, where a quote or backslash is escaped.
      if (secret) text = text.replaceAll(secret, "[redacted]").replaceAll(JSON.stringify(secret).slice(1, -1), "[redacted]");
    return text;
  }
  private async failure(res: Response) {
    const status = res.status;
    const text = await res.text().catch(() => "");
    let body;
    try { body = JSON.parse(text, (_, v) => typeof v === "string" ? this.redact(v) : v); }
    catch { body = null; }
    let message = "HTTP " + status;
    if (status === 413 && !body) message = t("The request body was refused (413); check the gateway limit or use file uploads. The response did not confirm whether the application ran");
    if ([408, 502, 503, 504, 524].includes(status)) message = t("Upload service unavailable or timed out (HTTP {status}); rerun the same command to resume", { status });
    // The server says "not found" here too, and only this header tells the two apart.
    if (res.headers.get("x-artifact-runtime-db-disabled") === "1") body = { ...body, error: t("This artifact has no shared data. Both the version you asked for and the current one have to declare it") };
    const own = typeof body?.message === "string" && "hint" in body ? body.message : body?.error, explained = typeof own === "string";
    return new ApiError(status, explained ? own : message, body, explained && own !== "", retryAfter(res));
  }
  /** Set anew for each address, because a redirect can lead to another artifact than the call was for. */
  private setSecrets(headers: Headers, url: URL, first = url) {
    const { proof, shareToken } = this.context, [pathname, asked] = [url, first].map(at => at.pathname.slice(new URL(this.baseUrl).pathname.replace(/\/$/, "").length)), cookies = [this.cookie, proof && concerns(proof.for, pathname) ? proof.cookie : undefined].filter(Boolean);
    if (cookies.length) headers.set("cookie", cookies.join("; "));
    else headers.delete("cookie");
    if (shareToken && [undefined, named(asked)].includes(named(pathname))) headers.set("x-artifact-share", shareToken);
    else headers.delete("x-artifact-share");
  }

  /**
   * Gets the first proof and has it stored before anything is published with it. So nothing is lost with an answer, and two calls
   * at once end up with the same one. The server gives it with a new upload, which is given up again.
   */
  async prove() {
    const { anonymous } = this.context;
    if (!anonymous?.keep || this.cookie) return;
    const { versionId } = await this.request<{ versionId?: string }>("POST", "/api/v1/uploads", { body: {}, first: true }).catch(error => this.unwelcome(error));
    const given = this.otherCookie;
    if (!given) throw new Error(t("The server gave no proof for work without an account, so nothing was published"));
    this.cookie = given;
    this.otherCookie = undefined;
    try {
      // First, so that a failure below leaves no upload there. It also shows whether the server takes this proof at this address.
      if (versionId) await this.request("DELETE", session(versionId), { retry: false }).catch(error => { if (error instanceof ApiError && error.status === 401) this.unwelcome(error); });
      this.cookie = await anonymous.keep(given).catch(error => {
        throw new Error(t("Nothing was published, because the proof that it is yours could not be stored: {reason}", { reason: this.redact((error as Error).message) }), { cause: error });
      });
    } catch (error) {
      this.cookie = undefined;
      throw error;
    }
  }

  /** With a proof, the server gives the same status at an address that is not its public one. */
  private unwelcome(error: unknown): never {
    if (!(error instanceof ApiError) || error.status !== 401 && (error.status !== 403 || this.proven)) throw error;
    throw new ApiError(error.status, t(this.proven ? "This server lets nobody publish without an account, or {base} is not its public address. Nothing was published, and your sign-in was not used"
      : "This server lets nobody publish without an account. Nothing was published, and your sign-in was not used", { base: this.baseUrl }), { code: "account_required" }, true);
  }

  /** The ID of the workspace that the call names. `findTenant` gets it when the call has another word, before any change is sent. */
  async tenant() {
    const { tenantId, findTenant } = this.context;
    return findTenant ? findTenant() : tenantId;
  }

  // Keep body consumption inside the attempt. An interrupted response is uncertain
  // for every POST except a data write protected by a server receipt.
  /** An operation of Sites. A lost answer is not sent again, unless it only reads. */
  site<T>(method: string, path: string, fields: Record<string, unknown>) {
    const headers = { "x-reslope-interface": "cli" };
    return method === "GET" ? this.request<T>(method, path, { headers, query: fields as Record<string, string> }) : this.request<T>(method, path, { headers, body: fields, retry: false });
  }

  private async request<T>(method: string, path: string, opts: Options = {}, decode?: (res: Response) => Promise<T>): Promise<T> {
    if (this.anonymous && method === "POST" && !opts.first && /^\/api\/v1\/(artifacts|uploads|artifacts\/[^/]+\/fork)$/.test(path)) {
      await this.prove();
      return this.request<T>(method, path, { ...opts, first: true }, decode).catch(error => this.unwelcome(error));
    }
    // No server from before 0.3 knows the addresses that take a reason.
    const address = (previous = this.before03 && !opts.headers) => {
      const url = new URL(this.baseUrl + (previous ? previousApiPath(path) : path));
      for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
      return url;
    };
    let url = address();
    const { token, fetch: send = fetch, sleep = delay, retries = 3 } = this.options;
    const { shareToken } = this.context, tenantId = opts.anywhere ? undefined : await this.tenant();
    const { mcp, receipt, body } = opts;
    const headers = new Headers(opts.headers ?? mcp?.headers);
    if (!opts.secret) headers.set("origin", url.origin);
    if ([token, shareToken].some(value => value && /[\r\n\0]/.test(value))) throw new Error(t("Invalid credential"));
    if (token) headers.set("authorization", "Bearer " + token);
    if (tenantId) headers.set("x-artifact-tenant", tenantId);
    const key = receipt ?? this.operation.getStore();
    if (key && method === "POST") headers.set("idempotency-key", key);
    const init: RequestInit & { headers: Headers } = { ...mcp, method, headers, redirect: "manual" };
    if (body instanceof FormData || body instanceof Blob) init.body = body;
    else if (body) {
      init.body = JSON.stringify(body);
      headers.set("content-type", "application/json");
    }
    if (body instanceof Blob) {
      headers.set("content-length", String(body.size));
      headers.set("content-type", "application/octet-stream");
    }

    const safe = method === "GET" || method === "PUT" || !!receipt;
    const limit = opts.retry === false || opts.secret ? 0 : retries;
    for (let attempt = 0; ; attempt++) {
      let wait = Math.min(8000, 1000 * 2 ** attempt);
      try {
        await assertUnchanged(body);
        let destination = url, request = init;
        this.setSecrets(headers, url);
        let res = await send(destination.href, request);
        for (let redirects = 0; [301, 302, 303, 307, 308].includes(res.status); redirects++) {
          const location = res.headers.get("location");
          // The server records each request that has a reason, so that is sent once.
          if (!location || redirects === 20 || opts.secret || opts.headers) break;
          destination = new URL(location, destination);
          // Another path on the same host can be another server.
          if (!matches(this.baseUrl, destination.href)) break;
          await res.body?.cancel();
          if (res.status === 303 || (res.status < 303 && request.method === "POST")) {
            const clean = new Headers(headers);
            clean.delete("content-type");
            clean.delete("content-length");
            clean.delete("idempotency-key");
            request = { ...init, method: "GET", headers: clean, body: undefined };
          }
          this.setSecrets(request.headers, destination, url);
          res = await send(destination.href, request);
        }
        if (res.headers.has(API_VERSION_HEADER)) this.before03 ??= false;
        // No route answered, so nothing ran and the call can be sent again. After an answer of a newer server, only a proxy can say this.
        if (this.before03 === undefined && res.status === 404 && request === init && !opts.secret && !opts.headers && url.pathname !== address(true).pathname) {
          this.before03 = true;
          url = address();
          attempt--;
          await res.body?.cancel();
          continue;
        }
        await assertUnchanged(body);
        const owner = url.protocol === "https:" ? "__Host-reslope_anon=" : "reslope_anon=";
        for (const line of res.headers.getSetCookie()) if (line.startsWith(owner)) {
          const given = line.split(";")[0];
          if (!this.context.anonymous) this.cookie = given;
          else if (given !== this.cookie) this.otherCookie = given;
        }
        if (mcp && decode) return decode(res);
        if (res.ok) {
          if (decode) return await decode(res);
          const value = JSON.parse(await res.text() || "{}");
          // Another secret for work without an account. The answer of an operation holds the one of the publication.
          if (this.anonymous) for (const holder of [value, value?.result]) if (holder && typeof holder === "object") delete holder.editToken;
          return value;
        }
        const retry = res.status === 429 || (safe && res.status >= 500) || (receipt && res.status === 408) || (opts.chunk && res.status === 409);
        if (!retry || attempt >= limit) throw await this.failure(res);
        wait = Math.min(60000, Math.max(wait, retryAfter(res) ?? 0));
        await res.body?.cancel().catch(() => {});
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error instanceof Error && error.name === "NotReadableError") throw new Error(t("The file changed during upload"));
        if (!safe || attempt >= limit || mcp?.signal?.aborted) {
          if (error instanceof Error && this.redact(error.message) === error.message) throw error;
          throw new Error(this.redact(error instanceof Error ? error.message : String(error)));
        }
      }
      await sleep(wait);
    }
  }
  private get<T>(path: string, query?: Query) { return this.request<T>("GET", path, { query }); }
  private post<T>(path: string, body?: object, query?: Query) { return this.request<T>("POST", path, { body, query }); }
  private put<T>(path: string, body: object, query?: Query) { return this.request<T>("PUT", path, { body, query }); }

  me() { return this.request<Me>("GET", "/api/v1/auth/me", { anywhere: true }); }
  /** `refusedToken` for the token of this client: the server answers most reads as if the caller had sent none. Also whether this is the operator token or one with extra powers, and which, or one that can only read. */
  async standing(): Promise<{ refused?: string | null; able?: boolean; scopes?: string[]; reads?: boolean }> {
    if (!this.authenticated) return {};
    try {
      const { user, operator, token } = await (this.identity ?? this.request<Me>("GET", "/api/v1/auth/me", { retry: false, anywhere: true }));
      return { refused: refusedToken({ user, operator }), able: operator || !!token?.scopes?.length, scopes: token?.scopes, reads: token?.access === "read" };
    } catch (error) { return error instanceof ApiError && error.status === 401 ? { refused: error.code ?? "token_rejected" } : {}; }
  }
  /** A name and extra powers need the feature `token-scopes`, and the scope `read` alone needs `token-read`. */
  deviceStart(ask?: { name: string; scopes?: string[] }) { return this.post<DeviceStart>("/api/v1/device/start", ask); }
  /** Ends the token of this client on the server. False if it may still work there. */
  async endToken() {
    const signal = AbortSignal.timeout(15_000);
    try {
      // Without the feature, the address would mean a token with the ID "current".
      const { features } = await this.request<{ features?: unknown }>("GET", "/api/v1/instance", { retry: false, mcp: { signal } });
      if (!Array.isArray(features) || !features.includes("token-sign-out")) return false;
      const { ok } = await this.request<{ ok?: unknown }>("DELETE", "/api/v1/me/tokens/current", { retry: false, mcp: { signal } });
      return ok === true;
    } catch (error) { return tokenEnded(error); }
  }
  devicePoll(device_code: string) { return this.request<DevicePoll>("POST", "/api/v1/device/poll", { body: { device_code }, mcp: { signal: AbortSignal.timeout(30_000) } }); }
  /** Approves with a token that has the power sign-ins. Without `scopes` it approves nothing: the refusal names what was asked for. */
  approveDevice(user_code: string, scopes?: string[]) { return this.post<{ ok?: unknown }>("/api/v1/device/approve", { user_code, scopes }); }
  /** What an app asks for, from the query of its address. */
  appRequest(query: URLSearchParams) { return this.get<AppRequest>("/api/v1/oauth/authorize?" + query); }
  decideApp(request: string, decision: "allow" | "decline") {
    return this.post<{ location?: string }>("/oauth/decision", { request, decision });
  }
  tokens() { return this.get<{ tokens: TokenRow[] }>("/api/v1/me/tokens"); }
  /** `ok` only when the server says so. */
  private async confirmed(method: string, path: string, body?: object): Promise<{ ok?: true }> {
    const { ok } = await this.request<{ ok?: unknown }>(method, path, { body });
    return ok === true ? { ok } : {};
  }
  revokeToken(id: string) { return this.confirmed("DELETE", "/api/v1/me/tokens/" + enc(id)); }
  apps() { return this.get<{ connections: AppRow[] }>("/api/v1/me/connections"); }
  disconnectApp(id: string) { return this.confirmed("DELETE", "/api/v1/me/connections/" + enc(id)); }
  /** Newest first, 30 at once. Needs the feature `token-notifications`, as `markRead` does. */
  notifications(query: { unread?: 1; before?: number; id?: string } = {}) {
    return this.get<{ items: Notification[]; nextCursor: { time: number; id: string } | null }>("/api/v1/notifications", query);
  }
  /** Where one leads. Needs the feature `token-notification-target`. */
  notificationTarget(id: string) { return this.get<NotificationTarget>("/api/v1/notifications/" + enc(id)); }
  /** One, or all up to a time. The server also confirms an ID that it does not know. */
  markRead(which: { id: string } | { through: number }) { return this.confirmed("POST", "/api/v1/notifications", which); }
  skill() { return this.request("GET", "/for-agents.md", {}, res => res.text()); }
  /** Instructions for agents as a file. Everybody may read them, so ask with a client that has no token. */
  agentFile(name: string) {
    return this.request("GET", "/for-agents/" + name, {}, async res => ({ bytes: await bytesOf(res), type: res.headers.get("content-type")?.split(";")[0].trim() ?? "" }));
  }
  private preflight() {
    if (this.identity) return this.identity;
    const pending = this.identity = this.me();
    pending.catch(() => { if (this.identity === pending) this.identity = undefined; });
    return pending;
  }
  async recoveryIdentity() {
    const { shareToken } = this.context, tenantId = await this.tenant();
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    await this.prove();
    const owner = this.proven ? "anonymous:" + hash(this.cookie!) : (await this.preflight()).user?.id ?? "credential:" + hash(this.options.token ?? "");
    return hash(JSON.stringify([this.baseUrl, owner, tenantId, shareToken]));
  }
  async uploadLimits() {
    const limits = (await this.preflight()).uploadLimits ?? DEFAULT_UPLOAD_LIMITS;
    if ([limits.maxBytes, limits.maxFileBytes, limits.maxFiles].some(n => !Number.isSafeInteger(n) || n <= 0))
      throw new Error(t("Server returned invalid upload limits"));
    return limits;
  }

  createPaste(html: string, title?: string, official?: boolean, capabilities?: CapabilityDeclaration, draft?: boolean) {
    return this.post<CreatedSite>("/api/v1/artifacts", { mode: "paste", html, title, official, capabilities, draft });
  }
  createFile(name: string, bytes: Uint8Array, title?: string, official?: boolean, capabilities?: CapabilityDeclaration, draft?: boolean) {
    return this.post<CreatedSite>("/api/v1/artifacts", form("file", name, bytes, official, capabilities, title, draft));
  }
  createZip(bytes: Uint8Array, title?: string, official?: boolean, capabilities?: CapabilityDeclaration, draft?: boolean) {
    return this.post<CreatedSite>("/api/v1/artifacts", form("zip", "site.zip", bytes, official, capabilities, title, draft));
  }
  replaceWithFile(slug: string, name: string, bytes: Uint8Array, expected?: string, official?: boolean, capabilities?: CapabilityDeclaration) {
    return this.post<VersionResult>(site(slug) + "/versions", form("file", name, bytes, official, capabilities), version(expected));
  }
  replaceWithZip(slug: string, bytes: Uint8Array, expected?: string, official?: boolean, capabilities?: CapabilityDeclaration) {
    return this.post<VersionResult>(site(slug) + "/versions", form("zip", "site.zip", bytes, official, capabilities), version(expected));
  }
  edit(slug: string, body: { content: string; path?: string; capabilities?: CapabilityDeclaration; baseVersionId?: string }, expected?: string) {
    return this.post<VersionResult>(site(slug) + "/edit", body, version(expected));
  }
  patch(args: PatchRequest, capabilities?: CapabilityDeclaration) {
    const call = renderRetrievalHttpCall({ op: "edit", args });
    return this.post<PatchAnswer>(call.path, { ...call.body, capabilities });
  }
  setCapabilities(slug: string, capabilities: CapabilityDeclaration, expected_version: string) {
    return this.post<VersionResult>("/api/v1/publications", { slug, capabilities, expected_version });
  }
  operationStatus(key: string) {
    return this.get<{ status: "completed" | "running" | "retryable"; result?: VersionResult; expiresAt: number; upload?: { versionId: string; status: string; retryable: boolean } }>("/api/v1/operations/" + enc(key));
  }
  openUpload(input: { title?: string; slug?: string; package?: PackageInput } = {}) {
    return this.post<{ versionId: string }>("/api/v1/uploads", input);
  }
  uploadStatus(id: string) { return this.get<UploadStatus>(session(id)); }
  async uploadFile(id: string, name: string, source: string | Blob) {
    return this.put<{ relpath: string; bytes: number }>(filePath(id, name), typeof source === "string" ? await fileBlob(source) : source);
  }
  async uploadBytes(id: string, name: string, data: Uint8Array) {
    return this.uploadFile(id, name, new Blob([data as BlobPart]));
  }
  async uploadArchiveChunks(id: string, source: string | Blob, progress?: (bytes: number, total: number) => void) {
    const max = 4 * 1024 * 1024;
    const block = Math.min((await this.uploadLimits()).archiveChunkBytes || max, max);
    if (!Number.isSafeInteger(block) || block < 1) throw new Error(t("Server returned invalid upload limits"));
    const partial = (await this.uploadStatus(id)).partialFiles?.find(f => f.path === "original");
    const file = typeof source === "string" ? await fileBlob(source) : source;
    let offset = 0, index = 0;
    for (const { bytes, sha256 } of partial?.chunks ?? []) {
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > max || offset + bytes > file.size ||
          createHash("sha256").update(await file.slice(offset, offset + bytes).bytes()).digest("hex") !== sha256)
        throw new Error(t("The selected file differs from the staged upload; start a new operation"));
      offset += bytes;
      index++;
    }
    progress?.(offset, file.size);
    if (partial?.sealed) {
      if (offset !== file.size) throw new Error(t("The selected file differs from the sealed upload"));
      return;
    }
    do {
      const body = new Blob([await file.slice(offset, offset + block).arrayBuffer()]);
      offset += body.size;
      await this.request("PUT", session(id) + "/chunks", { body, chunk: true, query: { index: index++, final: Number(offset === file.size) } });
      progress?.(offset, file.size);
    } while (offset < file.size);
  }
  commitUpload(id: string, title?: string, expected?: string, official?: boolean, capabilities?: CapabilityDeclaration, draft?: boolean) {
    return this.post<VersionResult & { editToken?: string }>(session(id) + "/commit", { title: title || undefined, official, capabilities, draft }, version(expected));
  }
  packageStatus(id: string) { return this.get<PackageJob | OpenUpload>(session(id)); }
  openUploads() { return this.get<{ uploads: UploadSummary[] }>("/api/v1/uploads"); }
  uploadJobs() { return this.get<{ jobs: PackageJob[] }>("/api/v1/uploads/jobs"); }
  cancelUpload(id: string) { return this.request<{ cancelled?: boolean }>("DELETE", session(id)); }
  uploadTicket(id: string) { return this.post<Partial<UploadTicket>>(session(id) + "/handoff"); }
  /** Where the ticket is used: always on the server this client talks to. */
  ticketAddress(id: string) {
    const path = session(id) + "/handoff";
    return this.baseUrl + (this.before03 ? previousApiPath(path) : path);
  }
  /** What the server can do beyond 0.3.0, by name. */
  async features(): Promise<string[]> {
    try {
      const { features } = await this.get<{ features?: unknown }>("/api/v1/instance");
      return Array.isArray(features) ? features : [];
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }
  }
  /** Asked once and without waiting long, because somebody wants to know how the server is. */
  instance() { return this.request<ServerInstance>("GET", "/api/v1/instance", { retry: false, mcp: { signal: AbortSignal.timeout(15_000) } }); }
  /** The listener answers at its root, also when the server has a path. Without any credential, and without following anybody elsewhere. */
  async health(check: "healthz" | "readyz"): Promise<Health> {
    const url = new URL("/" + check, this.baseUrl).href;
    try {
      const res = await (this.options.fetch ?? fetch)(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(15_000) });
      const says = await res.json().then(body => typeof body?.status === "string" ? body.status : null, () => null);
      return { url, status: res.status, says };
    } catch { return { url, status: null, says: null }; }
  }
  /** Whether a member or an owner can be named by address and user ID together, so that nobody else is taken. */
  async takesExactAccount() { return (await this.features()).includes("exact-account"); }
  retryPackage(id: string) { return this.post<PackageJob>(session(id) + "/retry"); }
  /** Waits until the server is done with a package, whatever came of it. */
  async settledPackage(id: string, say?: (line: string) => void): Promise<PackageJob | OpenUpload> {
    let last: string | undefined;
    for (;;) {
      const job = await this.packageStatus(id);
      if (job.status === "uploading") return job;
      const line = job.totalFiles == null ? job.stage : job.stage + " " + job.processedFiles + "/" + job.totalFiles;
      if (line !== last) say?.(line);
      last = line;
      if (job.status === "failed" || job.status === "completed" && job.result) return job;
      await (this.options.sleep ?? delay)(2000);
    }
  }
  async waitForPackage(id: string, say?: (line: string) => void, failure?: PackageFailure): Promise<VersionResult> {
    const job = await this.settledPackage(id, say);
    if (job.status === "uploading") throw new Error(t("Package has not been submitted for processing"));
    if (job.status === "completed") return job.result!;
    if (failure) throw failure(job);
    const action = job.retryable ? t("Run the same publish/update command to retry without uploading again.") : t("Correct the package and upload again.");
    throw new (job.retryable ? Error : PackageError)(this.redact(t("{reason}. Upload ID: {id}. {action}", { reason: job.error || t("Package processing failed"), id, action })));
  }
  async commitPackage(id: string, title?: string, expected?: string, official?: boolean, say?: (line: string) => void, capabilities?: CapabilityDeclaration, draft?: boolean) {
    const job = await this.post<PackageJob>(session(id) + "/commit", { title, official, capabilities, draft }, { async: "1", ...version(expected) });
    say?.(t("Package accepted for processing. Upload ID: {id}; closing the CLI does not cancel it.", { id }));
    return job.status === "completed" && job.result ? job.result : this.waitForPackage(id, say);
  }
  async completePublication(input: PublicationSource & {
    slug?: string; expected_version?: string; title?: string; official?: boolean; draft?: boolean;
    description?: string; capabilities?: CapabilityDeclaration; visibility?: AccessLevel;
  }, say?: (line: string) => void, failure?: PackageFailure) {
    const answered = await this.post<Partial<VersionResult> & { status?: string; result?: VersionResult } | null>("/api/v1/publications", input);
    let result: Partial<VersionResult> | null | undefined = answered;
    if (answered?.status) {
      const { status, versionId: id } = answered, asked = "upload_id" in input ? input.upload_id : id;
      result = !id || id !== asked ? null : status === "completed" && answered.result ? answered.result : await this.waitForPackage(id, say, failure);
    }
    // Anything else, such as the empty answer of a proxy, says nothing about what was published.
    if (!result?.slug || !result.versionId) throw new Error(t("The server did not confirm the publication"));
    return result as VersionResult;
  }

  getSite(slug: string, version_id?: string) { return this.get<SiteInfo>(site(slug), { version_id }); }
  /** With a signal it is sent once. */
  private look<T>(path: string, signal?: AbortSignal, query?: Query) { return this.request<T>("GET", path, { query, ...signal && { retry: false, mcp: { signal } } }); }
  /** Newest first. The current one is null through a link to a fixed version. */
  listVersions(slug: string, { authors, signal }: { authors?: boolean; signal?: AbortSignal } = {}) {
    return this.look<{ versions: VersionRow[]; currentVersionId: string }>(site(slug) + "/versions", signal, { activity: authors ? 1 : undefined });
  }
  /** When the shared data that this caller may read last changed. */
  dataFreshness(slug: string, { versionId: version_id, signal }: { versionId?: string; signal?: AbortSignal } = {}) { return this.look<{ updatedAt: number | null }>(site(slug) + "/data/freshness", signal, { version_id }); }
  pause(ms: number) { return (this.options.sleep ?? delay)(ms); }
  /** Ends when the server announces one of these events, and also when it closes the connection or refuses it. */
  announced(slug: string, shown: string, events: string[], signal: AbortSignal): Promise<void> {
    return this.request("GET", site(slug) + "/events", { query: { version: shown }, retry: false, mcp: { signal, headers: { accept: "text/event-stream" } } }, async res => {
      const decoder = new TextDecoder();
      let line = "";
      if (res.ok) for await (const part of res.body ?? []) {
        const lines = (line + decoder.decode(part, { stream: true })).split(/\r?\n/);
        if (lines.some(row => events.includes(/^event: ?(.*)$/.exec(row)?.[1] ?? ""))) return;
        line = lines.at(-1)!.slice(-100);
      }
      else await res.body?.cancel();
    });
  }
  /** With `once` it is not repeated. */
  shared(token: string, version?: string, once?: boolean) { return this.look<SharedArtifact>(shared(token), once ? AbortSignal.timeout(15_000) : undefined, { version }); }
  /** What the page of the reader gets. If it cannot open the artifact, the code of the error says what is missing. */
  reader(slug: string, version_id?: string) { return this.look<{ permissions?: { canEditContent?: boolean } }>(site(slug), AbortSignal.timeout(15_000), { view: "metadata", controls: "reader", version_id }); }
  /** Sends the passcode of this call, once. Undefined if the server asks for none here. */
  unlock(place: { slug: string } | { token: string }) {
    const main = "slug" in place, name = main ? place.slug : place.token;
    return this.request("POST", main ? site(name) + "/main-sharing/unlock" : shared(name) + "/unlock", { body: { passcode: this.context.passcode }, secret: true, mcp: {} }, async (res): Promise<PasscodeProof | undefined> => {
      const cookie = res.ok ? res.headers.getSetCookie().map(line => line.split(";")[0]).find(row => /^(__Host-)?ah_(main|pass)_[^=]+=./.test(row)) : undefined;
      if (!cookie && res.status !== (main ? 404 : 400)) throw res.ok ? new Error(t("The server did not confirm the passcode.")) : await this.failure(res);
      await res.body?.cancel();
      return cookie === undefined ? undefined : { cookie, for: [name] };
    });
  }
  getOfficial(slug: string) { return this.get<{ officialVersionId: string | null; officialRevision?: number }>(site(slug) + "/official"); }
  setOfficial(slug: string, id: string | null, expectedRevision?: number) {
    return this.request<{ officialVersionId: string | null; previousOfficialVersionId: string | null }>(id ? "PUT" : "DELETE",
      site(slug) + "/official", { body: { versionId: id ?? undefined, expectedRevision } });
  }
  setLifecycle(slug: string, change: LifecycleChange) { return this.put<{ slug: string; status: ArtifactStatus }>(site(slug) + "/lifecycle", change); }
  publicSites(limit?: number, cursor?: string) { return this.get<ListingPage>("/api/v1/artifacts", { limit, cursor }); }
  mySites(limit?: number, cursor?: string) { return this.get<ListingPage>("/api/v1/me/artifacts", { limit, cursor }); }
  /** What belongs to the proof of this client. A server with sign-in answers 404. */
  anonymousFeed() { return this.get<{ owned: SiteRow[] }>("/api/v1/anonymous-feed"); }
  /** What this account could add with the proof. */
  adoptable() { return this.get<{ sites: { id: string; slug: string; title: string }[] }>("/api/v1/me/adopt"); }
  /** Sent once. The answer names those that were moved. */
  adopt(choice: { tenantId: string; accountId: string; siteIds: string[] }) { return this.request<{ slugs?: string[] }>("POST", "/api/v1/me/adopt", { body: choice, retry: false }); }
  feed(params: URLSearchParams) { return this.get<FeedAnswer>("/api/v1/feed?" + params); }
  collection(token: string) { return this.get<SharedCollection>("/api/v1/collections/" + enc(token)); }
  /** A 404 also stands for another account, a removed artifact or lost access. */
  prepareShortcut(slug: string) { return this.get<Shortcut>("/api/v1/artifacts/" + enc(slug) + "/launch"); }
  resolveShortcut(id: string, account: string) { return this.get<Shortcut & { title?: string; kind?: string }>("/api/v1/launch/" + enc(id) + "/" + enc(account)); }
  listFolders() { return this.get<FolderState>("/api/v1/me/folders"); }
  createFolder(name: string) { return this.post<{ folder: Folder }>("/api/v1/me/folders", { name }); }
  renameFolder(id: string, name: string) { return this.request<{ ok: boolean }>("PATCH", "/api/v1/me/folders/" + enc(id), { body: { name } }); }
  setFolderTags(id: string, tags: string[]) { return this.request<{ ok: boolean; folder: Folder }>("PATCH", "/api/v1/me/folders/" + enc(id), { body: { tags } }); }
  deleteFolder(id: string) { return this.request<{ deleted: boolean }>("DELETE", "/api/v1/me/folders/" + enc(id)); }
  importFolders(file: object) { return this.post<FolderState & { report: { foldersCreated: number; sitesFiled: number } }>("/api/v1/me/folders/import", file); }
  /** Files all of them or none. Without the `confirmation` of a preview it only answers with that preview. */
  moveArtifacts(slugs: string[], folderId: string | null, confirmation?: string) {
    return this.post<SharingPreview>("/api/v1/me/sharing/move", { slugs, folderId, confirmation });
  }
  sharingScope(folderId: string | null) { return this.get<ScopeSettings>("/api/v1/me/sharing/scopes", { folderId: folderId ?? undefined }); }
  /** Without the `confirmation` of a preview it only answers with that preview. */
  changeSharingScope(folderId: string | null, change: { enabled: boolean; policy?: FollowedPolicy; deleteFolder?: true; confirmation?: string }) {
    return this.post<ScopePreview>("/api/v1/me/sharing/scopes", { folderId, ...change });
  }
  /** What is shared, and what each of these artifacts of mine follows. At most 100. */
  sharingSummary(slugs: string[] = []) {
    return this.request<{ states: Record<string, Followed & { policy: FollowedPolicy }>; sharedFolders: string[]; allShared: boolean }>("GET", "/api/v1/me/sharing/summary" + (slugs.length ? "?" + new URLSearchParams(slugs.map(slug => ["slug", slug])) : ""), { anywhere: true });
  }
  /** Changes all of them or none, at most 12. Without the `confirmation` of a preview it only answers with that preview. */
  changeAccess(slugs: string[], changes: { audience?: string; comments?: boolean; listInDiscover?: boolean }, confirmation?: string) {
    return this.post<AccessPreview>("/api/v1/me/sharing/batch", { slugs, changes, confirmation });
  }
  /** The workspaces I am in, without disabled ones, and my default one, also if it is disabled. */
  sharingWorkspaces() { return this.request<{ defaultTenant: { id: string } | null; tenants: { id: string; name: string }[] }>("GET", "/api/v1/me/sharing/preferences", { anywhere: true }); }
  sharingDefaults(tenantId: string) { return this.request<SharingDefaults>("GET", "/api/v1/me/sharing/preferences", { query: { tenantId }, anywhere: true }); }
  /** Without a policy, the default of the workspace counts again. Sent once: a repeat could undo what somebody changed since. */
  setSharingDefaults(tenantId: string, policy: FollowedPolicy | null) {
    return this.request<SharingDefaults>("PUT", "/api/v1/me/sharing/preferences", { body: { tenantId, policy }, retry: false, anywhere: true });
  }
  pins() { return this.get<{ slugs: string[] }>("/api/v1/me/pins"); }
  /** Sent once: a refused repeat would hide that the first request, whose answer was lost, had pinned it. */
  pin(slug: string) { return this.request<{ pinned: boolean }>("PUT", "/api/v1/me/pins/" + enc(slug), { body: {}, retry: false }); }
  unpin(slug: string) { return this.request<{ slug: string }>("DELETE", "/api/v1/me/pins/" + enc(slug)); }
  moveToFolder(slug: string, folderId: string | null) {
    return this.put<{ ok: true; slug: string; folderId: string | null }>("/api/v1/me/folders/assignments", { slug, folderId });
  }
  async rename(slug: string, title: string) {
    const saved = await this.request<{ slug: string; title: string }>("PATCH", site(slug), { body: { title } });
    if (typeof saved?.title !== "string") throw new Error(t("The server did not confirm the new title, so it may have been saved. You can repeat the command."));
    return saved;
  }
  /** Its title, and what I may do with it. */
  deletable(slug: string) { return this.get<{ title: string; permissions?: { canDelete?: boolean } }>(site(slug), { view: "metadata", controls: "reader" }); }
  delete(slug: string) { return this.request<{ deleted: true; slug: string }>("DELETE", site(slug)); }
  rollback(slug: string, versionId: string) { return this.post<VersionResult>(site(slug) + "/rollback", { versionId }); }
  /** Whether the shared data can be copied. `allowCopy` is only for the owner. */
  templates(query: { q?: string; scope?: TemplateScope; kind?: SiteKind; capability?: string; limit?: number; offset?: number }) {
    return this.get<TemplateList>("/api/v1/templates", query);
  }
  template(id: string) { return this.get<TemplateDetail>(template(id)); }
  templateSource(slug: string) {
    return this.get<TemplateDetail & Pick<TemplateList, "workspaceId" | "workspaceName" | "canPublishWorkspace">>("/api/v1/templates/source/" + enc(slug));
  }
  useTemplate(id: string, body: TemplateUse) { return this.post<TemplateCopy>(template(id) + "/use", body); }
  saveTemplate(body: TemplateSave) { return this.post<TemplateDetail>("/api/v1/templates", body); }
  updateTemplate(id: string, body: Partial<Pick<TemplateSave, "title" | "description" | "aliases" | "instructions">>) {
    return this.request<TemplateDetail>("PATCH", template(id), { body });
  }
  deleteTemplate(id: string, scope?: TemplateSave["scope"]) {
    return this.request<{ ok: true; grantRetained?: boolean }>("DELETE", template(id), { query: scope ? { scope } : undefined });
  }
  forkData(slug: string, source_version_id?: string) { return this.get<{ data: ForkData; allowCopy?: boolean }>(site(slug) + "/fork", { source_version_id }); }
  fork(slug: string, choice: { data?: "copy"; source_version_id?: string } = {}) { return this.post<CreatedSite>(site(slug) + "/fork", choice); }
  setDataCopy(slug: string, allowCopy: boolean) { return this.request<{ allowCopy: boolean }>("PATCH", site(slug) + "/fork", { body: { allowCopy } }); }
  /** Not repeated without an answer: the second one would only say that the artifact belongs to somebody else. */
  transfer(slug: string, email: string) { return this.post<{ ok: true; ownerId: string }>(site(slug) + "/ownership", { email }); }
  export(slug: string, version_id?: string, withData?: true) {
    return this.request("GET", site(slug) + "/export", { query: { version_id, include_data: withData && 1 } }, async res =>
      ({ zip: await bytesOf(res), versionId: res.headers.get("x-artifact-version") }));
  }
  /** A version as it was uploaded, or a ZIP of its files. `name` is the server's suggestion. */
  download(slug: string, version?: string) { return this.request("GET", site(slug) + "/download", { query: { version } }, downloaded); }
  /** The picture in the library. With `share`, the one that chats show for that share link, or with null for the main link. */
  picture(slug: string, share?: string | null) {
    const path = share === undefined ? "/api/thumbnails/" + enc(slug) : (share === null ? "/s/" + enc(slug) : "/v/" + enc(share)) + "/og-image.png";
    return this.request("GET", path, {}, async res => ({ bytes: await bytesOf(res), type: res.headers.get("content-type")?.split(";")[0].trim() ?? "" }));
  }
  exportManifest(slug: string, version_id?: string) {
    return this.get<VersionCapabilities & { slug: string; versionId: string; files: string[] }>(site(slug) + "/export", { version_id, manifest: 1 });
  }
  connectorStatus(slug: string) { return this.get<{ connectors: ConnectorStatus[] }>(site(slug) + "/connectors", { view: "status" }); }
  connectors(slug: string) { return this.get<{ declarationHash: string; connectors: ConnectorKey[] }>(site(slug) + "/connectors"); }
  /** What an owner has seen and agrees to. A changed declaration is refused. */
  private agreed(method: string, slug: string, name: string, action: string, body: ConnectorConsent & { key?: string }) {
    return this.request<{ ok?: true }>(method, site(slug) + "/connectors/" + enc(name) + action, { body, secret: true }, async res => res.status === 204 ? { ok: true } : {});
  }
  setConnectorKey(slug: string, name: string, body: ConnectorConsent & { key: string }) { return this.agreed("PUT", slug, name, "/secret", body); }
  approveConnector(slug: string, name: string, body: ConnectorConsent) { return this.agreed("POST", slug, name, "/approve", body); }
  /** The address where the owner consents at the provider. */
  connectProvider(slug: string, name: string, provider: "google" | "linear", declarationHash: string) {
    return this.request<{ authorizationUrl?: string }>("POST", site(slug) + "/connectors/" + enc(name) + "/" + provider, { body: { declarationHash }, retry: false });
  }
  /** Only the answer 204 confirms it. */
  removeConnectorKey(slug: string, name: string) {
    return this.request<{ ok?: true }>("DELETE", site(slug) + "/connectors/" + enc(name) + "/secret", {}, async res => res.status === 204 ? { ok: true } : {});
  }
  runConnector(slug: string, name: string) {
    return this.request<{ code: "ok"; fetchedAt: string }>("POST", site(slug) + "/connectors/" + enc(name) + "/run", { retry: false });
  }

  listActions(slug: string, version_id?: string) {
    return this.get<{ versionId: string; actions: Record<string, unknown> }>(site(slug) + "/actions", { version_id });
  }
  runAction(slug: string, name: string, input: Record<string, unknown>, options: {
    versionId?: string; operationKey?: string; limit?: number; cursor?: string;
  } = {}) {
    const { versionId: version_id, operationKey: receipt, limit, cursor } = options;
    if (receipt !== undefined && !/^[!-~]{1,256}$/.test(receipt)) throw new Error(t("The data operation key must contain 1–256 printable ASCII characters without spaces."));
    return this.request<DataGet | DataPage | DataWriteResult>("POST", site(slug) + "/actions/run", {
      body: { name, input, limit, cursor }, receipt, query: { version_id },
    });
  }
  dataDescribe(slug: string, { versionId: version_id, asLevel: as_level }: DataReadOptions = {}) {
    return this.get<DataDescription>(site(slug) + "/data", { version_id, as_level });
  }
  dataSnapshots(slug: string, { versionId: version_id, asLevel: as_level }: DataReadOptions = {}) {
    return this.get<DataSnapshots>(site(slug) + "/data/snapshots", { version_id, as_level });
  }
  dataRestore(slug: string, generation: number, if_generation: number, { versionId: version_id, asLevel: as_level }: DataReadOptions = {}) {
    return this.post<DataRestore>(site(slug) + "/data/restore", { generation, if_generation }, { version_id, as_level });
  }
  dataRead<T extends DataReadRequest>(slug: string, body: T, version_id?: string) {
    return this.post<T extends { action: "get" } ? DataGet : T extends { action: "profiles" } ? DataProfiles : DataPage>(site(slug) + "/data/read", body, { version_id });
  }
  dataRuntime(slug: string, body: RuntimeQuestion, version_id?: string) { return this.post<unknown>(site(slug) + "/data/runtime", body, { version_id }); }
  /** A change is sent once. Its review code is used up, so a repeated one could only say that something changed. */
  dataPersonal<T extends { action: "review" } | { action: "export" } | PersonalChange>(slug: string, body: T, version_id?: string) {
    return this.request<T extends { action: "review" } ? PersonalReview : T extends { action: "export" } ? { documents: DataDocument[] } : { ok?: true }>("POST", site(slug) + "/data/personal", { body, query: { version_id }, retry: false });
  }
  dataWrite(slug: string, body: DataWriteRequest, options: { versionId?: string; operationKey?: string } = {}) {
    const receipt = options.operationKey ?? randomUUID();
    if (!/^[!-~]{1,256}$/.test(receipt)) throw new Error(t("The data operation key must contain 1–256 printable ASCII characters without spaces."));
    return this.request("POST", site(slug) + "/data/write", { body, receipt, query: { version_id: options.versionId } }, async res => {
      const data = await res.json() as DataWriteResult, reserving = body.action === "acquire";
      const writes = body.action === "batch" ? body.writes : reserving && data?.acquired === false ? [] : [body];
      if (reserving === (typeof data?.acquired !== "boolean") || !(Number.isSafeInteger(data?.generation) && data.generation > 0 && Array.isArray(data.writes) &&
        data.writes.length === writes.length && writes.every((w, i) => w.path === data.writes[i]?.path)))
        throw new Error(t("The server did not return a valid artifact data write result."));
      return data;
    });
  }
  dataExport(slug: string, options: Extract<DataExportOptions, { format: "json" }>): Promise<DataCollection>;
  dataExport(slug: string, options: Extract<DataExportOptions, { format: "sqlite" }>): Promise<Uint8Array>;
  dataExport(slug: string, options: DataExportOptions): Promise<DataCollection | Uint8Array> {
    const { format, versionId: version_id, asLevel: as_level } = options;
    const collection = format === "json" ? options.collection : undefined;
    return this.request("GET", site(slug) + "/data/export", { query: { format, collection, version_id, as_level } }, async res => {
      const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (type !== (format === "json" ? "application/json" : "application/vnd.sqlite3")) {
        await res.body?.cancel();
        throw new Error(t("Expected a {format} artifact data export from the server.", { format }));
      }
      if (format === "sqlite") {
        const bytes = await bytesOf(res);
        if (bytes.length < 100 || !Buffer.from(bytes.buffer, 0, 16).equals(Buffer.from("SQLite format 3\0")))
          throw new Error(t("The server did not return a SQLite database."));
        return bytes;
      }
      const data = await res.json() as DataCollection;
      if (data?.collection !== collection || !Number.isSafeInteger(data.generation) || !Array.isArray(data.documents))
        throw new Error(t("The server did not return a valid artifact data collection."));
      return data;
    });
  }

  /** Its answer can hold the passcode, so nothing of an answer that cannot be read may get into an error. */
  private async mainSharing(method: "GET" | "PUT", slug: string, body?: MainLinkChange) {
    const link = await this.request<MainLink>(method, site(slug) + "/main-sharing", { body, ...body && { retry: false } }, async res => {
      const answer = await res.json().catch(() => null) as MainLink | null;
      if (!answer?.policy?.audience || answer.policy.audience === "passcode" && !answer.passcode) throw new Error(t("The server sent an empty or incomplete answer."));
      return answer;
    });
    this.passcode = link.passcode ?? undefined;
    return link;
  }
  mainLink(slug: string) { return this.mainSharing("GET", slug); }
  /** Sent once: a repeat could undo what somebody changed since. */
  changeMainLink(slug: string, change: MainLinkChange): Promise<Pick<MainLink, "policy" | "source" | "sourceName" | "passcode">> { return this.mainSharing("PUT", slug, change); }
  permissions(slug: string) { return this.get<Pick<Effective, "permissions">>(site(slug) + "/permissions"); }
  effective(siteId: string) { return this.get<Effective>("/api/v1/authorization/effective", artifact(siteId)); }
  commentPermissions(slug: string, versionId: string, shareId?: string) { return this.get<Record<"canRead" | "canCreate" | "canResolveAny" | "canModerate" | "canAggregate", boolean>>(site(slug) + "/comments/permissions", { versionId, shareId }); }
  sharePanel(slug: string, cursor?: string) { return this.get<SharePanel>(site(slug) + "/sharing", { panel: 1, cursor }); }
  /** At most 10 members of its workspace whose name or confirmed address begins like this. Nobody for the operator token. */
  shareMembers(slug: string, q: string) { return this.get<{ members: { person: RolePerson; access: OtherAccess }[] }>(site(slug) + "/sharing", { panel: 1, q }); }
  /** The same roles as in the panel, with their dates. */
  roleDates(siteId: string, cursor?: string) { return this.get<{ bindings: { id: string; createdAt: number; updatedAt: number }[]; nextCursor: string | null }>(ROLES, { ...artifact(siteId), cursor }); }
  /** The roles that I can give, and what each allows. */
  roles(siteId: string, subjectType: RoleSubject["type"]) { return this.get<{ roles: { id: RoleId; permissions: string[] }[] }>("/api/v1/authorization/roles", { ...artifact(siteId), subjectType }); }
  /** Active members of its workspace, without guests, whose name or address contains this. The address need not be confirmed. */
  candidates(siteId: string, q: string, cursor?: string) { return this.get<{ subjects: { id: string; display_name: string | null; email: string | null }[]; nextCursor: string | null }>("/api/v1/authorization/subjects", { ...artifact(siteId), q, cursor }); }
  workspaceOf(siteId: string) { return this.get<{ subjects: { id: string; name: string }[] }>("/api/v1/authorization/subjects", { ...artifact(siteId), type: "tenant" }); }
  /** Each change of a role is sent once: a repeat could undo what somebody changed since. */
  giveRole(siteId: string, subject: RoleSubject, roleId: RoleId) { return this.request<Pick<RoleRow, "id" | "roleId">>("POST", ROLES, { body: { resource: { type: "site", id: siteId }, subject, roleId }, retry: false }); }
  changeRole(id: string, roleId: RoleId, expectedRevision: number) { return this.request<Pick<RoleRow, "id" | "roleId">>("PATCH", ROLES + "/" + enc(id), { body: { roleId, expectedRevision }, retry: false }); }
  async removeRole(id: string, expectedRevision: number): Promise<{ ok?: true }> {
    const { ok } = await this.request<{ ok?: unknown }>("DELETE", ROLES + "/" + enc(id), { body: { expectedRevision }, retry: false });
    return ok === true ? { ok } : {};
  }
  /** 50 at once: my own ones and those where I have the role admin. All for the operator token. */
  managed(q?: string, cursor?: number) { return this.get<{ resources: { slug: string; name: string; tenant_id: string }[]; nextCursor: string | null }>("/api/v1/authorization/resources", { type: "site", q, cursor }); }
  /** At most 10 people of my workspaces whose name or confirmed address begins like this. */
  searchPeople(q: string) { return this.get<{ users: { id: string; displayName: string | null; email: string | null }[] }>("/api/v1/users/search", { q }); }
  adminActivity(slug: string) { return this.get<{ entries: { id: string; action: string; at: number; reason: string | null }[]; truncated: boolean }>(site(slug) + "/admin-activity"); }
  getVisibility(slug: string) { return this.get<VisibilityResult>(site(slug) + "/sharing"); }
  setVisibility(slug: string, visibility: AccessLevel) { return this.put<VisibilityResult>(site(slug) + "/sharing", { visibility }); }
  setViewerAccess(slug: string, viewerAccess: ViewerAccess, visibility?: AccessLevel, expectedRevision?: number) { return this.put<VisibilityResult>(site(slug) + "/sharing", { viewerAccess, visibility, expectedRevision }); }
  inviteToApp(slug: string, email: string) { return this.post<{ id: string; url: string }>(site(slug) + "/app-access", { email }); }
  joinApp(token: string, accountId: string) { return this.post<{ slug: string }>(shared(token) + "/join", { accountId }); }
  endAppAccess(slug: string, body: { inviteId: string } | { accountId: string }) { return this.confirmed("DELETE", site(slug) + "/app-access", body); }
  revokeShare(slug: string, id: string) { return this.request<{ ok: boolean }>("DELETE", site(slug) + "/shares/" + enc(id)); }
  listShares(slug: string) { return this.get<{ shares: ShareLink[] }>(site(slug) + "/shares"); }
  /** Saves all of it or nothing. Refused with 409 if the link is no longer at this revision. */
  updateShare(slug: string, id: string, change: LinkChange, expectedRevision: number) {
    this.passcode = change.passcode;
    return this.request<{ share: ShareLink }>("PATCH", site(slug) + "/shares/" + enc(id), { body: { ...change, expectedRevision } });
  }
  createShare(slug: string, body: {
    source?: "publish" | "manual"; mode?: LinkMode; versionId?: string;
    policy: SharePolicy; label?: string; expiresInDays?: number; passcode?: string;
  }) {
    this.passcode = body.passcode;
    return this.post<ShareResult>(site(slug) + "/shares", body);
  }

  search(query: string, limit?: number, tags: string[] = [], include_drafts?: boolean, extra: Pick<FindRequest, "passages" | "max_chars" | "cursor"> = {}) {
    const { path } = renderRetrievalHttpCall({ op: "find", args: { query, tags, limit, include_drafts, ...extra } });
    return this.get<Omit<FindAnswer, "results"> & { scope: "discoverable"; query: string; results: SearchResult[]; tags?: string[] }>(path);
  }
  grep(args: GrepRequest & { slug: string }) {
    return this.get<GrepAnswer>(renderRetrievalHttpCall({ op: "grep", args }).path);
  }
  tagCatalog() { return this.get<{ groups: { name: string; label: string }[]; tags: { tag: string; count: number; folders?: number }[] }>("/api/v1/tags"); }
  siteTags(slug: string) { return this.get<{ tags: string[] }>(site(slug) + "/tags"); }
  setSiteTags(slug: string, tags: string[]) { return this.put<{ tags: string[]; newTags: string[] }>(site(slug) + "/tags", { tags }); }
  siteTitle(slug: string, version_id?: string) { return this.get<{ title: string; version: { id: string } }>(site(slug), { view: "metadata", version_id }); }
  setSiteDescription(slug: string, description: string) { return this.put<{ description: string | null }>(site(slug) + "/description", { description }); }
  previewAddress(slug: string, query?: Query) { return this.get<PreviewAddress>(site(slug) + "/preview-address", query); }
  sitePreview(slug: string, publication_version?: string) { return this.get<SitePreview>(site(slug) + "/preview", { publication_version }); }
  setSitePreview(slug: string, body: { card: Record<string, unknown> } | { html: string } | { png: string } | { auto: true } | { page: true }, query?: Query) {
    return this.put<SitePreview>(site(slug) + "/preview", body, query);
  }
  clearSitePreview(slug: string, query?: Query) { return this.request<SitePreview>("DELETE", site(slug) + "/preview", { query }); }
  readText(slug: string, opts: { file?: string; maxChars?: number; versionId?: string; at?: string; offset?: number } = {}) {
    const { versionId: version_id, file, at, offset, maxChars: max_chars } = opts;
    return this.get<SiteText>(site(slug) + "/text", { version_id, file, at, offset, max_chars });
  }
  listComments(slug: string, opts: { versionId?: string; shareId?: string; aggregate?: boolean; allVersions?: boolean; status?: string; q?: string; participated?: boolean; cursor?: string; limit?: number } = {}) {
    const { aggregate, allVersions, ...filters } = opts;
    return this.get<Record<string, unknown>>(site(slug) + "/comments/agent-list", { ...filters, aggregate: aggregate || undefined, allVersions: allVersions || undefined });
  }
  /** Whole threads, the last changed first. `everywhere` looks in all versions and links, unless the query names some; it is for those who edit or run the artifact. */
  commentThreads(slug: string, everywhere: boolean, query: Query) { return this.get<ThreadPage>(site(slug) + "/comments" + (everywhere ? "/aggregate" : ""), query); }
  /** Who started a thread, and the links. For those who edit or run the artifact. `versionIds`: the version of the link, or the ones it can show. */
  commentAuthors(slug: string) { return this.get<{ authors: { id: string; label: string | null }[]; shares?: { id: string; mode: LinkMode; versionIds: string[]; active: boolean }[] }>(site(slug) + "/comments/options"); }
  unreadComments(slug: string, place: Query) { return this.get<UnreadComments>(site(slug) + "/comments/unread", place); }
  /** `through` marks all up to a time, `messageIds` only these, at most 100. Marks only move forward, so it can be sent again. */
  markCommentsRead(slug: string, body: object) { return this.post<UnreadComments>(site(slug) + "/comments/unread", body); }
  followsThread(slug: string, thread: string) { return this.get<{ following: boolean }>(site(slug) + "/comments/" + enc(thread) + "/subscription"); }
  followThread(slug: string, thread: string, following: boolean) { return this.post<{ following: boolean }>(site(slug) + "/comments/" + enc(thread) + "/subscription", { following }); }
  likes(slug: string) { return this.get<Likes>(site(slug) + "/likes", { activity: 1 }); }
  /** Without an account the server would count each call as another visitor, so ask who it is first. */
  like(slug: string, liked: boolean) { return this.put<Likes>(site(slug) + "/likes", { liked }); }
  readComment<T = Record<string, unknown>>(slug: string, thread: string, cursor?: string, limit?: number) {
    const path = site(slug) + "/comments/" + enc(thread);
    return this.get<T>(cursor ? path + "/messages" : path, cursor ? { cursor, limit } : undefined);
  }
  commentContext(slug: string, thread: string) {
    return this.get<Record<string, unknown>>(site(slug) + "/comments/" + enc(thread) + "/agent-context");
  }
  /** Where a new comment goes: the entry file and version that this reader gets. */
  discussion(slug: string, version_id?: string) {
    return this.get<{ kind?: SiteKind; discussion?: { siteId: string; filePath: string; packagePaths: boolean }; version?: { id: string } }>(site(slug), { view: "metadata", controls: "reader", version_id });
  }
  /** The server writes one comment for each `clientRequestId`, so a call without an answer can be sent again. That is what `receipt` turns on. */
  addComment(slug: string, body: { clientRequestId: string; scope: object; anchor: object; uniqueQuote?: true; body: string } & CommentExtras) {
    return this.request<CommentThread>("POST", site(slug) + "/comments", { body, receipt: body.clientRequestId });
  }
  replyComment(slug: string, thread: string, body: { clientRequestId: string; body: string } & CommentExtras) {
    return this.request<CommentMessage>("POST", site(slug) + "/comments/" + enc(thread) + "/messages", { body, receipt: body.clientRequestId });
  }
  editComment(slug: string, thread: string, id: string, body: { expectedRevision: number; body: string; mentions: CommentMention[]; bodyFormat?: string }) {
    return this.request<CommentMessage>("PATCH", site(slug) + "/comments/" + enc(thread) + "/messages/" + enc(id), { body });
  }
  deleteComment(slug: string, thread: string, id: string, expectedRevision: number) {
    return this.request<CommentMessage>("DELETE", site(slug) + "/comments/" + enc(thread) + "/messages/" + enc(id), { body: { expectedRevision } });
  }
  setCommentStatus(slug: string, thread: string, body: { status: "open" | "resolved"; expectedRevision: number }) {
    return this.request<CommentThread["thread"]>("PATCH", site(slug) + "/comments/" + enc(thread) + "/status", { body });
  }
  reactToComment(slug: string, thread: string, id: string, body: { emoji: string; reacted: boolean }) {
    return this.put<CommentMessage["reactions"]>(site(slug) + "/comments/" + enc(thread) + "/messages/" + enc(id) + "/reactions", body);
  }
  /** Who can be mentioned in this discussion, by a part of the name: at most 20, without the caller. */
  mentionable(slug: string, versionId: string, shareId: string | undefined, q: string) { return this.get<{ items: { userId: string; label: string }[]; truncated: boolean }>(site(slug) + "/comments/mentions", { versionId, shareId, q }); }
  /** Not repeated without an answer. A picture that no comment takes goes after 7 days. */
  addCommentImage(slug: string, scope: CommentScope, { name, type, bytes }: Picture) {
    const body = new FormData();
    body.set("scope", JSON.stringify(scope));
    body.set("file", new Blob([bytes as BlobPart], { type }), name);
    return this.request<{ id?: string }>("POST", site(slug) + "/comments/attachments", { body });
  }
  /** Only before a comment has it. */
  discardCommentImage(slug: string, id: string) { return this.request("DELETE", site(slug) + "/comments/attachments/" + enc(id)); }
  commentImage(slug: string, id: string) { return this.request("GET", site(slug) + "/comments/attachments/" + enc(id), {}, bytesOf); }
  linkCommentResult(slug: string, thread: string, body: { versionId: string | null; expectedRevision: number }) {
    return this.request<CommentThread["thread"]>("PATCH", site(slug) + "/comments/" + enc(thread) + "/result", { body });
  }
  commentSettings(slug: string) { return this.get<CommentSettings>(site(slug) + "/comment-settings"); }
  setCommentPolicy(slug: string, mainPolicy: CommentPolicy) { return this.request<CommentSettings>("PATCH", site(slug) + "/comment-settings", { body: { mainPolicy } }); }
  views(slug: string, limit?: number) { return this.get<SiteViews>(site(slug) + "/views", { limit }); }

  adminOverview() { return this.get<AdminOverview>("/api/v1/admin/overview"); }
  adminLog(target?: string, limit?: number) { return this.get<{ entries: AdminLogRow[] }>("/api/v1/admin/log", { target, limit }); }
  adminUsers(query: { q?: string; sort?: "recent" | "storage" | "sites"; disabled?: 1; limit: number; offset: number }) {
    return this.get<{ users: AdminAccount[]; total: number }>("/api/v1/admin/users", query);
  }
  setUserDisabled(id: string, disabled: boolean, reason?: string) {
    return this.request<{ user: Pick<AdminAccount, "disabledAt" | "disabledReason"> }>("PATCH", "/api/v1/admin/users/" + enc(id), { body: { disabled, reason } });
  }
  setDefaultWorkspace(user: string, tenantId: string) {
    return this.request<{ tenantId: string; membershipAdded: boolean }>("PATCH", "/api/v1/admin/users/" + enc(user) + "/tenant", { body: { tenantId } });
  }
  workspaces() { return this.request<{ tenants: Workspace[] }>("GET", "/api/v1/tenants", { anywhere: true }); }
  workspace(id: string) { return this.get<WorkspaceDetails>("/api/v1/tenants/" + enc(id)); }
  /** Whether a slug is free. Answers with the slug as the server would save it. */
  workspaceSlug(slug: string) { return this.get<{ slug: string; available: boolean }>("/api/v1/admin/tenants/availability", { slug }); }
  createWorkspace(slug: string, name: string, adminUserId: string) { return this.post<{ id: string; slug: string }>("/api/v1/tenants", { slug, name, adminUserId }); }
  editWorkspace(id: string, change: { name: string } | { disabled: boolean }) {
    return this.request<{ ok: boolean }>("PATCH", "/api/v1/tenants/" + enc(id), { body: change });
  }
  /** 50 at once, the newest first, without the deleted ones. */
  workspaceArtifacts(id: string, query: { q?: string; cursor?: number }) {
    return this.get<{ artifacts: Omit<WorkspaceDetails["sites"][number], "deleted_at">[]; nextCursor: string | null }>("/api/v1/tenants/" + enc(id) + "/artifacts", query);
  }
  members(id: string) { return this.get<{ members: WorkspaceMember[] }>("/api/v1/tenants/" + enc(id) + "/members"); }
  workspacePolicy(id: string) { return this.get<WorkspacePolicy>("/api/v1/tenants/" + enc(id) + "/sharing-defaults"); }
  /** Sent once, as is the next: a repeat could undo what somebody changed since. */
  setWorkspacePolicy(id: string, policy: FollowedPolicy) { return this.request<WorkspacePolicy>("PUT", "/api/v1/tenants/" + enc(id) + "/sharing-defaults", { body: policy, retry: false }); }
  workspaceViewers(id: string) { return this.get<WorkspaceViewers>("/api/v1/tenants/" + enc(id) + "/viewer-access"); }
  setWorkspaceViewers(id: string, viewerAccess: ViewerAccess) { return this.request<WorkspaceViewers>("PUT", "/api/v1/tenants/" + enc(id) + "/viewer-access", { body: { viewerAccess }, retry: false }); }
  /** An address adds, a user ID changes or removes (null). Both together add exactly this account, if the server `takesExactAccount`. A newer server says whom it took. Sent once: the server refuses to add or remove twice. */
  changeMember(id: string, person: { email: string; userId?: string } | { userId: string }, role: "admin" | "member" | null) {
    return this.request<{ ok: boolean; userId?: string }>("PUT", "/api/v1/tenants/" + enc(id) + "/members", { body: { ...person, role }, retry: false });
  }
  adminArtifacts(query: { q?: string; owner?: string; anonymous?: 1; state?: "live" | "taken_down" | "deleted"; limit: number; offset: number }) {
    return this.get<{ sites: AdminArtifact[]; total: number }>("/api/v1/admin/artifacts", query);
  }
  /** Takes an artifact down, or brings one back that is taken down or deleted. */
  setArtifactState(slug: string, change: { takenDown: boolean } | { deleted: false }, reason?: string) {
    return this.request<{ site: AdminArtifactState }>("PATCH", "/api/v1/admin/artifacts/" + enc(slug), { body: { ...change, reason } });
  }
  deleteAsAdmin(slug: string, reason: string) {
    return this.request<{ site: AdminArtifactState }>("DELETE", "/api/v1/admin/artifacts/" + enc(slug), { body: { reason } });
  }
  /** Anybody's artifact. Like the next one, it carries the reason in its headers and is sent once: the server records each. */
  downloadAsAdmin(slug: string, reason: string, version?: string) {
    return this.request("GET", "/api/v1/admin/artifacts/" + enc(slug) + "/download", { query: { version }, headers: managementReasonHeaders(reason), retry: false }, downloaded);
  }
  /** Its versions, the newest first. */
  versionsAsAdmin(slug: string, reason: string) {
    return this.request<{ versions: VersionRow[]; currentVersionId: string | null }>("GET", "/api/v1/admin/artifacts/" + enc(slug) + "/versions", { headers: managementReasonHeaders(reason), retry: false });
  }
  /**
   * This client for one artifact of somebody else. What it asks about who can open it goes to the addresses for administrators, once and
   * with the reason, after `ready`. The two lists stay as they are. Nothing else is sent, so no everyday address sees this token or the reason.
   */
  administering(slug: string, reason: string, ready: () => Promise<unknown>): ReslopeClient {
    const own: ReslopeClient = Object.create(this), send = this.request.bind(own) as typeof this.request, everyday = site(slug);
    own.request = async (method, path, opts, decode) => {
      if (method === "GET" && ["/api/v1/admin/artifacts", "/api/v1/admin/users"].includes(path)) return send(method, path, opts, decode);
      const part = path.startsWith(everyday + "/") ? path.slice(everyday.length) : path.startsWith(ROLES) ? "/bindings" + path.slice(ROLES.length) : "";
      if (!ADMINISTERED.test(method + " " + part)) throw new NotSent(t("An administrator cannot ask for this, so nothing was sent: {path}", { path }));
      await ready();
      // Also before it, so that a failure is not taken for one of a request with the reason.
      await this.tenant();
      return send(method, "/api/v1/admin/artifacts/" + enc(slug) + part, { ...opts, headers: managementReasonHeaders(reason), retry: false }, decode).catch(error => {
        if (!isRefusal(error instanceof ApiError ? error.status : undefined)) {
          const note = t("The server may have recorded this with your reason already.");
          error.message += "\n" + note;
          if (error instanceof ApiError) error.note = note;
        }
        throw error;
      });
    };
    // It was made for the client that this one comes from.
    own.mcpFetch = async () => { throw new NotSent(t("An administrator cannot ask for this, so nothing was sent: {path}", { path: "/mcp" })); };
    return own;
  }
  /** Not repeated without an answer, like the other changes here: an owner cannot be taken back. */
  /** `userId` only if the server `takesExactAccount`. */
  setArtifactOwner(slug: string, email: string, userId?: string) {
    return this.request<{ ownerId: string }>("POST", "/api/v1/admin/artifacts/" + enc(slug) + "/owner", { body: { email, userId } });
  }

  adminSettings() { return this.get<{ settings: AdminSetting[] }>("/api/v1/admin/settings"); }
  /** Saves all of them or none; null returns one to the environment. Sent once: a second answer would say that nothing changed. */
  saveAdminSettings(values: Record<string, string | number | null>) {
    return this.request<{ settings: AdminSetting[]; changed: string[] }>("PUT", "/api/v1/admin/settings", { body: { values }, retry: false });
  }
  tagGroups() { return this.get<{ groups: TagGroup[] }>("/api/v1/admin/tag-groups"); }
  /** Overwrites the label of a group that exists. */
  addTagGroup(name: string, label: string) { return this.request<{ group: TagGroup }>("POST", "/api/v1/admin/tag-groups", { body: { name, label } }); }
  removeTagGroup(name: string) { return this.request<{ groups: TagGroup[] }>("DELETE", "/api/v1/admin/tag-groups", { query: { name } }); }
  previewKey() { return this.get<PreviewKey>("/api/v1/admin/preview-key"); }
  rotatePreviewKey(revision: string) { return this.request<PreviewKey>("POST", "/api/v1/admin/preview-key", { body: { revision } }); }
  runMaintenance(task: string, dryRun?: boolean) {
    return this.request<{ result: Record<string, unknown> }>("POST", "/api/v1/admin/maintenance", { body: { task, dryRun } });
  }

  // The SDK owns successful response streams and all protocol-level retries.
  mcpFetch: typeof fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== new URL(this.baseUrl + "/mcp").href) throw new Error(t("Unexpected MCP endpoint"));
    return this.request(init.method ?? "GET", "/mcp", { mcp: init, retry: false }, async res => {
      if (res.ok || !res.body) return res;
      return new Response(this.redact(await res.text()), { status: res.status });
    });
  };
}
