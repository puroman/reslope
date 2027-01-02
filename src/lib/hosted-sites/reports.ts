// Reports of abuse. Anybody can write one, and only the administrators of the server read them.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { conflict, missing } from "./errors";

export interface Report { id: string; host: string; siteId: string | null; address: string; reason: string; contact: string | null; createdAt: number; closedAt: number | null; closedBy: string | null; decision: string | null }
const toReport = (row: Row): Report => ({
  id: String(row.id), host: String(row.host), siteId: row.site_id as string | null, address: String(row.address), reason: String(row.reason), contact: row.contact as string | null, createdAt: Number(row.created_at),
  closedAt: row.closed_at == null ? null : Number(row.closed_at), closedBy: row.closed_by as string | null, decision: row.decision as string | null,
});

/** The artifact that a host name shows, or the last one that it showed. */
export async function siteOfHost(q: RbacQuery, host: string): Promise<string | null> {
  const [bound] = await q("SELECT site_id FROM hosted_sites_bindings WHERE host=$1", [host]);
  const [earlier] = bound ? [] : await q("SELECT site_id FROM hosted_sites_host_history WHERE host=$1 ORDER BY last_at DESC LIMIT 1", [host]);
  const [share] = bound || earlier ? [] : await q("SELECT site_id FROM hosted_sites_shares WHERE id=$1", [host.split(".")[0]]);
  return (bound ?? earlier ?? share)?.site_id as string | undefined ?? null;
}
export async function insertReport(q: RbacQuery, report: Pick<Report, "host" | "siteId" | "address" | "reason" | "contact">, now: number) {
  const id = createId("srp");
  await q("INSERT INTO hosted_sites_reports(id,host,site_id,address,reason,contact,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)", [id, report.host, report.siteId, report.address, report.reason, report.contact, now]);
  return id;
}
export const openReportOf = async (q: RbacQuery, host: string, contact: string) => (await q("SELECT id FROM hosted_sites_reports WHERE host=$1 AND contact=$2 AND closed_at IS NULL LIMIT 1", [host, contact])).length > 0;
export async function listReports(q: RbacQuery, { state = null, limit, cursor = "" }: { state?: string | null; limit: number; cursor?: string }) {
  const skip = Number(cursor) || 0;
  const rows = await q(`SELECT r.*,s.slug,s.title,s.tenant_id FROM hosted_sites_reports r LEFT JOIN sites s ON s.id=r.site_id WHERE CAST($1 AS TEXT) IS NULL OR (r.closed_at IS NULL)=($1='open')
    ORDER BY CASE WHEN r.closed_at IS NULL THEN 0 ELSE 1 END,r.created_at DESC,r.id LIMIT ${Number(limit) + 1} OFFSET ${skip}`, [state]);
  return { reports: rows.slice(0, limit).map(row => { const { siteId: _, ...report } = toReport(row); return { ...report, artifact: row.slug as string | null, title: row.title as string | null, workspace: row.tenant_id as string | null }; }), nextCursor: rows.length > limit ? String(skip + limit) : null };
}
export async function closeReport(q: RbacQuery, id: string, decision: string, by: string, now: number): Promise<Report> {
  const [row] = await q("UPDATE hosted_sites_reports SET closed_at=$2,closed_by=$3,decision=$4 WHERE id=$1 AND closed_at IS NULL RETURNING *", [id, now, by, decision]);
  if (row) return toReport(row);
  if ((await q("SELECT id FROM hosted_sites_reports WHERE id=$1", [id])).length) throw conflict("report_closed", "This report is closed already.");
  throw missing("Report");
}
