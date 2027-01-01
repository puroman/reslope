import type { StagedForkData } from "@/lib/data/fork";
import type { InsertAuditInput, InsertSiteInput, InsertVersionInput, VersionCommit } from "@/lib/metadata-model";
import { notifySiteVersion } from "@/lib/site-events";
import { captureEvent } from "@/lib/product-analytics";
import { assertUploadRules } from "@/lib/site-rules";

export async function insertSiteWithVersion(site: InsertSiteInput, version: InsertVersionInput, audit?: InsertAuditInput, forkData?: StagedForkData): Promise<void> {
  await assertUploadRules(site.id, version.id);
  await (await import("./authorized-commit")).commitAuthorizedCreation(site, version, audit, forkData);
  if (audit?.authorizationRequest) capturePublication("artifact_published", site.id, version, audit, site);
}

export async function commitVersion(siteId: string, version: InsertVersionInput, audit?: InsertAuditInput, expectedVersionId?: string): Promise<VersionCommit> {
  await assertUploadRules(siteId, version.id);
  const commit = await (await import("./authorized-commit")).commitAuthorizedVersion(siteId, version, audit, expectedVersionId);
  if (commit === "applied") notifySiteVersion(siteId, version.id);
  if (commit === "applied" && audit) capturePublication("artifact_version_created", siteId, version, audit);
  return commit;
}

function capturePublication(event: string, siteId: string, version: InsertVersionInput, audit: InsertAuditInput, site?: InsertSiteInput): void {
  captureEvent(event, {
    request: audit.authorizationRequest,
    userId: audit.actorUserId,
    anonId: audit.actorAnonId,
    ...(site ? { site: { ...site, tenantId: site.tenantId ?? null, currentVersionId: version.id } } : { siteId }),
    properties: {
      version_id: version.id, version_source: version.source, edit_method: audit.method,
      file_count: version.fileCount, byte_size: version.byteSize,
      ...(audit.sourceSiteId ? { forked_from_site_id: audit.sourceSiteId } : {}),
    },
  });
}
