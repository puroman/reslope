import { anonIdFromRequest } from "@/lib/anon";
import { errorResponse, json, privateJson, readOptionalJson } from "@/lib/api-http";
import { apiAuditContext, recordSiteAudit } from "@/lib/audit";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { requireVisiblePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { createShare, getShare, listShareRows } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { assertOwnerMayLink } from "@/lib/guest";
import { resolvePublicBase } from "@/lib/publish-skill";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertMutationOrigin } from "@/lib/request-auth";
import { createShareToken, hashToken, isLive } from "@/lib/share";
import { listGuests, newLinkTerms, SharingRuleError, type Guest, type LinkInput } from "@/lib/sharing/links";
import { getSiteView } from "@/lib/sites";
import type { Session, Share, ShareRow, Site } from "@/lib/types";

type SiteContext = { params: Promise<{ slug: string }> };
export type LinkContext = { params: Promise<{ slug: string; shareId: string }> };
type LinkWork<T> = (q: RbacQuery, site: Site, session: Session | null) => Promise<T>;

async function managedSite(request: Request, slug: string) {
  const view = await getSiteView(slug);
  if (!view) throw new SharingRuleError("site not found", 404);
  return { site: view.site, ...await requireVisiblePermission(request, view.site, "site.sharing.manage") };
}

/** Opens one link of an artifact for a change. `commit` rechecks the permission inside the transaction. */
export async function openLink(request: Request, context: LinkContext) {
  const { slug, shareId } = await context.params;
  const { site, actor } = await managedSite(request, slug);
  const share = await getShare(shareId);
  if (share?.siteId !== site.id) throw new SharingRuleError("share not found", 404);
  await assertMutationOrigin(request, site);
  const commit = async <T>(work: LinkWork<T>) => {
    const result = await withPermissionCommit(request, site.id, "site.sharing.manage", work);
    await recordSiteAudit(site.id, "share", apiAuditContext(request, actor));
    return result;
  };
  return { site, share: share as ShareRow, commit };
}

export async function readInput(request: Request): Promise<LinkInput> {
  const body = await readOptionalJson(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SharingRuleError("The request body must be a JSON object");
  return body as LinkInput;
}

export function presentLink(share: Share, grants: Guest[] = []) {
  const live = isLive(share);
  return {
    revision: share.revision ?? 0, mode: share.mode, versionId: share.versionId, id: share.id, policy: share.policy,
    label: share.label, source: share.source ?? null, hasPasscode: share.hasPasscode,
    createdAt: share.createdAt, expiresAt: share.expiresAt, revokedAt: share.revokedAt,
    live, status: live ? "live" : share.revokedAt === null ? "expired" : "revoked",
    grants, grantCount: grants.length,
  };
}

const linkUrl = (request: Request, token: string) => `${resolvePublicBase(request.headers).replace(/\/+$/, "")}/v/${token}`;

export async function GET(request: Request, context: SiteContext): Promise<Response> {
  try {
    const { site } = await managedSite(request, (await context.params).slug);
    const [links, guests] = await Promise.all([listShareRows(site.id), listGuests(rbacQuery, site.id)]);
    return privateJson({ shares: links.map(link => ({ ...presentLink(link, guests.get(link.id)), url: link.token ? linkUrl(request, link.token) : null })) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: SiteContext): Promise<Response> {
  try {
    const { site, actor, viewer } = await managedSite(request, (await context.params).slug);
    await assertMutationOrigin(request, site);
    const input = await readInput(request), token = createShareToken();
    const { share, passcode } = await withPermissionCommit(request, site.id, "site.sharing.manage", async (q, current) => {
      const { passcode, ...terms } = await newLinkTerms(q, site.id, input, { now: Date.now(), assertMayOffer: policy => assertOwnerMayLink(q, current, policy) });
      const share = await createShare({
        ...terms, id: createId("shr"), siteId: site.id, token, tokenHash: hashToken(token),
        source: input.source === "publish" ? "publish" : "manual",
        createdBy: viewer.session?.userId ?? null,
        createdAnonId: viewer.session ? null : anonIdFromRequest(request),
      });
      return { share, passcode };
    });
    await recordSiteAudit(site.id, "share", apiAuditContext(request, actor));
    return json({ share: presentLink(share), token, url: linkUrl(request, token), passcode }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
