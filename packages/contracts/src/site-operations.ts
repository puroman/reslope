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
);

export type SiteOperationName = typeof siteOperations[number]["name"];
export const siteOperation = (name: string): SiteOperation | undefined => siteOperations.find(operation => operation.name === name);
/** The fields that stand in the address. */
export const pathFields = ({ path }: Pick<SiteOperation, "path">) => [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
