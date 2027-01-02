import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { isActivated } from "@/lib/hosted-sites/publishing";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";

interface Publication {
  site: Site;
  versionId: string;
  official: boolean;
  creating: boolean;
  request: Request;
  q: RbacQuery;
  publishOfficial(): Promise<void>;
}

/**
 * A site with an address of its own shows its main link to visitors without an account as that address does: the official version, and no drafts.
 * A share link stands on its own, and people who signed in keep the versions that they could open before.
 */
async function officialOnly(request: Request, site: Site): Promise<boolean> {
  if (!site.ownerId || site.visibility === "private" || !config.hostedSites || !await isActivated(rbacQuery, site.id)) return false;
  const [{ isAdmin }, { resolveSession }, { requestShareAccess }] = await Promise.all([import("@/lib/auth"), import("@/lib/session"), import("@/lib/share")]);
  return !isAdmin(request) && !await resolveSession(request) && !await requestShareAccess(request, site, null);
}

// The default publisher exposes each version as soon as it commits.
// Reader and external projections can be replaced independently.
export const publicationPolicy = {
  readerSite: async (request: Request, site: Site): Promise<Site> =>
    site.officialVersionId && site.officialVersionId !== site.currentVersionId && await officialOnly(request, site) ? { ...site, currentVersionId: site.officialVersionId } : site,
  externalSite: async (site: Site) => site,
  allowsVersion: async (_site: Site, _versionId: string): Promise<boolean> => true,
  allowsRequestVersion: async (request: Request, site: Site, versionId: string): Promise<boolean> =>
    site.officialVersionId === versionId || !await officialOnly(request, site),
  async commitVersion(change: Publication) {
    if (change.official) await change.publishOfficial();
  },
};
