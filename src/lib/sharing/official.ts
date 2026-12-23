import { toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";
import { SharingRuleError } from "./links";

/** Points the artifact at its official version, or at none. An official version is no draft. */
export async function writeOfficial(q: RbacQuery, siteId: string, versionId: string | null, by: string | null, now: number): Promise<Site> {
  const [row] = await q(
    `UPDATE sites SET official_version_id=$2,official_set_at=$3,official_set_by=$4,official_revision=official_revision+1
       ${versionId ? ",lifecycle_revision=lifecycle_revision+CASE WHEN draft=TRUE THEN 1 ELSE 0 END,draft=FALSE" : ""}
      WHERE id=$1 RETURNING *`,
    versionId ? [siteId, versionId, now, by] : [siteId, null, null, null],
  );
  return toSite(row);
}

/** Returns the changed artifact, or null when the version already had that status. */
export async function changeOfficial(q: RbacQuery, site: Site, versionId: string | null, context: { by: string | null; now: number; expectedRevision?: number }): Promise<Site | null> {
  if (context.expectedRevision !== undefined && context.expectedRevision !== site.officialRevision)
    throw new SharingRuleError("Official version changed; refresh before trying again", 409);
  if (versionId && !(await q("SELECT id FROM versions WHERE id=$1 AND site_id=$2", [versionId, site.id])).length)
    throw new SharingRuleError("version not found", 404);
  if ((site.officialVersionId ?? null) === versionId) return null;
  return writeOfficial(q, site.id, versionId, context.by, context.now);
}
