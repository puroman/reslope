import { gatewayPeer } from "./ratelimit";
import { insertAudit } from "@/lib/db-sites";
import { createId, type InsertAuditInput } from "@/lib/metadata-model";
import type { Actor, AuditAction, EditMethod } from "@/lib/types";

export interface AuditContext {
  authorizationRequest?: Request;
  privateCreation?: InsertAuditInput["privateCreation"];
  authorizeCommit?: InsertAuditInput["authorizeCommit"];
  actor: Actor;
  method: EditMethod;
  ip: string | null;
  userAgent: string | null;
}

export function auditRequestMeta(request: Request): { ip: string | null; userAgent: string | null } {
  return { ip: gatewayPeer(request), userAgent: request.headers.get("user-agent")?.substring(0, 512) || null };
}

export function apiAuditContext(request: Request, actor: Actor): AuditContext & { authorizationRequest: Request } {
  return { ...auditRequestMeta(request), authorizationRequest: request, method: "api", actor };
}

export function auditRow(ctx: AuditContext, siteId: string, versionId: string | null, action: AuditAction): InsertAuditInput {
  const { actor, method, ip, userAgent, authorizationRequest, authorizeCommit } = ctx;
  return {
    id: createId("aud"), action, siteId, versionId, method, ip, userAgent,
    actorUserId: actor.userId, actorAnonId: actor.anonId, editorKind: actor.kind,
    ...(ctx.privateCreation && { privateCreation: ctx.privateCreation }),
    ...(authorizationRequest && { authorizationRequest }), ...(authorizeCommit && { authorizeCommit }),
  };
}

export async function recordSiteAudit(siteId: string, action: AuditAction, ctx: AuditContext, versionId: string | null = null): Promise<void> {
  try { await insertAudit(auditRow(ctx, siteId, versionId, action)); }
  catch (error) { console.error(`[audit] failed to record ${action} for ${siteId}:`, error); }
}
