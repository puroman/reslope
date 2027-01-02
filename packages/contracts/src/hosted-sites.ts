import { getDomain } from "tldts";

type Environment = Record<string, string | undefined>;

/** Parse an HTTP authority without accepting URL syntax, credentials or IP literals. */
export function hostname(authority: string): string | null {
  const match = /^([^:/?#@%\\\s]+)(?::([0-9]{1,5}))?$/u.exec(authority);
  if (!match || (match[2] && (+match[2] < 1 || +match[2] > 65535))) return null;
  const host = URL.parse("https://" + match[1])?.hostname;
  if (!host || host.length > 253 || /^\d+(?:\.\d+)*$/.test(host)) return null;
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : null;
}

export function sameSite(a: string, b: string) {
  // Private suffixes can be newer than a visitor's browser. Keep the stricter comparison.
  return [true, false].some(allowPrivateDomains => {
    const domain = (name: string) => getDomain(name, { allowPrivateDomains }) ?? name;
    return domain(a) === domain(b);
  });
}

/** Whether a pattern of the pool covers a host name. `*` stands for one label. */
export function covers(pattern: string, host: string, includeSubdomains = false) {
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) && !host.slice(0, -pattern.length + 1).includes(".");
  return host === pattern || (includeSubdomains && host.endsWith("." + pattern));
}
/** Whether anybody can register names directly below it, such as co.uk or github.io. */
export const isPublicSuffix = (host: string) => getDomain(host, { allowPrivateDomains: true }) === null;
/** The lists of some browsers keep the two apart and the lists of others do not yet. */
export const suffixListed = (a: string, b: string) => sameSite(a, b) && getDomain(a, { allowPrivateDomains: true }) !== getDomain(b, { allowPrivateDomains: true });

/** Names below the default domain and below the domain of the workspaces that could pass for the service itself. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(["www", "app", "origin", "api", "admin", "mail", "smtp", "imap", "ftp", "ns1", "ns2", "login", "auth", "account", "accounts", "support", "help", "status", "billing",
  "security", "static", "assets", "cdn", "docs", "blog", "reslope", "test", "staging", "preview", "share", "shares", "postmaster", "abuse", "webmaster", "init", "anonymous", "default"]);

export function siteConfig(env: Environment) {
  if (!env.RESLOPE_SITES || env.RESLOPE_SITES === "off") return null;
  if (env.RESLOPE_SITES !== "on") throw new Error("Invalid RESLOPE_SITES");
  function domain(value: string) {
    const host = hostname(value);
    if (!host || value.includes(":") || !getDomain(host, { allowPrivateDomains: true })) {
      throw new Error("Invalid Sites domain");
    }
    return host;
  }
  const app = domain(env.RESLOPE_DOMAIN ?? "");
  const url = URL.parse(env.RESLOPE_PUBLIC_URL ?? "");
  if (!url || url.protocol !== "https:" || url.hostname !== app || url.username || url.password ||
      url.search || url.hash || url.pathname.replace(/\/$/, "") !== (env.RESLOPE_BASE_PATH ?? "")) {
    throw new Error("Sites requires HTTPS RESLOPE_PUBLIC_URL matching RESLOPE_DOMAIN and RESLOPE_BASE_PATH");
  }
  const retired = new Set((env.RESLOPE_REDIRECT_HOSTS ?? "").split(",").map(v => v.trim()).filter(Boolean).map(domain));
  if (retired.has(app)) throw new Error("Cannot retire the active app host");
  const share = env.RESLOPE_PUBLIC_SHARE_DOMAIN && domain(env.RESLOPE_PUBLIC_SHARE_DOMAIN);
  const preview = env.RESLOPE_SITES_PREVIEW_DOMAIN && domain(env.RESLOPE_SITES_PREVIEW_DOMAIN);
  const defaults = env.RESLOPE_SITES_DEFAULT_DOMAIN && domain(env.RESLOPE_SITES_DEFAULT_DOMAIN);
  const cloud = env.RESLOPE_CLOUD?.trim().toLowerCase() === "on";
  const workspaces = cloud && env.RESLOPE_CLOUD_DOMAIN ? domain(env.RESLOPE_CLOUD_DOMAIN) : "";
  const policy = env.RESLOPE_SITES_SAME_SITE || "deny";
  if (!["deny", "allow"].includes(policy) || (cloud && (!defaults || policy === "allow"))) {
    throw new Error("Invalid Sites domain policy");
  }
  if ((share && sameSite(app, share)) || (defaults && (sameSite(app, defaults) || (share && sameSite(share, defaults)))) ||
      (workspaces && [share, defaults].some(other => other && sameSite(workspaces, other)))) {
    throw new Error("Site and share domains require separate registrable domains");
  }
  const previewsEnabled = !!preview && ![app, share, defaults, workspaces, ...retired].some(host => host && sameSite(host, preview));
  return { app, origin: url.origin, retired, share, preview, previewsEnabled, defaults, policy, cloud, workspaces };
}

export type SiteConfig = NonNullable<ReturnType<typeof siteConfig>>;

/** The workspace of Reslope Cloud whose app has this address, such as acme for acme.reslope.space. */
export function workspaceName(config: SiteConfig, host: string) {
  const name = config.workspaces && host.endsWith("." + config.workspaces) ? host.slice(0, -config.workspaces.length - 1) : "";
  return name && !name.includes(".") && !RESERVED_NAMES.has(name) ? name : null;
}

export function classifyHost(config: SiteConfig, authority: string) {
  const host = hostname(authority);
  if (!host) return "reject";
  if (host === config.app) return "app";
  if (config.retired.has(host)) return "retired";
  for (const kind of ["preview", "share"] as const) {
    const domain = config[kind];
    if (!domain || (host !== domain && !host.endsWith("." + domain))) continue;
    if (kind === "preview" && (!config.previewsEnabled || host === domain)) return "reject";
    if (host !== domain && host.slice(0, -domain.length - 1).includes(".")) return "reject";
    return kind;
  }
  // Nobody binds a name here, so an unknown one never becomes a site.
  if (config.workspaces && (host === config.workspaces || host.endsWith("." + config.workspaces))) return workspaceName(config, host) ? "workspace" : "reject";
  // Whether it may share the registrable domain of the app is a policy that can change while the server runs. The API decides it with each request.
  return "site";
}

export function hostGate(config: SiteConfig, authority: string, path: string, method: string) {
  const kind = classifyHost(config, authority);
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (kind === "retired" && path.startsWith("/")) {
    return new Response(null, { status: 308, headers: { ...headers, Location: config.origin + path } });
  }
  if ((kind === "app" || kind === "workspace") && !/^\/internal(?:\/|\?|$)/.test(path)) return null;
  if (/^127\.0\.0\.1(?::\d+)?$/.test(authority) && ["/healthz", "/readyz"].includes(path) && method === "GET") return null;
  return new Response(null, { status: 404, headers });
}

/** The answer for one host name. `clear` tells the browser to forget what an earlier site stored there. */
export type HostState =
  | { kind: "missing"; clear: boolean }
  | { kind: "redirect"; to: string }
  /** Its workspace has used its traffic for this month. */
  | { kind: "limited"; seconds: number }
  | { kind: "site"; site: string; version: string; generation: string; host: string; canonical: string | null; staging: boolean; clear: boolean;
    /** Names the icon that somebody set for the site. Without it the version decides, and then the server. */
    icon?: string;
    /** A shared link on the share domain. `app` is the same link in the reader, with its comments where it has any. `official` is the version that says which fields are public now. */
    share?: { app: string | null; comments: boolean; official?: string } };

/** The rules and the names of the files of one version. Neither ever changes. */
export interface SiteManifest { rules: string | null; files: string[]; createdAt?: string;
  /** In a preview alone: the icon that somebody set for the site, which can change while the version stays. */
  icon?: string;
  /** An artifact without rules, which a shared link shows as it was uploaded. */
  plain?: { entry: string; connect: string[] } }

/** A published record with its public fields alone. Times are ISO dates. */
export interface PublicRecord {
  id: string; collection: string; slug: string | null; locale: string; data: Record<string, unknown>; createdAt: string; updatedAt: string; publishedAt: string;
  /** The published versions of it in each language, its own included. */
  translations: { locale: string; slug: string | null }[];
}
export interface RecordQuery {
  collection: string; locale?: string; slug?: string; filter?: { field: string; op: "eq" | "array-contains"; value: string | number | boolean };
  orderBy?: [field: string, direction: "asc" | "desc"]; limit: number; offset: number;
  /** Only these of the public fields, for a long list. */
  fields?: string[];
}
/** An object of the media store that a published record shows. */
export interface PublicMedia { id: string; url: string; type: string; width: number | null; height: number | null; alt: string; variants: { url: string; width: number; height: number }[] }
/** `moved` is the slug that an old one redirects to. */
export interface RecordAnswer { items: PublicRecord[]; total: number; moved?: string; media?: Record<string, PublicMedia> }
