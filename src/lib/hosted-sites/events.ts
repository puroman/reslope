// What happens to a site, for everybody who wants to hear about it: webhooks and plugins. An event is saved with the change that it tells of.
import type { SiteEvent } from "@reslope/contracts/site-operations";
import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

/** Names and IDs alone. Whoever wants the content reads it with their own rights. */
export type EventData = Record<string, string | number | boolean | null>;

async function insertDelivery(q: RbacQuery, to: { webhook?: string; plugin?: string }, event: string, payload: object, now: number) {
  const id = createId("sdl");
  await q("INSERT INTO hosted_sites_deliveries(id,webhook_id,plugin,event,payload,state,next_at,created_at) VALUES($1,$2,$3,$4,$5,'waiting',$6,$6)", [id, to.webhook ?? null, to.plugin ?? null, event, JSON.stringify(payload), now]);
  return id;
}
async function payloadOf(q: RbacQuery, siteId: string, type: string, data: EventData, now: number) {
  const [site] = await q("SELECT slug FROM sites WHERE id=$1", [siteId]);
  return { id: createId("sev"), type, createdAt: new Date(now).toISOString(), artifact: { id: siteId, slug: String(site?.slug ?? "") }, data };
}

export async function emit(q: RbacQuery, siteId: string, type: SiteEvent, data: EventData, now: number) {
  const webhooks = (await q("SELECT id,events FROM hosted_sites_webhooks WHERE site_id=$1 AND disabled_at IS NULL", [siteId])).filter(row => (JSON.parse(String(row.events)) as string[]).includes(type));
  const plugins = (await q("SELECT p.name,p.manifest FROM hosted_sites_plugins p JOIN hosted_sites_plugin_uses u ON u.plugin=p.name WHERE p.enabled=1 AND u.site_id=$1", [siteId]))
    .filter(row => (JSON.parse(String(row.manifest)) as { events?: string[] }).events?.includes(type));
  if (!webhooks.length && !plugins.length) return;
  const payload = await payloadOf(q, siteId, type, data, now);
  for (const { id } of webhooks) await insertDelivery(q, { webhook: String(id) }, type, payload, now);
  for (const { name } of plugins) await insertDelivery(q, { plugin: String(name) }, type, payload, now);
}
/** The first message to a new webhook, which shows that it arrives. */
export const ping = async (q: RbacQuery, siteId: string, webhook: string, now: number) => insertDelivery(q, { webhook }, "ping", await payloadOf(q, siteId, "ping", { webhook }, now), now);
/** The same message once more, as a delivery of its own. */
export const repeat = (q: RbacQuery, webhook: string, event: string, payload: object, now: number) => insertDelivery(q, { webhook }, event, payload, now);

/** The changes that leave an entry in the log and nothing in the history of publications. */
const LOGGED: Partial<Record<string, SiteEvent>> = {
  site_rollback: "site.rolled_back", record_rollback: "record.rolled_back", record_schedule: "record.scheduled", record_unschedule: "record.unscheduled",
  host_bind: "host.bound", host_update: "host.updated", host_enable: "host.enabled", host_disable: "host.disabled", host_unbind: "host.unbound", host_suspend: "host.suspended", share_enable: "share.enabled", share_disable: "share.disabled",
  review_submit: "review.requested", review_withdraw: "review.withdrawn", review_decide: "review.decided", comment_create: "comment.created", comment_resolve: "comment.resolved",
};
const TOLD = ["version", "revision", "state", "staging", "canonical", "comment", "resolved", "publishAt"];
export async function emitLogged(q: RbacQuery, entry: { action: string; siteId?: string | null; target?: string | null; after?: unknown }, now: number) {
  const type = LOGGED[entry.action];
  if (!type || !entry.siteId) return;
  const after = (entry.after ?? {}) as Record<string, unknown>, target = entry.target ?? "", at = target.indexOf("/");
  await emit(q, entry.siteId, type, {
    ...(/^(?:host|share)\./.test(type) ? { hostname: target } : at > 0 && { collection: target.slice(0, at), record: target.slice(at + 1) }),
    ...Object.fromEntries(TOLD.filter(name => ["string", "number", "boolean"].includes(typeof after[name])).map(name => [name, after[name] as string])),
  }, now);
}
