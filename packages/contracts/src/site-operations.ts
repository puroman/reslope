// Every capability of Sites, once. The HTTP routes, the MCP tools and the commands of the CLI are made from this list, so none of them can have less.
import { z } from "zod";

export const SITE_SCOPES = ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox", "sites:preview", "sites:review",
  "domains:admin", "plugins:admin", "tenants:admin"] as const;
export type SiteScope = typeof SITE_SCOPES[number];
/** Each opens one dangerous part of `domains:admin`, which alone never includes it. */
export const ADMIN_OPTIONS = ["unlockHostnameReuse", "trustLocal", "configurePolicy", "migrateAppHost"] as const;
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

const limits = z.strictObject(Object.fromEntries(Object.entries(GRANT_LIMITS).map(([name, { most }]) => [name, z.number().int().min(0).max(most).optional()])));
const grant = {
  name: text(100).describe("What the token is for. It is shown in the audit log."),
  scopes: z.array(z.enum(SITE_SCOPES)).min(1).max(SITE_SCOPES.length),
  artifacts: z.array(slug).max(200).default([]).describe("The artifacts that the token may change, by slug."),
  allowCreate: z.boolean().default(false).describe("Lets the token create sites. Each one belongs to you and joins the artifacts of the token."),
  hostnames: z.array(hostname).max(200).default([]).describe("The host names that the token may bind and publish to."),
  adminOptions: z.strictObject(Object.fromEntries(ADMIN_OPTIONS.map(option => [option, z.boolean().optional()]))).default({}),
  appHost: hostname.optional().describe("With the option migrateAppHost: the one address that the app may move to."),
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
    scopes: ["domains:admin"], person: "admin", limit: "domainsPerDay" },
  { name: "domain_list", method: "GET", path: "/api/v1/admin/domains", cli: "admin domains list",
    summary: "List the domains of the pool with their DNS record, their state and their host names.", input: z.strictObject({}), scopes: ["domains:admin"], person: "admin" },
  { name: "domain_verify", method: "POST", path: "/api/v1/admin/domains/{domain}/verify", cli: "admin domains verify",
    summary: "Look the DNS record up now and trust the domain if it is there.", input: z.strictObject({ domain }), scopes: ["domains:admin"], person: "admin" },
  { name: "domain_suspend", method: "POST", path: "/api/v1/admin/domains/{domain}/suspend", cli: "admin domains suspend",
    summary: "Stop trusting a domain at once. Each of its host names goes offline.", input: z.strictObject({ domain, reason }), scopes: ["domains:admin"], person: "admin", destructive: true },
  { name: "domain_restore", method: "POST", path: "/api/v1/admin/domains/{domain}/restore", cli: "admin domains restore",
    summary: "Trust a suspended domain again after a successful DNS check. Its host names return to their earlier state.", input: z.strictObject({ domain }), scopes: ["domains:admin"], person: "admin" },
  { name: "domain_remove", method: "DELETE", path: "/api/v1/admin/domains/{domain}", cli: "admin domains remove",
    summary: "Remove a domain from the pool. Each of its host names goes offline and is unbound.", input: z.strictObject({ domain }), scopes: ["domains:admin"], person: "admin", destructive: true },
  { name: "hostname_unlock", method: "POST", path: "/api/v1/admin/domains/hostnames/{hostname}/unlock-reuse", cli: "admin domains unlock-reuse",
    summary: "Let a host name that served another artifact be bound to this one, once, within 24 hours.",
    input: z.strictObject({ hostname, artifact: slug, reason }), scopes: ["domains:admin"], option: "unlockHostnameReuse", person: "admin", destructive: true },
  { name: "certificate_check", method: "GET", path: "/api/v1/admin/certificates/{hostname}", cli: "admin domains certificate",
    summary: "Show the certificate that this server presents for a host name, before or after its DNS moves.", input: z.strictObject({ hostname }), scopes: ["domains:admin"], person: "admin" },
  { name: "certificate_issue", method: "POST", path: "/api/v1/admin/certificates/{hostname}", cli: "admin domains issue-certificate",
    summary: "Ask the web server in front for the certificate of a bound host name now, before its first visitor.", input: z.strictObject({ hostname }), scopes: ["domains:admin"], person: "admin" },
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
  { name: "site_publish", method: "POST", path: "/api/v1/artifacts/{slug}/site/publish", cli: "sites publish",
    summary: "Make one exact version the official one. Every host name that is on shows it at once.",
    input: z.strictObject({ slug, version, expectedRevision, audience: audience.exclude(["private"]).optional().describe("Also open the main link. A site is served only while its link is open.") }),
    scopes: ["sites:publish"], person: "member", limit: "publishesPerHour" },
  { name: "site_unpublish", method: "POST", path: "/api/v1/artifacts/{slug}/site/unpublish", cli: "sites unpublish",
    summary: "Clear the official version. The site is offline on every host name from the next request.", input: z.strictObject({ slug, expectedRevision }),
    scopes: ["sites:publish"], person: "member", destructive: true },
  { name: "site_access", method: "PUT", path: "/api/v1/artifacts/{slug}/site/access", cli: "sites access",
    summary: "Open the main link of a site to everybody, or close it. A closed site is offline on every host name.", input: z.strictObject({ slug, audience }),
    scopes: ["sites:publish"], person: "member", destructive: true },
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
    summary: "Take a host name off the artifact. It can redirect to the main address for a while.",
    input: z.strictObject({ slug, hostname, redirect: z.boolean().default(false).describe("Redirect to the main address."), redirectDays: z.number().int().min(1).max(3650).default(90) }),
    scopes: ["sites:bind", "domains:admin"], person: "member", destructive: true },
  { name: "host_enable", method: "POST", path: "/api/v1/artifacts/{slug}/hosts/{hostname}/enable", cli: "sites enable",
    summary: "Serve the exact official version on this host name, without the sandbox of the app.",
    input: z.strictObject({ slug, hostname, version, acknowledgeSameSite }), scopes: ["sites:unsandbox"], person: "member" },
  { name: "host_disable", method: "POST", path: "/api/v1/artifacts/{slug}/hosts/{hostname}/disable", cli: "sites disable",
    summary: "Take a host name offline from the next request. It stays bound.",
    input: z.strictObject({ slug, hostname }), scopes: ["sites:unsandbox", "domains:admin"], person: "member", destructive: true },
);

export type SiteOperationName = typeof siteOperations[number]["name"];
export const siteOperation = (name: string): SiteOperation | undefined => siteOperations.find(operation => operation.name === name);
/** The fields that stand in the address. */
export const pathFields = ({ path }: Pick<SiteOperation, "path">) => [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
