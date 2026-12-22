import { randomBytes } from "node:crypto";
import { rbacQuery } from "@/lib/db";
import { sha256hex } from "@/lib/crypto";
import { auditRequestMeta } from "@/lib/audit";

export const HANDOFF_TTL_MS = 15 * 60 * 1000;
export const HANDOFF_HEADER = "x-upload-ticket";
const TICKET_PREFIX = "aup_";
const AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type HandoffOutcome = "uploaded" | "failed" | "superseded";

export async function mintUploadHandoff(request: Request, versionId: string, ownerKey: string, now = Date.now()): Promise<{ ticket: string; expiresAt: number }> {
  const ticket = TICKET_PREFIX + randomBytes(32).toString("base64url");
  const { ip } = auditRequestMeta(request);
  await rbacQuery("DELETE FROM upload_handoffs WHERE created_at < $1", [now - AUDIT_RETENTION_MS]);
  await rbacQuery("UPDATE upload_handoffs SET used_at=$2, outcome='superseded' WHERE version_id=$1 AND used_at IS NULL", [versionId, now]);
  await rbacQuery("INSERT INTO upload_handoffs(id,version_id,owner_key,created_at,expires_at,created_ip) VALUES($1,$2,$3,$4,$5,$6)", [sha256hex(ticket), versionId, ownerKey, now, now + HANDOFF_TTL_MS, ip]);
  console.info(JSON.stringify({ event: "upload_handoff.minted", versionId, owner: ownerKind(ownerKey), expiresAt: new Date(now + HANDOFF_TTL_MS).toISOString() }));
  return { ticket, expiresAt: now + HANDOFF_TTL_MS };
}

export async function consumeUploadHandoff(request: Request, versionId: string, ticket: string | null, now = Date.now()): Promise<{ id: string; ownerKey: string } | null> {
  const { ip, userAgent } = auditRequestMeta(request);
  if (!ticket || !ticket.startsWith(TICKET_PREFIX) || ticket.length > 128) {
    console.warn(JSON.stringify({ event: "upload_handoff.refused", versionId, reason: ticket ? "malformed" : "missing", ip }));
    return null;
  }
  const id = sha256hex(ticket);
  const [row] = await rbacQuery("UPDATE upload_handoffs SET used_at=$3, used_ip=$4, used_user_agent=$5 WHERE id=$1 AND version_id=$2 AND used_at IS NULL AND expires_at > $3 RETURNING owner_key", [id, versionId, now, ip, userAgent]);
  if (!row) {
    const [known] = await rbacQuery("SELECT version_id, used_at, expires_at, outcome FROM upload_handoffs WHERE id=$1", [id]);
    const reason = !known ? "unknown" : known.version_id !== versionId ? "wrong_upload" : known.outcome === "superseded" ? "superseded" : known.used_at !== null && known.used_at !== undefined ? "already_used" : "expired";
    console.warn(JSON.stringify({ event: "upload_handoff.refused", versionId, reason, ip }));
    return null;
  }
  return { id, ownerKey: String(row.owner_key) };
}

export async function recordHandoffOutcome(id: string, versionId: string, outcome: HandoffOutcome, received?: { bytes: number; sha256?: string }): Promise<void> {
  try {
    await rbacQuery("UPDATE upload_handoffs SET outcome=$2, bytes=$3, sha256=$4 WHERE id=$1", [id, outcome, received?.bytes ?? null, received?.sha256 ?? null]);
  } catch (error) { console.error("[upload-handoff] failed to record outcome", error); }
  console.info(JSON.stringify({ event: `upload_handoff.${outcome}`, versionId, bytes: received?.bytes ?? null }));
}

function ownerKind(ownerKey: string): string {
  return ownerKey.startsWith("u:") ? "user" : ownerKey.startsWith("operator:") ? "operator" : "anonymous";
}
