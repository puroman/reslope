// Webhooks of a site: who may register one, what is sent and how it is signed.
import { createHmac } from "node:crypto";
import { SITE_EVENTS } from "@reslope/contracts/site-operations";
import { config } from "@/lib/config";
import { secret } from "@/lib/crypto";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { conflict, invalid } from "@/lib/hosted-sites/errors";
import { ping, repeat } from "@/lib/hosted-sites/events";
import { notify } from "@/lib/hosted-sites/ledger";
import { claimDeliveries, deleteWebhook, deliveryOf, describeDelivery, describeWebhook, insertWebhook, listDeliveries, listWebhooks, newWebhookId, pruneDeliveries, saveWebhook, settleDelivery, stopWebhook, toWebhook, webhookOf, type Delivery, type Webhook } from "@/lib/hosted-sites/webhooks";
import { keepSecret, openSecret } from "@/lib/kept-secret";
import { checkDestination, SafeFetchError, safeFetch } from "@/lib/safe-fetch";
import { runEvent } from "@/lib/site-plugins";
import { standing } from "@/lib/site-rights";
import { lockSuffix, openArtifact } from "./artifact";
import { handle } from "./context";
import { byOf } from "./records";

const MOST = 20, LEASE = 60_000, TIMEOUT = 10_000, KEPT = 30 * 86_400_000;
const boxOf = (webhook: Pick<Webhook, "id" | "siteId">) => ({ artifactId: webhook.siteId, connectorName: "webhook:" + webhook.id, host: "webhook" });

/** Refuses an address that can never be reached. Each message checks it again, because the DNS can change. */
export async function destinationOf(address: string): Promise<string> {
  const host = URL.parse(address)?.hostname ?? "";
  try { return String(await checkDestination(address, config.privateDestinations.has(host))); } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error;
    throw invalid(error.code === "dns" ? "unknown_destination" : "destination_refused", error.code === "dns" ? `${host} has no address in the DNS.`
      : "Use an https address with a host name on the internet, without a user name. The operator of the server can allow one on a private network with RESLOPE_PRIVATE_DESTINATIONS.");
  }
}

export const webhookHandlers = {
  webhook_create: handle("webhook_create", {
    prepare: (_context, { url }) => destinationOf(url),
    async run(context, { slug, events }, url) {
      const { q, now, record, notify: tell } = context, site = await openArtifact(context, slug, "publish", { lock: true }), by = byOf(context);
      if ((await listWebhooks(q, site.id)).length >= MOST) throw conflict("too_many_webhooks", `A site may have up to ${MOST} webhooks.`);
      const key = "whsec_" + secret(32), id = newWebhookId(), webhook: Webhook = { id, siteId: site.id, url, events: [...new Set(events)], secret: keepSecret(key, boxOf({ id, siteId: site.id })), ...by, createdAt: now, disabledAt: null, disabledReason: null };
      await insertWebhook(q, webhook);
      await ping(q, site.id, id, now);
      await record({ site, target: id, after: { host: new URL(url).host, events: webhook.events } });
      await tell(site.ownerId, `A webhook now sends news about "${site.title}" to ${new URL(url).host}.`, site.id);
      return { webhook: describeWebhook(webhook), secret: key, signature: "Reslope-Signature: t=<seconds>,v1=<hex>. v1 is the HMAC-SHA256 of \"<seconds>.<body>\" with this secret." };
    },
  }),
  webhook_list: handle("webhook_list", {
    async run({ q, caller }, { slug }) {
      return { webhooks: (await listWebhooks(q, (await openArtifact({ q, caller }, slug, "publish")).id)).map(describeWebhook), events: SITE_EVENTS };
    },
  }),
  webhook_update: handle("webhook_update", {
    prepare: async (_context, { url }) => url === undefined ? undefined : destinationOf(url),
    async run(context, { slug, webhook: id, events, enabled }, url) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "publish", { lock: true }), before = await webhookOf(q, site.id, id, lockSuffix(true));
      const after: Webhook = { ...before, url: url ?? before.url, events: events ? [...new Set(events)] : before.events, ...(enabled === true && { disabledAt: null, disabledReason: null }) };
      await saveWebhook(q, after, byOf(context));
      if (enabled === false) await stopWebhook(q, id, "Switched off", now);
      await record({ site, target: id, before: { host: new URL(before.url).host, events: before.events, enabled: before.disabledAt === null }, after: { host: new URL(after.url).host, events: after.events, ...(enabled !== undefined && { enabled }) } });
      return { webhook: describeWebhook(await webhookOf(q, site.id, id)) };
    },
  }),
  webhook_delete: handle("webhook_delete", {
    async run(context, { slug, webhook: id }) {
      const { q, record } = context, site = await openArtifact(context, slug, "publish", { lock: true }), { url } = await webhookOf(q, site.id, id);
      await deleteWebhook(q, id);
      await record({ site, target: id, before: { host: new URL(url).host }, after: null });
      return { deleted: true };
    },
  }),
  webhook_deliveries: handle("webhook_deliveries", {
    async run({ q, caller }, { slug, webhook: id, ...page }) {
      const webhook = await webhookOf(q, (await openArtifact({ q, caller }, slug, "publish")).id, id), { items, nextCursor } = await listDeliveries(q, webhook.id, page);
      return { deliveries: items.map(describeDelivery), nextCursor };
    },
  }),
  webhook_redeliver: handle("webhook_redeliver", {
    async run(context, { slug, webhook: id, delivery }) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "publish"), webhook = await webhookOf(q, site.id, id), { event, payload } = await deliveryOf(q, id, delivery);
      if (webhook.disabledAt !== null) throw conflict("webhook_disabled", "The webhook is switched off. Switch it on first.");
      const again = await repeat(q, id, event, payload, now);
      await record({ site, target: id, after: { delivery: again, of: delivery } });
      return { delivery: describeDelivery(await deliveryOf(q, id, again)) };
    },
  }),
};

/** One attempt. The answer of the other side is never kept, only its status. */
async function send(webhook: Webhook, { id, event, payload }: Delivery, now: number) {
  const url = new URL(webhook.url), body = JSON.stringify(payload), time = Math.floor(now / 1000);
  try {
    const key = openSecret(webhook.secret, boxOf(webhook));
    const { status } = await safeFetch(url, {
      allowedHost: url.hostname, allowedPort: Number(url.port || 443), allowPrivate: config.privateDestinations.has(url.hostname), method: "POST", body, timeoutMs: TIMEOUT, maxBytes: 64 * 1024,
      headers: { "Content-Type": "application/json", "User-Agent": "Reslope-Webhooks", "Reslope-Event": event, "Reslope-Delivery": id, "Reslope-Signature": `t=${time},v1=${createHmac("sha256", key).update(`${time}.${body}`).digest("hex")}` },
    });
    return { ok: true, status, error: null };
  } catch (error) {
    // It arrived when a status came back, however long or odd the text after it was.
    const problem = error instanceof SafeFetchError ? error : null;
    if (problem?.code === "size") return { ok: true, status: null, error: null };
    return { ok: false, status: problem?.status ?? null, error: problem?.message ?? "The message could not be sent." };
  }
}
async function deliver(delivery: Delivery) {
  const now = Date.now();
  if (delivery.plugin) {
    const outcome = await runEvent(delivery.plugin, delivery.payload, now);
    await settleDelivery(rbacQuery, delivery, outcome, Date.now());
    return;
  }
  const [row] = await rbacQuery("SELECT * FROM hosted_sites_webhooks WHERE id=$1 AND disabled_at IS NULL", [delivery.webhookId]), webhook = row && toWebhook(row);
  if (!webhook) return;
  // Whoever registered it has to have the right to hear this now, and not only on that day.
  const site = await standing(rbacQuery, webhook.siteId, webhook, "site.publish", ["sites:write"], now);
  const reason = site ? null : "Its account or token may not do this any more";
  const last = reason ? false : await settleDelivery(rbacQuery, delivery, await send(webhook, delivery, now), Date.now());
  if (!reason && !last) return;
  await rbacTransaction(async q => {
    await stopWebhook(q, webhook.id, reason ?? "Every attempt failed", Date.now());
    const [about] = await q("SELECT title,owner_id FROM sites WHERE id=$1", [webhook.siteId]);
    await notify(q, about?.owner_id as string | null, `The webhook of "${about?.title}" to ${new URL(webhook.url).host} was switched off. ${reason ?? "Every attempt to send it a message failed"}.`, webhook.siteId, Date.now());
  });
}
/** Sends what is due, a few at a time. */
export async function sendDue(now: number) {
  for (let round = 0; round < 10; round++) {
    const due = await claimDeliveries(rbacQuery, round ? Date.now() : now, 10, LEASE);
    const failed = (await Promise.allSettled(due.map(deliver))).find(result => result.status === "rejected");
    if (failed) throw failed.reason;
    if (due.length < 10) break;
  }
}
export const forgetDeliveries = (now: number) => pruneDeliveries(rbacQuery, now - KEPT);
