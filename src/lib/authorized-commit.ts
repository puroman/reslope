import { assertCanCreate, assertPresentedBearerAlive, AuthError, EditForbiddenError } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { config } from "@/lib/config";
import type { StagedForkData } from "@/lib/data/fork";
import { rbacTransaction } from "@/lib/db";
import { connectionLives } from "@/lib/db-accounts";
import { BadRequestError, SourceChangedError } from "@/lib/errors";
import { toSite, type InsertAuditInput, type InsertSiteInput, type InsertVersionInput, type VersionCommit } from "@/lib/metadata-model";
import { translateSlugConflict, writePublicationCreation, writePublicationVersion } from "@/lib/publication-commit";
import type { Permission } from "@/lib/rbac";
import type { RbacQuery } from "@/lib/rbac-store";
import { resolveSession } from "@/lib/session";
import { rejectBearer } from "@/lib/sign-in/errors";
import { personalTokenId } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";

type Credential = Pick<Session, "id" | "userId">;

async function liveCredential(q: RbacQuery, id: string) {
  if (id.startsWith("pt:")) {
    const tokens = await q("SELECT expires_at FROM publish_tokens WHERE id=$1 AND revoked_at IS NULL", [id.slice(3)]);
    if (tokens[0]?.expires_at != null && Number(tokens[0].expires_at) <= Date.now()) rejectBearer(true, "expired");
    return tokens;
  }
  const oauth = id.startsWith("oat:");
  return q(`SELECT id FROM ${oauth ? "oauth_tokens" : "sessions"}
    WHERE id=$1 AND revoked_at IS NULL AND expires_at>$2 AND absolute_expires_at>$2${oauth ? "" : " AND " + connectionLives}`,
    [oauth ? id.slice(4) : id, Date.now()]);
}

export async function assertSessionCurrent(q: RbacQuery, session: Credential | null) {
  if (!session) return;
  const [account] = await q("SELECT id FROM users WHERE id=$1 AND disabled_at IS NULL", [session.userId]);
  const [active] = await liveCredential(q, session.id);
  if (!account || !active) throw new AuthError("The credential has expired or been revoked");
}

/** The same question for a read, where an ended sign-in only means less access. */
export const sessionIsCurrent = (q: RbacQuery, session: Credential) => assertSessionCurrent(q, session).then(() => true, error => {
  if (error instanceof AuthError) return false;
  throw error;
});

/** Saves something of the person's own in one transaction, if their sign-in still holds then. */
export const commitSignedIn = <T>(session: Credential, work: (q: RbacQuery) => Promise<T>) => rbacTransaction(async q => {
  await assertSessionCurrent(q, session);
  return work(q);
});

export async function currentSite(q: RbacQuery, id: string, lock: boolean) {
  const suffix = lock && config.dbDriver === "postgres" ? " FOR UPDATE" : "";
  const [row] = await q("SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL" + suffix, [id]);
  return row ? toSite(row) : null;
}

type Change<T> = (q: RbacQuery, site: Site, session: Session | null, viewerEdit: boolean) => Promise<T>;
export async function withPermissionCommit<T>(request: Request, id: string, action: Permission,
  change: Change<T>, { lockSite = false } = {}) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const site = await currentSite(q, id, lockSite);
    if (!site) throw new EditForbiddenError("Site no longer exists");
    const { viewerEdit = false } = await requirePermission(request, site, action, session, false);
    return change(q, site, session, viewerEdit);
  });
}

export async function commitAuthorizedVersion(id: string, version: InsertVersionInput, audit: InsertAuditInput | undefined,
  expected?: string): Promise<VersionCommit> {
  const request = audit?.authorizationRequest;
  if (!audit || !request) throw new Error("authorizationRequest is required for an authorized version commit");
  const action = version.official ? "site.version.official.manage" : audit.action === "rollback" ? "site.version.rollback" : "site.content.edit";
  return withPermissionCommit<VersionCommit>(request, id, action, async (q, site, session, viewerEdit) => {
    if (expected && expected !== site.currentVersionId) return "stale";
    // An edit of a single page writes one file, so the others would be lost. A rollback brings back what was there.
    if (site.kind === "single" && version.source === "upload" && version.fileCount > 1) {
      throw new BadRequestError("A site's shape cannot change: this is a single-file site, so the new version must also be a single HTML file");
    }
    await audit.authorizeCommit?.(site, session);
    await writePublicationVersion(q, site, version, { kind: "authorized", request, audit, tokenId: personalTokenId(session), keepCapabilities: viewerEdit });
    return "applied";
  }, { lockSite: true });
}

async function checkFork(q: RbacQuery, request: Request, session: Session | null, audit: InsertAuditInput,
  site: InsertSiteInput, data?: StagedForkData) {
  if (!audit.sourceSiteId) return site.visibility;
  const source = await currentSite(q, audit.sourceSiteId, true);
  if (source && source.currentVersionId !== audit.forkCurrentVersionId) throw new SourceChangedError();
  const { readableForkVersion } = await import("@/lib/share");
  if (!source || !audit.sourceVersionId || !await readableForkVersion(request, source, session, audit.sourceVersionId)) {
    throw new EditForbiddenError("Source access was revoked");
  }
  await data?.authorize();
  const { forkVisibilityCeiling } = await import("@/lib/main-link");
  return forkVisibilityCeiling(source, audit.sourceVersionId, site.visibility, q);
}

export async function commitAuthorizedCreation(site: InsertSiteInput, version: InsertVersionInput,
  audit: InsertAuditInput | undefined, data?: StagedForkData) {
  const request = audit?.authorizationRequest;
  if (!audit || !request) throw new Error("authorizationRequest is required for an authorized creation commit");
  const session = await resolveSession(request);
  await assertCanCreate(request);
  const { creationTenant } = await import("@/lib/rbac-access");
  await rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const user = session?.userId ?? null;
    const tenantId = await creationTenant(user, site.tenantId);
    if (user !== (site.ownerId ?? null)) throw new EditForbiddenError("Creation identity changed");
    const visibility = await checkFork(q, request, session, audit, site, data);
    const input = { ...site, visibility, tenantId, editToken: site.ownerId ? "" : site.editToken };
    await writePublicationCreation(q, input, version, { kind: "authorized", request, audit, tokenId: personalTokenId(session) }, data?.snapshot);
  }).catch(translateSlugConflict);
}
