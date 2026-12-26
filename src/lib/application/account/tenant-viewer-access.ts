import { viewerAccessChoices } from "@reslope/contracts/sharing-policy";
import { z } from "zod";
import { errorResponse, privateJson } from "@/lib/api-http";
import { commitSharing, sharingSession } from "@/lib/application/sharing-input";
import { setTenantViewerAccess, tenantViewerAccess } from "@/lib/main-link";
import { requireTenantManager, serverManager } from "@/lib/rbac-access";
import { auditor } from "@/lib/token-powers";

type Context = { params: Promise<{ workspaceId: string }> };
const changeSchema = z.object({ viewerAccess: z.enum(viewerAccessChoices) }).strict();

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { workspaceId: tenantId } = await context.params;
    await sharingSession(request);
    await requireTenantManager(request, tenantId);
    return privateJson(await tenantViewerAccess(tenantId));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const { workspaceId: tenantId } = await context.params;
    const { viewerAccess } = changeSchema.parse(await request.json());
    return privateJson(await commitSharing(request, async (q, session) => {
      await requireTenantManager(request, tenantId, session);
      const saved = await setTenantViewerAccess(q, tenantId, viewerAccess, auditor(session));
      await (await serverManager(request, tenantId, session))("sharing.viewer-access", viewerAccess);
      return saved;
    }));
  } catch (error) {
    return errorResponse(error);
  }
}
