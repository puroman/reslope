import { DEFAULT_LOCALE, localeFromSearch, resolveLocale, translatorFor } from "@reslope/contracts/i18n";
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";
import { mainAccessBySlug } from "@/lib/listing-access";
import { INIT_TENANT } from "@/lib/rbac";
import { tenantActive } from "@/lib/rbac-access";
import { cardDataTime } from "@/lib/application/artifact-data";
import { anonymousRequest, instanceBrand, readCardDescription, thumbnailKeyFor } from "@/lib/share-card";
import { getSiteView } from "@/lib/sites";
import { projectStatus } from "@/lib/artifact-status";
import type { MainAccess } from "@/lib/sharing-access";

const OPEN: ReadonlySet<MainAccess> = new Set(["unlisted", "public"]);
const TEAM: ReadonlySet<MainAccess> = new Set(["team", "signed_in"]);
const REQUEST_MAX_AGE_S = 5 * 60;
const MAX_LINKS = 5;

export const slackConfigured = () => Boolean(config.slackSigningSecret && config.slackBotToken);

export function verifySlackSignature(body: string, timestamp: string | null, signature: string | null, now = Date.now()): boolean {
  const secret = config.slackSigningSecret;
  if (!secret || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > REQUEST_MAX_AGE_S) return false;
  const expected = "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");
  return safeEqual(expected, signature);
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function sign(payload: string): string {
  return createHmac("sha256", config.slackSigningSecret).update(payload).digest("base64url");
}

const imageSignature = (slug: string, versionId?: string) => sign(JSON.stringify(["slack-card-v3", slug, versionId ?? null]));

export function signedCardImageUrl(base: string, slug: string, versionId?: string): string {
  const query = new URLSearchParams({ s: imageSignature(slug, versionId) });
  if (versionId) query.set("v", versionId);
  return `${base}/api/slack/card/${encodeURIComponent(slug)}?${query}`;
}

export function verifyCardImage(slug: string, query: URLSearchParams): boolean {
  const signature = query.get("s"), versionId = query.get("v") ?? undefined, key = query.get("k"), expires = query.get("e");
  if (!config.slackSigningSecret || !signature) return false;
  if (!key && !expires) return safeEqual(imageSignature(slug, versionId), signature);
  if (!key || !expires || !/^\d+$/.test(expires)) return false;
  return safeEqual(sign(versionId ? JSON.stringify(["slack-card-v2", slug, key, Number(expires), versionId]) : `slack-card-v1|${slug}|${key}|${Number(expires)}`), signature);
}

export function slugFromLink(link: string, base: string): string | null {
  try {
    const url = new URL(link), root = new URL(base);
    if (url.host !== root.host) return null;
    const prefix = root.pathname.replace(/\/+$/, "");
    const match = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/s/([A-Za-z0-9_-]{1,200})(?:/|$)`).exec(url.pathname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

type Block = Record<string, unknown>;

export async function unfurlableView(slug: string) {
  const view = await getSiteView(slug);
  if (!view || view.site.takenDownAt || view.site.deletedAt || !(await tenantActive(view.site.tenantId))) return null;
  const access = (await mainAccessBySlug([slug])).get(slug)?.access;
  if (!access) return null;
  if (OPEN.has(access)) return { ...view, open: true };
  return TEAM.has(access) && view.site.tenantId === (config.slackTenantId || INIT_TENANT) ? { ...view, open: false } : null;
}

export async function unfurlFor(link: string, base: string): Promise<{ blocks: Block[] } | null> {
  const slug = slugFromLink(link, base);
  const view = slug ? await unfurlableView(slug) : null;
  if (!slug || !view) return null;
  const { site } = view;
  const url = new URL(link);
  const selected = url.searchParams.get("version") ?? url.searchParams.get("version_id");
  const request = anonymousRequest(base, `/s/${slug}`);
  const status = await projectStatus(request, site, null, selected ?? view.version.id, false);
  const selectedView = view.open && selected && selected === status.official?.versionId ? await getSiteView(slug, selected) : null;
  const version = selectedView?.version ?? view.version;
  const description = (await readCardDescription(site, version))?.slice(0, 300) ?? "";
  const key = version.capabilities.db ? null : await thumbnailKeyFor(site.id, version.id);
  const title = site.title || slug;
  const t = translatorFor(localeFromSearch(url.search) ?? DEFAULT_LOCALE);
  const { lifecycle, official } = status;
  const reference = lifecycle.replacement;
  const statusText = lifecycle.state === "retired" ? t("Retired")
    : lifecycle.state === "superseded" ? `${t("Superseded")}${reference ? ` · <${base}/s/${encodeURIComponent(reference.slug)}|${escapeMrkdwn(reference.title)}>` : ""}`
    : status.draft ? t("Draft")
    : official ? t(version.id === official.versionId && (!selected || selected === version.id) ? "Official v{n}" : "Official reference is v{n}", { n: official.number }) : "";
  const href = `${base}/s/${slug}${selected && /^[A-Za-z0-9_-]{1,200}$/.test(selected) ? `?${new URLSearchParams({ version: selected })}` : ""}`;
  const blocks: Block[] = [{
    type: "section",
    text: { type: "mrkdwn", text: `*<${href}|${escapeMrkdwn(title)}>*${statusText ? `\n${statusText}` : ""}${description ? `\n${escapeMrkdwn(description)}` : ""}` },
  }];
  const updatedAt = !view.open || selected ? undefined : await cardDataTime(request, site.id, version.id);
  if (updatedAt !== undefined) {
    const timestamp = Math.floor(updatedAt / 1000);
    const date = `<!date^${timestamp}^{date_short_pretty} {time}|${new Date(updatedAt).toISOString()}>`;
    blocks.push({ type: "context", elements: [{
      type: "mrkdwn", text: `*${t("Live data")}* · ${t("Beta")} · ${t("Data updated · {time}", { time: date })}`,
    }] });
  }
  const image = version.capabilities.db ? base + instanceBrand(config.instanceDisplayName, config.instanceLook.values.mark).socialImage : key
    ? signedCardImageUrl(base, slug, version.id === view.version.id ? undefined : version.id) : null;
  if (image) blocks.push({ type: "image", image_url: image, alt_text: title.slice(0, 200) });
  return { blocks };
}

const escapeMrkdwn = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface LinkSharedEvent {
  type: "link_shared";
  channel?: string;
  message_ts?: string;
  thread_ts?: string;
  is_bot_user_member?: boolean;
  is_unfurl_refresh?: boolean;
  user_locale?: string;
  unfurl_id?: string;
  source?: string;
  links?: { url?: string }[];
}

function isExternalArtifactLink(link?: string): boolean {
  if (!link) return false;
  try {
    const { protocol, host, pathname, username, password } = new URL(link);
    if (protocol !== "https:" || username || password) return false;
    if (host === "claude.ai") return /^\/(?:public\/artifacts|code\/artifact|artifact)\/[\w-]+\/?$/.test(pathname);
    if (host === "pages.grok.bot") return /^\/[\w-]+\/?$/.test(pathname);
    return host.endsWith(".chatgpt.site");
  } catch {
    return false;
  }
}

async function remindForExternalArtifacts(event: LinkSharedEvent, base: string, fetcher: typeof fetch): Promise<void> {
  const { channel, message_ts, thread_ts, source } = event;
  if (!config.slackReminders || !event.is_bot_user_member || event.is_unfurl_refresh) return;
  if (source !== undefined && source !== "conversations_history") return;
  const timestamp = /^\d+\.\d+$/;
  if (!channel || channel === "COMPOSER" || !/^[CDG][A-Z0-9]+$/.test(channel) || !message_ts || !timestamp.test(message_ts)) return;
  if (thread_ts !== undefined && !timestamp.test(thread_ts)) return;

  try {
    if (!event.links?.some(({ url }) => isExternalArtifactLink(url))) return;
    const t = translatorFor(resolveLocale(event.user_locale));
    const guide = `<${base}/for-agents|${t("How to publish")}>`;
    const response = await fetcher("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { authorization: `Bearer ${config.slackBotToken}`, "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        channel,
        thread_ts: thread_ts ?? message_ts,
        text: `${t("Thanks for sharing! Could you publish a copy in {name} and drop the new link here?", { name: escapeMrkdwn(config.instanceDisplayName) })} ${guide}`,
        unfurl_links: false,
        unfurl_media: false,
      }),
    });
    const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
    if (!result?.ok) console.error("[slack] chat.postMessage failed:", result?.error ?? response.status);
  } catch (error) {
    console.error("[slack] artifact reminder failed:", error);
  }
}

export async function answerLinkShared(event: LinkSharedEvent, base: string, fetcher: typeof fetch = fetch): Promise<void> {
  await Promise.all([unfurlSharedLinks(event, base, fetcher), remindForExternalArtifacts(event, base, fetcher)]);
}

async function unfurlSharedLinks(event: LinkSharedEvent, base: string, fetcher: typeof fetch): Promise<void> {
  try {
    const unfurls: Record<string, { blocks: Block[] }> = {};
    for (const { url } of (event.links ?? []).slice(0, MAX_LINKS)) {
      if (!url) continue;
      const card = await unfurlFor(url, base);
      if (card) unfurls[url] = card;
    }
    const count = Object.keys(unfurls).length;
    console.info(`[slack] link_shared: ${event.links?.length ?? 0} link(s), ${count} unfurlable`);
    if (!count) return;
    const target = event.unfurl_id && event.source ? { unfurl_id: event.unfurl_id, source: event.source } : { channel: event.channel, ts: event.message_ts };
    const response = await fetcher("https://slack.com/api/chat.unfurl", {
      method: "POST",
      headers: { authorization: `Bearer ${config.slackBotToken}`, "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ ...target, unfurls }),
    });
    const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
    if (!result?.ok) console.error("[slack] chat.unfurl failed:", result?.error ?? response.status);
    else console.info(`[slack] chat.unfurl ok: ${count} card(s)`);
  } catch (error) {
    console.error("[slack] unfurl failed:", error);
  }
}
