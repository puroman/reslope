import { assertCanCreate, assertPresentedBearerAlive } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { BadRequestError } from "@/lib/errors";
import { creationTenant } from "@/lib/rbac-access";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { getSiteView } from "@/lib/sites";
import type { UploadSession } from "@/lib/upload-session";

type Target = Pick<UploadSession, "targetSlug" | "tenantId">;
const notFound = (message: string) => Object.assign(new Error(message), { statusCode: 404 });
export const uploadGone = () => notFound("The upload session does not exist or has expired; please start again");

export async function assertUploadOrigin(request: Request, { targetSlug }: Target): Promise<void> {
  const view = targetSlug ? await getSiteView(targetSlug) : null;
  await assertMutationOrigin(request, view?.site);
}

/** An upload stays in the workspace it was started for. An update stays where the artifact is, whatever is named. */
export function assertSameWorkspace(request: Request, { targetSlug, tenantId }: Target): void {
  const named = request.headers.get("x-artifact-tenant");
  if (named && !targetSlug && named !== tenantId)
    throw new BadRequestError("This upload was started for another workspace. Leave the workspace out, or start a new upload in the one you want");
}

/** Checked for every file: rights can end while an upload is open. Opening it has already been audited. */
export async function authorizeUpload(request: Request, { targetSlug, tenantId }: Target, missing = "site not found"): Promise<void> {
  const actor = await resolveSession(request);
  await assertPresentedBearerAlive(request, actor);
  if (targetSlug) {
    const view = await getSiteView(targetSlug);
    if (!view) throw notFound(missing);
    await requirePermission(request, view.site, "site.content.edit", actor, false);
  } else {
    await assertCanCreate(request);
    await creationTenant(actor?.userId ?? null, tenantId);
  }
}
