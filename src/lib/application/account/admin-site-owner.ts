import { z } from "zod";
import { adminChange, requireAdminWrite } from "../../admin";
import { errorResponse, json, readBodyWithinUploadLimit } from "../../api-http";
import { apiAuditContext } from "../../audit";
import { getUserByVerifiedEmail } from "../../db-accounts";
import { getSiteBySlug } from "../../db-sites";
import { createId } from "../../metadata-model";
import { checkRateLimit } from "../../ratelimit";
import { ANONYMOUS_TENANT, INIT_TENANT } from "../../rbac";
import { memberRole } from "../../rbac-access";
import { claimSiteRecorded } from "../../sites";

const recipient = z.object({ email: z.string().trim().email().max(254), userId: z.string().optional() });
const missing = (resource: "site" | "user") => json(resource === "site" ? { error: "site not found" }
  : { error: "An active account with this verified email must sign in first", code: "user_not_found" }, 404);
const conflict = (error: string) => json({ error, code: "already_owned" }, 409);

async function assign(request: Request, params: Promise<{ slug: string }>) {
  checkRateLimit(request);
  await requireAdminWrite(request);
  const input = await readBodyWithinUploadLimit(request, 4096);
  const { email, userId } = recipient.parse(await input.json());
  const site = await getSiteBySlug((await params).slug);
  if (!site || site.deletedAt) return missing("site");
  if (site.ownerId) return conflict("This site already has an owner");
  const destination = site.tenantId === ANONYMOUS_TENANT ? INIT_TENANT : site.tenantId;
  return adminChange(request, async (_, { kind: actorKind, userId: actorUserId, tokenId }) => {
    const owner = await getUserByVerifiedEmail(email, userId);
    if (!owner || owner.disabledAt) return missing("user");
    if (!await memberRole(destination, owner.id)) return json({ error: "The new owner must be an active member of the destination tenant" }, 403);
    const audit = apiAuditContext(request, { kind: "admin", userId: actorUserId, anonId: null });
    const updated = await claimSiteRecorded(site.id, owner.id, audit, {
      id: createId("adm"), actorKind, actorUserId, tokenId, action: "site.assign_owner", targetKind: "site",
      targetId: site.id, reason: "Assigned owner: " + owner.id, ip: audit.ip, createdAt: Date.now(),
    });
    return updated ? json({ ok: true, ownerId: owner.id }) : conflict("The site was assigned or deleted concurrently");
  });
}

export const POST = (request: Request, { params }: { params: Promise<{ slug: string }> }) => assign(request, params).catch(errorResponse);
