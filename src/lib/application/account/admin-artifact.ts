import { recordAdminAction, requireAdmin, requireAdminWrite } from "@/lib/admin";
import { administering } from "@/lib/administered-site";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import * as links from "@/lib/application/share-item";
import * as invitations from "@/lib/application/share-grants";
import * as mainLink from "@/lib/application/main-sharing";
import * as shares from "@/lib/application/shares";
import * as sharing from "@/lib/application/sharing";
import { sentVersion, siteMissing, versionMissing } from "@/lib/application/source-export";
import { listBindings, mutateBinding } from "@/lib/authorization";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { managementReason } from "@/lib/management-reason";
import { checkRateLimit } from "@/lib/ratelimit";
import { tenantActive } from "@/lib/rbac-access";
import { getSiteView } from "@/lib/sites";
import type { AdminAction, Site } from "@/lib/types";

/**
 * Somebody else's artifact, for an administrator of the server who gives a reason. The only addresses that serve a personal
 * token with a reason: the everyday ones refuse it. The record is saved first, and without it nothing is read or changed.
 */
type Context<Names extends string> = { params: Promise<Record<Names, string>> };
type Work<Names extends string> = (request: Request, context: Context<Names>, site: Site) => Promise<Response>;

function administered<Names extends string>(action: AdminAction, work: Work<Names | "slug">) {
  return async (request: Request, context: Context<Names | "slug">): Promise<Response> => {
    try {
      checkRateLimit(request);
      const actor = await (request.method === "GET" ? requireAdmin : requireAdminWrite)(request, "artifacts"), reason = managementReason(request);
      if (!reason) return json({ code: "reason_required", error: "Give a reason of at most 500 characters in X-Management-Reason" }, 400);
      const { slug } = await context.params as Record<"slug", string>, site = await getSiteBySlug(slug);
      if (!site || site.deletedAt || !await tenantActive(site.tenantId)) return siteMissing();
      await recordAdminAction(request, actor, action, { id: site.id, kind: "site" }, reason);
      return await administering(request, site.id, () => work(request, context, site));
    } catch (error) {
      return errorResponse(error);
    }
  };
}
const seen = <Names extends string>(work: Work<Names | "slug">) => administered<Names>("site.access_view", work);
const changed = <Names extends string>(work: Work<Names | "slug">) => administered<Names>("site.access_change", work);

/** The current version as it was uploaded, or the one that `version` names. */
export const download = administered("site.download", async (request, _context, { slug }) => {
  const view = await getSiteView(slug, new URL(request.url).searchParams.get("version") || undefined);
  return view ? sentVersion(view.site, view.version) : versionMissing();
});

export const readSharing = seen(sharing.GET), changeSharing = changed(sharing.PUT);
export const readMainLink = seen(mainLink.GET), changeMainLink = changed(mainLink.PUT);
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
