import { assertNotWorkspaceSnapshot } from "@/lib/template-library/snapshot";
import type { LifecycleChange } from "@reslope/contracts/artifact-status";
import { auditRow, type AuditContext } from "@/lib/audit";
import { readableReplacement } from "@/lib/artifact-status";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { writeCommitAudit } from "@/lib/publication-commit";
import { config } from "@/lib/config";
import { toSite } from "@/lib/metadata-model";
import { BadRequestError } from "@/lib/errors";
import { recordRbacAudit } from "@/lib/rbac-access";
import { auditor } from "@/lib/token-powers";
import type { AuditAction, Site } from "@/lib/types";

export class LifecycleConflict extends Error {
  readonly statusCode = 409;
  constructor(readonly site: Site) { super("Artifact status changed. Refresh before trying again."); }
}

const actions = {
  active: "lifecycle.restore",
  retired: "lifecycle.retire",
  superseded: "lifecycle.supersede",
} as const satisfies Record<LifecycleChange["state"], AuditAction>;

export async function setArtifactLifecycle(siteId: string, change: LifecycleChange, context: AuditContext & { authorizationRequest: Request }) {
  const request = context.authorizationRequest;
  if (!request) throw new Error("authorizationRequest is required to change artifact lifecycle");
  return withPermissionCommit(request, siteId, "site.lifecycle.manage", async (q, source, session) => {
    const targetSlug = change.state === "superseded" ? change.replacementSlug : null;
    if (targetSlug === source.slug) throw new BadRequestError("An artifact cannot replace itself");
    const rows = await q(`SELECT * FROM sites WHERE (id=$1 OR slug=$2) AND deleted_at IS NULL ORDER BY id${config.dbDriver === "postgres" ? " FOR UPDATE" : ""}`, [siteId, targetSlug]);
    const row = rows.find(candidate => candidate.id === siteId);
    if (!row) throw Object.assign(new Error("Site not found"), { statusCode: 404 });
    const current = toSite(row);
    let replacementId: string | null = null;
    if (targetSlug) {
      const targetRow = rows.find(candidate => candidate.slug === targetSlug);
      const target = targetRow ? toSite(targetRow) : null;
      const unavailable = () => Object.assign(new Error("Replacement artifact not found"), { statusCode: 404 });
      if (!target || !await readableReplacement(q, current, target, session, request.url)) throw unavailable();
      replacementId = target.id;
    }

    const reason = change.state === "active" ? null : change.reason?.trim() || null;
    const draft = (change.state === "active" ? change.draft : undefined) ?? Boolean(current.draft);
    if (current.lifecycleState === change.state && current.lifecycleReason === reason && current.lifecycleReplacementId === replacementId && current.draft === draft) return current;
    if (current.lifecycleRevision !== change.expectedRevision) throw new LifecycleConflict(current);
    if (draft && current.officialVersionId) throw new BadRequestError("Clear the official designation before marking the artifact as a draft");
    await assertNotWorkspaceSnapshot(q, siteId);
    const [updated] = await q("UPDATE sites SET lifecycle_state=$1,lifecycle_reason=$2,lifecycle_replacement_id=$3,draft=($4=1),lifecycle_revision=lifecycle_revision+1 WHERE id=$5 RETURNING *", [change.state, reason, replacementId, Number(draft), siteId]);
    await writeCommitAudit(q, auditRow(context, siteId, null, actions[change.state]));
    await recordRbacAudit(q, current.tenantId, auditor(session), "site.lifecycle.change", siteId, JSON.stringify({
      previousState: current.lifecycleState, state: change.state, reason, replacementId, draft,
    }));
    return toSite(updated);
  });
}
