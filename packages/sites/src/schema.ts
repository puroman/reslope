// The shape of reslope.site.json, version 1. schemas/reslope.site.v1.json is made from it. A new version gets a schema of its own, and this one stays as it is.
import { z } from "zod";
import { DIRECTIVES, REFERRER } from "./policy";

const text = (most: number) => z.string().trim().min(1).max(most);
const path = text(500).describe("An address on the site, such as /blog/:slug. `:name` stands for one part, and `*` at the end for everything below.");
const file = text(500).describe("A file of the version, such as templates/article.html.");
const name = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).describe("Letters, digits and _, starting with a letter.");
const locale = z.string().regex(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/).describe("A language such as en or pt-BR.");
const host = text(253).describe("A host name without https://, such as www.example.com.");

const about = { required: z.boolean().optional(), description: text(300).optional() };
export type Field = { required?: boolean; description?: string } & (
  | { type: "slug" | "asset" | "strings" | "boolean" | "url" | "date" }
  | { type: "string" | "markdown"; maxLength?: number }
  | { type: "number"; min?: number; max?: number }
  | { type: "enum"; options: string[] }
  | { type: "custom"; use: string }
  | { type: "object"; fields: Record<string, Field> }
  | { type: "list"; of: Field; maxItems?: number });
const field: z.ZodType<Field> = z.lazy(() => z.discriminatedUnion("type", [
  z.strictObject({ type: z.enum(["slug", "asset", "strings", "boolean", "url", "date"]), ...about }),
  z.strictObject({ type: z.enum(["string", "markdown"]), maxLength: z.number().int().min(1).max(1_000_000).optional(), ...about }),
  z.strictObject({ type: z.literal("number"), min: z.number().optional(), max: z.number().optional(), ...about }),
  z.strictObject({ type: z.literal("enum"), options: z.array(text(200)).min(1).max(200), ...about }),
  z.strictObject({ type: z.literal("custom"), use: z.string().regex(/^[a-z][a-z0-9-]{1,39}\/[a-z][a-zA-Z0-9]{0,39}$/).describe("A kind of field from a plugin, such as colors/hex."), ...about }),
  z.strictObject({ type: z.literal("object"), fields: z.record(name, field), ...about }),
  z.strictObject({ type: z.literal("list"), of: field, maxItems: z.number().int().min(1).max(1000).optional(), ...about }),
])).meta({ id: "field" });

const orderBy = z.tuple([name, z.enum(["asc", "desc"])]);
const filter = z.strictObject({ field: name, op: z.enum(["eq", "array-contains"]), value: z.union([text(200), z.number(), z.boolean()]).describe("A value, or a name of the path such as :tag.") });
const status = z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]);
const sources = z.array(text(300)).min(1).max(100);
const seconds = (most: number) => z.number().int().min(0).max(most);

export const SCHEMA_TYPES = ["WebPage", "CollectionPage", "AboutPage", "ContactPage", "FAQPage", "Article", "BlogPosting", "NewsArticle", "TechArticle"] as const;
const route = z.strictObject({
  path,
  file: file.optional(), template: file.optional(), dir: file.optional(),
  collection: name.optional(), lookup: name.optional().describe("The slug field that the last part of the path names."),
  filter: filter.optional(), orderBy: orderBy.optional(), pagination: z.strictObject({ pageSize: z.number().int().min(1).max(100) }).optional(),
  title: text(300).optional(), description: text(500).optional(), image: text(500).optional(),
  schemaType: z.enum(SCHEMA_TYPES).optional(),
  locale: locale.optional(), locales: z.boolean().optional().describe("Serves the route for every language, with its code in front of the path for each but the default."),
  preserveHead: z.boolean().optional().describe("Leaves the head of a static page as it is."),
  cache: z.literal("immutable").optional().describe("The files never change under the same name, so browsers keep them for a year."),
});
export type Route = z.output<typeof route>;
export type Filter = z.output<typeof filter>;

export const rulesSchema = z.strictObject({
  $schema: z.string().max(500).optional(),
  schemaVersion: z.literal(1),
  site: z.strictObject({
    name: text(200).optional(), description: text(500).optional(), image: text(500).optional().describe("The picture for shared links when a page has none."),
    canonicalHost: host.optional(),
    trailingSlash: z.enum(["never", "always", "ignore"]).default("never"), preserveTrailingSlash: z.array(path).max(100).default([]),
    language: locale.optional(),
    locales: z.strictObject({ default: locale, others: z.array(locale).min(1).max(50), fallback: locale.optional().describe("The language that a page shows when its own has no translation.") }).optional(),
  }).prefault({}),
  collections: z.record(name, z.strictObject({
    public: z.boolean().default(false), publicFields: z.array(name).max(200).default([]), fields: z.record(name, field),
    json: path.optional().describe("An address where anybody can read the public fields of the published records as JSON."),
  })).default({}),
  routes: z.array(route).max(1000).default([]),
  static: z.strictObject({ root: file, index: text(100).default("index.html") }).prefault({ root: "public" }),
  redirects: z.array(z.strictObject({ from: path, to: text(2000), status: status.default(301) })).max(5000).default([]),
  redirectHosts: z.array(host).max(100).default([]),
  csp: z.partialRecord(z.enum(DIRECTIVES), sources).default({}),
  inlineStyles: z.enum(["hashes", "off"]).default("off").describe("With hashes, the styles written into a page work without 'unsafe-inline'."),
  headers: z.strictObject({
    "Referrer-Policy": z.enum(REFERRER).optional(), "X-Frame-Options": z.enum(["DENY", "SAMEORIGIN"]).optional(),
    "Permissions-Policy": z.string().max(2000).regex(/^[a-z-]+=(\*|\([^()\r\n]*\))(, *[a-z-]+=(\*|\([^()\r\n]*\)))*$/).optional(),
  }).default({}),
  cache: z.strictObject({ html: seconds(300).default(0), assets: seconds(86_400).default(300), feeds: seconds(300).default(0) }).prefault({}),
  seo: z.strictObject({
    titleSuffix: z.string().max(200).optional().describe("Added to the title of every page but the first. The default is the name of the site."),
    sitemap: z.enum(["generated", "static"]).default("generated"), robots: z.enum(["generated", "static"]).default("generated"),
    staticFiles: z.enum(["error", "replace", "static"]).default("error").describe("What happens when a generated file also exists in the version."),
    rss: z.array(z.strictObject({
      path, collection: name, limit: z.number().int().min(1).max(100).default(20), format: z.enum(["rss", "atom"]).default("rss"),
      title: text(300).optional(), description: text(500).optional(), filter: filter.optional(), locale: locale.optional(),
    })).max(50).default([]),
  }).prefault({}),
  indexing: z.strictObject({ default: z.enum(["index", "noindex"]).default("index"), noindex: z.array(path).max(1000).default([]) }).prefault({}),
  notFound: z.strictObject({ template: file.optional(), file: file.optional() }).optional(),
  gone: z.array(path).max(5000).default([]),
  plugins: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)).max(10).default([]).describe("Plugins of this server that the site uses, in this order."),
});
export type RulesFile = z.output<typeof rulesSchema>;
export type Feed = RulesFile["seo"]["rss"][number];
export type Collection = RulesFile["collections"][string];

/** The published JSON Schema, for the completion of an editor. */
export const jsonSchema = () => ({ $id: "https://reslope.dev/schemas/reslope.site.v1.json", title: "reslope.site.json", ...z.toJSONSchema(rulesSchema, { io: "input" }) });
