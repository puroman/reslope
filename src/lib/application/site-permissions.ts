import { anonymousEditCookie } from "@/lib/anonymous-access";
import { errorResponse, json } from "@/lib/api-http";
import { permissionsForRole, resolveAuthority, resolveViewer } from "@/lib/authz";
import { getSiteBySlug } from "@/lib/db-sites";
import { assertMutationOrigin } from "@/lib/request-auth";
import { authorityPermissions } from "@/lib/role-bindings";
import { resolveSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";

type Context = { params: Promise<{ slug: string }> };
const missing = () => json({ error: "site not found" }, 404);

async function permissions(request: Request, context: Context, remember: boolean) {
  try {
    const { slug } = await context.params;
    const site = await getSiteBySlug(slug);
    if (!site?.currentVersionId || site.deletedAt) return missing();
    if (remember) await assertMutationOrigin(request, site);
    const session = await resolveSession(request);
    const viewer = resolveViewer(request, session);
    const authority = await resolveAuthority(viewer, site);
    if (!await canReadSite(request, site, session, true, authority)) return missing();
    const grants = await authorityPermissions(authority);
    const response = json({ permissions: permissionsForRole(viewer, site, grants) });
    if (remember && authority.source === "anonymous-token") {
      response.headers.append("set-cookie", anonymousEditCookie(request, slug, viewer.editToken));
    }
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = (request: Request, context: Context) => permissions(request, context, false);
export const POST = (request: Request, context: Context) => permissions(request, context, true);
