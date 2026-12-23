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

// The default publisher exposes each version as soon as it commits.
// Reader and external projections can be replaced independently.
export const publicationPolicy = {
  readerSite: async (_request: Request, site: Site) => site,
  externalSite: async (site: Site) => site,
  allowsVersion: async (_site: Site, _versionId: string): Promise<boolean> => true,
  allowsRequestVersion: async (_request: Request, _site: Site, _versionId: string): Promise<boolean> => true,
  async commitVersion(change: Publication) {
    if (change.official) await change.publishOfficial();
  },
};
