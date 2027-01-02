import { BadRequestError } from "@/lib/errors";

const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const host = new RegExp(`^${label}(?:\\.${label})*$`);
const email = new RegExp(`^[^\\s@,]{1,64}@${label}(?:\\.${label})+$`);
const editor = "admin" as const;

export function definitions(read: (env: string) => string | undefined, warn: (env: string) => void,
  creation: () => "token" | "open", access: () => "restricted" | "open") {
  function choice<const T extends string>(env: string, options: readonly T[], fallback: T | (() => T)) {
    return { kind: "enum" as const, editor, env, options, fallback, fromEnv(): T {
      const raw = read(env)?.trim().toLowerCase();
      if (raw && options.includes(raw as T)) return raw as T;
      if (raw) warn(env);
      return typeof fallback === "function" ? fallback() : fallback;
    } };
  }
  // Existing quota and TTL environment values can exceed the console's entry limits.
  function count(env: string, max = 3650, min = 0, fallback = 0, mode: "digits" | "audit" | "number" = "digits") {
    return { kind: "int" as const, editor, env, min, max, fallback, fromEnv() {
      const raw = read(env);
      if (!raw) return fallback;
      const value = Number(raw);
      const valid = mode === "number" || /^\d+$/.test(mode === "audit" ? raw : raw.trim());
      if (valid && Number.isInteger(value) && value >= min && (mode === "digits" || value <= max)) return value;
      warn(env);
      return fallback;
    } };
  }
  function list(env: string, item: RegExp, itemName: string, maxItems = 50, normalize = (s: string) => s) {
    return { kind: "list" as const, editor, env, item, itemName, maxItems, fallback: "", fromEnv() {
      const parts = (read(env) ?? "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
      return [...new Set(parts.map(normalize))].join(",");
    } };
  }
  return {
    createPolicy: choice("RESLOPE_CREATE_POLICY", ["open", "login", "token"], creation),
    anonymousSites: choice("RESLOPE_ANONYMOUS_SITES", ["full", "read-only"], "full"),
    defaultVisibility: choice("RESLOPE_DEFAULT_VISIBILITY", ["public", "unlisted", "private"], "private"),
    defaultViewerAccess: choice("RESLOPE_DEFAULT_VIEWER_ACCESS", ["edit", "view"], "edit"),
    builtinTemplates: choice("RESLOPE_BUILTIN_TEMPLATES", ["on", "off"], "on"),
    defaultComments: choice("RESLOPE_DEFAULT_COMMENTS", ["on", "off"], "on"),
    anonSiteTtlDays: count("RESLOPE_ANON_SITE_TTL_DAYS"),
    notificationRetentionDays: count("RESLOPE_NOTIFICATION_RETENTION_DAYS", 3650, 1, 90, "number"),
    auditRetentionDays: count("RESLOPE_AUDIT_RETENTION_DAYS", 3650, 0, 0, "audit"),
    quotaSitesPerUser: count("RESLOPE_QUOTA_SITES_PER_USER", 1_000_000),
    quotaBytesPerUser: count("RESLOPE_QUOTA_BYTES_PER_USER", Number.MAX_SAFE_INTEGER),
    quotaSitesPerAnon: count("RESLOPE_QUOTA_SITES_PER_ANON", 1_000_000),
    quotaBytesPerAnon: count("RESLOPE_QUOTA_BYTES_PER_ANON", Number.MAX_SAFE_INTEGER),
    oauthClientHosts: list("RESLOPE_OAUTH_CLIENT_HOSTS", host, "hostname"),
    oauthDcr: choice("RESLOPE_OAUTH_DCR", ["on", "off"], "on"),
    oauthAppSchemes: list("RESLOPE_OAUTH_APP_SCHEMES", /^[a-z][a-z0-9+.-]{0,63}$/, "URL scheme"),
    signInPolicy: choice("RESLOPE_SIGN_IN_POLICY", ["open", "restricted"], access),
    signInDomains: list("RESLOPE_SIGN_IN_DOMAINS", host, "domain", 50, domain),
    signInEmails: list("RESLOPE_SIGN_IN_EMAILS", email, "e-mail address", 1000),
  };
}

export const domain = (s: string) => s.toLowerCase().replace(/^@/, "").replace(/\.+$/, "");
type Table = ReturnType<typeof definitions>;
export type SettingKey = keyof Table;
export type PolicySettings = { [K in SettingKey]: ReturnType<Table[K]["fromEnv"]> };

export function parse(key: SettingKey, rule: Table[SettingKey], input: unknown) {
  switch (rule.kind) {
    case "enum":
      if ((rule.options as readonly unknown[]).includes(input)) return String(input);
      throw new BadRequestError(`${key}: expected one of ${rule.options.join(" / ")}`);
    case "int": {
      const n = typeof input === "string" && /^\d+$/.test(input.trim()) ? Number(input) : input;
      if (typeof n === "number" && Number.isInteger(n) && n >= rule.min && n <= rule.max) return n;
      throw new BadRequestError(`${key}: expected a whole number between ${rule.min} and ${rule.max}`);
    }
    case "list": {
      const text = Array.isArray(input) ? input.map(String).join(",") : input;
      if (typeof text !== "string") throw new BadRequestError(`${key}: expected a comma-separated list`);
      const items = new Set(text.toLowerCase().split(/[\s,]+/).filter(Boolean));
      if (items.size > rule.maxItems) throw new BadRequestError(`${key}: at most ${rule.maxItems} entries`);
      for (const value of items) if (!rule.item.test(value)) throw new BadRequestError(`${key}: "${value}" is not a valid ${rule.itemName}`);
      return [...items].join(",");
    }
  }
}

/** Only a dedicated trial pool may replace idle expiry with a fixed lifetime. */
export function hostedTrialLifetime(cloud: string, trials: string): number | null {
  const on = (value: string) => value.trim().toLowerCase() === "on";
  return on(cloud) && on(trials) ? 86_400_000 : null;
}

export function policyView(read: <K extends SettingKey>(key: K) => PolicySettings[K]) {
  const items = (key: SettingKey) => String(read(key)).split(",").filter(Boolean);
  return {
    get notificationRetentionDays() { return read("notificationRetentionDays"); },
    get createPolicy() { return read("createPolicy"); },
    get anonymousSites() { return read("anonymousSites"); },
    get defaultVisibility() { return read("defaultVisibility"); },
    get defaultViewerAccess() { return read("defaultViewerAccess"); },
    get defaultComments() { return read("defaultComments") === "on"; },
    get anonSiteTtlMs() { return read("anonSiteTtlDays") * 86_400_000; },
    get quota() {
      return { sitesPerUser: read("quotaSitesPerUser"), bytesPerUser: read("quotaBytesPerUser"),
        sitesPerAnon: read("quotaSitesPerAnon"), bytesPerAnon: read("quotaBytesPerAnon") };
    },
    get oauth(): { clientHosts: ReadonlySet<string>; dcrEnabled: boolean; appSchemes: ReadonlySet<string> } {
      return { clientHosts: new Set(items("oauthClientHosts")), dcrEnabled: read("oauthDcr") === "on", appSchemes: new Set(items("oauthAppSchemes")) };
    },
    get signIn(): { mode: PolicySettings["signInPolicy"]; domains: readonly string[]; emails: readonly string[] } {
      return { mode: read("signInPolicy"), domains: items("signInDomains"), emails: items("signInEmails") };
    },
  };
}

export function describeChange(key: SettingKey, kind: Table[SettingKey]["kind"], before: string | number,
  value: string | number | null, fallback: string | number) {
  if (kind !== "list") return `${key}=${value ?? "(environment)"}`;
  const members = (v: string | number) => new Set(String(v).split(",").filter(Boolean));
  const old = members(before), current = members(value ?? fallback);
  const edits: string[] = [];
  for (const item of current) if (!old.has(item)) edits.push(" +" + item);
  for (const item of old) if (!current.has(item)) edits.push(" -" + item);
  return key + ":" + (edits.join("") || " unchanged") + (value === null ? " (environment)" : "");
}
