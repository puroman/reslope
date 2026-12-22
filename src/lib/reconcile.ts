import { sweepCommentAttachments } from "@/lib/comments/attachments";
import { getSite, getVersion } from "@/lib/db-sites";
import { getUploadSessionRow } from "@/lib/db-uploads";
import { getCleanup } from "@/lib/storage";
import { sweepOrphans } from "@/lib/uploads/orphans";

const HOUR_MS = 60 * 60 * 1000;

export async function reconcileOrphans({ dryRun = false, graceMs = HOUR_MS }: { dryRun?: boolean; graceMs?: number } = {}) {
  const storage = getCleanup(), now = Date.now();
  const swept = await sweepOrphans({
    stored: () => storage.listStoredVersions(),
    version: getVersion,
    site: getSite,
    isUploading: async id => Boolean(await getUploadSessionRow(id)),
    remove: ({ siteId, versionId }) => storage.removeVersion(siteId, versionId),
  }, { dryRun, now, graceMs });
  const orphanContentObjects = await storage.reconcileContent?.(dryRun, now - graceMs);
  const attachments = await sweepCommentAttachments(dryRun);
  return { ...swept, errors: swept.errors + attachments.errors, ...(orphanContentObjects === undefined ? {} : { orphanContentObjects }) };
}
