import { anonIdFromRequest } from "@/lib/anon";
import { errorResponse, json } from "@/lib/api-http";
import { AuthError, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { assertMayOwn } from "@/lib/guest";
import { toSite } from "@/lib/metadata-model";
import { tenantActive, recordRbacAudit } from "@/lib/rbac-access";
import { isTokenSession } from "@/lib/publish-token";
import { csrfSafe, resolveSession } from "@/lib/session";
import { moveRevision } from "@/lib/sharing/main";
import { destination, requireMembership, signedIn } from "@/lib/sign-in/accounts";
import { auditor } from "@/lib/token-powers";
import type { Session } from "@/lib/types";

const claimable = "owner_id IS NULL AND deleted_at IS NULL AND taken_down_at IS NULL AND tenant_id='anonymous'";

export async function GET(request: Request) {
  try {
    signedIn(await resolveSession(request));
    const browser = anonIdFromRequest(request);
    if (!browser || !await tenantActive("anonymous")) return json({ sites: [] });
    const sites = await rbacQuery(`SELECT id, slug, title FROM sites WHERE ${claimable} AND anon_owner_id=$1`, [browser]);
    return json({ sites });
  } catch (error) { return errorResponse(error); }
}

function transfer(session: Session, tenant: string, browser: string, ids?: string[]) {
  const owner = session.userId;
  return rbacTransaction(async query => {
    await assertSessionCurrent(query, session);
    await assertMayOwn(query, owner);
    const membership = await query(`SELECT 1 FROM tenants t
      JOIN authorization_tenant_members m ON t.id = m.tenant_id
      WHERE t.id=$1 AND t.disabled_at IS NULL AND m.user_id=$2`, [tenant, owner]);
    requireMembership(await tenantActive("anonymous"), membership.length > 0);
    if (ids?.length === 0) return [];
    const selection = ids ? `AND id IN (${ids.map((_, i) => "$" + (i + 5)).join(",")})` : "";
    const now = Date.now(), moved = (await query(`UPDATE sites SET tenant_id=$1, owner_id=$2, updated_at=$3, anon_owner_id=NULL, edit_token=''
      WHERE ${claimable} AND anon_owner_id=$4 ${selection} RETURNING *`,
      [tenant, owner, now, browser, ...(ids ?? [])])).map(toSite);
    for (const site of moved) {
      await query("UPDATE versions SET created_by=$2 WHERE created_by IS NULL AND site_id=$1", [site.id, owner]);
      await moveRevision(query, site, now);
      await recordRbacAudit(query, tenant, auditor(session), "site.claim.move", site.id, "anonymous to " + tenant);
    }
    return moved.map(site => site.slug);
  });
}

export async function POST(request: Request) {
  try {
    if (!csrfSafe(request)) throw new AuthError("Confirm ownership on this site");
    const session = signedIn(await resolveSession(request));
    const { tenantId, accountId, siteIds } = await request.json() ?? {};
    const target = destination(tenantId);
    if (target === null) return json({ error: "Select a tenant for these artifacts" }, 400);
    const browser = anonIdFromRequest(request);
    if (!browser) throw new EditForbiddenError("Return to the browser where you published");
    // Another tab can switch accounts between showing the destination and submitting it.
    if (!isTokenSession(session) && accountId !== session.userId) {
      return json({ error: "The signed-in account changed. Reload before adding artifacts." }, 409);
    }
    if (siteIds !== undefined || !isTokenSession(session)) {
      if (!Array.isArray(siteIds) || siteIds.some(id => typeof id !== "string")) return json({ error: "Select the artifacts to claim" }, 400);
    }
    const slugs = await transfer(session, target, browser, siteIds);
    return json({ adopted: slugs.length, slugs });
  } catch (error) { return errorResponse(error); }
}
