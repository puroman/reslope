import { createHash } from "node:crypto";
import { currentApiPath } from "@reslope/contracts/api-paths";
import { PostHog } from "posthog-node";
import { requestCookies } from "@/lib/http";
import { config } from "@/lib/config";
import type { Site, User } from "@/lib/types";
import { splitSlugKey } from "@/lib/viewing/keys";

export type AnalyticsSource = "web" | "api" | "mcp" | "cli";
export type AnalyticsAuth = "session" | "publish_token" | "oauth_token" | "admin_token" | "anonymous";

export interface AnalyticsSink {
  capture(message: { distinctId: string; event: string; properties: Record<string, unknown> }): void;
  identify(message: { distinctId: string; properties: Record<string, unknown> }): void;
  shutdown?(): Promise<void>;
}

/** Set by apiRequest on every in-process MCP dispatch. Untrusted telemetry: it only labels. */
export const ANALYTICS_CLIENT_HEADER = "x-artifact-client";

let testSink: AnalyticsSink | null = null;
let live: { key: string; host: string; sink: AnalyticsSink } | null = null;

export function __setAnalyticsSinkForTests(sink: AnalyticsSink | null): void {
  testSink = sink;
  identified.clear();
  people.clear();
}

function sink(): AnalyticsSink | null {
  const key = config.posthogKey;
  if (!key) return null;
  if (testSink) return testSink;
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return null;
  const host = config.posthogHost;
  if (live && live.key === key && live.host === host) return live.sink;
  void live?.sink.shutdown?.().catch(() => {});
  const client = new PostHog(key, { host, flushAt: 20, flushInterval: 5_000, disableGeoip: true });
  client.on("error", () => { /* Optional telemetry: a PostHog outage must not log-spam or crash. */ });
  live = { key, host, sink: client };
  if (!flushHooked) {
    flushHooked = true;
    process.once("beforeExit", () => { void live?.sink.shutdown?.().catch(() => {}); });
  }
  return client;
}
let flushHooked = false;

export function analyticsEnabled(): boolean {
  return sink() !== null;
}

function bearer(request: Request): string {
  const header = request.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export function requestSource(request: Request): { source: AnalyticsSource; auth: AnalyticsAuth; client: string } {
  const token = bearer(request);
  const auth: AnalyticsAuth = token.startsWith("ahp_") ? "publish_token"
    : token.startsWith("aho_") ? "oauth_token"
      : token ? "admin_token"
        : requestCookies(request).hasSession ? "session" : "anonymous";
  let path = "";
  try { path = new URL(request.url).pathname; } catch { /* relative or synthetic URL */ }
  const mcp = request.headers.get(ANALYTICS_CLIENT_HEADER) === "mcp" || /(?:^|\/)mcp\/?$/.test(path);
  const source: AnalyticsSource = mcp ? "mcp" : auth === "publish_token" ? "cli" : token ? "api" : "web";
  const ua = request.headers.get("user-agent") ?? "";
  const client = /^reslope-cli\//.test(ua) ? "reslope-cli"
    : /\bnode\b|undici|curl\/|python|go-http/i.test(ua) ? "script"
      : /mozilla\//i.test(ua) ? "browser" : ua ? "other" : "none";
  return { source, auth, client };
}

function optedOut(request: Request): boolean {
  return request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1";
}

const short = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);

export function distinctIdFor(userId: string | null | undefined, anonId: string | null | undefined, request?: Request): { id: string; anonymous: boolean } {
  if (userId) return { id: userId, anonymous: false };
  if (anonId) return { id: `anon_${short(`anon:${anonId}`)}`, anonymous: true };
  const ip = request?.headers.get("x-real-ip")?.trim() || request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const ua = request?.headers.get("user-agent") ?? "";
  return { id: `anon_${short(`ip:${ip}|${ua}`)}`, anonymous: true };
}

export type AnalyticsSite = Pick<Site, "id" | "slug" | "title" | "kind" | "visibility"> & { ownerId?: string | null; currentVersionId?: string | null; tenantId?: string | null };
export function siteProperties(site: AnalyticsSite): Record<string, unknown> {
  return {
    site_id: site.id, slug: site.slug, title: site.title.slice(0, 200), kind: site.kind,
    visibility: site.visibility, owner_id: site.ownerId ?? null, version_id: site.currentVersionId || null,
    tenant_id: site.tenantId ?? null,
  };
}

export function identifiable(user: Pick<User, "email" | "emailVerified">): boolean {
  const domains = config.posthogIdentifyDomains;
  if (!domains.length || !user.emailVerified || !user.email) return false;
  const at = user.email.lastIndexOf("@");
  if (at < 1) return false;
  const domain = user.email.slice(at + 1).trim().toLowerCase();
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

const identified = new Set<string>();
const people = new Map<string, { email: string; name: string | null } | null>();

export function identifyUser(user: Pick<User, "id" | "email" | "emailVerified" | "displayName">): void {
  try {
    const target = sink();
    if (!target) return;
    const person = identifiable(user) ? { email: user.email!.trim().toLowerCase(), name: user.displayName?.slice(0, 200) ?? null } : null;
    people.set(user.id, person);
    identified.add(user.id);
    if (!person) return;
    target.identify({ distinctId: user.id, properties: { $set: { email: person.email, name: person.name } } });
  } catch { /* Optional telemetry. */ }
}

async function ensureIdentified(userId: string): Promise<void> {
  if (identified.has(userId)) return;
  identified.add(userId);
  if (identified.size > 20_000) identified.clear();
  const { getUser } = await import("@/lib/db-accounts");
  const user = await getUser(userId);
  if (user) identifyUser(user);
}

async function ownerEmail(ownerId: string | null | undefined): Promise<string | null> {
  if (!ownerId || !config.posthogIdentifyDomains.length) return null;
  if (!people.has(ownerId)) {
    const { getUser } = await import("@/lib/db-accounts");
    const user = await getUser(ownerId);
    people.set(ownerId, user && identifiable(user) ? { email: user.email!.trim().toLowerCase(), name: user.displayName ?? null } : null);
    if (people.size > 20_000) people.clear();
  }
  return people.get(ownerId)?.email ?? null;
}

export interface CaptureInput {
  request?: Request | null;
  userId?: string | null;
  anonId?: string | null;
  site?: AnalyticsSite | null;
  siteId?: string | null;
  properties?: Record<string, unknown>;
}

export function captureEvent(event: string, input: CaptureInput = {}): void {
  try {
    const target = sink();
    if (!target) return;
    const req = input.request ?? null;
    const origin = req ? requestSource(req) : { source: "api" as AnalyticsSource, auth: "anonymous" as AnalyticsAuth, client: "none" };
    if (req && origin.source === "web" && optedOut(req)) return;
    const actor = distinctIdFor(input.userId, input.anonId, req ?? undefined);
    void (async () => {
      try {
        if (!actor.anonymous) await ensureIdentified(actor.id);
        let found: AnalyticsSite | null = input.site ?? null;
        if (!found && input.siteId) found = await (await import("@/lib/db-sites")).getSite(input.siteId);
        const site = found ? siteProperties(found) : input.siteId ? { site_id: input.siteId } : {};
        const owner = found ? await ownerEmail(found.ownerId) : null;
        target.capture({
          distinctId: actor.id,
          event,
          properties: {
            ...site,
            ...(owner ? { owner_email: owner } : {}),
            ...input.properties,
            source: origin.source, auth: origin.auth, client: origin.client,
            signed_in: !actor.anonymous,
            ...(actor.anonymous ? { $process_person_profile: false } : {}),
          },
        });
      } catch { /* Optional telemetry. */ }
    })();
  } catch { /* Optional telemetry. */ }
}

const ROUTE_WORDS = new Set(("access admin admin-activity adopt agent-context agent-list aggregate api approve artifacts assignments " +
  "attachments auth authorization availability backchannel-logout batch bindings callback chunks claim collections " +
  "comment-settings comments commit connections description device download edit effective events export " +
  "files folders fork grants icons import jobs likes log login logout main-sharing maintenance me members mentions messages " +
  "move notifications oauth official operations options overview owner ownership permissions pins poll preferences " +
  "preview preview-address preview-key reactions reconcile resources result retry roles rollback scopes search settings " +
  "shares sharing sharing-defaults start status subjects subscription summary tag-groups tags text " +
  "thumbnails tokens unlock unread uploads users v1 versions views workspace workspaces").split(" "));
const SLUG_PARENTS = new Set(["/api/v1/artifacts", "/api/preview", "/api/thumbnails", "/api/icons"]);

export function normalizeApiRoute(pathname: string): { route: string; slug: string | null } {
  const parts = currentApiPath(pathname).split("/").filter(Boolean).slice(0, 8);
  const out: string[] = [];
  let slug: string | null = null;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (SLUG_PARENTS.has("/" + parts.slice(0, i).join("/"))) {
      try { slug = splitSlugKey(decodeURIComponent(part)).slug.slice(0, 200); } catch { slug = null; }
      out.push(":slug");
    } else if (out[out.length - 1] === "files") { out.push(":path"); break; }
    else out.push(ROUTE_WORDS.has(part) ? part : ":id");
  }
  return { route: `/${out.join("/")}`, slug };
}

const counted = new WeakSet<Request>();
export function captureApiRequest(request: Request, userId: string | null): void {
  try {
    if (counted.has(request)) return;
    counted.add(request);
    if (!sink()) return;
    const origin = requestSource(request);
    if (origin.source === "web" || origin.source === "mcp") return;
    let pathname = "";
    try { pathname = new URL(request.url).pathname; } catch { return; }
    if (!/^\/(?:api|v1)\//.test(pathname)) return;
    const { route, slug } = normalizeApiRoute(pathname);
    captureEvent("api_request", { request, userId, properties: { method: request.method, route, ...(slug ? { slug } : {}) } });
  } catch { /* Optional telemetry. */ }
}

export function captureMcpMessage(request: Request, userId: string | null, body: unknown): void {
  try {
    for (const message of Array.isArray(body) ? body : [body]) {
      if (!message || typeof message !== "object") continue;
      const { method, params } = message as { method?: unknown; params?: { name?: unknown; clientInfo?: { name?: unknown; version?: unknown } } };
      if (method === "tools/call" && typeof params?.name === "string") {
        captureEvent("mcp_tool_called", { request, userId, properties: { tool: params.name.slice(0, 80) } });
      } else if (method === "initialize") {
        const name = params?.clientInfo?.name, version = params?.clientInfo?.version;
        captureEvent("mcp_session_started", {
          request, userId,
          properties: {
            mcp_client: typeof name === "string" ? name.slice(0, 80) : null,
            mcp_client_version: typeof version === "string" ? version.slice(0, 40) : null,
          },
        });
      }
    }
  } catch { /* Optional telemetry. */ }
}
