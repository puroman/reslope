import { validateBasePath } from "./base-path";
import { config, environmentSettings } from "./config";
import { parsePublicUrl } from "./requests/address";
import { bootPolicy } from "./settings";

export interface RuntimeReport { lines: string[]; warnings: string[]; errors: string[] }

// A misplaced delimiter in userinfo can put credentials in the apparent host or path.
function ambiguousCredentials(value: string) {
  return value.includes("@") && !/^[a-z]+:\/\/[^/\\?#@]*@[^@]*$/i.test(value);
}

// Allow @ in passwordless query values at startup. Keep the stricter check for display.
function passwordlessQuery(value: string) {
  const url = URL.parse(value);
  if (!url?.search.includes("@") || url.password || url.searchParams.has("password") || url.hash.includes("@")) return false;
  return !ambiguousCredentials(value.split("?", 1)[0])
    && url.search.slice(1).split("&").every(field => !field.split("=", 1)[0].includes("@"));
}

function locationOf(value: string) {
  if (ambiguousCredentials(value)) return;
  const url = URL.parse(value);
  if (!url || !/^(?:https?|postgres(?:ql)?):$/.test(url.protocol)
    || !/^(?:[\w.-]+|\[[\da-f:]+\])$/i.test(url.hostname)
    || url.searchParams.has("host")) return;
  return url;
}

const regionName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
function clientHost(value: string) {
  // Only validation ignores the final dot. Callback matching uses the original entry.
  const name = value.replace(/\.$/, "");
  return value === "[::1]" || (name.length <= 253 && environmentSettings.oauthClientHosts.item.test(name));
}

/** Validate the environment even if a console setting overrides it. Never quote rejected values. */
export function connectionErrors() {
  const errors: string[] = [];
  if (config.dbDriver === "postgres" && ambiguousCredentials(config.databaseUrl) && !passwordlessQuery(config.databaseUrl)) {
    errors.push("RESLOPE_DATABASE_URL is ambiguous. Please percent-encode special characters in the password.");
  }
  if (config.storageDriver === "s3" && !regionName.test(config.s3.region)) errors.push("RESLOPE_S3_REGION must be a region name.");
  const hosts = environmentSettings.oauthClientHosts.fromEnv();
  if (hosts && !hosts.split(",").every(clientHost)) errors.push("RESLOPE_OAUTH_CLIENT_HOSTS must be a comma-separated list of hostnames.");
  return errors;
}

function databaseSummary() {
  if (config.dbDriver === "sqlite") return "database: sqlite";
  const url = locationOf(config.databaseUrl);
  if (!url) return "database: postgres";
  const name = /^\/[\w.-]+$/.test(url.pathname) ? url.pathname.slice(1) + " " : "";
  return `database: postgres ${name}at ${url.host}`;
}

function storageSummary() {
  if (config.storageDriver === "local") return "files: local disk";
  if (config.storageDriver !== "s3") return "files: unknown";
  const { bucket, endpoint } = config.s3;
  const host = locationOf(endpoint)?.host;
  const name = /^[\w.-]+$/.test(bucket) ? ` bucket ${bucket}` : "";
  return `files: s3${name}${host ? " at " + host : ""}`;
}

/** Keep startup output separate from the full administrator report. */
export function backendsInUse() {
  return [databaseSummary(), storageSummary()];
}

function metadata({ lines, errors }: RuntimeReport) {
  const { dbDriver } = config;
  switch (dbDriver) {
    case "sqlite":
      if (!config.sqliteAllowed) errors.push("RESLOPE_DB_DRIVER=sqlite is for the test runner only; production deployments must use Postgres: remove this variable and set RESLOPE_DATABASE_URL.");
      else lines.push(`${databaseSummary()} (test runner only) under ${config.dataDir}`);
      break;
    case "postgres":
      if (!config.databaseUrl) errors.push("Metadata needs Postgres, but RESLOPE_DATABASE_URL is empty.");
      else lines.push(databaseSummary());
      break;
    default: errors.push(`RESLOPE_DB_DRIVER=${dbDriver} is not recognised; the only valid value is postgres.`);
  }
}

function storage({ lines, warnings, errors }: RuntimeReport) {
  const driver = config.storageDriver;
  if (driver === "local") {
    lines.push(`${storageSummary()} under ${config.dataDir}`);
    if (!process.env.VITEST && config.s3.bucket.trim()) warnings.push("RESLOPE_S3_BUCKET is configured but RESLOPE_STORAGE_DRIVER=local is set explicitly; files will not go to the bucket.");
  } else if (driver === "s3") {
    const { endpoint, bucket, accessKeyId, secretAccessKey, region } = config.s3;
    const fields = { ENDPOINT: endpoint, BUCKET: bucket, ACCESS_KEY_ID: accessKeyId, SECRET_ACCESS_KEY: secretAccessKey };
    const missing = Object.entries(fields).filter(([, value]) => !value).map(([name]) => "RESLOPE_S3_" + name);
    if (missing.length) errors.push("File storage is set to S3, but " + missing.join(" / ") + " is missing.");
    else if (regionName.test(region)) lines.push(`${storageSummary()} (region ${region})`);
  } else errors.push("RESLOPE_STORAGE_DRIVER is not recognised; valid values are local or s3.");
}

function address({ lines, errors, warnings }: RuntimeReport, url: string) {
  lines.push("public url: " + (url || "(unset — derived from each request's Host)"));
  if (!url) warnings.push("RESLOPE_PUBLIC_URL is not set: behind a reverse proxy, the OIDC callback, CSRF checks and the addresses in /for-agents.md are all derived from the request Host.");
  try {
    const mount = config.basePath;
    validateBasePath(mount);
    if (!url && mount) errors.push("Subpath deployments require RESLOPE_PUBLIC_URL including the build-time path.");
    if (url && new URL(parsePublicUrl(url)).pathname !== (mount || "/"))
      errors.push("RESLOPE_PUBLIC_URL path must match this image's build-time RESLOPE_BASE_PATH; rebuild the image to change its path.");
    lines.push("build mount: " + (mount || "/"));
  } catch (failure) { errors.push((failure as Error).message); }
}

const days = (time: number) => Math.round(time / 86400000);
const number = (value: number) => value ? String(value) : "unlimited";
function size(bytes: number) {
  if (!bytes) return "unlimited";
  return bytes < 1048576 ? Math.round(bytes / 1024) + "KB" : Math.round(bytes / 1048576 * 10) / 10 + "MB";
}

export function describeRuntime(): RuntimeReport {
  const report: RuntimeReport = { lines: [], errors: connectionErrors(), warnings: [] };
  metadata(report);
  storage(report);
  const url = config.publicUrl;
  address(report, url);
  const { lines, errors, warnings } = report;
  const { createPolicy, anonymousSites, defaultVisibility, quota, anonSiteTtlMs, oauth } = bootPolicy;
  lines.push(`create policy: ${createPolicy}; anonymous creators: ${anonymousSites}; default visibility: ${defaultVisibility}; ownership enforced: yes (policy values may be overridden; see reslope admin config get)`);
  if (url && createPolicy === "open") warnings.push("The create policy is open: anyone who can reach the service can upload. Fine for internal use; for public deployments set RESLOPE_CREATE_POLICY=login or token.");
  if (url && !config.defaultVisibilityConfigured) warnings.push(`RESLOPE_DEFAULT_VISIBILITY is not set; new sites default to ${defaultVisibility}. For internal use where links should open directly, set it to public explicitly.`);
  if (createPolicy === "login" && !config.oidcEnabled && !config.localMode) errors.push("RESLOPE_CREATE_POLICY=login needs all three OIDC settings (RESLOPE_OIDC_ISSUER / _CLIENT_ID / _CLIENT_SECRET); otherwise nobody can sign in, so nobody can create sites.");
  const admins = config.adminEmails.size || "none";
  lines.push(`administrators: ${admins} by e-mail${config.publishApiToken ? " + the API token" : ""}; deleted sites kept ${days(config.deletedRetentionMs)} days`);
  const allowance = (sites: number, bytes: number) => number(sites) + " sites / " + size(bytes);
  const expiry = config.hostedTrialMs ? "24 hours after creation" : anonSiteTtlMs ? "after " + days(anonSiteTtlMs) + " days without changes" : "never";
  lines.push(`quotas: per account ${allowance(quota.sitesPerUser, quota.bytesPerUser)}; per anonymous browser ${allowance(quota.sitesPerAnon, quota.bytesPerAnon)}; anonymous sites expire ${expiry}`);
  lines.push("oidc: " + (config.oidcEnabled ? `on (${locationOf(config.oidc.issuer)?.host ?? "(unknown host)"}, callback ${config.oidcRedirectPath})` : "off"));
  const clients = [...oauth.clientHosts];
  const hosts = !clients.length ? "any public https host" : clients.every(clientHost) ? clients.join() : "(invalid host list)";
  lines.push(`mcp oauth: clients from ${hosts}; dynamic registration ${oauth.dcrEnabled ? "on" : "off"}; extra app schemes ${oauth.appSchemes.size ? [...oauth.appSchemes].join() : "none"} (change them with reslope admin config set)`);
  const issuers = config.emaTrustedIssuers.length;
  lines.push("claude auto-connect (jwt-bearer): " + (issuers ? `on, ${issuers} trusted issuer${issuers === 1 ? "" : "s"}` : "off"));
  if (issuers && !config.allowedEmailDomains.length) warnings.push("RESLOPE_EMA_TRUSTED_ISSUERS is set but RESLOPE_ALLOWED_EMAIL_DOMAINS is empty; Claude auto-connect refuses every assertion until the team's e-mail domain is set.");
  const renderer = "gotenberg at " + (locationOf(config.gotenbergUrl)?.host ?? "(unknown host)");
  lines.push("card pictures: " + (config.thumbnailsEnabled ? renderer : "off (cards load the live page)"));
  lines.push("document conversion: " + (config.officePreviews ? renderer : "off (office uploads become download cards)"));
  return report;
}
