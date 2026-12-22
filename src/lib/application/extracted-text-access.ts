import { EditForbiddenError } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { retrievalLimits } from "@/lib/config";
import type { Session, Site } from "@/lib/types";

export async function mayReadSourceText(request: Request, site: Site, session: Session | null): Promise<boolean> {
  if (retrievalLimits.searchSourceFiles) return true;
  try {
    await requirePermission(request, site, "site.source.export", session, false);
    return true;
  } catch (error) {
    if (!(error instanceof EditForbiddenError)) throw error;
    return false;
  }
}
