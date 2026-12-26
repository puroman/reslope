import { canSelectOrganization, type ScopePreview, type ScopeSettings, type SharingPreview } from "@reslope/contracts/sharing-policy";
import { z } from "zod";
import { errorResponse, privateJson } from "@/lib/api-http";
import { readableTo } from "@/lib/application/account/filing";
import { commitSharing, followedPolicySchema, sharingSession } from "@/lib/application/sharing-input";
import { requirePermission } from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { isGuestUser } from "@/lib/guest";
import { followedSharing, setMainLink } from "@/lib/main-link";
import type { RbacQuery } from "@/lib/rbac-store";
import { changeScope, countExcluded, moveSites, readScope, sitesInScope, type ScopeContext } from "@/lib/sharing/scopes";
import { auditor } from "@/lib/token-powers";
import type { Session } from "@/lib/types";

const changeSchema = z.object({
  enabled: z.boolean(),
  policy: followedPolicySchema.optional(),
  confirmation: z.string().optional(),
  deleteFolder: z.boolean().optional(),
}).strict();

const contextFor = (request: Request, q: RbacQuery, session: Session): ScopeContext => ({
  userId: session.userId, now: Date.now(),
  ownerIsGuest: () => isGuestUser(session.userId, q),
  followed: (site, moved) => followedSharing(q, site, moved),
  assertMayShare: async site => { await requirePermission(request, site, "site.sharing.manage", session, false); },
  mayRead: readableTo(request, session),
  setMainLink: (site, policy, origin) => setMainLink(q, site, policy, origin, auditor(session)),
});

export async function getScope(request: Request, folderId: string | null): Promise<ScopeSettings> {
  const { userId } = await sharingSession(request), { name, stored } = await readScope(rbacQuery, userId, folderId);
  const [user] = await rbacQuery("SELECT tenant_id FROM users WHERE id=$1", [userId]);
  const organization = canSelectOrganization(user?.tenant_id as string | null);
  const rows = await sitesInScope(rbacQuery, userId, folderId);
  const count = (key: string, value: string) => rows.filter(row => row[key] === value).length;
  return {
    canSelectOrganization: organization,
    emailDomains: [...config.allowedEmailDomains],
    enabled: stored?.enabled ?? false,
    revision: stored?.revision ?? 0,
    policy: stored?.policy ?? { audience: organization ? "tenant" : "private", comments: true },
    url: stored?.enabled ? `/c/${stored.token}` : null,
    name: name ?? "My entire collection",
    folderId,
    eligible: rows.length,
    following: stored ? count("sharing_source_id", stored.id) : 0,
    custom: count("sharing_source", "manual"),
    folders: count("sharing_source", "folder"),
    excluded: await countExcluded(rbacQuery, userId, folderId, rows),
  };
}

export async function scopeChange(request: Request, folderId: string | null, input: unknown): Promise<ScopePreview> {
  const change = changeSchema.parse(input);
  return commitSharing(request, (q, session) => changeScope(q, folderId, change, contextFor(request, q, session)));
}

export async function moveSharing(request: Request, slugs: string[], folderId: string | null, confirmation?: string): Promise<SharingPreview> {
  return commitSharing(request, (q, session) => moveSites(q, slugs, folderId, confirmation, contextFor(request, q, session)));
}

export async function GET(request: Request): Promise<Response> {
  try {
    return privateJson(await getScope(request, new URL(request.url).searchParams.get("folderId") || null));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { folderId, ...change } = z.object({ folderId: z.string().min(1).nullable() }).passthrough().parse(await request.json());
    return privateJson(await scopeChange(request, folderId, change));
  } catch (error) {
    return errorResponse(error);
  }
}
