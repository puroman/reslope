import { canSelectOrganization } from "@reslope/contracts/sharing-policy";
import { z } from "zod";
import { errorResponse, privateJson } from "@/lib/api-http";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { describePermissions, requireVisiblePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { changeMainLink, followedSharing, getSiteSharing, siteViewerAccess } from "@/lib/main-link";
import { managedMainPasscode } from "@/lib/main-passcode";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { sharingPolicySchema } from "@/lib/application/sharing-input";
import { SharingRuleError } from "@/lib/sharing/links";
import type { MainLinkChange } from "@/lib/sharing/main";
import { auditor } from "@/lib/token-powers";

type Context = { params: Promise<{ slug: string }> };
const NOT_FOUND = "Document not found";
const changeSchema = z.object({
  action: z.enum(["custom", "follow", "stop", "reset-passcode"]),
  policy: sharingPolicySchema.optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  expectedFollow: z.object({
    policy: sharingPolicySchema, source: z.enum(["default", "folder", "all"]), sourceId: z.string().nullable(),
  }).strict().optional(),
}).strict().refine(change => change.action === "follow" || !change.expectedFollow, "expectedFollow belongs to the action follow");

async function managedSite(request: Request, context: Context) {
  const site = await getSiteBySlug((await context.params).slug);
  if (!site || site.deletedAt) throw new SharingRuleError(NOT_FOUND, 404);
  await requireVisiblePermission(request, site, "site.sharing.manage", NOT_FOUND);
  return site;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const site = await managedSite(request, context), session = await resolveSession(request);
    const [facts] = await rbacQuery(
      `SELECT t.name,(SELECT tenant_id FROM users WHERE id=$2) AS viewer_tenant,
         (SELECT COUNT(*) FROM site_shares WHERE site_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$3)) AS links,
         (SELECT COUNT(*) FROM role_bindings WHERE resource_site_id=$1) +
         (SELECT COUNT(*) FROM app_invitations WHERE site_id=$1 AND (joined_at IS NOT NULL OR expires_at>$3)) AS members
         FROM sites s LEFT JOIN tenants t ON t.id=s.tenant_id WHERE s.id=$1`,
      [site.id, session?.userId ?? null, Date.now()],
    );
    return privateJson({
      ...await getSiteSharing(site),
      viewerAccess: await siteViewerAccess(site),
      passcode: await managedMainPasscode(site.id),
      organization: { name: String(facts?.name ?? ""), canSelect: canSelectOrganization(facts?.viewer_tenant as string | null, site.tenantId) },
      follow: site.ownerId ? await followedSharing(rbacQuery, site) : null,
      links: Number(facts?.links ?? 0),
      members: Number(facts?.members ?? 0),
      canStop: (await describePermissions(request, site)).canManageAdmins,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export function siteSharingChange(request: Request, siteId: string, change: MainLinkChange) {
  return withPermissionCommit(request, siteId, change.action === "stop" ? "site.admins.manage" : "site.sharing.manage", async (q, site, session) => {
    await assertMutationOrigin(request, site);
    return changeMainLink(q, site, change, auditor(session));
  });
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const site = await managedSite(request, context);
    const state = await siteSharingChange(request, site.id, changeSchema.parse(await request.json()));
    return privateJson({ ...state, passcode: await managedMainPasscode(site.id) });
  } catch (error) {
    return errorResponse(error);
  }
}
