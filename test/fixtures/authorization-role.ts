import { resolveAuthority, type Viewer } from "@/lib/authz";
import type { Site } from "@/lib/types";

export const resolveRole = async (viewer: Viewer, site: Site) => {
  const decision = await resolveAuthority(viewer, site);
  return decision.role;
};
