import { createHash } from "node:crypto";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { z } from "zod";
import { errorResponse, privateJson } from "@/lib/api-http";
import { commitSharing, followedPolicySchema, sharingPolicySchema, sharingSession } from "@/lib/application/sharing-input";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { effectiveSharingDefault } from "@/lib/main-link";
import { memberRole, recordRbacAudit, requireTenantManager, serverManager } from "@/lib/rbac-access";
import { SharingRuleError } from "@/lib/sharing/links";
import { saveDefaultPolicy } from "@/lib/sharing/main";
import { auditor } from "@/lib/token-powers";
import type { Session } from "@/lib/types";

/** Whose default a request is about: the person's own, or the organization's, stored under an empty id. */
async function defaultOwner(request: Request, session: Session, tenantId: string, organization: boolean): Promise<string> {
  if (organization) await requireTenantManager(request, tenantId);
  else if (!await memberRole(tenantId, session.userId)) throw new SharingRuleError("Tenant not found", 404);
  return organization ? "" : session.userId;
}

/** The default with a revision that names all of it. A person chooses while looking at the workspace's default too. */
async function read(...about: Parameters<typeof effectiveSharingDefault>) {
  const { policy, tenantPolicy, inherited, configured } = await effectiveSharingDefault(...about);
  const seen = [inherited, policy.audience, policy.comments, tenantPolicy.audience, tenantPolicy.comments];
  return { policy, tenantPolicy, inherited, configured, revision: createHash("sha256").update(JSON.stringify(seen)).digest("base64url").slice(0, 16) };
}

export async function getSharingPreference(request: Request, tenantId: string, organization = false) {
  return read(rbacQuery, await defaultOwner(request, await sharingSession(request), tenantId, organization), tenantId);
}

export async function setSharingPreference(request: Request, tenantId: string, input: SharingPolicy | null, organization = false, expectedRevision?: string) {
  const policy = followedPolicySchema.nullable().parse(input);
  return commitSharing(request, async (q, session) => {
    const owner = await defaultOwner(request, session, tenantId, organization);
    // There may be no row of this person to lock yet, and the workspace's own default counts as well.
    if (config.dbDriver === "postgres") await q("SELECT id FROM tenants WHERE id=$1 FOR NO KEY UPDATE", [tenantId]);
    if (expectedRevision !== undefined && (await read(q, owner, tenantId)).revision !== expectedRevision) throw new SharingRuleError("This default has changed. Read it again.", 409);
    await saveDefaultPolicy(q, owner, tenantId, policy, Date.now());
    await recordRbacAudit(q, tenantId, auditor(session), "sharing.defaults", owner || tenantId, JSON.stringify(policy));
    if (organization && policy) await (await serverManager(request, tenantId, session))("sharing.defaults", `${policy.audience}, comments ${policy.comments ? "on" : "off"}`);
    return read(q, owner, tenantId);
  });
}

async function listOrganizations({ userId }: Session) {
  const rows = await rbacQuery(
    `SELECT t.id,t.name,t.disabled_at,CASE WHEN u.tenant_id=t.id THEN 1 ELSE 0 END AS home FROM tenant_members m
       JOIN tenants t ON t.id=m.tenant_id JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 ORDER BY t.name,t.id`,
    [userId],
  );
  const home = rows.find(row => Number(row.home) && row.id !== "anonymous");
  return {
    defaultTenant: home ? { id: home.id, name: home.name, disabledAt: home.disabled_at } : null,
    tenants: rows.filter(row => row.disabled_at === null).map(({ id, name }) => ({ id, name })),
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const tenantId = new URL(request.url).searchParams.get("tenantId");
    return privateJson(tenantId ? await getSharingPreference(request, tenantId) : await listOrganizations(await sharingSession(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const { tenantId, policy, expectedRevision } = z.object({ tenantId: z.string().min(1), policy: sharingPolicySchema.nullable(), expectedRevision: z.string().optional() }).strict().parse(await request.json());
    return privateJson(await setSharingPreference(request, tenantId, policy, false, expectedRevision));
  } catch (error) {
    return errorResponse(error);
  }
}
