// Addresses that hear about a site, and the log of what was sent to them.
import { createId, type Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { missing } from "./errors";
import type { By } from "./publishing";
import { shownUrl } from "./imports";

export interface Webhook {
  id: string;
  siteId: string;
  url: string;
  events: string[];
  /** As it is stored. Only the caller can open it. */
  secret: string;
  userId: string;
  credentialId: string;
  createdAt: number;
  disabledAt: number | null;
  disabledReason: string | null;
}
const number = (value: unknown) => value == null ? null : Number(value);
export const toWebhook = (row: Row): Webhook => ({
  id: String(row.id), siteId: String(row.site_id), url: String(row.url), events: JSON.parse(String(row.events)), secret: String(row.secret), userId: String(row.user_id), credentialId: String(row.credential_id),
  createdAt: Number(row.created_at), disabledAt: number(row.disabled_at), disabledReason: row.disabled_reason as string | null,
});
export const describeWebhook = ({ id, url, events, credentialId, createdAt, disabledAt, disabledReason }: Webhook) => ({ id, url: shownUrl(url), events, enabled: disabledAt === null, disabledAt, disabledReason, createdAt, credentialId });

export const listWebhooks = async (q: RbacQuery, siteId: string) => (await q("SELECT * FROM hosted_sites_webhooks WHERE site_id=$1 ORDER BY created_at,id", [siteId])).map(toWebhook);
export async function webhookOf(q: RbacQuery, siteId: string, id: string, lock = ""): Promise<Webhook> {
  const [row] = await q("SELECT * FROM hosted_sites_webhooks WHERE site_id=$1 AND id=$2" + lock, [siteId, id]);
  if (!row) throw missing("Webhook");
  return toWebhook(row);
}
export async function insertWebhook(q: RbacQuery, webhook: Webhook) {
  await q("INSERT INTO hosted_sites_webhooks(id,site_id,url,events,secret,user_id,credential_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [webhook.id, webhook.siteId, webhook.url, JSON.stringify(webhook.events), webhook.secret, webhook.userId, webhook.credentialId, webhook.createdAt]);
}
/** Whoever changes it answers for it from then on. */
export async function saveWebhook(q: RbacQuery, { id, url, events, disabledAt, disabledReason }: Webhook, by: By) {
  await q("UPDATE hosted_sites_webhooks SET url=$2,events=$3,disabled_at=$4,disabled_reason=$5,user_id=$6,credential_id=$7 WHERE id=$1", [id, url, JSON.stringify(events), disabledAt, disabledReason, by.userId, by.credentialId]);
}
export const deleteWebhook = (q: RbacQuery, id: string) => q("DELETE FROM hosted_sites_webhooks WHERE id=$1", [id]);
/** Nothing more is sent. What waited is over as well, so that switching it on again does not bring old news. */
export async function stopWebhook(q: RbacQuery, id: string, reason: string, now: number) {
  await q("UPDATE hosted_sites_webhooks SET disabled_at=$2,disabled_reason=$3 WHERE id=$1 AND disabled_at IS NULL", [id, now, reason]);
  await q("UPDATE hosted_sites_deliveries SET state='failed',error=$3,finished_at=$2 WHERE webhook_id=$1 AND state='waiting'", [id, now, reason]);
}

export interface Delivery { id: string; webhookId: string | null; plugin: string | null; event: string; payload: Record<string, unknown>; state: "waiting" | "sent" | "failed"; attempts: number; nextAt: number; status: number | null; error: string | null; createdAt: number; finishedAt: number | null }
const toDelivery = (row: Row): Delivery => ({
  id: String(row.id), webhookId: row.webhook_id as string | null, plugin: row.plugin as string | null, event: String(row.event), payload: JSON.parse(String(row.payload)), state: row.state as Delivery["state"], attempts: Number(row.attempts), nextAt: Number(row.next_at),
  status: number(row.status), error: row.error as string | null, createdAt: Number(row.created_at), finishedAt: number(row.finished_at),
});
export const describeDelivery = ({ webhookId: _, plugin: __, nextAt, ...delivery }: Delivery) => ({ ...delivery, nextAt: delivery.state === "waiting" ? nextAt : null });

export async function listDeliveries(q: RbacQuery, webhookId: string, { state, limit, cursor }: { state?: string; limit: number; cursor?: string }) {
  const [at, id] = cursor?.split(":") ?? [];
  const rows = await q(`SELECT * FROM hosted_sites_deliveries WHERE webhook_id=$1 AND (CAST($2 AS TEXT) IS NULL OR state=$2) AND ($3=0 OR created_at<$3 OR (created_at=$3 AND id<$4))
    ORDER BY created_at DESC,id DESC LIMIT ${Number(limit) + 1}`, [webhookId, state ?? null, Number(at) || 0, id ?? ""]);
  const last = rows.length > limit ? rows[limit - 1] : null;
  return { items: rows.slice(0, limit).map(toDelivery), nextCursor: last ? `${last.created_at}:${last.id}` : null };
}
export async function deliveryOf(q: RbacQuery, webhookId: string, id: string) {
  const [row] = await q("SELECT * FROM hosted_sites_deliveries WHERE webhook_id=$1 AND id=$2", [webhookId, id]);
  if (!row) throw missing("Delivery");
  return toDelivery(row);
}

/** How long to wait after each failed attempt. After the last one it is given up. */
export const RETRIES = [1, 5, 30, 120, 360, 720, 1440].map(minutes => minutes * 60_000);
/** Takes what is due. While one server sends it, the others leave it alone. If that server stops, it is due again after `lease`. */
export async function claimDeliveries(q: RbacQuery, now: number, most: number, lease: number): Promise<Delivery[]> {
  const due = await q(`SELECT id,next_at FROM hosted_sites_deliveries WHERE state='waiting' AND next_at<=$1 ORDER BY next_at,id LIMIT ${Number(most)}`, [now]), claimed: Delivery[] = [];
  for (const { id, next_at } of due) {
    const [row] = await q("UPDATE hosted_sites_deliveries SET attempts=attempts+1,next_at=$3 WHERE id=$1 AND next_at=$2 AND state='waiting' RETURNING *", [String(id), Number(next_at), now + lease]);
    if (row) claimed.push(toDelivery(row));
  }
  return claimed;
}
/** Writes the outcome of one attempt. Returns whether it was the last one and failed. */
export async function settleDelivery(q: RbacQuery, { id, attempts }: Delivery, outcome: { ok: boolean; status: number | null; error: string | null }, now: number): Promise<boolean> {
  const wait = RETRIES[attempts - 1], state = outcome.ok ? "sent" : wait === undefined ? "failed" : "waiting";
  await q("UPDATE hosted_sites_deliveries SET state=$2,status=$3,error=$4,next_at=$5,finished_at=$6 WHERE id=$1 AND state='waiting'", [id, state, outcome.status, outcome.error?.slice(0, 500) ?? null, state === "waiting" ? now + wait : now, state === "waiting" ? null : now]);
  return state === "failed";
}
export const pruneDeliveries = (q: RbacQuery, before: number) => q("DELETE FROM hosted_sites_deliveries WHERE state<>'waiting' AND created_at<$1", [before]);
export const newWebhookId = () => createId("swh");
