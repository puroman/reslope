// Decides who may open a preview and keeps checking for as long as its access key is used. The
// rules are in lib/access: a key only says whose facts to look up again.
import { decideVersions, isLive, linkDenial, type AccessFacts } from "@/lib/access";
import { isAdminUser, resolveAdmin } from "@/lib/admin";
import { anonIdFromRequest } from "@/lib/anon";
import { isAdmin } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { resolveAuthority, resolveViewer } from "@/lib/authz";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getUser } from "@/lib/db-accounts";
import { getShare } from "@/lib/db-shares";
import { getVersion } from "@/lib/db-sites";
import { isGuestUser } from "@/lib/guest";
import { activeMainPasscode, admittedMainPasscode } from "@/lib/main-passcode";
import { managementReason } from "@/lib/management-reason";
import { receiptShare, sessionReceiptShare } from "@/lib/notifications/receipts";
import { mintScopedPreviewKey, readScopedPreviewKey, type PreviewGrant } from "@/lib/preview-key";
import { publicationPolicy } from "@/lib/publication-policy";
import { accountSiteRole, managementRole, memberRole, recordRbacAudit, tenantActive } from "@/lib/rbac-access";
import { databaseRoleAllows, everyoneRole } from "@/lib/role-bindings";
import { resolveSession } from "@/lib/session";
import { policy } from "@/lib/settings";
import { canReadVersion, linkVisitor, readableVersionFilter, readAccess, requestShareAccess, shareTokenFromRequest } from "@/lib/share";
import { mainSharingActive, mainSharingRole } from "@/lib/main-link";
import { thumbnailCaptureCurrent } from "@/lib/thumbnail-grant";
import { auditor } from "@/lib/token-powers";
import type { ShareRow, Site } from "@/lib/types";
import { readerVersionAllowed } from "@/lib/version-access";

export interface PreviewAccess {
  versionId: string;
  /** Null when the version is open to everyone, so its files keep addresses that caches can share. */
  key: string | null;
  readerBinding?: string;
  forApp?: true;
  sessionId?: string;
  thumbnailRenderer?: true;
}

/** Changes whenever the link is edited in a way that should end the previews opened through it. */
const linkFingerprint = (share: ShareRow) => sha256hex(JSON.stringify([share.policy, share.passcodeHash, share.versionId, share.expiresAt]));

export function previewReaderBinding(binding: string | null): string | undefined {
  return binding && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(binding) ? binding : undefined;
}

const no = async () => false, none = async () => null;
const stranger: AccessFacts = {
  signedIn: false, operator: false, creatorToken: false, creatorCookie: false, creatorRole: "viewer", linkPresented: false,
  tenantActive: async () => true, // checked before the key is read
  accountRole: none, managementRole: none, mainRole: none, mainOpen: no, openToEveryone: no, isGuest: no, viewerEdit: no, link: none, moderator: no, readsHistory: no,
};

/** The facts behind a key as they are now. Null when the link or passcode it was opened with no longer works. */
async function currentFacts(site: Site, grant: PreviewGrant): Promise<AccessFacts | null> {
  const { userId } = grant;
  if (grant.shareId) {
    const share = await getShare(grant.shareId);
    if (site.takenDownAt || share?.siteId !== site.id || !isLive(share) || linkFingerprint(share) !== grant.fingerprint) return null;
    // The fingerprint covers the passcode this key was opened with.
    if (await linkDenial(share, linkVisitor(userId ? { userId } : null, none))) return null;
    return { ...stranger, signedIn: Boolean(userId), linkPresented: true, link: async () => share };
  }
  if (grant.mainPasscodeId) return (await activeMainPasscode(site))?.id === grant.mainPasscodeId ? { ...stranger, mainRole: async () => "viewer" } : null;

  const anonymous = site.tenantId === "anonymous" && !site.ownerId, proves = (hash: string | undefined | null, secret: string | null) => Boolean(secret) && hash === sha256hex(secret!);
  return {
    ...stranger,
    signedIn: Boolean(userId),
    operator: proves(grant.operator, config.publishApiToken),
    creatorToken: anonymous && proves(grant.editTokenHash, site.editToken),
    creatorCookie: anonymous && proves(grant.anonOwnerHash, site.anonOwnerId),
    creatorRole: policy.anonymousSites === "read-only" ? "viewer" : "owner",
    accountRole: () => accountSiteRole(site, userId ? { userId } : null),
    managementRole: async () => {
      const user = grant.management && userId ? await getUser(userId) : null;
      const holds = user && (grant.management === "platform-admin" ? isAdminUser(user) : await memberRole(site.tenantId, user.id) === "admin");
      return holds ? grant.management! : null;
    },
    mainRole: () => mainSharingRole(site, userId),
    mainOpen: () => mainSharingActive(site),
    openToEveryone: async () => Boolean(await everyoneRole(site.id)),
    isGuest: () => isGuestUser(userId),
    readsHistory: role => databaseRoleAllows(role, "site.history.read"),
  };
}

const signedInStill = (id: string, userId: string) => assertSessionCurrent(rbacQuery, { id, userId }).then(() => true, () => false);
const openToAll = async (site: Site) => !site.takenDownAt && site.visibility !== "private" && await mainSharingActive(site);

async function stillOpens(request: Request, site: Site, grant: PreviewGrant): Promise<boolean> {
  const { versionId, userId } = grant;
  if (grant.publicReader) {
    const projected = await publicationPolicy.readerSite(request, site);
    return await openToAll(site) && await openToAll(projected) && readerVersionAllowed(projected, versionId) &&
      await publicationPolicy.allowsVersion(projected, versionId) && await canReadVersion(request, projected, versionId);
  }
  if (userId && !(grant.sessionId && await signedInStill(grant.sessionId, userId))) return false;
  if (grant.receiptShareId && !(userId && await receiptShare(site, versionId, userId, grant.receiptShareId))) return false;
  const facts = await currentFacts(site, grant);
  return facts !== null && (await decideVersions(site, facts))(versionId);
}

async function reopen(request: Request, site: Site, key: string, sameSession: boolean): Promise<PreviewAccess | null> {
  const grant = await readScopedPreviewKey(key, site);
  if (!grant) return null;
  const { versionId, readerBinding, forApp, sessionId } = grant, asked = new URL(request.url).searchParams.get("v");
  if ((asked && asked !== versionId) || (await getVersion(versionId))?.siteId !== site.id) return null;
  if (sameSession) {
    const session = await resolveSession(request);
    if (!session || session.id !== sessionId || session.userId !== grant.userId) return null;
  }
  if (grant.renderer) return !sameSession && await thumbnailCaptureCurrent(site, versionId) ? { versionId, key, readerBinding, thumbnailRenderer: true } : null;
  return await stillOpens(request, site, grant) ? { versionId, key, readerBinding, forApp, sessionId } : null;
}

/** With a key, checks that it still opens. Without one, decides from the request and issues a key if the files need it. */
export async function authorizePreview(request: Request, stored: Site, key: string | null, sameSession = false, readerBinding?: string, forApp?: true): Promise<PreviewAccess | null> {
  if (stored.deletedAt || !await tenantActive(stored.tenantId)) return null;
  if (key) return reopen(request, stored, key, sameSession);

  const site = await publicationPolicy.readerSite(request, stored), session = await resolveSession(request);
  const link = await requestShareAccess(request, site, session);
  const versionId = new URL(request.url).searchParams.get("v") || link?.versionId || site.currentVersionId, version = await getVersion(versionId);
  if (version?.siteId !== site.id || !await publicationPolicy.allowsRequestVersion(request, site, versionId)) return null;
  const direct = (await readableVersionFilter(request, site, session))(versionId);
  const receipt = direct || shareTokenFromRequest(request) ? null : await sessionReceiptShare(site, versionId, session);
  if (!direct && !receipt) return null;

  const nobody = { versionId, readerBinding, forApp, shareId: null, userId: null, anonOwnerHash: null, fingerprint: "" };
  if (!version.packageMeta && !link && versionId === site.currentVersionId && await openToAll(site) && await publicationPolicy.allowsVersion(site, versionId)) {
    return { versionId, readerBinding, key: readerBinding ? await mintScopedPreviewKey(site, { ...nobody, publicReader: true }) : null };
  }
  const access = await readAccess(request, site, session);
  const management = await managementRole(request, site, session) ?? (await resolveAdmin(request, session) ? "platform-admin" : null);
  if (management && access !== "admin") {
    await recordRbacAudit(rbacQuery, site.tenantId, auditor(session), "site.read", site.id, managementReason(request) ?? "Administrative preview");
  }
  const { source } = await resolveAuthority(resolveViewer(request, session), site), anonId = anonIdFromRequest(request);
  const share = link && readerVersionAllowed(site, versionId, link.versionId) ? link : receipt;
  const grant: PreviewGrant = {
    ...nobody,
    userId: session?.userId ?? null,
    sessionId: session?.id,
    anonOwnerHash: anonId && sha256hex(anonId),
    ...(share && { shareId: share.id, fingerprint: linkFingerprint(share) }),
    receiptShareId: receipt?.id,
    mainPasscodeId: source === "main" ? (await admittedMainPasscode(request, site))?.id : undefined,
    management: management === "platform-admin" || management === "tenant-admin" ? management : undefined,
    editTokenHash: source === "anonymous-token" ? sha256hex(site.editToken) : undefined,
    operator: isAdmin(request) ? sha256hex(config.publishApiToken) : undefined,
  };
  return { versionId, readerBinding, sessionId: session?.id, key: await mintScopedPreviewKey(site, grant) };
}
