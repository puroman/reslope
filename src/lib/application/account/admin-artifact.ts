import { z } from "zod";
import { recordAdminAction, requireAdmin, requireAdminWrite, tokenAdmin, type AdminActor } from "@/lib/admin";
import { administering } from "@/lib/administered-site";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import * as links from "@/lib/application/share-item";
import * as invitations from "@/lib/application/share-grants";
import * as mainLink from "@/lib/application/main-sharing";
import * as shares from "@/lib/application/shares";
import * as sharing from "@/lib/application/sharing";
import { CHUNK_BYTES } from "@/lib/application/staged-upload";
import { sentVersion, siteMissing, versionFiles, versionMissing } from "@/lib/application/source-export";
import { listBindings, mutateBinding } from "@/lib/authorization";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { managementReason } from "@/lib/management-reason";
import { checkRateLimit } from "@/lib/ratelimit";
import { administersAnyTenant, artifactPower, tenantActive } from "@/lib/rbac-access";
import { resolveSession } from "@/lib/session";
import { getSiteView, listVersions } from "@/lib/sites";
import { personalTokenId } from "@/lib/token-powers";
import type { AdminAction, Session, Site } from "@/lib/types";

/**
 * Somebody else's artifact, for an administrator of the server who gives a reason. Who can open it is also for an administrator
 * of its workspace, with a personal token. The only addresses that serve a personal token with a reason: the everyday ones
 * refuse it. The record is saved first, and without it nothing is read or changed.
 */
type Context<Names extends string> = { params: Promise<Record<Names, string>> };
type Work<Names extends string> = (request: Request, context: Context<Names>, site: Site) => Promise<Response>;

/** For an administrator of a workspace, `administered` then asks whether the artifact belongs to it. */
async function manager(session: Session): Promise<AdminActor | null> {
  const { userId } = session;
  return await tokenAdmin(session, "artifacts")
    ?? (await administersAnyTenant(userId) ? { kind: "user", userId, tokenId: personalTokenId(session) } : null);
}

function administered<Names extends string = never>(action: AdminAction, work: Work<Names | "slug">, held?: typeof manager) {
  return async (request: Request, context: Context<Names | "slug">): Promise<Response> => {
    try {
      checkRateLimit(request);
      const actor = await (request.method === "GET" ? requireAdmin : requireAdminWrite)(request, "artifacts", held), reason = managementReason(request);
      if (!reason) return json({ code: "reason_required", error: "Give a reason of at most 500 characters in X-Management-Reason" }, 400);
      const { slug } = await context.params as Record<"slug", string>, site = await getSiteBySlug(slug);
      if (!site || site.deletedAt || !await tenantActive(site.tenantId)) return siteMissing();
      // The same answer as for an artifact that does not exist: nobody learns what other workspaces have.
      if (actor.tokenId && !await artifactPower(await resolveSession(request), site.tenantId)) return siteMissing();
      await recordAdminAction(request, actor, action, { id: site.id, kind: "site" }, reason);
      return await administering(request, site.id, () => work(request, context, site));
    } catch (error) {
      return errorResponse(error);
    }
  };
}
const seen = <Names extends string = never>(work: Work<Names | "slug">) => administered<Names>("site.access_view", work, manager);
const changed = <Names extends string = never>(work: Work<Names | "slug">) => administered<Names>("site.access_change", work, manager);

/** The current version as it was uploaded, or the one that `version` names. */
export const download = administered("site.download", async (request, _context, { slug }) => {
  const view = await getSiteView(slug, new URL(request.url).searchParams.get("version") || undefined);
  return view ? sentVersion(view.site, view.version) : versionMissing();
});

const part = z.object({
  version: z.string().optional(), path: z.string().optional(),
  offset: z.coerce.number().int().min(0).optional(), length: z.coerce.number().int().min(1).max(CHUNK_BYTES).optional(),
}).refine(({ path, version, offset, length }) => path === undefined ? offset === undefined && length === undefined : !!version, "path needs version; offset and length need path");
/** The same download for MCP, which takes no archive: the paths, then the bytes of one file at a time. */
export const files = administered("site.download", async (request, _context, { slug }) => {
  const { version, ...range } = part.parse(Object.fromEntries(new URL(request.url).searchParams)), view = await getSiteView(slug, version);
  return view ? privateJson(await versionFiles(view.site, view.version, range)) : versionMissing();
});

/** So that `version` of a download can be chosen. */
export const versions = administered("site.versions_view", async (_request, _context, { slug }) => {
  const all = await listVersions(slug);
  return all ? privateJson({ versions: all, currentVersionId: all.find(({ current }) => current)?.id ?? null }) : siteMissing();
});

export const readSharing = seen(sharing.GET), changeSharing = changed(sharing.PUT);
/** Also names the artifact: an administrator of a workspace cannot look it up in the list of all artifacts. */
export const readMainLink = seen<"slug">(async (request, context, { title, tenantId, ownerId, takenDownAt }) => {
  const answer = await mainLink.GET(request, context);
  return answer.ok ? privateJson({ ...await answer.json(), artifact: { title, tenantId, ownerId, takenDownAt } }) : answer;
});
export const changeMainLink = changed(mainLink.PUT);
export const listLinks = seen(shares.GET), createLink = changed(shares.POST);
export const changeLink = changed<"shareId">(links.PATCH), revokeLink = changed<"shareId">(links.DELETE);
export const invite = changed<"shareId">(invitations.POST), uninvite = changed<"shareId">(invitations.DELETE);

const grants = ({ id }: Site) => ({ type: "site" as const, id });
export const listRoles = seen(async (request, _context, site) => privateJson(await listBindings(request, grants(site))));
export const giveRole = changed(async (request, _context, site) =>
  privateJson(await mutateBinding(request, { ...await request.json(), resource: grants(site) })));
const editRole = (remove: boolean) => changed<"id">(async (request, context, site) => {
  const { id } = await context.params;
  const [row] = await rbacQuery("SELECT id FROM role_bindings WHERE id=$1 AND resource_site_id=$2", [id, site.id]);
  return row ? privateJson(await mutateBinding(request, await request.json(), id, remove)) : json({ error: "Resource not found" }, 404);
});
export const changeRole = editRole(false), takeRole = editRole(true);
