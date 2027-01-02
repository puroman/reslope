// Every capability of Sites, once. The HTTP routes, the MCP tools and the commands of the CLI are made from this list, so none of them can have less.
import { z } from "zod";
import { SITE_EVENTS } from "./site-plugins";

export { SITE_EVENTS, type SiteEvent } from "./site-plugins";

export const SITE_SCOPES = ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox", "sites:preview", "sites:review",
  "domains:admin", "plugins:admin", "tenants:admin"] as const;
export type SiteScope = typeof SITE_SCOPES[number];
/** Each opens one dangerous part of `domains:admin`, which alone never includes it. */
export const ADMIN_OPTIONS = ["unlockHostnameReuse", "trustLocal", "configurePolicy"] as const;
export type AdminOption = typeof ADMIN_OPTIONS[number];
export const GRANT_PREFIX = "rsg_", MANAGER_PREFIX = "rsm_";
/** How much one token may do. The person who gives it can choose less or more, up to `most`. */
export const GRANT_LIMITS = {
  publishesPerHour: { normal: 60, most: 600, window: 3_600_000 },
  bindingsPerDay: { normal: 20, most: 200, window: 86_400_000 },
  domainsPerDay: { normal: 10, most: 100, window: 86_400_000 },
  sitesPerDay: { normal: 5, most: 100, window: 86_400_000 },
} as const;
export type GrantLimit = keyof typeof GRANT_LIMITS;

export interface SiteOperation {
  name: string;
  /** One sentence for the list of tools, the help of the command and the API reference. */
  summary: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  /** The words of the command after `reslope`. */
  cli: string;
  input: z.ZodObject;
  /** One of these opens it to an agent token. None means that no agent token can use it. */
  scopes: readonly SiteScope[];
  option?: AdminOption;
  /**
   * Who may do it in person: `manager` needs the management credential, `admin` an administrator of the server,
   * `member` any account, and the handler checks the artifact. `open` needs no account.
   */
  person: "manager" | "admin" | "member" | "open";
  /** The management credential opens it as well. */
  managed?: boolean;
  limit?: GrantLimit;
  /** It can take something away from visitors or keep it from coming back. */
  destructive?: boolean;
  /** Exists on Reslope Cloud alone, which RESLOPE_CLOUD=on turns on. */
  cloud?: boolean;
  /** On Reslope Cloud, an administrator of a workspace may do it too, for that workspace alone. */
  workspace?: boolean;
  /** Works without RESLOPE_SITES too. */
  always?: boolean;
  /** The field that the CLI fills from a file or a folder, and the one that it writes to a private file. */
  file?: string;
  folder?: string;
  secret?: string;
  /** The field that the command prints as it is, such as the text of a file. */
  prints?: string;
}

const text = (most: number) => z.string().trim().min(1).max(most);
const slug = text(128).describe("The artifact, by the last part of its address /s/<slug>.");
const id = text(128);
const hostname = text(253).describe("A host name such as www.example.com, without https:// and without a port.");
const version = id.describe("The exact version of the artifact.");
const reason = text(500);
const limit = z.coerce.number().int().min(1).max(200).default(50);
const cursor = z.string().max(500).optional().describe("nextCursor of the previous page.");
const domain = text(255).describe("A domain such as example.com, or a pattern such as *.sites.example.com.");
const filePath = text(1024).describe("A file of the site, such as public/index.html or templates/article.html.");
const files = z.record(z.string().min(1).max(1024), z.union([z.string(), z.strictObject({ base64: z.string() })]))
  .describe("Files by path. Text as it is, anything else as {\"base64\": \"…\"}.");
const expectedVersion = id.optional().describe("The latest version that you read. If there is a newer one, nothing changes.");
const expectedRevision = z.number().int().min(0).optional().describe("officialRevision as you read it. If somebody published since, nothing changes.");
const audience = z.enum(["public", "anyone", "private"]).describe("public is listed too, anyone needs the link, and private takes the site offline.");
const acknowledgeSameSite = z.boolean().optional().describe("Confirms the warning that the site and the app share a registrable domain.");

const collection = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).describe("A collection that the rules declare, such as posts.");
const record = z.string().regex(/^[A-Za-z0-9_.~:@+-]{1,200}$/, "may have up to 200 letters, digits and _ . ~ : @ + -").refine(value => value !== "." && value !== "..", "is not an ID.");
const recordId = record.describe("The ID of the record.");
const data = z.record(z.string().max(64), z.json()).describe("The fields of the record as JSON, such as {\"slug\": \"hello\", \"title\": \"Hello\"}.");
const revision = id.describe("The exact revision of the record.");
const locale = text(20).describe("A language of the site. The default is its main one.");
const translationOf = recordId.nullable().optional().describe("The record that this one translates.");
const note = text(500).optional().describe("A note for the history.");
const expectedDraft = id.optional().describe("The latest revision that you read. If there is a newer one, nothing changes.");
const schemaVersion = version.optional().describe("The version whose fields count. The default is the latest one.");
const publication = {
  publish: z.boolean().default(false).describe("Publish it at once as well. Needs sites:publish."),
  publishAt: text(40).optional().describe("Publish exactly this revision at a time such as 2026-05-31T12:00:00Z. Needs sites:publish."),
};
/** What content_export returns. Fields that only describe are accepted and ignored. */
const siteContent = z.object({
  format: z.literal("reslope-site-content"), formatVersion: z.literal(1),
  records: z.array(z.object({ collection, id: record, locale: locale.nullable().optional(), translationOf: record.nullable().optional(), data, published: data.nullable().optional() })).max(5000).default([]),
  media: z.array(z.object({ id: text(128), name: text(300), alt: z.string().max(1000).default(""), base64: z.string().optional() })).max(2000).default([]),
}).describe("The JSON of an export.");
const media = text(128).regex(/^med_[A-Za-z0-9]+$/, "is not the ID of a media object.").describe("The ID of the media object, such as med_1a2b.");
const mediaContent = z.string().min(1).describe("The file as base64.");
const mediaName = text(300).optional().describe("The name of the file. It becomes part of its address.");
const alt = z.string().trim().max(1000).describe("What the picture shows, for people who cannot see it.");
const redirectOldSlug = z.boolean().default(false).describe("Redirect the earlier address when the slug changed.");
/** What is reviewed: a version, or one revision of a record. */
const subject = {
  version: version.optional().describe("A version of the site. Or name a collection, a record and a revision."),
  collection: collection.optional(), record: recordId.optional(), revision: revision.optional(),
};
const comment = id.describe("The ID of the comment.");
const preview = id.describe("The ID of the preview.");
const webhook = id.describe("The ID of the webhook.");
const link = id.describe("The ID of the link.");
const linkDays = z.union([z.literal(7), z.literal(30), z.literal(90)]).describe("The link ends after this many days: 7, 30 or 90.");
const events = z.array(z.enum(SITE_EVENTS)).min(1).max(SITE_EVENTS.length);
const destination = z.string().trim().max(2000).regex(/^https:\/\//, "starts with https://");
const importName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, "may have lowercase letters, digits and hyphens").describe("Your name for the import, such as blog.");
/** Where a value stands in the JSON of somebody else, such as data.title or items.0.name. */
const jsonPath = z.string().trim().min(1).max(300);
const every = z.string().regex(/^[1-9][0-9]{0,3}(m|h|d)$/).describe("How often to import by itself, such as 15m, 6h or 1d. Without it only import_run does.");
const plugin = text(40).describe("The name of the plugin.");
const drafts = ["sites:write", "sites:publish", "sites:preview", "sites:review"] as const;

const workspace = text(200).describe("The workspace, by its ID or by the name in its address.");
/** What one workspace may use. */
export const CLOUD_QUOTAS = { liveSites: 10, domains: 10, mediaBytes: 5 * 1024 ** 3, trafficBytes: 100 * 1024 ** 3 } as const;
export type CloudQuota = keyof typeof CLOUD_QUOTAS;
const quotas = z.strictObject(Object.fromEntries(Object.keys(CLOUD_QUOTAS).map(name => [name, z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional()])))
  .describe("Numbers for liveSites (sites with a host name), domains, mediaBytes and trafficBytes of a month. Null takes the normal one.");

const limits = z.strictObject(Object.fromEntries(Object.entries(GRANT_LIMITS).map(([name, { most }]) => [name, z.number().int().min(0).max(most).optional()])));
const grant = {
  name: text(100).describe("What the token is for. It is shown in the audit log."),
  scopes: z.array(z.enum(SITE_SCOPES)).min(1).max(SITE_SCOPES.length),
  artifacts: z.array(slug).max(200).default([]).describe("The artifacts that the token may change, by slug."),
  allowCreate: z.boolean().default(false).describe("Lets the token create sites. Each one belongs to you and joins the artifacts of the token."),
  hostnames: z.array(hostname).max(200).default([]).describe("The host names that the token may bind and publish to."),
  adminOptions: z.strictObject(Object.fromEntries(ADMIN_OPTIONS.map(option => [option, z.boolean().optional()]))).default({}),
  expiresInDays: z.number().positive().max(90).default(30),
  limits: limits.default({}),
};
type Changes = { [K in keyof typeof grant]: z.ZodOptional<z.ZodType<z.output<(typeof grant)[K]>>> };
/** The same fields without their defaults, so that a change leaves everything alone that it does not name. */
const changes = Object.fromEntries(Object.entries(grant).map(([name, schema]) => [name, (schema instanceof z.ZodDefault ? schema.unwrap() : schema).optional()])) as unknown as Changes;

/** Keeps the literal names, and checks each entry against the type. */
const define = <const T extends readonly SiteOperation[]>(...operations: T) => operations;

export const siteOperations = define(
  { name: "management_credential_create", method: "POST", path: "/api/v1/auth/management-credential", cli: "grants credential create",
    summary: "Exchange a token of the sign-in provider, made for this purpose, for the management credential of your own account.",
    input: z.strictObject({ idToken: z.string().min(20).max(16_384).describe("A short-lived token with the management audience and scope.") }),
    scopes: [], person: "open", file: "idToken", secret: "credential" },
  { name: "management_credential_revoke", method: "DELETE", path: "/api/v1/auth/management-credential", cli: "grants credential revoke",
    summary: "End the management credential that sends this request.", input: z.strictObject({}), scopes: [], person: "manager", destructive: true },
  { name: "grant_create", method: "POST", path: "/api/v1/me/agent-grants", cli: "grants create",
    summary: "Give an agent a restricted token for listed artifacts, host names and scopes. The secret is shown once.",
    input: z.strictObject(grant), scopes: [], person: "manager", secret: "token" },
  { name: "grant_list", method: "GET", path: "/api/v1/me/agent-grants", cli: "grants list",
    summary: "List your agent grants and what each one may do.", input: z.strictObject({}), scopes: [], person: "manager" },
  { name: "grant_update", method: "PATCH", path: "/api/v1/me/agent-grants/{grantId}", cli: "grants update",
    summary: "Change the scopes, artifacts, host names, limits or end of a grant. It counts from the next request.",
    input: z.strictObject({ grantId: id, ...changes }), scopes: [], person: "manager" },
  { name: "grant_revoke", method: "DELETE", path: "/api/v1/me/agent-grants/{grantId}", cli: "grants revoke",
    summary: "End a grant at once. Its scheduled publications are cancelled and its previews stop. Published content stays.",
    input: z.strictObject({ grantId: id }), scopes: [], person: "manager", destructive: true },
  { name: "grant_recover", method: "POST", path: "/api/v1/me/agent-grants/{grantId}/revoke-and-recover", cli: "grants recover",
    summary: "End a grant and take back what it published. Without apply it only lists the changes and the conflicts.",
    input: z.strictObject({ grantId: id, apply: z.boolean().default(false).describe("Make the changes. Otherwise nothing changes.") }),
    scopes: [], person: "manager", destructive: true },
  { name: "connection_grant", method: "PUT", path: "/api/v1/me/connections/{connectionId}/agent-grant", cli: "grants connect",
    summary: "Give the same rights to an app that is already connected, such as an MCP client. It keeps its own token.",
    input: z.strictObject({ connectionId: id, ...grant }), scopes: [], person: "manager" },
  { name: "admin_grant_list", method: "GET", path: "/api/v1/admin/agent-grants", cli: "admin grants list",
    summary: "List the agent grants of every account on this server.", input: z.strictObject({}), scopes: [], person: "admin" },
  { name: "admin_grant_revoke", method: "DELETE", path: "/api/v1/admin/agent-grants/{grantId}", cli: "admin grants revoke",
    summary: "End anybody's agent grant as a safety action.", input: z.strictObject({ grantId: id, reason }), scopes: [], person: "admin", destructive: true },
  { name: "audit_list", method: "GET", path: "/api/v1/me/sites/audit", cli: "sites audit",
    summary: "Read what was changed on your sites, by whom and with which credential, including refused attempts.",
    input: z.strictObject({ slug: slug.optional(), grantId: id.optional(), limit, cursor }), scopes: [], person: "member", managed: true },
  { name: "policy_get", method: "GET", path: "/api/v1/artifacts/{slug}/site-policy", cli: "sites policy show",
    summary: "Show whether publications of this site need a second approval.", input: z.strictObject({ slug }),
    scopes: ["sites:write", "sites:publish", "sites:review"], person: "member", managed: true },
  { name: "policy_set", method: "PUT", path: "/api/v1/artifacts/{slug}/site-policy", cli: "sites policy set",
    summary: "Turn the second approval for publications of this site on or off.",
    input: z.strictObject({ slug, require_review: z.boolean() }), scopes: [], person: "manager" },
  { name: "site_policy_get", method: "GET", path: "/api/v1/admin/sites-policy", cli: "admin sites-policy show",
    summary: "Show the policy of this server for sites: same-site host names and the default for second approvals.", input: z.strictObject({}), scopes: ["domains:admin"], person: "admin" },
  { name: "site_policy_set", method: "PUT", path: "/api/v1/admin/sites-policy", cli: "admin sites-policy set",
    summary: "Change the policy of this server for sites. Each loosened rule comes back as a warning.",
    input: z.strictObject({ sameSite: z.enum(["allow", "deny"]).optional().describe("Whether sites may share the registrable domain of the app. Only for a server with a single account."),
      requireReviewByDefault: z.boolean().optional().describe("Whether a new site needs a second approval to publish."), acknowledgeSameSite }),
    scopes: ["domains:admin"], option: "configurePolicy", person: "admin" },
  { name: "domain_add", method: "POST", path: "/api/v1/admin/domains", cli: "admin domains add",
    summary: "Add a domain or a pattern such as *.sites.example.com to the pool. The answer holds the DNS record that proves control.",
    input: z.strictObject({ domain, includeSubdomains: z.boolean().default(false).describe("Every name below the domain can be used too."),
      workspace: id.optional().describe("The ID of the only workspace that may use it."), trustLocal: z.boolean().default(false).describe("Trust it without DNS, for an internal network. Needs the option trustLocal."),
      autoRestore: z.boolean().default(false).describe("Trust it again by itself when a failed DNS check succeeds later."), acknowledgeSameSite }),
    scopes: ["domains:admin"], person: "admin", workspace: true, limit: "domainsPerDay" },
  { name: "domain_list", method: "GET", path: "/api/v1/admin/domains", cli: "admin domains list",
    summary: "List the domains of the pool with their DNS record, their state and their host names.", input: z.strictObject({}), scopes: ["domains:admin"], person: "admin", workspace: true },
  { name: "domain_verify", method: "POST", path: "/api/v1/admin/domains/{domain}/verify", cli: "admin domains verify",
    summary: "Look the DNS record up now and trust the domain if it is there.", input: z.strictObject({ domain }), scopes: ["domains:admin"], person: "admin", workspace: true },
  { name: "domain_suspend", method: "POST", path: "/api/v1/admin/domains/{domain}/suspend", cli: "admin domains suspend",
    summary: "Stop trusting a domain at once. Each of its host names goes offline.", input: z.strictObject({ domain, reason }), scopes: ["domains:admin"], person: "admin", destructive: true },
  { name: "domain_restore", method: "POST", path: "/api/v1/admin/domains/{domain}/restore", cli: "admin domains restore",
    summary: "Trust a suspended domain again after a successful DNS check. One that a person suspended never comes back by itself. Its host names return to their earlier state.", input: z.strictObject({ domain, autoRestore: z.boolean().optional().describe("Trust it again by itself after a later failed DNS check. A suspension by a person switched this off.") }), scopes: ["domains:admin"], person: "admin" },
  { name: "domain_remove", method: "DELETE", path: "/api/v1/admin/domains/{domain}", cli: "admin domains remove",
    summary: "Remove a domain from the pool. Each of its host names goes offline and is unbound. Only an administrator of the server removes a suspended one.", input: z.strictObject({ domain }), scopes: ["domains:admin"], person: "admin", workspace: true, destructive: true },
  { name: "hostname_unlock", method: "POST", path: "/api/v1/admin/domains/hostnames/{hostname}/unlock-reuse", cli: "admin domains unlock-reuse",
    summary: "Let a host name that served another artifact be bound to this one, once, within 24 hours.",
    input: z.strictObject({ hostname, artifact: slug, reason }), scopes: ["domains:admin"], option: "unlockHostnameReuse", person: "admin", destructive: true },
  { name: "certificate_check", method: "GET", path: "/api/v1/admin/certificates/{hostname}", cli: "admin domains certificate",
    summary: "Show the certificate that this server presents for a host name, before or after its DNS moves.", input: z.strictObject({ hostname }), scopes: ["domains:admin"], person: "admin" },
  { name: "certificate_issue", method: "POST", path: "/api/v1/admin/certificates/{hostname}", cli: "admin domains issue-certificate",
    summary: "Ask the web server in front for the certificate of a bound host name now, before its first visitor.", input: z.strictObject({ hostname }), scopes: ["domains:admin"], person: "admin" },
  { name: "workspace_list", method: "GET", path: "/api/v1/admin/workspaces", cli: "admin workspaces list",
    summary: "List the workspaces of Reslope Cloud with their address, their use and their quotas.", input: z.strictObject({ limit, cursor }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "workspace_get", method: "GET", path: "/api/v1/admin/workspaces/{workspace}", cli: "admin workspaces show",
    summary: "Show one workspace of Reslope Cloud: its address, its administrators, its use of this month and its quotas.", input: z.strictObject({ workspace }), scopes: ["tenants:admin", "domains:admin"], person: "admin", workspace: true, cloud: true },
  { name: "workspace_create", method: "POST", path: "/api/v1/admin/workspaces", cli: "admin workspaces create",
    summary: "Make a workspace on Reslope Cloud with its own address and its first administrator.",
    input: z.strictObject({ name: text(100), slug: text(63).describe("The name in its address, such as acme. It never changes."), administrator: text(320).describe("The verified email address or the ID of an active account."), quotas: quotas.default({}) }),
    scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "workspace_update", method: "PATCH", path: "/api/v1/admin/workspaces/{workspace}", cli: "admin workspaces update",
    summary: "Rename a workspace of Reslope Cloud or change its quotas.", input: z.strictObject({ workspace, name: text(100).optional(), quotas: quotas.optional() }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "workspace_suspend", method: "POST", path: "/api/v1/admin/workspaces/{workspace}/suspend", cli: "admin workspaces suspend",
    summary: "Close a workspace at once. Its app, its artifacts and all its sites stop from the next request.", input: z.strictObject({ workspace, reason }), scopes: ["tenants:admin"], person: "admin", destructive: true, cloud: true },
  { name: "workspace_restore", method: "POST", path: "/api/v1/admin/workspaces/{workspace}/restore", cli: "admin workspaces restore",
    summary: "Open a suspended workspace again. Its sites serve what they served before.", input: z.strictObject({ workspace }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "site_suspend", method: "POST", path: "/api/v1/admin/sites/{slug}/suspend", cli: "admin workspaces suspend-site",
    summary: "Take one artifact of any workspace down at once, with each of its host names and shares.", input: z.strictObject({ slug, reason }), scopes: ["tenants:admin"], person: "admin", destructive: true, cloud: true },
  { name: "site_restore", method: "POST", path: "/api/v1/admin/sites/{slug}/restore", cli: "admin workspaces restore-site",
    summary: "Put an artifact back that was taken down.", input: z.strictObject({ slug }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "cloud_policy_get", method: "GET", path: "/api/v1/admin/cloud-policy", cli: "admin workspaces policy show",
    summary: "Show the quotas that every workspace starts with, and whether new sites wait for a review.", input: z.strictObject({}), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "cloud_policy_set", method: "PUT", path: "/api/v1/admin/cloud-policy", cli: "admin workspaces policy set",
    summary: "Change the quotas that every workspace starts with, and whether the first publication of a new site waits for a review.",
    input: z.strictObject({ quotas: quotas.optional(), reviewNewSites: z.boolean().optional().describe("The first version of each site needs an approval by an administrator of this server.") }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "new_site_list", method: "GET", path: "/api/v1/admin/site-reviews", cli: "admin workspaces new-sites",
    summary: "List the new sites that wait for the review of this server. Answer with review_decide.", input: z.strictObject({ limit, cursor }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "report_contact", method: "GET", path: "/api/v1/abuse-reports", cli: "reports contact",
    summary: "Show where anybody can report abuse of a site on this server.", input: z.strictObject({}), scopes: [], person: "open", cloud: true },
  { name: "report_create", method: "POST", path: "/api/v1/abuse-reports", cli: "reports create",
    summary: "Report phishing, malware or other abuse of a site on this server. Nobody needs an account for it.",
    input: z.strictObject({ address: z.string().trim().max(2000).regex(/^https?:\/\//, "starts with https://").describe("The address of the page."), reason: text(4000).describe("What is wrong with it."),
      contact: text(320).optional().describe("An email address for questions. Only the administrators see it.") }), scopes: [], person: "open", cloud: true },
  { name: "report_list", method: "GET", path: "/api/v1/admin/abuse-reports", cli: "reports list",
    summary: "List the reports of abuse, the open ones first.", input: z.strictObject({ state: z.enum(["open", "closed"]).optional(), limit, cursor }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "report_close", method: "POST", path: "/api/v1/admin/abuse-reports/{report}/close", cli: "reports close",
    summary: "Close a report of abuse with what was decided. Suspend the site or its workspace with site_suspend or workspace_suspend.",
    input: z.strictObject({ report: id.describe("The ID of the report."), decision: reason.describe("What you found and did.") }), scopes: ["tenants:admin"], person: "admin", cloud: true },
  { name: "plugin_list", method: "GET", path: "/api/v1/admin/sites-plugins", cli: "admin plugins list",
    summary: "List the plugins of this server with what each may do and which sites use it.", input: z.strictObject({}), scopes: ["plugins:admin"], person: "admin" },
  { name: "plugin_get", method: "GET", path: "/api/v1/admin/sites-plugins/{plugin}", cli: "admin plugins show",
    summary: "Show one plugin with its settings and its code.", input: z.strictObject({ plugin }), scopes: ["plugins:admin"], person: "admin" },
  { name: "plugin_install", method: "POST", path: "/api/v1/admin/sites-plugins", cli: "admin plugins install",
    summary: "Install a plugin or a new version of it from one JavaScript file. It does nothing until it is enabled. A new version that asks for more is switched off again.",
    input: z.strictObject({ code: z.string().min(1).max(256 * 1024).describe("The code of the plugin. It exports its manifest as plugin.") }), scopes: ["plugins:admin"], person: "admin", file: "code" },
  { name: "plugin_enable", method: "POST", path: "/api/v1/admin/sites-plugins/{plugin}/enable", cli: "admin plugins enable",
    summary: "Let sites use a plugin, and allow exactly what it asks for.",
    input: z.strictObject({ plugin, allow: z.array(text(300)).max(30).default([]).describe("Everything that its manifest asks for: files, records, and network:<host> for each host name.") }), scopes: ["plugins:admin"], person: "admin" },
  { name: "plugin_disable", method: "POST", path: "/api/v1/admin/sites-plugins/{plugin}/disable", cli: "admin plugins disable",
    summary: "Switch a plugin off on every site at once. Its settings stay.", input: z.strictObject({ plugin }), scopes: ["plugins:admin"], person: "admin", destructive: true },
  { name: "plugin_configure", method: "PATCH", path: "/api/v1/admin/sites-plugins/{plugin}", cli: "admin plugins configure",
    summary: "Change settings of a plugin. Null puts one back to its default.", input: z.strictObject({ plugin, settings: z.record(z.string().max(64), z.union([z.string().max(8000), z.number(), z.boolean(), z.null()])).describe("The settings as JSON, such as {\"color\": \"red\"}.") }), scopes: ["plugins:admin"], person: "admin" },
  { name: "plugin_remove", method: "DELETE", path: "/api/v1/admin/sites-plugins/{plugin}", cli: "admin plugins remove",
    summary: "Remove a plugin with its settings.", input: z.strictObject({ plugin }), scopes: ["plugins:admin"], person: "admin", destructive: true },
  { name: "site_list", method: "GET", path: "/api/v1/me/sites", cli: "sites list",
    summary: "List your sites with their host names, what each serves, and why one is offline.", input: z.strictObject({ slug: slug.optional() }),
    scopes: ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox", "sites:preview", "sites:review"], person: "member", managed: true },
  { name: "site_schema", method: "GET", path: "/api/v1/sites/rules-schema", cli: "sites schema",
    summary: "Read the JSON Schema of reslope.site.json, the file with the rules of a site.", input: z.strictObject({}), scopes: [], person: "open" },
  { name: "site_create", method: "POST", path: "/api/v1/sites", cli: "sites create",
    summary: "Create a site from your files, or from a small starter. It is private and has no host name yet.",
    input: z.strictObject({ title: text(120), files: files.optional(), starter: z.enum(["page", "blog"]).default("page").describe("What to start with when you send no files.") }),
    scopes: ["sites:write"], person: "member", folder: "files", limit: "sitesPerDay" },
  { name: "site_get", method: "GET", path: "/api/v1/artifacts/{slug}/site", cli: "sites show",
    summary: "Show a site: its latest and its official version, who can open it, its rules, collections and host names.", input: z.strictObject({ slug, version: version.optional() }),
    scopes: ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox", "sites:preview", "sites:review"], person: "member" },
  { name: "site_files", method: "GET", path: "/api/v1/artifacts/{slug}/site/files", cli: "sites files list",
    summary: "List the files of a version.", input: z.strictObject({ slug, version: version.optional().describe("The default is the latest version.") }),
    scopes: ["sites:write", "sites:publish", "sites:preview", "sites:review"], person: "member" },
  { name: "site_file_get", method: "GET", path: "/api/v1/artifacts/{slug}/site/file", cli: "sites files get",
    summary: "Read one file of a version, as text or as base64.", input: z.strictObject({ slug, path: filePath, version: version.optional().describe("The default is the latest version.") }),
    scopes: ["sites:write", "sites:publish", "sites:preview", "sites:review"], person: "member", prints: "text" },
  { name: "site_upload", method: "POST", path: "/api/v1/artifacts/{slug}/site/versions", cli: "sites upload",
    summary: "Save a new version made of exactly these files. Visitors see it only after you publish it.", input: z.strictObject({ slug, files, expectedVersion }),
    scopes: ["sites:write"], person: "member", folder: "files" },
  { name: "site_files_update", method: "PATCH", path: "/api/v1/artifacts/{slug}/site/files", cli: "sites files update",
    summary: "Save a new version with some files added, replaced or deleted. The others stay as they are.",
    input: z.strictObject({ slug, set: files.default({}), delete: z.array(filePath).max(5000).default([]), expectedVersion }), scopes: ["sites:write"], person: "member", folder: "set" },
  { name: "site_validate", method: "POST", path: "/api/v1/artifacts/{slug}/site/validate", cli: "sites validate",
    summary: "Check the rules of a version, or of your changes to it, without saving anything.",
    input: z.strictObject({ slug, version: version.optional().describe("The default is the latest version."), set: files.default({}), delete: z.array(filePath).max(5000).default([]) }),
    scopes: ["sites:write", "sites:publish"], person: "member", folder: "set" },
  { name: "site_compare", method: "POST", path: "/api/v1/artifacts/{slug}/site/compare", cli: "sites compare",
    summary: "Compare a site with the website that it takes the place of: status, type, title, canonical address and content of every address. It asks the web server in front directly, so it works before the DNS moves.",
    input: z.strictObject({ slug, source: text(300).describe("The website to compare with, such as https://www.example.com."),
      hostname: hostname.optional().describe("A host name of the site that is switched on. Without it, this only lists what the website has."),
      paths: z.array(text(2000).regex(/^\//, "Starts with /.")).min(1).max(500).optional().describe("The addresses to look at. The default is what the sitemap and the links of the website lead to, up to 500. Name those that only scripts open. Repeat with left from the answer until it is empty.") }),
    scopes: ["sites:write"], person: "member" },
  { name: "site_publish", method: "POST", path: "/api/v1/artifacts/{slug}/site/publish", cli: "sites publish",
    summary: "Make one exact version the official one. Every host name that is on shows it at once.",
    input: z.strictObject({ slug, version, expectedRevision, audience: audience.exclude(["private"]).optional().describe("Also open the main link. A site is served only while its link is open."),
      records: z.array(z.strictObject({ collection, record: recordId, revision })).max(200).default([]).describe("Revisions to publish together with the version. They are checked against its fields.") }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour" },
  { name: "site_unpublish", method: "POST", path: "/api/v1/artifacts/{slug}/site/unpublish", cli: "sites unpublish",
    summary: "Clear the official version. The site is offline on every host name from the next request.", input: z.strictObject({ slug, expectedRevision }),
    scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "site_access", method: "PUT", path: "/api/v1/artifacts/{slug}/site/access", cli: "sites access",
    summary: "Open the main link of a site to everybody, or close it. A closed site is offline on every host name.", input: z.strictObject({ slug, audience }),
    scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "site_icon_get", method: "GET", path: "/api/v1/artifacts/{slug}/site/icon", cli: "sites icon show",
    summary: "Show the icon of a site and where it comes from: the setting, the official version or this server.", input: z.strictObject({ slug }), scopes: drafts, person: "member" },
  { name: "site_icon_set", method: "PUT", path: "/api/v1/artifacts/{slug}/site/icon", cli: "sites icon set",
    summary: "Set the icon of a site on all its addresses at once. It wins over the one in the version. Not possible while the site needs approvals.",
    input: z.strictObject({ slug, content: z.string().min(1).describe("A PNG, SVG, WebP or JPEG file of up to 2 MB as base64, best square.") }), scopes: ["sites:publish"], person: "member", file: "content" },
  { name: "site_icon_remove", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/icon", cli: "sites icon remove",
    summary: "Remove the icon that was set. The site shows the one in its version again, or the icon of this server.", input: z.strictObject({ slug }), scopes: ["sites:publish"], person: "member" },
  { name: "site_history", method: "GET", path: "/api/v1/artifacts/{slug}/site/history", cli: "sites history",
    summary: "List every change that visitors saw: versions, records and who published them.", input: z.strictObject({ slug, limit, cursor }), scopes: drafts, person: "member" },
  { name: "site_rollback", method: "POST", path: "/api/v1/artifacts/{slug}/site/rollback", cli: "sites rollback",
    summary: "Go back to an earlier published version, and to the records of that moment if you ask for them.",
    input: z.strictObject({ slug, version: version.optional().describe("A version that was official before."), publication: id.optional().describe("An entry of the history, in place of a version. The site goes back to the moment after it."),
      records: z.boolean().default(false).describe("Also put every record back to what was published then."), expectedRevision }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour", destructive: true },
  { name: "record_list", method: "GET", path: "/api/v1/artifacts/{slug}/records", cli: "sites records list",
    summary: "List the records of a site with their drafts and what is published.",
    input: z.strictObject({ slug, collection: collection.optional(), state: z.enum(["draft", "review", "archived", "published", "changed"]).optional().describe("changed means published with a newer draft."), locale: locale.optional(), search: text(200).optional(), limit, cursor }),
    scopes: drafts, person: "member" },
  { name: "record_get", method: "GET", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}", cli: "sites records get",
    summary: "Read a record: its latest draft, or the revision that you name.", input: z.strictObject({ slug, collection, record: recordId, revision: revision.optional() }), scopes: drafts, person: "member" },
  { name: "record_create", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}", cli: "sites records create",
    summary: "Write a new record, such as an article. It is a draft until it is published.",
    input: z.strictObject({ slug, collection, id: record.optional().describe("An ID of your own. Without one the server makes it."), data, locale: locale.optional(), translationOf, note, version: schemaVersion, ...publication }),
    scopes: ["sites:write"], person: "member" },
  { name: "record_save", method: "PATCH", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}", cli: "sites records save",
    summary: "Save a new draft of a record. Fields that you leave out stay, null removes one, and visitors see no change.",
    input: z.strictObject({ slug, collection, record: recordId, data, replace: z.boolean().default(false).describe("The fields that you send are all that stays."), expectedRevision: expectedDraft, translationOf, note, version: schemaVersion, ...publication, redirectOldSlug }),
    scopes: ["sites:write"], person: "member" },
  { name: "record_import", method: "POST", path: "/api/v1/artifacts/{slug}/site/records/import", cli: "sites records import",
    summary: "Write up to 200 records at once. Either all of them are saved or none.",
    input: z.strictObject({ slug, version: schemaVersion, records: z.array(z.strictObject({ collection, id: record.optional(), data, locale: locale.optional(), translationOf, note })).min(1).max(200),
      publish: z.boolean().default(false).describe("Publish them at once as well. Needs sites:publish.") }),
    scopes: ["sites:write"], person: "member" },
  { name: "record_publish", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/publish", cli: "sites records publish",
    summary: "Show one exact revision to visitors, now or at a time.", input: z.strictObject({ slug, collection, record: recordId, revision, publishAt: publication.publishAt, redirectOldSlug }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour" },
  { name: "record_unpublish", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/unpublish", cli: "sites records unpublish",
    summary: "Take a record away from visitors. Its drafts and its history stay.", input: z.strictObject({ slug, collection, record: recordId }), scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "record_archive", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/archive", cli: "sites records archive",
    summary: "Unpublish a record and put it away. A new draft brings it back.", input: z.strictObject({ slug, collection, record: recordId }), scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "record_delete", method: "DELETE", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}", cli: "sites records delete",
    summary: "Delete a record with its history. One that was published before needs sites:publish.", input: z.strictObject({ slug, collection, record: recordId }), scopes: ["sites:write"], person: "member", destructive: true },
  { name: "record_revisions", method: "GET", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/revisions", cli: "sites records history",
    summary: "List the revisions of a record, newest first.", input: z.strictObject({ slug, collection, record: recordId, limit, cursor }), scopes: drafts, person: "member" },
  { name: "record_restore", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/restore", cli: "sites records restore",
    summary: "Make a new draft from an earlier revision. Visitors see no change.", input: z.strictObject({ slug, collection, record: recordId, revision, expectedRevision: expectedDraft }), scopes: ["sites:write"], person: "member" },
  { name: "record_rollback", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/rollback", cli: "sites records rollback",
    summary: "Publish an earlier published revision again. It becomes a new revision, and your draft stays.", input: z.strictObject({ slug, collection, record: recordId, revision }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour", destructive: true },
  { name: "record_schedules", method: "GET", path: "/api/v1/artifacts/{slug}/site/schedules", cli: "sites records plans",
    summary: "List the planned publications of a site and what became of them.", input: z.strictObject({ slug, state: z.enum(["waiting", "done", "cancelled", "failed"]).optional() }), scopes: drafts, person: "member" },
  { name: "record_unschedule", method: "DELETE", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/schedule", cli: "sites records unplan",
    summary: "Cancel the planned publication of a record.", input: z.strictObject({ slug, collection, record: recordId }), scopes: ["sites:publish"], person: "member" },
  { name: "slug_release", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/slugs/{collection}/{recordSlug}", cli: "sites records release-slug",
    summary: "Free an earlier slug of a record, so that another record can have it. Its redirect ends.", input: z.strictObject({ slug, collection, recordSlug: text(200).describe("The slug, such as my-first-post."), locale: locale.optional() }),
    scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "data_copies", method: "GET", path: "/api/v1/artifacts/{slug}/site/data-copies", cli: "sites records copies",
    summary: "List the collections that moved from artifact data into records, and read the copy that was kept.", input: z.strictObject({ slug, collection: collection.optional() }), scopes: drafts, person: "member" },
  { name: "data_copy_delete", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/data-copies/{collection}", cli: "sites records delete-copy",
    summary: "Delete the kept copy of a collection that moved into records.", input: z.strictObject({ slug, collection }), scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "media_upload", method: "POST", path: "/api/v1/artifacts/{slug}/site/media", cli: "sites media upload",
    summary: "Add a picture or a document to the media store of a site. It is private until published content shows it.",
    input: z.strictObject({ slug, content: mediaContent, name: mediaName, alt: alt.optional() }), scopes: ["sites:write"], person: "member", file: "content" },
  { name: "media_list", method: "GET", path: "/api/v1/artifacts/{slug}/site/media", cli: "sites media list",
    summary: "List the media store of a site.", input: z.strictObject({ slug, search: text(200).optional(), limit, cursor }), scopes: drafts, person: "member" },
  { name: "media_get", method: "GET", path: "/api/v1/artifacts/{slug}/site/media/{media}", cli: "sites media show",
    summary: "Show one object with its sizes and the published content that shows it.", input: z.strictObject({ slug, media }), scopes: drafts, person: "member" },
  { name: "media_read", method: "GET", path: "/api/v1/artifacts/{slug}/site/media/{media}/content", cli: "sites media read",
    summary: "Read the file of an object as base64.", input: z.strictObject({ slug, media, width: z.coerce.number().int().min(1).max(10_000).optional().describe("A smaller version, by its width.") }), scopes: drafts, person: "member" },
  { name: "media_update", method: "PATCH", path: "/api/v1/artifacts/{slug}/site/media/{media}", cli: "sites media update",
    summary: "Change the description of an object that is not published. Not possible while the site needs approvals.", input: z.strictObject({ slug, media, alt }), scopes: ["sites:write"], person: "member" },
  { name: "media_replace", method: "POST", path: "/api/v1/artifacts/{slug}/site/media/{media}/replace", cli: "sites media replace",
    summary: "Add a new object in place of another. Content that names the old one keeps it until you change it.", input: z.strictObject({ slug, media, content: mediaContent, name: mediaName, alt: alt.optional() }), scopes: ["sites:write"], person: "member", file: "content" },
  { name: "media_delete", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/media/{media}", cli: "sites media delete",
    summary: "Delete an object and its file. Published content must not show it any more.", input: z.strictObject({ slug, media }), scopes: ["sites:write"], person: "member", destructive: true },
  { name: "content_export", method: "GET", path: "/api/v1/artifacts/{slug}/site/content", cli: "sites content export",
    summary: "Read all records and the list of the media store as one JSON document, to copy or keep.", input: z.strictObject({ slug, media: z.stringbool().or(z.boolean()).default(false).describe("With the files of the media store as base64.") }), scopes: drafts, person: "member" },
  { name: "content_import", method: "POST", path: "/api/v1/artifacts/{slug}/site/content", cli: "sites content import",
    summary: "Write the records and media of an export into this site, as drafts unless you publish them. Either all of it is saved or none.",
    input: z.strictObject({ slug, content: siteContent, publish: z.boolean().default(false).describe("Publish what was published in the export. Needs sites:publish.") }), scopes: ["sites:write"], person: "member", file: "content" },
  { name: "review_submit", method: "POST", path: "/api/v1/artifacts/{slug}/site-reviews/requests", cli: "sites reviews submit",
    summary: "Ask for the approval of one exact version, or of one exact revision of a record.", input: z.strictObject({ slug, ...subject, note: note.describe("What the reviewer should look at.") }), scopes: ["sites:write"], person: "member" },
  { name: "review_withdraw", method: "DELETE", path: "/api/v1/artifacts/{slug}/site-reviews/requests", cli: "sites reviews withdraw",
    summary: "Take back a request for approval that nobody has answered.", input: z.strictObject({ slug, ...subject }), scopes: ["sites:write"], person: "member" },
  { name: "review_list", method: "GET", path: "/api/v1/artifacts/{slug}/site-reviews", cli: "sites reviews list",
    summary: "List what waits for an approval, and what was approved or rejected.", input: z.strictObject({ slug, state: z.enum(["waiting", "approved", "rejected", "cancelled"]).optional(), limit, cursor }), scopes: [...drafts, "tenants:admin"], person: "member", managed: true },
  { name: "review_compare", method: "GET", path: "/api/v1/artifacts/{slug}/site-reviews/compare", cli: "sites reviews compare",
    summary: "Show what would change for visitors: the files of a version or the fields of a revision, beside what is live now.", input: z.strictObject({ slug, ...subject }), scopes: [...drafts, "tenants:admin"], person: "member", managed: true },
  { name: "review_decide", method: "POST", path: "/api/v1/artifacts/{slug}/site-reviews", cli: "sites reviews decide",
    summary: "Approve or reject one exact version or revision. Nobody approves their own work: the owner does it with the management credential, or another token with sites:review.",
    input: z.strictObject({ slug, ...subject, decision: z.enum(["approve", "reject"]), note: note.describe("The answer to the author.") }), scopes: ["sites:review", "tenants:admin"], person: "manager" },
  { name: "comment_create", method: "POST", path: "/api/v1/artifacts/{slug}/records/{collection}/{record}/comments", cli: "sites comments create",
    summary: "Comment on a record, on one of its fields or on words in it, or answer a comment.",
    input: z.strictObject({ slug, collection, record: recordId, body: z.string().trim().min(1).max(10_000), field: text(64).optional().describe("The field that it is about."), quote: text(1000).optional().describe("The words in that field that it is about."),
      replyTo: id.optional().describe("The comment that this one answers."), revision: revision.optional().describe("The revision that you read. The default is the latest one.") }), scopes: ["sites:write", "sites:publish", "sites:review"], person: "member" },
  { name: "comment_list", method: "GET", path: "/api/v1/artifacts/{slug}/site/comments", cli: "sites comments list",
    summary: "List the comments on the records of a site, each with its answers.", input: z.strictObject({ slug, collection: collection.optional(), record: recordId.optional(), state: z.enum(["open", "resolved"]).optional(), limit, cursor }), scopes: drafts, person: "member" },
  { name: "comment_resolve", method: "PATCH", path: "/api/v1/artifacts/{slug}/site/comments/{comment}", cli: "sites comments resolve",
    summary: "Close a comment, and name the revision that settled it. Or open it again.", input: z.strictObject({ slug, comment, resolved: z.boolean().default(true), revision: revision.optional().describe("The revision that does what the comment asks for.") }),
    scopes: ["sites:write", "sites:publish", "sites:review"], person: "member" },
  { name: "preview_create", method: "POST", path: "/api/v1/artifacts/{slug}/site/previews", cli: "sites previews create",
    summary: "Make a private preview of drafts. Its link works once, soon, and ends with your rights.",
    input: z.strictObject({ slug, version: version.optional().describe("The default is the latest version."), drafts: z.boolean().default(true).describe("Show the latest draft of each record. Otherwise only what is published, and the revisions that you name."),
      revisions: z.array(z.strictObject({ collection, record: recordId, revision })).max(200).default([]).describe("Show exactly these revisions."),
      view: z.enum(["page", "reader"]).optional().describe("page opens it as a site on an address of its own, when this server has a domain for previews. reader opens it in the sandbox of the app."),
      minutes: z.number().int().min(5).max(1440).default(60).describe("How long it can be used.") }),
    scopes: ["sites:preview"], person: "member" },
  { name: "preview_list", method: "GET", path: "/api/v1/artifacts/{slug}/site/previews", cli: "sites previews list",
    summary: "List the previews of a site that can still be used.", input: z.strictObject({ slug }), scopes: drafts, person: "member" },
  { name: "preview_page", method: "GET", path: "/api/v1/artifacts/{slug}/site/previews/{preview}/page", cli: "sites previews page",
    summary: "Read one page of a preview as visitors would get it: its status, its headers and its text.", input: z.strictObject({ slug, preview, path: z.string().regex(/^\//, "starts with /").max(2000).default("/").describe("The address on the site, such as /blog/hello.") }), scopes: ["sites:preview"], person: "member", prints: "text" },
  { name: "preview_revoke", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/previews/{preview}", cli: "sites previews revoke",
    summary: "End a preview at once.", input: z.strictObject({ slug, preview }), scopes: drafts, person: "member", destructive: true },
  { name: "webhook_create", method: "POST", path: "/api/v1/artifacts/{slug}/site/webhooks", cli: "sites webhooks create",
    summary: "Send signed messages about a site to an HTTPS address. The secret for the signature is shown once.",
    input: z.strictObject({ slug, url: destination.describe("The address, such as https://example.com/hooks/reslope."), events: events.default([...SITE_EVENTS]).describe("What to send. The default is everything.") }),
    scopes: ["sites:write"], person: "member", secret: "secret" },
  { name: "webhook_list", method: "GET", path: "/api/v1/artifacts/{slug}/site/webhooks", cli: "sites webhooks list",
    summary: "List the webhooks of a site.", input: z.strictObject({ slug }), scopes: ["sites:write"], person: "member" },
  { name: "webhook_update", method: "PATCH", path: "/api/v1/artifacts/{slug}/site/webhooks/{webhook}", cli: "sites webhooks update",
    summary: "Change the address or the events of a webhook, or switch it off and on.", input: z.strictObject({ slug, webhook, url: destination.optional(), events: events.optional(), enabled: z.boolean().optional() }), scopes: ["sites:write"], person: "member" },
  { name: "webhook_delete", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/webhooks/{webhook}", cli: "sites webhooks delete",
    summary: "Delete a webhook and its log.", input: z.strictObject({ slug, webhook }), scopes: ["sites:write"], person: "member", destructive: true },
  { name: "webhook_deliveries", method: "GET", path: "/api/v1/artifacts/{slug}/site/webhooks/{webhook}/deliveries", cli: "sites webhooks deliveries",
    summary: "Read what was sent to a webhook and how it answered.", input: z.strictObject({ slug, webhook, state: z.enum(["waiting", "sent", "failed"]).optional(), limit, cursor }), scopes: ["sites:write"], person: "member" },
  { name: "webhook_redeliver", method: "POST", path: "/api/v1/artifacts/{slug}/site/webhooks/{webhook}/deliveries/{delivery}", cli: "sites webhooks redeliver",
    summary: "Send one message again.", input: z.strictObject({ slug, webhook, delivery: id.describe("The ID of the delivery.") }), scopes: ["sites:write"], person: "member" },
  { name: "import_set", method: "PUT", path: "/api/v1/artifacts/{slug}/site/imports/{import}", cli: "sites imports set",
    summary: "Read records from the JSON API of another CMS into a collection, as drafts. This saves where they come from.",
    input: z.strictObject({ slug, import: importName, url: destination.describe("The address that answers with JSON. It is only read."), collection,
      items: jsonPath.optional().describe("Where the list stands in the answer, such as data.posts. Without it the answer itself is the list."),
      idField: jsonPath.default("id").describe("Where each item has its ID."), fields: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), jsonPath).describe("The fields of the record and where each item has them, such as {\"title\": \"attributes.title\"}."),
      locale: locale.optional(), header: z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/).default("Authorization").describe("The header that carries the key."), prefix: z.string().regex(/^[ -~]{0,50}$/).default("Bearer ").describe("What stands before the key."),
      key: z.string().trim().min(1).max(8000).optional().describe("The key of the other CMS, if it needs one. It is never shown again. Without it the earlier key stays while the host name does."), every: every.optional() }),
    scopes: ["sites:write"], person: "member", file: "key" },
  { name: "import_list", method: "GET", path: "/api/v1/artifacts/{slug}/site/imports", cli: "sites imports list",
    summary: "List the imports of a site and how each one ended last.", input: z.strictObject({ slug }), scopes: ["sites:write"], person: "member" },
  { name: "import_run", method: "POST", path: "/api/v1/artifacts/{slug}/site/imports/{import}/run", cli: "sites imports run",
    summary: "Import now. What changed becomes a new draft, and nothing is published or deleted.", input: z.strictObject({ slug, import: importName }), scopes: ["sites:write"], person: "member" },
  { name: "import_delete", method: "DELETE", path: "/api/v1/artifacts/{slug}/site/imports/{import}", cli: "sites imports delete",
    summary: "Forget an import and its key. The records stay.", input: z.strictObject({ slug, import: importName }), scopes: ["sites:write"], person: "member", destructive: true },
  { name: "site_domains", method: "GET", path: "/api/v1/me/sites/domains", cli: "sites domains",
    summary: "List the domains whose host names you can bind.", input: z.strictObject({}), scopes: ["sites:bind", "sites:write"], person: "member" },
  { name: "host_bind", method: "POST", path: "/api/v1/artifacts/{slug}/hosts", cli: "sites bind",
    summary: "Bind a host name from a verified domain to your artifact. It serves nothing until it is switched on.",
    input: z.strictObject({ slug, hostname, canonical: z.boolean().optional().describe("The main address. The others redirect to it. The first host name becomes it by itself."),
      staging: z.boolean().default(false).describe("Serves the same content, hidden from search engines."),
      enable: version.optional().describe("Switch it on as well, for this exact official version. Needs sites:unsandbox."), acknowledgeSameSite }),
    scopes: ["sites:bind", "domains:admin"], person: "member", limit: "bindingsPerDay" },
  { name: "host_update", method: "PATCH", path: "/api/v1/artifacts/{slug}/hosts/{hostname}", cli: "sites host",
    summary: "Make a host name the main address, or turn it into a staging address and back.",
    input: z.strictObject({ slug, hostname, canonical: z.literal(true).optional().describe("Make it the main address."), staging: z.boolean().optional() }), scopes: ["sites:bind"], person: "member" },
  { name: "host_unbind", method: "DELETE", path: "/api/v1/artifacts/{slug}/hosts/{hostname}", cli: "sites unbind",
    summary: "Take a host name off the artifact. It can redirect to the main address for a while, which only the owner's credentials can ask for.",
    input: z.strictObject({ slug, hostname, redirect: z.boolean().default(false).describe("Redirect to the main address."), redirectDays: z.number().int().min(1).max(3650).default(90) }),
    scopes: ["sites:bind", "domains:admin"], person: "member", destructive: true },
  { name: "host_enable", method: "POST", path: "/api/v1/artifacts/{slug}/hosts/{hostname}/enable", cli: "sites enable",
    summary: "Serve the exact official version on this host name, without the sandbox of the app.",
    input: z.strictObject({ slug, hostname, version, acknowledgeSameSite }), scopes: ["sites:unsandbox"], person: "member" },
  { name: "host_disable", method: "POST", path: "/api/v1/artifacts/{slug}/hosts/{hostname}/disable", cli: "sites disable",
    summary: "Take a host name offline from the next request. It stays bound.",
    input: z.strictObject({ slug, hostname }), scopes: ["sites:unsandbox", "domains:admin"], person: "member", destructive: true },
  { name: "share_list", method: "GET", path: "/api/v1/artifacts/{slug}/public-shares", cli: "sites shares list",
    summary: "List the links that anybody can open, and which of them are open on the share domain.", input: z.strictObject({ slug }), scopes: ["sites:unsandbox", "sites:publish", "sites:write"], person: "member" },
  { name: "share_enable", method: "POST", path: "/api/v1/artifacts/{slug}/public-shares", cli: "sites shares enable",
    summary: "Open a public link on the share domain, without the sandbox of the app. Visitors without an account then go there. Comments stay in the app.",
    input: z.strictObject({ slug, version: version.describe("The exact version that you approve: the official one for the main link, or the one that the other link is fixed to."),
      link: link.optional().describe("The ID of a link of its own. Without it, the main link is meant.") }), scopes: ["sites:unsandbox"], person: "member", limit: "bindingsPerDay" },
  { name: "share_disable", method: "DELETE", path: "/api/v1/artifacts/{slug}/public-shares/{share}", cli: "sites shares disable",
    summary: "Take a shared page off the share domain. Its link opens the reader of the app again, and its address is never used again.",
    input: z.strictObject({ slug, share: text(253).describe("The address of the share on the share domain, or its first part.") }), scopes: ["sites:unsandbox", "sites:publish"], person: "member", destructive: true },
  { name: "link_create", method: "POST", path: "/api/v1/artifacts/{slug}/public-links", cli: "sites shares create-link",
    summary: "Create a link of its own to one exact version, which anybody can open.",
    input: z.strictObject({ slug, version, label: text(80).optional(), mode: z.enum(["view", "comment"]).default("view").describe("With comment, people with an account can comment in the app."), expiresInDays: linkDays.optional() }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour" },
  { name: "link_update", method: "PATCH", path: "/api/v1/artifacts/{slug}/public-links/{link}", cli: "sites shares update-link",
    summary: "Fix a link to another version, or change its mode or its end. Another version takes the link off the share domain.",
    input: z.strictObject({ slug, link, version: version.optional(), label: text(80).optional(), mode: z.enum(["view", "comment"]).optional(), expiresInDays: linkDays.optional() }), scopes: ["sites:publish"], person: "member", limit: "publishesPerHour" },
  { name: "link_revoke", method: "DELETE", path: "/api/v1/artifacts/{slug}/public-links/{link}", cli: "sites shares revoke-link",
    summary: "End a link for good, here and on the share domain.", input: z.strictObject({ slug, link }), scopes: ["sites:publish"], person: "member", destructive: true },
);

export type SiteOperationName = typeof siteOperations[number]["name"];
export const siteOperation = (name: string): SiteOperation | undefined => siteOperations.find(operation => operation.name === name);
/** The fields that stand in the address. */
export const pathFields = ({ path }: Pick<SiteOperation, "path">) => [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
