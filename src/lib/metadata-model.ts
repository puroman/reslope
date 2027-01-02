import { randomBytes, randomUUID } from "node:crypto";
import type { Folder } from "@reslope/contracts/folders";
import type { PackageOptions } from "@reslope/contracts/package-contract";
import type {
  AdminLogEntry, AdminOverview, AdminSiteRow, AdminSiteState, AdminUserRow, AuditEntry,
  OauthAuthorization, OauthClientRecord, OauthConnection, OauthToken, Session, SettingRow,
  Share, ShareRow, Site, SiteOpen, SiteSummary, User, Version,
} from "@/lib/types";
export type { VersionCommit } from "@/lib/publishing";

export type Row = Record<string, unknown>;

/** Map only the named columns. Compute the database names once per projection. */
function columns<T>(...names: (keyof T & string)[]) {
  const pairs = names.map(name => [name, name.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase())]);
  return (row: Row): T => Object.fromEntries(pairs.map(([key, column]) => [key, row[column] ?? null])) as T;
}
const decode = (raw: unknown) => JSON.parse(String(raw));
const randomKey = (bytes: number) => randomBytes(bytes).toString("base64url");
export const createId = (prefix: string) => prefix + "_" + randomUUID().replaceAll("-", "");
export const createEditToken = () => randomKey(18);
// A slug must never look like a command-line option.
export const createSlug = () => randomKey(9).replace(/^-/, "_");

export class SlugConflictError extends Error {
  override name = "SlugConflictError";
  constructor() { super("slug conflict"); }
}
export class UserCodeConflictError extends Error {
  override name = "UserCodeConflictError";
  constructor() { super("user code conflict"); }
}

export interface InsertSiteInput extends Pick<Site, "id" | "slug" | "title" | "kind" | "editToken" | "visibility">,
  Partial<Pick<Site, "tenantId" | "ownerId" | "anonOwnerId" | "draft">> {}

const siteFields = columns<Site>("id", "tenantId", "slug", "title", "kind", "visibility", "ownerId", "anonOwnerId",
  "createdAt", "updatedAt", "deletedAt", "purgedAt", "takenDownAt", "takenDownReason", "officialVersionId",
  "officialSetAt", "officialSetBy", "officialRevision", "lifecycleState", "lifecycleReason", "lifecycleReplacementId", "lifecycleRevision");
export const toSite = (row: Row): Site => ({
  ...siteFields(row), currentVersionId: String(row.current_version_id ?? ""), editToken: String(row.edit_token ?? ""), draft: Boolean(row.draft),
});

export interface InsertVersionInput extends Pick<Version, "id" | "siteId" | "entry" | "fileCount" | "byteSize" | "source">,
  Partial<Pick<Version, "capabilities" | "packageMeta">> { official?: boolean; icon?: string }
const versionFields = columns<Version>("id", "siteId", "entry", "fileCount", "byteSize", "source", "createdAt");
export const toVersion = (row: Row): Version => ({
  ...versionFields(row), capabilities: decode(row.capabilities), ...(row.package_meta ? { packageMeta: decode(row.package_meta) } : {}),
});

export interface UploadSessionRow {
  versionId: string; siteId: string; ownerKey: string; createdAt: number;
  files: { relpath: string; bytes: number; sha256?: string; arriving?: true }[];
  tenantId?: string; targetSlug?: string | null; title?: string | null;
  packageOptions?: PackageOptions;
}
const uploadFields = columns<UploadSessionRow>("versionId", "siteId", "targetSlug", "title", "ownerKey", "createdAt");
export const toUploadSession = (row: Row): UploadSessionRow => ({
  ...uploadFields(row), tenantId: row.tenant_id ? String(row.tenant_id) : undefined,
  packageOptions: row.package_options ? decode(row.package_options) : undefined, files: decode(row.files),
});

export interface ListViewer extends Partial<Pick<SiteOpen, "userId" | "anonId">> { session?: Session | null }
export type QuotaOwner = { userId: string; anonId?: null } | { userId?: null; anonId: string };
export interface SearchToken { text: string; prefix: boolean }
export interface SearchFilters { tags?: readonly string[]; includeDrafts?: boolean; activeOnly?: boolean }
export type SiteRelationship = "owned" | "collaborating" | "team" | "anonymous" | "public";

const summaryFields = columns<SiteSummary>("slug", "title", "kind", "visibility", "createdAt", "updatedAt", "officialVersionId");
export function toSummary(row: Row): SiteSummary {
  const result = summaryFields(row);
  result.entry = String(row.entry ?? "index.html");
  result.versionCount = Number(row.version_count);
  result.officialVersionNumber = row.official_version_id ? Number(row.official_version_number) : null;
  if ("taken_down_at" in row) result.takenDownAt = (row.taken_down_at ?? null) as number | null;
  if (row.total_views != null) result.totalViews = Number(row.total_views);
  if (row.thumbnail_version) result.thumbnailVersion = row.thumbnail_version as string;
  // A reader opens the official version, if there is one and they may see it.
  if (row.icon_version) result.iconVersion = row.icon_version as string;
  if (row.official_icon_version) result.officialIconVersion = row.official_icon_version as string;
  if (row.description) result.description = row.description as string;
  return result;
}

export interface UpsertUserInput extends Pick<User, "authProvider" | "providerSubject">,
  Partial<Pick<User, "email" | "emailVerified" | "displayName" | "avatarUrl">> {
  publicDisplayName?: string | null; migrateVerifiedEmail?: boolean;
}
const userFields = columns<User>("id", "tenantId", "authProvider", "providerSubject", "email", "displayName", "avatarUrl",
  "createdAt", "updatedAt", "lastLoginAt", "disabledAt", "disabledReason");
export const toUser = (row: Row): User => ({ ...userFields(row), emailVerified: Boolean(row.email_verified) });

export interface CreateSessionInput extends Pick<Session, "id" | "userId" | "expiresAt" | "absoluteExpiresAt">,
  Partial<Pick<Session, "oidcSid" | "ip" | "userAgent">> { grantId?: string | null }
export const toSession = columns<Session>("id", "userId", "oidcSid", "createdAt", "expiresAt", "absoluteExpiresAt",
  "lastSeenAt", "revokedAt", "ip", "userAgent");

export interface CreateOidcFlowInput { flowId: string; verifier: string; nonce: string; returnTo: string; expiresAt: number }
export const toOidcFlow = columns<CreateOidcFlowInput>("flowId", "verifier", "nonce", "returnTo", "expiresAt");

export interface PublishToken extends Pick<Session, "id" | "userId" | "createdAt" | "revokedAt"> {
  name: string; lastUsedAt: number | null;
  scopes: string | null; expiresAt: number | null;
}
export const toPublishToken = columns<PublishToken>("id", "userId", "name", "createdAt", "lastUsedAt", "revokedAt", "scopes", "expiresAt");

export interface DeviceGrant extends Pick<OauthAuthorization, "createdAt" | "expiresAt" | "consumedAt"> {
  deviceCode: string; userCode: string; userId: string | null;
  status: "pending" | "approved" | "consumed";
  name: string | null; scopes: string | null; tokenExpiresAt: number | null;
}
export const toDeviceGrant = columns<DeviceGrant>("deviceCode", "userCode", "status", "userId", "createdAt", "expiresAt", "consumedAt",
  "name", "scopes", "tokenExpiresAt");
const clientFields = columns<OauthClientRecord>("id", "secretHash", "name", "tokenEndpointAuthMethod", "createdAt", "lastUsedAt");
export const toOauthClient = (row: Row): OauthClientRecord => ({ ...clientFields(row), redirectUris: decode(row.redirect_uris) });
export const toOauthAuthorization = columns<OauthAuthorization>("id", "clientId", "clientName", "redirectUri", "scope", "state",
  "codeChallenge", "resource", "userId", "codeHash", "grantId", "createdAt", "expiresAt", "approvedAt", "consumedAt", "grantExpiresAt");
export const toOauthToken = columns<OauthToken>("id", "kind", "grantId", "userId", "clientId", "clientName", "scope", "resource",
  "grantCreatedAt", "createdAt", "expiresAt", "absoluteExpiresAt", "lastUsedAt", "revokedAt");
export const toOauthConnection = columns<OauthConnection>("id", "clientId", "clientName", "scope", "connectedAt", "lastUsedAt");

const shareFields = columns<ShareRow>("id", "siteId", "revision", "mode", "versionId", "tokenHash", "token", "policy",
  "passcodeHash", "source", "label", "createdBy", "createdAt", "expiresAt", "revokedAt");
export const toShareRow = (row: Row): ShareRow => ({
  ...shareFields(row), createdAnonId: row.created_anon ? String(row.created_anon) : null, hasPasscode: Boolean(row.passcode_hash),
});
export function toShare({ token, tokenHash, passcodeHash, ...publicFields }: ShareRow): Share {
  return publicFields;
}
export const toSiteOpen = columns<SiteOpen>("shareId", "siteId", "userId", "anonId", "ip", "userAgent", "viewedAt");

export interface UserFolder extends Folder { userId: string; sort: number; tags: string[] }
export interface FolderAssignment { siteId: string; slug: string; folderId: string }
export const toUserFolder = columns<Omit<UserFolder, "tags">>("id", "userId", "name", "sort", "createdAt");
export const toFolderAssignment = columns<FolderAssignment>("siteId", "slug", "folderId");

export interface InsertAuditInput extends Omit<AuditEntry, "createdAt"> {
  authorizationRequest?: Request;
  /** Optional related write, run in the same authorized transaction as a new private artifact. */
  privateCreation?: (site: InsertSiteInput, version: InsertVersionInput) => Promise<void>;
  authorizeCommit?: (site: Site, session: Session | null) => Promise<void>;
  sourceSiteId?: string; sourceVersionId?: string; forkCurrentVersionId?: string;
}
export const toAudit = columns<AuditEntry>("id", "siteId", "versionId", "action", "editorKind", "actorUserId", "actorAnonId",
  "method", "ip", "userAgent", "createdAt");
export const toAdminLog = columns<Omit<AdminLogEntry, "token">>("id", "actorKind", "actorUserId", "action", "targetKind", "targetId", "reason", "ip", "createdAt");
/** From a log row joined with the token that made the change. */
export const toLogToken = (row: Row) => row.token_id == null ? null : { id: String(row.token_id), name: String(row.token_name ?? "") };
export const toSettingRow = columns<SettingRow>("scope", "key", "value", "updatedAt", "updatedBy");

interface AdminPage { q: string; limit: number; offset: number }
export interface AdminUserQuery extends AdminPage { sort: "recent" | "storage" | "sites"; disabledOnly: boolean }
export interface AdminSiteQuery extends AdminPage { ownerId: string | null; anonymousOnly: boolean; state: AdminSiteState }

// PostgreSQL returns sums as text.
const usage = (row: Row) => ({ byteTotal: Number(row.byte_total) });
const counts = columns<AdminOverview>("users", "disabledUsers", "sites", "anonymousSites", "takenDownSites", "deletedSites");
const owner = columns<AdminSiteRow>("ownerEmail", "ownerName");
export const toAdminOverview = (row: Row): AdminOverview => ({ ...counts(row), ...usage(row) });
export const toAdminUserRow = (row: Row): AdminUserRow => ({ ...toUser(row), siteCount: Number(row.site_count), ...usage(row) });
export const toAdminSiteRow = (row: Row): AdminSiteRow => ({
  ...toSite(row), ...owner(row), versionCount: Number(row.version_count), ...usage(row),
});

export const tuples = (rows: readonly (readonly unknown[])[]) =>
  rows.map((row, n) => `(${row.map((_, i) => `$${n * row.length + i + 1}`).join(",")})`).join();

/** A lower-case pattern that finds text anywhere. Use with ESCAPE '\'. */
export function likeContains(text: string): string {
  return `%${text.toLowerCase().replace(/[%_\\]/g, "\\$&")}%`;
}
