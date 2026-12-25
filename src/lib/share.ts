import * as access from "./access";
import { recordAdminRead, resolveAdmin } from "./admin";
import { accessFacts, resolveViewer } from "./authz";
import { backgroundPasscode, backgroundShare, type PasscodeAdmission } from "./background-session";
import { safeEqual, secret, sha256hex } from "./crypto";
import { rbacQuery } from "./db";
import { getShareByTokenHash, recordSiteOpen } from "./db-shares";
import { getSite, getVersion } from "./db-sites";
import { isGuestUser } from "./guest";
import { isSecureRequest } from "./http";
import { managementReason } from "./management-reason";
import { sessionReceiptShare } from "./notifications/receipts";
import { captureEvent } from "./product-analytics";
import { publicationPolicy as publication } from "./publication-policy";
import { gatewayPeer } from "./ratelimit";
import { recordRbacAudit, tenantActive } from "./rbac-access";
import type { RbacQuery } from "./rbac-store";
import { everyoneRole } from "./role-bindings";
import { resolveSession } from "./session";
import { hashPasscode, passcodeProofExpiry, provePasscode } from "./sharing/passcodes";
import { auditor } from "./token-powers";
import type { Session, Share, ShareRow, Site } from "./types";

export { isLive } from "./access";
export { hashPasscode };
export const createShareToken = () => secret(24);
export const hashToken = sha256hex;

type Visit = { session?: Session | null; passcodeAttempt?: string | null };
type Admission = { ok: true; share: ShareRow } | { ok: false; reason: access.ShareDenial; share?: ShareRow };
const missing = (): Admission => ({ ok: false, reason: "notFound" });
const sessionFor = (request: Request, known?: Session | null) => known === undefined ? resolveSession(request) : known;

export function shareTokenFromRequest({ headers, url }: Request) {
  return headers.get("x-artifact-share") || new URL(url).searchParams.get("share");
}

export async function requestShareAccess(request: Request, site: Site, session?: Session | null) {
  const token = shareTokenFromRequest(request);
  if (!token && !backgroundShare(request)) return null;
  const result = await resolveShareAccess(request, token ?? "", { session });
  return result.ok && result.share.siteId === site.id ? result.share : null;
}

// Check the target before asking a visitor to sign in or enter a passcode.
export async function resolveShareAccess(request: Request, token: string, visit: Visit = {}): Promise<Admission> {
  const key = backgroundShare(request) ?? hashToken(token);
  const link = await getShareByTokenHash(key);
  if (!link || !access.isLive(link)) return missing();
  const target = await getSite(link.siteId);
  if (!target || target.deletedAt || target.takenDownAt || !await tenantActive(target.tenantId)) return missing();
  const visible = await publication.externalSite(target);
  const version = link.versionId || visible.currentVersionId;
  if (!version || !await publication.allowsVersion(target, version)) return missing();
  return sharePolicyAccess(request, link, visit);
}

export function linkVisitor(account: Pick<Session, "userId" | "guest"> | null,
  passcodeDenial: access.LinkVisitor["passcodeDenial"], query: RbacQuery = rbacQuery): access.LinkVisitor {
  const userId = account?.userId ?? null;
  return {
    userId, passcodeDenial,
    isGuest: async () => account?.guest || isGuestUser(userId),
    async isInvited(id) {
      const rows = await query(`SELECT g.share_id FROM users u JOIN share_grants g ON g.share_id=$1
        WHERE u.id=$2 AND (u.id=g.user_id OR
          (u.email_verified=TRUE AND u.email IS NOT NULL AND u.email<>'' AND g.email IS NOT NULL AND LOWER(u.email)=LOWER(g.email)))
        LIMIT 1`, [id, userId]);
      return rows.length > 0;
    },
  };
}

export async function sharePolicyAccess(request: Request, link: ShareRow, visit: Visit = {}): Promise<Admission> {
  const needsAccount = link.policy === "people" || link.policy === "login";
  const user = needsAccount ? await sessionFor(request, visit.session) : visit.session ?? null;
  const visitor = linkVisitor(user, async () => {
    if (!visit.passcodeAttempt) return await hasPasscodeCookie(request, link) ? null : "needsPasscode";
    const matches = safeEqual(hashPasscode(visit.passcodeAttempt), link.passcodeHash!);
    return matches ? null : "wrongPasscode";
  });
  const reason = await access.linkDenial(link, visitor);
  if (!reason) return { ok: true, share: link };
  return reason === "notFound" ? missing() : { ok: false, reason, share: link };
}

const field = (link: ShareRow) => "ah_pass_" + link.id + "=";
const subject = ({ id, passcodeHash }: ShareRow) => `share-passcode-cookie-v1|${id}|${passcodeHash}`;

export async function buildPasscodeCookie(request: Request, link: ShareRow) {
  const { proof, maxAge } = await provePasscode(rbacQuery, subject(link), Date.now());
  const parts = [field(link) + proof, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=" + maxAge];
  if (isSecureRequest(request)) parts.push("Secure");
  return parts.join("; ");
}

async function proofExpiry({ headers }: Request, link: ShareRow) {
  if (!link.passcodeHash) return null;
  const name = field(link);
  for (const pair of headers.get("cookie")?.split(";") ?? []) {
    const entry = pair.trim();
    if (entry.startsWith(name)) return passcodeProofExpiry(rbacQuery, entry.slice(name.length), subject(link), Date.now());
  }
  return null;
}

export async function capturePasscodeAdmission(request: Request, token: string | null): Promise<PasscodeAdmission | undefined> {
  if (!token) return;
  const link = await getShareByTokenHash(hashToken(token));
  if (!link?.passcodeHash || link.policy !== "passcode" || !access.isLive(link)) return;
  const expiresAt = await proofExpiry(request, link);
  if (expiresAt !== null) return { shareId: link.id, binding: sha256hex(link.passcodeHash), expiresAt };
}

export async function hasPasscodeCookie(request: Request, link: ShareRow) {
  const saved = backgroundPasscode(request);
  if (saved && saved.shareId === link.id && link.passcodeHash && saved.expiresAt > Date.now()
    && safeEqual(saved.binding, sha256hex(link.passcodeHash))) return true;
  return await proofExpiry(request, link) !== null;
}

export async function readAccess(request: Request, site: Site, session?: Session | null, audit = true, known?: access.Authority) {
  const account = await sessionFor(request, session);
  const facts = accessFacts(resolveViewer(request, account), site);
  const grant = known ?? await access.decideAuthority(site, facts);
  const result = await access.decideRead(site, facts, grant);
  if (audit && result === "admin") {
    if (grant.source === "management") {
      const reason = managementReason(request) ?? "";
      await recordRbacAudit(rbacQuery, site.tenantId, auditor(account), "site.read", site.id, reason);
    } else {
      const admin = await resolveAdmin(request, account);
      await recordAdminRead(request, admin!, site);
    }
  }
  return result;
}

export const canReadSite = async (...args: Parameters<typeof readAccess>) => (await readAccess(...args)) != null;

/** Whether this person could open the artifact if it were not taken down. Nobody else is told that it was. A share link does not count. */
export const couldReadSite = async (request: Request, site: Site, session?: Session | null) =>
  await canReadSite(request, { ...site, takenDownAt: null }, session, false) || await everyoneRole(site.id, true) !== null;

export async function readableVersionFilter(request: Request, site: Site, session?: Session | null) {
  const viewer = resolveViewer(request, await sessionFor(request, session));
  return access.decideVersions(site, accessFacts(viewer, site));
}

export async function canReadVersion(request: Request, site: Site, id: string, session?: Session | null) {
  const version = await getVersion(id);
  if (site.deletedAt || !version || site.id !== version.siteId) return false;
  if (!await tenantActive(site.tenantId) || !await publication.allowsRequestVersion(request, site, id)) return false;
  const accepts = await readableVersionFilter(request, site, session);
  if (accepts(id)) return true;
  // A supplied link must stand on its own. Only a return visit can use a receipt.
  if (shareTokenFromRequest(request)) return false;
  return !!await sessionReceiptShare(site, id, await sessionFor(request, session));
}

export async function readableForkVersion(request: Request, site: Site, session: Session | null, requested?: string) {
  if (site.takenDownAt) return null;
  const target = await publication.readerSite(request, site);
  if (!await canReadSite(request, target, session, false)) return null;
  const link = requested ? null : await requestShareAccess(request, target, session);
  const id = requested ?? link?.versionId ?? target.currentVersionId;
  return await canReadVersion(request, target, id, session) ? id : null;
}

export const CRAWLER_UA_RE = /bot[/\-;) ]|\bbot\b|spider|crawler|facebookexternalhit|prerender/i;

function diagnostic(error: unknown) {
  const { name, code, message }: Record<string, unknown> = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const allowed = ["Error", "TypeError", "RangeError", "AggregateError", "DatabaseError"];
  const timeout = /timeout exceeded when trying to connect|connection timeout|timeout acquiring a client/i;
  return {
    errorName: typeof name === "string" && allowed.includes(name) ? name : "UnknownError",
    code: typeof code === "string" && /^(?:[0-9A-Z]{5}|E[A-Z_]{2,30}|SQLITE_[A-Z_]{1,30})$/.test(code) ? code : undefined,
    reason: typeof message === "string" && timeout.test(message) ? "connection_timeout" : undefined,
  };
}

async function opened(request: Request, siteId: string, site: Site | undefined, session: Session | null,
  browser: string | null, version_id: string | null, shareId: string | null) {
  const entry = shareId === null ? "direct" : "share_link";
  try {
    const { headers } = request, agent = headers.get("user-agent");
    if (headers.has("next-router-prefetch") || CRAWLER_UA_RE.test(agent ?? "")) return;
    if (["sec-purpose", "purpose"].some(key => /prefetch|prerender|preview/i.test(headers.get(key) ?? ""))) return;
    const userId = session?.userId ?? null, anonId = userId ? null : browser;
    captureEvent("artifact_viewed", {
      request, userId, anonId, ...(site ? { site } : { siteId }),
      properties: { entry, ...(shareId !== null && { share_id: shareId }), version_id, is_owner: !!userId && userId === site?.ownerId },
    });
    const userAgent = agent?.slice(0, 300) ?? null;
    await recordSiteOpen({ shareId, siteId, userId, anonId, ip: gatewayPeer(request),
      userAgent: shareId === null ? userAgent || null : userAgent, viewedAt: Date.now() }, 30 * 60_000);
  } catch (cause) {
    const kind = shareId === null ? "direct" : "share";
    console.error(`[views] Failed to record ${kind} opening`, { siteId, ...diagnostic(cause) });
  }
}

export const logSiteOpen = (request: Request, site: Site, session: Session | null, anonId: string | null, versionId?: string) =>
  opened(request, site.id, site, session, anonId, versionId ?? site.currentVersionId, null);
export const logShareView = (request: Request, share: Share, session: Session | null, anonId: string | null, site?: Site, versionId?: string) =>
  opened(request, share.siteId, site, session, anonId, versionId ?? share.versionId ?? null, share.id);
