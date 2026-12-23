import { maintainContentIndex } from "@/lib/retrieval/content-index";
import { pruneNotifications } from "@/lib/notifications/service";

import { afterResponse } from "@/lib/deferred-work";
import { expireAnonymousSitesJob, purgeDeletedSites } from "@/lib/admin";
import { pruneAuditLogsJob } from "@/lib/audit-retention";
import { pruneViewDetails } from "@/lib/view-retention";
import { config } from "@/lib/config";
import { rbacTransaction } from "@/lib/db";
import { pruneOauth } from "@/lib/db-accounts";
import { sweepExpiredSessions } from "@/lib/upload-session";
import { sweepCommentAttachments } from "@/lib/comments/attachments";
import { backfillThumbnails } from "@/lib/thumbnails";

let nextRun = 3600000;
export function __resetMaintenanceForTests(): void { nextRun = 3600000; }

async function cleanAttachments() {
  const { errors } = await sweepCommentAttachments();
  if (errors) console.error("[maintenance] comment image cleanup failed; retrying next tick", { errors });
}

export function maintenanceTick(now = Date.now()): void {
  if (now < nextRun) return;
  nextRun = now + 3600000;
  afterResponse(async () => {
    const jobs = [
      () => expireAnonymousSitesJob({ now }), () => purgeDeletedSites({ now }),
      () => sweepExpiredSessions(now), () => pruneOauth(now), () => pruneViewDetails(now),
      () => pruneAuditLogsJob({ now }),
      () => rbacTransaction(q => pruneNotifications(q, now, config.notificationRetentionDays)),
      () => maintainContentIndex(), () => backfillThumbnails({ limit: 40, budgetMs: 240000 }), cleanAttachments,
    ];
    await Promise.all(jobs.map(async run => {
      try { await run(); } catch (error) { console.error("[maintenance]", error); }
    }));
  });
}
