// The record of every change and every refused attempt, the messages to the people it concerns, and the settings of the server.
import { GRANT_LIMITS, type GrantLimit } from "@reslope/contracts/site-operations";
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { emitLogged } from "./events";

export type Interface = "mcp" | "cli" | "http" | "web" | "scheduler";
export interface AuditEntry {
  userId: string | null;
  /** Whose sites or server it is about. This person reads the entry. */
  ownerId: string | null;
  credentialId: string | null;
  credentialName: string | null;
  via: Interface;
  action: string;
  siteId?: string | null;
  /** The host name, share, record or grant. */
  target?: string | null;
  before?: unknown;
  after?: unknown;
  result: "done" | "denied" | "limited" | "failed";
  counted?: GrantLimit | null;
  requestId: string;
}

const brief = (value: unknown) => value === undefined || value === null ? null : JSON.stringify(value).slice(0, 2000);

export async function writeAudit(q: RbacQuery, entry: AuditEntry, now: number) {
  await q(`INSERT INTO hosted_sites_audit(id,at,user_id,owner_id,credential_id,credential_name,via,action,site_id,target,before_state,after_state,result,counted,request_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [createId("sau"), now, entry.userId, entry.ownerId, entry.credentialId, entry.credentialName, entry.via,
    entry.action, entry.siteId ?? null, entry.target ?? null, brief(entry.before), brief(entry.after), entry.result, entry.counted ?? null, entry.requestId]);
  if (entry.result === "done") await emitLogged(q, entry, now);
}

/** When the next one fits, or null while there is room. The audit log is the counter, so the two cannot disagree. */
export async function limitReached(q: RbacQuery, credentialId: string, name: GrantLimit, allowed: number, now: number): Promise<number | null> {
  const { window } = GRANT_LIMITS[name];
  const rows = await q(`SELECT at FROM hosted_sites_audit WHERE credential_id=$1 AND counted=$2 AND result='done' AND at>$3 ORDER BY at DESC LIMIT ${Number(allowed) || 1}`, [credentialId, name, now - window]);
  if (!allowed) return now + window;
  return rows.length < allowed ? null : Number(rows.at(-1)!.at) + window;
}

const parsed = (value: unknown) => {
  if (value == null) return null;
  try { return JSON.parse(String(value)); } catch { return String(value); } // A long value was cut.
};
const auditView = (row: Row) => ({
  id: String(row.id), at: Number(row.at), action: String(row.action), result: String(row.result), via: String(row.via), userId: row.user_id as string | null,
  credentialId: row.credential_id as string | null, credentialName: row.credential_name as string | null, slug: row.slug as string | null,
  target: row.target as string | null, before: parsed(row.before_state), after: parsed(row.after_state), requestId: String(row.request_id),
});

export async function readAudit(q: RbacQuery, ownerId: string, { siteId = null, credentialId = null, limit, cursor }: { siteId?: string | null; credentialId?: string | null; limit: number; cursor?: string }) {
  const [at, id] = cursor?.split(":") ?? [];
  const rows = await q(`SELECT a.*,s.slug FROM hosted_sites_audit a LEFT JOIN sites s ON s.id=a.site_id
    WHERE a.owner_id=$1 AND (CAST($2 AS TEXT) IS NULL OR a.site_id=$2) AND (CAST($3 AS TEXT) IS NULL OR a.credential_id=$3) AND ($4=0 OR a.at<$4 OR (a.at=$4 AND a.id<$5))
    ORDER BY a.at DESC,a.id DESC LIMIT ${Number(limit) + 1}`, [ownerId, siteId, credentialId, Number(at) || 0, id ?? ""]);
  const last = rows.length > limit ? rows[limit - 1] : null;
  return { entries: rows.slice(0, limit).map(auditView), nextCursor: last ? `${last.at}:${last.id}` : null };
}

export async function notify(q: RbacQuery, userId: string | null, message: string, siteId: string | null, now: number) {
  if (userId) await q("INSERT INTO hosted_sites_notices(id,user_id,site_id,message,created_at) VALUES($1,$2,$3,$4,$5)", [createId("sno"), userId, siteId, message.slice(0, 1000), now]);
}

export async function readSetting<T>(q: RbacQuery, name: string, fallback: T): Promise<T> {
  const [row] = await q("SELECT value FROM hosted_sites_settings WHERE name=$1", [name]);
  return row ? JSON.parse(String(row.value)) as T : fallback;
}
export async function saveSetting(q: RbacQuery, name: string, value: unknown, by: string | null, now: number) {
  await q(`INSERT INTO hosted_sites_settings(name,value,updated_by,updated_at) VALUES($1,$2,$3,$4)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`, [name, JSON.stringify(value), by, now]);
}
