import { Kind, parse } from "graphql";
import { SafeFetchError } from "@/lib/safe-fetch";
import type { ConnectorDeclaration } from "@/lib/connector-providers";

type Catalog = Exclude<ConnectorDeclaration, { type: "posthog" | "http" | "anthropic" | "openai" | "google_docs" }>;
type CatalogRequest = Catalog["requests"][string];

const reads = {
  revenuecat: /^\/(?:v2\/(?:projects|overview_metrics)(?:\/|$)|v1\/subscribers\/[^/]+\/?$)/,
  stripe: /^\/v1\/(?:account|balance|balance_transactions|charges|customers|disputes|events|invoices|payment_intents|payment_methods|payouts|prices|products|refunds|subscriptions|subscription_items|tax_rates|transfers|checkout\/sessions)(?:\/|$)/,
  linear: /^\/graphql$/,
  github: /^\/(?:repos|orgs|users|search|user)(?:\/|$)/,
  sentry: /^\/api\/0\/(?:organizations|projects|teams|issues|events)(?:\/|$)/,
  notion: /^\/v1\/(?:blocks|comments|databases|data_sources|pages|users)(?:\/|$)/,
  slack: /^\/api\/(?:auth\.test|conversations\.(?:history|info|list|members|replies)|users\.(?:info|list)|team\.info)$/,
} satisfies Record<Catalog["type"], RegExp>;

export function catalogHeaders(type: Catalog["type"], key: string): HeadersInit {
  const headers: Record<string, string> = {
    authorization: type === "linear" ? key : "Bearer " + key,
    accept: "application/json",
    "content-type": "application/json",
  };
  if (type === "github") {
    headers.accept = "application/vnd.github+json";
    headers["user-agent"] = "reslope-live";
  }
  if (type === "notion") headers["notion-version"] = "2025-09-03";
  return headers;
}

function isLinearQuery(body: Record<string, unknown>) {
  if (!Object.keys(body).every(name => ["query", "variables", "operationName"].includes(name)) ||
      typeof body.query !== "string") return false;
  const definitions = parse(body.query, { maxTokens: 4_000 }).definitions;
  const operations = definitions.filter(definition => definition.kind === Kind.OPERATION_DEFINITION);
  return operations.length === 1 && operations[0].operation === "query" &&
    (body.operationName === undefined || body.operationName === operations[0].name?.value) &&
    definitions.every(definition => definition.kind === Kind.OPERATION_DEFINITION || definition.kind === Kind.FRAGMENT_DEFINITION);
}

export function fixedReadUrl(host: string, path: string, query?: Record<string, string | number | boolean>) {
  const url = new URL(path, `https://${host}`);
  if (url.origin !== `https://${host}` || url.pathname !== path || url.search || url.hash) {
    throw new Error("Invalid connector request path");
  }
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, String(value));
  return url.href;
}

export function catalogRead(type: Catalog["type"], host: string, request: CatalogRequest) {
  if ("get" in request && type !== "linear" && reads[type].test(request.get) &&
      !request.get.includes("%") &&
      !Object.keys(request.query ?? {}).some(name => /^(?:_method|access_token|token|api[_-]?key)$/i.test(name))) {
    return { method: "GET" as const, url: fixedReadUrl(host, request.get, request.query) };
  }
  if ("post" in request && (
    (type === "linear" && request.post === "/graphql" && isLinearQuery(request.body)) ||
    (type === "notion" && /^\/v1\/(?:search|data_sources\/[\da-f-]+\/query)$/i.test(request.post))
  )) {
    return { method: "POST" as const, url: fixedReadUrl(host, request.post), body: JSON.stringify(request.body) };
  }
  throw new Error("The catalog connector request is outside its supported read operations");
}

export function assertCatalogAnswer(type: Catalog["type"], answer: unknown) {
  if (!answer || typeof answer !== "object") throw new Error("Invalid provider response");
  if (type === "linear" && "errors" in answer && Array.isArray(answer.errors) && answer.errors.length) {
    throw new Error("Linear did not return a successful query");
  }
  if (type === "slack" && (!("ok" in answer) || answer.ok !== true)) {
    if ("error" in answer && ["invalid_auth", "not_authed", "token_revoked", "account_inactive"].includes(String(answer.error))) {
      throw new SafeFetchError("status", "Provider refused the connector key", 401);
    }
    throw new Error("Slack did not return a successful response");
  }
}
