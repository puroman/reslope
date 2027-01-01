import { auditRow, type AuditContext } from "@/lib/audit";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { writeCommitAudit } from "@/lib/publication-commit";
import { changeOfficial } from "@/lib/sharing/official";
import { assertMayPublish, followOfficial } from "@/lib/site-publishing";

export async function setOfficialVersion(siteId: string, versionId: string | null, audit: AuditContext & { authorizationRequest: Request }, expectedRevision?: number) {
  if (!audit.authorizationRequest) throw new Error("authorizationRequest is required to designate an official version");
  return withPermissionCommit(audit.authorizationRequest, siteId, "site.version.official.manage", async (q, site, session) => {
    await assertMayPublish(q, site, session, versionId);
    const now = Date.now(), previous = site.officialVersionId ?? null;
    const changed = await changeOfficial(q, site, versionId, { by: audit.actor.userId ?? audit.actor.anonId, now, expectedRevision });
    if (changed) await followOfficial(q, changed, previous, session, now);
    if (changed) await writeCommitAudit(q, auditRow(audit, siteId, versionId ?? previous, versionId ? "official.set" : "official.clear"), now);
    return { ...(changed ?? site), previousOfficialVersionId: previous };
  }, { lockSite: true });
}
