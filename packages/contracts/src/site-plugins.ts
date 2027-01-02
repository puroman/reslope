// Version 1 of the API for plugins of Sites. A plugin describes itself with this manifest, and its functions get and return the values below.
import { z } from "zod";

const name = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, "may have 2 to 40 lowercase letters, digits and hyphens");
const text = (most: number) => z.string().trim().min(1).max(most);
const host = z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "is not a host name");

/** What happens to a site. Webhooks and plugins can ask to hear of it. */
export const SITE_EVENTS = ["site.published", "site.unpublished", "site.rolled_back", "site.access", "record.published", "record.unpublished", "record.rolled_back", "record.scheduled", "record.unscheduled",
  "host.bound", "host.updated", "host.enabled", "host.disabled", "host.unbound", "host.suspended", "host.restored", "share.enabled", "share.disabled", "review.requested", "review.withdrawn", "review.decided", "comment.created", "comment.resolved", "import.finished"] as const;
export type SiteEvent = typeof SITE_EVENTS[number];

/** What the administrator has to allow. A plugin never gets more than this, and it has no other way to the outside. */
const capabilities = z.strictObject({
  files: z.boolean().default(false).describe("Read the files of the version that is shown."),
  records: z.boolean().default(false).describe("Read the public fields of published records."),
  network: z.array(host).max(20).default([]).describe("Send requests to these host names, while it handles an event."),
});
export type PluginCapabilities = z.output<typeof capabilities>;
const setting = z.strictObject({
  type: z.enum(["string", "number", "boolean"]), description: text(300).optional(), options: z.array(text(200)).min(1).max(100).optional(), required: z.boolean().default(false),
  secret: z.boolean().default(false).describe("It is never shown again after it was set."), default: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
}).refine(({ type, secret, options }) => type === "string" || (!secret && !options), "only text can be secret or have options")
  .refine(({ type, secret, default: preset }) => preset === undefined || (typeof preset === type && !secret), "has a default of another type, or one for a secret");
export const pluginManifest = z.strictObject({
  api: z.literal(1), name, version: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, "is a version such as 1.0.0"), description: text(300),
  capabilities: capabilities.prefault({}),
  routes: z.array(z.string().max(300).regex(/^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/, "is one address such as /search.json")).max(50).default([]).describe("Addresses that `route` answers on a site, unless the site has something there itself."),
  render: z.boolean().default(false).describe("`render` gets every page before it is sent and can change its text."),
  fieldTypes: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/), z.strictObject({ description: text(300) })).default({}).describe("Kinds of fields for records. `validate` checks their values."),
  settings: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), setting).default({}).describe("What the administrator can set."),
  events: z.array(z.enum(SITE_EVENTS)).max(SITE_EVENTS.length).default([]).describe("Events that `event` handles, after the change is saved."),
});
export type PluginManifest = z.output<typeof pluginManifest>;
export type PluginSettings = Record<string, string | number | boolean>;

export interface PluginSite { name: string | null; host: string; language: string | null; preview: boolean }
export interface PluginRequest { path: string; query: Record<string, string>; site: PluginSite; settings: PluginSettings }
/** Only these kinds of content. The headers, the status 404 and everything about safety stay with the server. */
export const PLUGIN_TYPES = ["text/html", "application/json", "text/plain", "text/css", "application/xml", "text/calendar", "application/rss+xml", "application/atom+xml"] as const;
export const pluginAnswer = z.strictObject({ type: z.enum(PLUGIN_TYPES), body: z.string() }).nullable();
export type PluginAnswer = z.output<typeof pluginAnswer>;
export interface PluginPage { path: string; html: string; site: PluginSite; settings: PluginSettings }
export interface PluginValue { type: string; value: unknown; settings: PluginSettings }
export interface PluginEvent { id: string; type: string; createdAt: string; artifact: { id: string; slug: string }; data: Record<string, unknown>; settings: PluginSettings }
