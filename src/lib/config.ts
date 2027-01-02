import { instanceLook } from "@reslope/contracts/instance-look";
import tokens from "./server-tokens.generated.json" with { type: "json" };
import { siteConfig } from "@reslope/contracts/hosted-sites";
import path from "node:path";
import { workspaceHost } from "./workspace-host";
import { SITE_NAME } from "@reslope/contracts/brand-card";
import { DEFAULT_RETRIEVAL_BUDGETS } from "@reslope/contracts/retrieval";
import { DEFAULT_INLINE_BODY_MAX_BYTES, DEFAULT_UPLOAD_LIMITS } from "@reslope/contracts/upload-contract";
import { definitions, hostedTrialLifetime, domain, policyView, type PolicySettings, type SettingKey } from "./administration/policy";

const root = process.cwd();
const raw = (key: string) => process.env[`RESLOPE_${key}`] || "";
const text = (key: string) => raw(key).trim();
const lower = (key: string) => text(key).toLowerCase();
const url = (key: string) => text(key).replace(/\/+$/, "");
const csv = (key: string) => raw(key).split(",").map(s => s.trim()).filter(Boolean);
const warnings = new Set<string>();
export function __resetWarnedForTests(): void { warnings.clear(); }
function warn(message: string) {
  if (!warnings.has(message)) console.warn(`[config] ${message}`);
  warnings.add(message);
}
function positive(key: string, fallback: number, min = 1, safe = false) {
  const input = text(key);
  const n = Number(input);
  return /^\d+$/.test(input) && Number.isFinite(n) && n >= min && (!safe || Number.isSafeInteger(n)) ? n : fallback;
}
function toggle(key: string, value: string) {
  if (value === "on" || value === "off") return value === "on";
  throw new Error(`RESLOPE_${key} must be on or off`);
}
export const retrievalLimits = {
  get textChars() { return positive("RETRIEVAL_TEXT_CHARS", DEFAULT_RETRIEVAL_BUDGETS.textChars, 1, true); },
  get artifactChars() { return positive("RETRIEVAL_ARTIFACT_CHARS", DEFAULT_RETRIEVAL_BUDGETS.artifactChars, 1, true); },
  get searchSourceFiles() { return lower("RETRIEVAL_SEARCH_SOURCE_FILES") !== "off"; },
};
export const dataLimits = {
  get maxBytes() { return positive("DATA_MAX_BYTES", 25 * 1024 ** 2, 1, true); },
  get maxDocs() { return positive("DATA_MAX_DOCS", 25000, 1, true); },
  get keepGenerations() { return positive("DATA_KEEP_GENERATIONS", 20, 1, true); },
  get cacheBytes() { return positive("DATA_CACHE_BYTES", 256 * 1024 ** 2, 1, true); },
};
export const limits = {
  get packageJobTimeoutMs() { return positive("PACKAGE_JOB_TIMEOUT_MS", 900000); },
  get packageUploadConcurrency() { return Math.min(16, positive("PACKAGE_UPLOAD_CONCURRENCY", 4)); },
  get archiveReader() { return raw("ARCHIVE_READER") || "dist-archive/reader"; },
  get archiveMaxBytes() { return positive("ARCHIVE_MAX_BYTES", 100 * 1024 ** 2); },
  get maxBytes() { return positive("MAX_BYTES", DEFAULT_UPLOAD_LIMITS.maxBytes); },
  get siteMediaBytes() { return positive("SITES_MEDIA_MAX_BYTES", 20 * 1024 ** 2, 1, true); },
  /** How long an object stays that nothing names any more. */
  get siteMediaDays() { return positive("SITES_MEDIA_RETENTION_DAYS", 30, 1, true); },
  /** How many drafts of one record stay. Published revisions always do. */
  get siteDrafts() { return positive("SITES_DRAFT_REVISIONS", 100, 1, true); },
  get maxFiles() { return positive("MAX_FILES", DEFAULT_UPLOAD_LIMITS.maxFiles); },
  get maxFileBytes() { return positive("MAX_FILE_BYTES", DEFAULT_UPLOAD_LIMITS.maxFileBytes); },
  get inlineUploadMaxBytes() { return positive("INLINE_UPLOAD_MAX_BYTES", DEFAULT_INLINE_BODY_MAX_BYTES); },
};
export const rateLimit = {
  get enabled() { return raw("RATE_LIMIT") ? raw("RATE_LIMIT").toLowerCase() !== "off" : !process.env.VITEST; },
  get burst() { return positive("RATE_LIMIT_BURST", 20); },
  get perMin() { return positive("RATE_LIMIT_PER_MIN", 30); },
  get maxKeys() { return positive("RATE_LIMIT_MAX_KEYS", 10000); },
};

export const OIDC_CALLBACK_PATHS = ["/api/auth/callback", "/v1/access/auth/oauth/callback"] as const;
export function isClaudeIssuerUrl(value: string): boolean {
  return /^https:\/\/identity\.anthropic\.com\/issuers\/[A-Za-z0-9._~-]+\/?$/.test(value)
    && new URL(value).href === value;
}
const domains = () => csv("ALLOWED_EMAIL_DOMAINS").map(domain);
const guest = () => domains().length > 0 && ["1","true","yes","on"].includes(lower("GUEST_SIGN_IN"));
export const environmentSettings = definitions(name => process.env[name],
  name => warn(`Invalid ${name}; using the default.`),
  () => raw("PUBLISH_API_TOKEN") ? "token" : "open",
  () => domains().length && !guest() ? "restricted" : "open");
export function environmentValue<K extends SettingKey>(key: K): PolicySettings[K] {
  return environmentSettings[key].fromEnv() as PolicySettings[K];
}
const defaults = policyView(environmentValue);
let local = false;
/** Called by the local entry only. No setting can switch a hosted server into local mode. */
export function enterLocalMode(on = true) { local = on; }
// Validate before listening and reuse the checked palette across requests.
function readLook(color: string, theme: string, mark: string) {
  const { values, styles, serverTokens } = instanceLook(color, theme, mark);
  const comment: typeof tokens.comment = serverTokens ? JSON.parse(serverTokens).comment : tokens.comment;
  return { color, theme, mark, values, styles, comment };
}
let look: ReturnType<typeof readLook> | undefined;
export const config = {
  get internalPort() { return positive("INTERNAL_PORT", 4302); },
  get internalToken() { return text("INTERNAL_TOKEN"); },
  get sitesAskToken() { return text("SITES_ASK_TOKEN"); },
  /** What the sign-in provider puts into a token that may be exchanged for a management credential. Never the client id of the sign-in itself. */
  get managementOidc() {
    const audience = text("MANAGEMENT_OIDC_AUDIENCE");
    return audience && audience !== text("OIDC_CLIENT_ID") ? { issuer: url("OIDC_ISSUER"), audience, scope: text("MANAGEMENT_OIDC_SCOPE") || "reslope:management" } : null;
  },
  /** The DNS servers that answer for the domains of sites. Empty for those of the machine. */
  get siteDnsServers() { return csv("SITES_DNS_SERVERS"); },
  /** The public addresses or names of this server. Empty for the address of the app. */
  get siteAddresses() { return csv("SITES_ADDRESSES"); },
  /** Where the web server with the certificates listens, as the API reaches it. */
  get siteTlsAddress() { return text("SITES_TLS_ADDRESS") || "caddy:443"; },
  /** `internal` for a test without public certificates. */
  get siteTls() { return lower("SITES_TLS") || "acme"; },
  get cloud() { return lower("CLOUD") === "on"; },
  get hostedSites() { return siteConfig(process.env); },
  /** Host names on a private network that webhooks, imports and plugins may reach. Reslope Cloud has none. */
  get privateDestinations(): ReadonlySet<string> { return new Set(this.cloud ? [] : text("PRIVATE_DESTINATIONS").toLowerCase().split(",").map(host => host.trim()).filter(Boolean)); },
  get localMode() { return local; },
  get createPolicy() { return defaults.createPolicy; },
  get anonymousSites() { return defaults.anonymousSites; },
  get defaultVisibility() { return defaults.defaultVisibility; },
  get defaultVisibilityConfigured() { return !!text("DEFAULT_VISIBILITY"); },
  get defaultViewerAccess() { return defaults.defaultViewerAccess; },
  get defaultComments() { return defaults.defaultComments; },
  get hostedTrialMs() { return hostedTrialLifetime(raw("CLOUD"), raw("HOSTED_TRIALS")); },
  get anonSiteTtlMs() { return defaults.anonSiteTtlMs; },
  get quota() { return defaults.quota; },
  get oauth() { return defaults.oauth; },
  get signIn() { return defaults.signIn; },
  get auditRetentionDays() { return environmentValue("auditRetentionDays"); },
  get notificationRetentionDays() { return defaults.notificationRetentionDays; },
  get viewRetentionDays() {
    const days = Number(raw("VIEW_RETENTION_DAYS"));
    return /^\d+$/.test(raw("VIEW_RETENTION_DAYS")) && days >= 7 && days <= 3650 ? days : 0;
  },
  get deletedRetentionMs() {
    const days = text("DELETED_RETENTION_DAYS");
    return (/^\d+$/.test(days) ? Number(days) : 30) * 86_400_000;
  },
  get allowedEmailDomains(): readonly string[] { return domains(); },
  get guestSignIn() { return guest(); },
  get adminEmails(): ReadonlySet<string> { return new Set(csv("ADMIN_EMAILS").map(s => s.toLowerCase())); },
  get defaultAudience() {
    switch (lower("DEFAULT_AUDIENCE")) {
      case "private": return "private" as const;
      case "tenant": return "tenant" as const;
      case "login": return "login" as const;
      case "anyone": return "anyone" as const;
      default: return null;
    }
  },
  get publishApiToken() { return raw("PUBLISH_API_TOKEN"); },
  get oidc() { return { issuer: url("OIDC_ISSUER"), clientId: text("OIDC_CLIENT_ID"), clientSecret: text("OIDC_CLIENT_SECRET") }; },
  get oidcEnabled() {
    const { issuer, clientId, clientSecret } = this.oidc;
    return !!(issuer && clientId && clientSecret);
  },
  get oidcRedirectPath(): string {
    const input = text("OIDC_REDIRECT_PATH");
    if (input && !OIDC_CALLBACK_PATHS.some(path => path === input)) {
      warn(`RESLOPE_OIDC_REDIRECT_PATH is invalid; use ${OIDC_CALLBACK_PATHS.join(" / ")}.`);
      return OIDC_CALLBACK_PATHS[0];
    }
    return input || OIDC_CALLBACK_PATHS[0];
  },
  get emaTrustedIssuers(): readonly string[] {
    return csv("EMA_TRUSTED_ISSUERS").filter(value => {
      if (isClaudeIssuerUrl(value)) return true;
      warn("Ignoring invalid RESLOPE_EMA_TRUSTED_ISSUERS entry; only Claude issuer URLs are accepted.");
      return false;
    });
  },
  get posthogKey() {
    const key = text("POSTHOG_KEY");
    if (!key || /^phc_[\w-]+$/.test(key)) return key;
    warn("Invalid RESLOPE_POSTHOG_KEY (expected a phc_ project API key); PostHog disabled.");
    return "";
  },
  get posthogHost() {
    const fallback = "https://eu.i.posthog.com";
    const input = text("POSTHOG_HOST");
    if (!input) return fallback;
    const host = URL.parse(input);
    if (host && (host.protocol === "https:" || (host.protocol === "http:" && ["localhost","127.0.0.1"].includes(host.hostname)))) return host.origin;
    warn(`Invalid RESLOPE_POSTHOG_HOST; using ${fallback}.`);
    return fallback;
  },
  get posthogIdentifyDomains(): readonly string[] { return csv("POSTHOG_IDENTIFY_DOMAINS").map(domain); },
  get posthogBrowser() { return lower("POSTHOG_BROWSER") !== "off"; },
  get instanceDisplayName() { return text("INSTANCE_DISPLAY_NAME") || SITE_NAME; },
  get instanceColor() { return text("INSTANCE_COLOR"); },
  get instanceTheme() { return text("INSTANCE_THEME"); },
  get instanceMark() { return text("INSTANCE_MARK"); },
  get instanceLook() {
    const { instanceColor: color, instanceTheme: theme, instanceMark: mark } = this;
    if (!look || look.color !== color || look.theme !== theme || look.mark !== mark) look = readLook(color, theme, mark);
    return look;
  },
  get apiHost() { return text("API_HOST") || "127.0.0.1"; },
  get apiPort() { return text("API_PORT") || "4301"; },
  get packageWorkerEnabled() { return toggle("PACKAGE_WORKER", text("PACKAGE_WORKER") || "on"); },
  get previewSigningSecret() { return text("PREVIEW_SIGNING_SECRET"); },
  get artifactSecretKeys(): ReadonlyMap<string, Buffer> {
    const result = new Map<string, Buffer>();
    for (const pair of text("SECRET_KEYS") ? raw("SECRET_KEYS").split(",") : []) {
      const [id, hex, extra] = pair.trim().split(":");
      if (extra !== undefined || !/^[\w-]+$/.test(id) || !/^[\da-f]{64}$/i.test(hex ?? "") || result.has(id))
        throw new Error("RESLOPE_SECRET_KEYS must be a comma-separated list of unique IDs and 64-digit hex keys in id:key format.");
      result.set(id, Buffer.from(hex, "hex"));
    }
    return result;
  },
  get linearClientId() { return text("LINEAR_CLIENT_ID"); },
  get linearClientSecret() { return text("LINEAR_CLIENT_SECRET"); },
  get googleDocsClientId() { return text("GOOGLE_DOCS_CLIENT_ID"); },
  get googleDocsClientSecret() { return text("GOOGLE_DOCS_CLIENT_SECRET"); },
  get slackSigningSecret() { return text("SLACK_SIGNING_SECRET"); },
  get slackReminders() { return raw("SLACK_REMINDERS") === "on"; },
  get slackBotToken() { return text("SLACK_BOT_TOKEN"); },
  get slackTenantId() { return text("SLACK_TENANT_ID"); },
  get agentPolicy() { return text("AGENT_POLICY").replace(/\r\n/g, "\n"); },
  get cspConnectSrc() { return csv("CSP_CONNECT_SRC"); },
  get gotenbergUrl() { return url("GOTENBERG_URL"); },
  get thumbnailsEnabled() { return !!this.gotenbergUrl; },
  get officePreviews() { return !!this.gotenbergUrl && lower("OFFICE_PREVIEWS") !== "off"; },
  get thumbnailSourceUrl() { return text("THUMBNAIL_SOURCE_URL") ? url("THUMBNAIL_SOURCE_URL") : this.publicUrl; },
  get convertTimeoutMs() { return positive("CONVERT_TIMEOUT_MS", 60000); },
  get convertConcurrency() { return positive("CONVERT_CONCURRENCY", 2); },
  get basePath() { return text("BASE_PATH"); },
  /** The address of the app for this request. On Reslope Cloud each workspace has its own. */
  get publicUrl(): string { const workspace = workspaceHost(); return workspace ? workspace.origin + this.basePath : this.mainUrl; },
  get mainUrl() { return url("PUBLIC_URL"); },
  get abuseContact() { return text("ABUSE_CONTACT"); },
  /** A service with the protocol of Google Safe Browsing, for the host names of sites on Reslope Cloud. */
  get reputation() { return { url: text("REPUTATION_URL"), key: text("REPUTATION_KEY") }; },
  get apiBaseUrl() { return url("API_BASE_URL"); },
  get indexingEnabled() { return lower("INDEXING") !== "off"; },
  get hsts() { return lower("HSTS") === "off" ? null : text("HSTS") || "max-age=31536000"; },
  get redirectHosts() { return csv("REDIRECT_HOSTS").map(host => host.toLowerCase().replace(/:\d+$/, "")); },
  get perfLogMs() { return positive("PERF_LOG_MS", 250, 0); },
  get dbDriver() { return lower("DB_DRIVER") || "postgres"; },
  get sqliteAllowed() { return !!process.env.VITEST; },
  get dbPoolSize() { return Math.max(4, positive("DB_POOL_SIZE", 8)); },
  get databaseUrl() { return raw("DATABASE_URL"); },
  get dataDir() {
    const dir = raw("DATA_DIR") || ".data";
    return path.isAbsolute(dir) ? dir : path.join(root, dir);
  },
  get s3HistoryEnabled() { return toggle("S3_HISTORY", raw("S3_HISTORY") || "off"); },
  get storageDriver() { return lower("STORAGE_DRIVER") || (text("S3_BUCKET") ? "s3" : "local"); },
  get s3() {
    return { endpoint: raw("S3_ENDPOINT"), region: raw("S3_REGION") || "us-east-1", bucket: raw("S3_BUCKET"),
      accessKeyId: raw("S3_ACCESS_KEY_ID"), secretAccessKey: raw("S3_SECRET_ACCESS_KEY"),
      forcePathStyle: raw("S3_FORCE_PATH_STYLE").toLowerCase() === "true", cacheBytes: positive("S3_CACHE_BYTES", 128 * 1024 ** 2) };
  },
};
export function dataPath(...parts: string[]): string { return path.join(config.dataDir, ...parts); }
