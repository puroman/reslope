import { assertNotWorkspaceSnapshot } from "@/lib/workspace-snapshot";
import { errorResponse, json } from "@/lib/api-http";
import { apiAuditContext, recordSiteAudit } from "@/lib/audit";
import { AuthError, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent, currentSite } from "@/lib/authorized-commit";
import { requirePermission, requireVisiblePermission } from "@/lib/authz";
import { rbacTransaction } from "@/lib/db";
import { getUserByVerifiedEmail } from "@/lib/db-accounts";
import { assertMayOwn } from "@/lib/guest";
import { detachMainLink } from "@/lib/main-link";
import { recordRbacAudit } from "@/lib/rbac-access";
import { csrfSafe, resolveSession } from "@/lib/session";
import { couldReadSite } from "@/lib/share";
import { handOver } from "@/lib/hosted-sites/publishing";
import { SharingRuleError } from "@/lib/sharing/links";
import { clearGoogleDocsOwnership } from "@/lib/site-connectors";
import { getSiteView } from "@/lib/sites";
import { auditor } from "@/lib/token-powers";
import type { Session } from "@/lib/types";

type Context = { params: Promise<{ slug: string }> };

export async function DELETE(_request: Request, _context: Context) {
  return json({ error: "Transfer ownership to an active tenant member instead", code: "disown_disabled" }, 410);
}

function transfer(request: Request, session: Session | null, id: string, email: string) {
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const site = await currentSite(q, id, true);
    if (!site) throw new AuthError("Site no longer exists");
    const { actor } = await requirePermission(request, site, "site.owner.transfer", session);
    await assertNotWorkspaceSnapshot(q, id);
    const ownerId = (await getUserByVerifiedEmail(email))?.id;
    if (!ownerId) throw new SharingRuleError("No user with this email has signed in here, or the email is unverified", 404, "user_not_found");
    const [member] = await q(`SELECT m.user_id FROM authorization_tenant_members m
      JOIN users u ON u.id=m.user_id AND u.disabled_at IS NULL
      WHERE m.tenant_id=$1 AND m.user_id=$2`, [site.tenantId, ownerId]);
    if (!member) throw new EditForbiddenError("The new owner must be an active member of this tenant");
    await assertMayOwn(q, ownerId);

    const by = { ...auditor(session), userId: actor.userId };
    const record = (event: string, detail: string) => recordRbacAudit(q, site.tenantId, by, event, id, detail);
    if (site.ownerId !== ownerId) {
      for (const name of await clearGoogleDocsOwnership(q, id)) {
        await record("site.connector.google.disconnected", JSON.stringify({ name, reason: "owner_transfer" }));
      }
      await handOver(q, site, ownerId, Date.now());
    }
    await q("UPDATE sites SET owner_id=$1,edit_token='',anon_owner_id=NULL,updated_at=$2 WHERE id=$3", [ownerId, Date.now(), id]);
    await detachMainLink(q, { ...site, ownerId }, {}, null);
    await record("site.owner.transfer", ownerId);
    return { actor, ownerId };
  });
}

export async function POST(request: Request, { params }: Context) {
  try {
    if (!csrfSafe(request)) throw new AuthError("Cross-site request rejected");
    const view = await getSiteView((await params).slug);
    if (!view) return json({ error: "site not found" }, 404);
    const { site } = view;
    const session = await resolveSession(request);
    if (!site.ownerId && await couldReadSite(request, site, session)) {
      throw new EditForbiddenError("Add anonymous sites to your account in Settings before transferring ownership");
    }
    await requireVisiblePermission(request, site, "site.owner.transfer", undefined, session, false);
    const body = await request.json() as { email?: unknown } | null;
    const email = typeof body?.email === "string" && body.email.trim();
    if (!email) return json({ error: "email is required" }, 400);
    const { actor, ownerId } = await transfer(request, session, site.id, email);
    await recordSiteAudit(site.id, "transfer", apiAuditContext(request, actor));
    return json({ ok: true, ownerId }, 200);
  } catch (error) {
    return errorResponse(error);
  }
}
