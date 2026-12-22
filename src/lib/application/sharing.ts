import { z } from "zod";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import { apiAuditContext, recordSiteAudit } from "@/lib/audit";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { describePermissions, requireVisiblePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { detachMainLink, getSiteSharing, setMainLink } from "@/lib/main-link";
import { publicationEffect } from "@/lib/publication-effect-context";
import { assertMutationOrigin } from "@/lib/request-auth";
import { accessSummary, teamAudience } from "@/lib/sharing-access";
import { SharingRuleError } from "@/lib/sharing/links";
import { getSiteView, siteUrl } from "@/lib/sites";
import type { Site } from "@/lib/types";
import { readSharePanel } from "./account/share-panel";

type Context = { params: Promise<{ slug: string }> };
export const accessLevels = z.enum(["public", "unlisted", "private", "team"]);
type AccessLevel = z.infer<typeof accessLevels>;
const notFound = () => new SharingRuleError("site not found", 404);

async function memberSummary(request: Request, site: Site) {
  const { canManageGrants } = await describePermissions(request, site);
  const people = canManageGrants ? await rbacQuery(
    `SELECT u.id,COALESCE(u.display_name,u.email) AS name FROM users u
      WHERE u.id IN (SELECT subject_user_id FROM role_bindings WHERE resource_site_id=$1) ORDER BY u.id LIMIT 4`,
    [site.id],
  ) : [];
  return { canManageMembers: canManageGrants, members: people.slice(0, 3).map(({ id, name }) => ({ id, name })), moreMembers: people.length > 3 };
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params, query = new URL(request.url).searchParams;
    const site = (await getSiteView(slug))?.site;
    if (!site) throw notFound();
    if (query.get("panel") === "1") {
      const panel = await readSharePanel(request, site);
      if (!panel) throw notFound();
      return privateJson(panel);
    }
    await requireVisiblePermission(request, site, "site.sharing.manage");
    const { audience } = (await getSiteSharing(site)).policy;
    return privateJson({
      siteId: site.id, visibility: site.visibility, ...await accessSummary(audience, site.tenantId), url: siteUrl(slug),
      ...query.get("summary") === "1" ? await memberSummary(request, site) : {},
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    const { visibility } = z.object({ visibility: accessLevels }).strict().parse(await request.json());
    return json(await applySiteVisibility(request, slug, visibility));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sets a main link by the access level that the CLI, MCP and publishing use. */
export async function applySiteVisibility(request: Request, slug: string, visibility: AccessLevel) {
  const site = (await getSiteView(slug))?.site;
  if (!site) throw notFound();
  const { actor } = await requireVisiblePermission(request, site, "site.sharing.manage");
  await assertMutationOrigin(request, site);
  const audience = visibility === "team" ? teamAudience(site.tenantId) : visibility === "unlisted" ? "anyone" : visibility;
  const access = { visibility, ...await accessSummary(audience, site.tenantId) };
  const effect = publicationEffect.getStore();
  await withPermissionCommit(request, site.id, "site.sharing.manage", async (q, current, session) => {
    await effect?.check(q, current.currentVersionId);
    if (visibility === "team") await setMainLink(q, current, { audience, comments: true }, { source: "manual", sourceId: null }, session?.userId ?? null);
    else await detachMainLink(q, current, { audience });
    await effect?.record(q, access);
  }, { lockSite: Boolean(effect) });
  await recordSiteAudit(site.id, "share", apiAuditContext(request, actor));
  return { ...access, url: siteUrl(slug), independentLinksUnchanged: true };
}
