import { z } from "zod";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import { apiAuditContext, recordSiteAudit } from "@/lib/audit";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { describePermissions, requireVisiblePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { detachMainLink, getSiteSharing, setMainLink, setSiteViewerAccess, siteViewerAccess } from "@/lib/main-link";
import { publicationEffect } from "@/lib/publication-effect-context";
import { assertMutationOrigin } from "@/lib/request-auth";
import { accessSummary, teamAudience } from "@/lib/sharing-access";
import { SharingRuleError } from "@/lib/sharing/links";
import { readExpected } from "@/lib/sharing/main";
import { getSiteView, siteUrl } from "@/lib/sites";
import { policy as settings } from "@/lib/settings";
import { auditor } from "@/lib/token-powers";
import type { Site } from "@/lib/types";
import { viewerAccessChoices, type ViewerAccessChoice } from "@reslope/contracts/sharing-policy";
import { readSharePanel } from "./account/share-panel";

type Context = { params: Promise<{ slug: string }> };
export const accessLevels = z.enum(["public", "unlisted", "private", "team"]);
const changeSchema = z.object({
  visibility: accessLevels.optional(), viewerAccess: z.enum(viewerAccessChoices).optional(), expectedRevision: z.number().int().nonnegative().optional(),
}).strict()
  .refine(change => change.visibility || change.viewerAccess, "Choose a visibility or viewerAccess");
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
    const { policy: { audience }, revision } = await getSiteSharing(site);
    return privateJson({
      siteId: site.id, visibility: site.visibility, ...await accessSummary(audience, site.tenantId), url: siteUrl(slug),
      viewerAccess: await siteViewerAccess(site), revision,
      ...query.get("summary") === "1" ? await memberSummary(request, site) : {},
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    return json(await applySharing(request, slug, changeSchema.parse(await request.json())));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sets a main link by the access level that the CLI, MCP and publishing use. */
export const applySiteVisibility = async (request: Request, slug: string, visibility: AccessLevel) => {
  const { access, mainAudience, audienceLabel, url } = await applySharing(request, slug, { visibility });
  return { visibility, access: access!, mainAudience: mainAudience!, audienceLabel: audienceLabel!, url, independentLinksUnchanged: true };
};

/** Saves who may open the link and whether they may edit in one commit, so nobody gets in on a half-applied change. */
async function applySharing(request: Request, slug: string, { visibility, viewerAccess, expectedRevision }: z.infer<typeof changeSchema>) {
  const site = (await getSiteView(slug))?.site;
  if (!site) throw notFound();
  const { actor } = await requireVisiblePermission(request, site, "site.sharing.manage");
  await assertMutationOrigin(request, site);
  const audience = visibility && (visibility === "team" ? teamAudience(site.tenantId) : visibility === "unlisted" ? "anyone" : visibility);
  const access = audience && { visibility, ...await accessSummary(audience, site.tenantId) };
  const effect = publicationEffect.getStore();
  const viewers = await withPermissionCommit(request, site.id, "site.sharing.manage", async (q, current, session) => {
    const by = auditor(session);
    if (access) await effect?.check(q, current.currentVersionId);
    await readExpected(q, current, expectedRevision);
    const choice = viewerAccess && { viewerAccess: await setSiteViewerAccess(q, current, viewerAccess, by) };
    if (visibility === "team") await setMainLink(q, current, { audience: audience!, comments: settings.defaultComments }, { source: "manual", sourceId: null }, by);
    else if (audience) await detachMainLink(q, current, { audience }, by);
    if (access) await effect?.record(q, access);
    return choice;
  }, { lockSite: Boolean(effect) });
  await recordSiteAudit(site.id, "share", apiAuditContext(request, actor));
  return { ...access, ...viewers, url: siteUrl(slug), ...(access && { independentLinksUnchanged: true }) };
}
