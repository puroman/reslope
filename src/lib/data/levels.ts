import { createHmac } from "node:crypto";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { AuthError, InsufficientScopeError, isAdmin, TokenRejectedError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { backgroundShare } from "@/lib/background-session";
import { rbacQuery } from "@/lib/db";
import { toSite } from "@/lib/metadata-model";
import { isGuestUser } from "@/lib/guest";
import { admittedMainPasscode } from "@/lib/main-passcode";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { oauthAccessTokenFromRequest, publishTokenFromRequest } from "@/lib/publish-token";
import { publicationPolicy } from "@/lib/publication-policy";
import type { ResourceRole } from "@/lib/rbac";
import { accountSiteRole, managementRole, memberRole } from "@/lib/rbac-access";
import { rolePermissions } from "@/lib/role-bindings";
import { isAppMember } from "@/lib/sharing/app-access";
import { resolveSession } from "@/lib/session";
import { canReadVersion, readAccess, requestShareAccess, shareTokenFromRequest } from "@/lib/share";
import type { Session, ShareRow, Site } from "@/lib/types";
import { readerVersionAllowed } from "@/lib/version-access";

const levels = ["none", "view", "interact", "admin", "owner"] as const;
export type DataLevel = (typeof levels)[number];

export interface DataAccess {
  readonly level: DataLevel;
  readonly viewerId: string | null;
}

interface DataAccessOptions {
  versionId?: string;
  readOnly?: boolean;
  batch?: ReturnType<typeof admissionBatch>;
}

type DataAdmission = {
  site: Site;
  readerTitle: string;
  servedVersionId: string;
  shareId: string | null;
  share: ShareRow | null;
  management: boolean;
  session: Session | null;
  role: ResourceRole;
  permissions: Awaited<ReturnType<typeof rolePermissions>>;
  access: DataAccess & { level: Exclude<DataLevel, "none"> };
};

const roleLevel: Record<ResourceRole, Exclude<DataLevel, "none">> = {
  "platform-admin": "admin",
  "tenant-admin": "admin",
  "tenant-member": "interact",
  owner: "owner",
  "site-admin": "admin",
  editor: "admin",
  commenter: "view",
  viewer: "view",
};

export async function resolveDataAdmission(
  request: Request, siteId: string, options: DataAccessOptions = {},
): Promise<DataAdmission | null> {
  const admission = await resolveRuntimeAdmission(request, siteId, options);
  return admission?.permissions.includes("site.data.read") ? admission : null;
}

async function admissionSession(request: Request, readOnly?: boolean) {
  let session: Session | null;
  try {
    session = await resolveSession(request, { readOnly });
    if (!session && (publishTokenFromRequest(request) || oauthAccessTokenFromRequest(request))) return undefined;
    await assertSessionCurrent(rbacQuery, session);
  } catch (error) {
    // No admission would read as "there is no data here". A request for a named account or with a token that has ended fails instead.
    if (error instanceof TokenRejectedError || (error instanceof AuthError && request.headers.has(ACCOUNT_HEADER))) throw error;
    if (error instanceof AuthError || error instanceof InsufficientScopeError) return undefined;
    throw error;
  }

  return session;
}

// Coalesce only callers in the same turn. Rechecks after snapshot I/O always start a new batch.
export function admissionBatch(request: Request, readOnly = true) {
  async function load(ids: string[]) {
    const rows = await rbacQuery(
      `SELECT s.* FROM sites s JOIN tenants t ON t.id=s.tenant_id
       WHERE s.id IN (${ids.map((_, i) => "$" + (i+1)).join(",")}) AND s.deleted_at IS NULL AND t.disabled_at IS NULL`,
      ids,
    );
    const session = rows.length ? await admissionSession(request, readOnly) : undefined;
    return { rows, session };
  }
  let pending: { ids: string[]; result: ReturnType<typeof load> } | undefined;
  return async (siteId: string) => {
    if (!pending) {
      const ids: string[] = [];
      pending = { ids, result: Promise.resolve().then(() => {
        pending = undefined;
        return load(ids);
      }) };
    }
    pending.ids.push(siteId);
    const { rows, session } = await pending.result;
    const row = rows.find(candidate => candidate.id === siteId);
    return row && session !== undefined ? { row, session } : null;
  };
}

export async function resolveRuntimeAdmission(
  request: Request,
  siteId: string,
  { versionId, readOnly, batch }: DataAccessOptions = {},
): Promise<DataAdmission | null> {
  const context = await (batch ?? admissionBatch(request, readOnly))(siteId);
  if (!context) return null;
  const { row, session } = context;
  const liveSite = toSite(row);
  const site = await publicationPolicy.readerSite(request, { ...liveSite });
  const share = await requestShareAccess(request, site, session);
  const servedVersion = versionId ?? share?.versionId ?? site.currentVersionId;
  if ((shareTokenFromRequest(request) || backgroundShare(request)) &&
      (!share || !readerVersionAllowed(site, servedVersion, share.versionId))) return null;
  if (!await canReadVersion(request, site, servedVersion, session)) return null;

  const role = await dataRole(request, site, servedVersion, session, share);
  const permissions = await rolePermissions(role);
  const writable = permissions.includes("site.data.write") &&
    (!session?.scopes || session.scopes.includes(SCOPE_WRITE));
  return {
    site: liveSite, readerTitle: site.title, servedVersionId: servedVersion, shareId: share?.id ?? null, share, session, role, permissions,
    management: role === "platform-admin" || role === "tenant-admin",
    access: { level: writable ? roleLevel[role] : "view", viewerId: session ? await opaqueViewerId(site.tenantId, session.userId) : null },
  };
}

async function dataRole(
  request: Request, site: Site, version: string, session: Session | null, share: ShareRow | null,
): Promise<ResourceRole> {
  if (!session || site.takenDownAt || isAdmin(request))
    return "viewer";
  if (share && (share.mode !== "edit" || share.versionId !== null)) return "viewer";

  // The data permissions of a participant end at this app. Never confer a workspace role.
  const participant = async () => !share && await isAppMember(rbacQuery, site.id, session.userId);
  if (session.guest || await isGuestUser(session.userId)) return await participant() ? "tenant-member" : "viewer";
  const account = await accountSiteRole(site, session);
  if (account === "owner") return account;
  const management = await managementRole(request, site, session);
  if (management) return management;

  if ((account === "viewer" || account === "commenter") && await participant()) return "tenant-member";
  if (!await memberRole(site.tenantId, session.userId)) return "viewer";
  if (account) return account;
  if (share) return "tenant-member";

  if (readerVersionAllowed(site, version) && await readAccess(request, site, session, false) === "public" &&
      !await admittedMainPasscode(request, site)) return "tenant-member";
  return "viewer";
}

export async function opaqueViewerId(tenantId: string, userId: string): Promise<string> {
  return (await opaqueViewerIds(tenantId))(userId);
}

export async function opaqueViewerIds(tenantId: string): Promise<(userId: string) => string> {
  const [row] = await rbacQuery("SELECT secret FROM artifact_data_identity_secret WHERE id='active'");
  if (typeof row?.secret !== "string") throw new Error("Artifact data identity secret is unavailable");
  const secret = Buffer.from(row.secret, "hex");
  return userId => "u_" + createHmac("sha256", secret)
    .update(JSON.stringify([tenantId, userId]))
    .digest().subarray(0, 16).toString("base64url");
}
