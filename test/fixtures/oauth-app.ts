import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { Client, StreamableHTTPClientTransport, type StoredOAuthTokens } from "@modelcontextprotocol/client";
import { Client as ClassicClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as ClassicTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed } from "@modelcontextprotocol/sdk/shared/auth.js";
import { __setClientDocumentTransportForTests } from "@/lib/client-directory";
import { decide, prepareAuthorization } from "@/lib/application/identity/consent";
import { authorizationServer, openidConfiguration, protectedResource } from "@/lib/application/identity/discovery";
import { register, revoke, token } from "@/lib/application/identity/exchange";
import { GET, POST } from "@/lib/mcp/transport";
import { home, signInEnabled, type Member } from "./agent-account";

export const notebook = { client_id: "https://notes.example.org/app.json", redirect_uri: "https://notes.example.org/return" };
export const planner = { client_id: "https://plan.example.org/agent.json", redirect_uri: "https://plan.example.org/finish" };
export const desktop = "http://127.0.0.1:4510/complete";
export const metadata = {
  client_id: notebook.client_id, client_name: "Notebook", redirect_uris: [notebook.redirect_uri],
  token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["private_key_jwt", "none"],
  grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
};

export function serveClients(address = "93.184.216.34", document: unknown = metadata) {
  const pages = new Map<string, unknown>([
    [notebook.client_id, document],
    [planner.client_id, { client_id: planner.client_id, client_name: "Planner", redirect_uris: [planner.redirect_uri], token_endpoint_auth_method: "none" }],
  ]);
  const fetch = vi.fn(async (url: string) => pages.has(url)
    ? Response.json(pages.get(url), { headers: { "cache-control": "public, max-age=120" } })
    : new Response(null, { status: 404 }));
  __setClientDocumentTransportForTests({ lookup: async () => [{ address }], fetch });
  return fetch;
}

export const base = () => process.env.RESLOPE_PUBLIC_URL || home + (process.env.RESLOPE_BASE_PATH || "");
export function moveTo(url: string) {
  vi.stubEnv("RESLOPE_PUBLIC_URL", url);
  vi.stubEnv("RESLOPE_BASE_PATH", new URL(url).pathname.replace(/\/$/, ""));
}

export function apps() {
  beforeEach(() => {
    signInEnabled();
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", undefined);
    vi.stubEnv("RESLOPE_OAUTH_APP_SCHEMES", undefined);
    vi.stubEnv("RESLOPE_OAUTH_DCR", undefined);
    vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
    serveClients();
  });
  afterEach(async () => {
    __setClientDocumentTransportForTests(null);
    for (const connection of opened.splice(0)) await connection.close();
  });
}

export async function promptFor(user: Member, params: URLSearchParams) {
  const page = await prepareAuthorization(params, user.session, base());
  if (page.kind !== "consent") throw new Error("Unexpected consent result " + page.kind);
  return page.requestId;
}

export function answer(headers: HeadersInit, request: string, decision: "allow" | "deny") {
  return decide(new Request(base() + "/oauth/decision", {
    method: "POST", headers, body: new URLSearchParams({ request, decision }),
  }));
}

export async function callback(user: Member, params: URLSearchParams, decision: "allow" | "deny" = "allow") {
  const response = await answer(user.headers, await promptFor(user, params), decision);
  expect(response.status).toBe(303);
  const target = new URL(response.headers.get("location")!);
  expect(target.searchParams.get("iss")).toBe(base());
  expect(target.searchParams.get("state")).toBe(params.get("state"));
  return target;
}

// Both SDKs discover the server through the same in-process HTTP endpoints.
const routes: Record<string, (request: Request) => Response | Promise<Response>> = {
  "/.well-known/oauth-protected-resource": protectedResource,
  "/.well-known/oauth-protected-resource/mcp": protectedResource,
  "/.well-known/oauth-authorization-server": authorizationServer,
  "/.well-known/openid-configuration": openidConfiguration,
  "/oauth/register": register.POST, "/oauth/token": token.POST, "/oauth/revoke": revoke.POST,
  "/mcp": req => req.method === "GET" ? GET() : POST(req),
};
const opened: { close(): Promise<void> }[] = [];

export function installation(app: { client_id?: string; redirect_uri: string } = notebook) {
  const endpoint = new URL(base() + "/mcp");
  const exchanges: string[] = [];
  const memory: { client?: OAuthClientInformationMixed; credentials?: StoredOAuthTokens; prompt?: URL; proof?: string } = {};
  const state = randomUUID();
  const provider = {
    redirectUrl: app.redirect_uri, clientMetadataUrl: app.client_id,
    clientMetadata: {
      client_name: "Survey desktop", redirect_uris: [app.redirect_uri], token_endpoint_auth_method: "none",
      response_types: ["code"], grant_types: ["authorization_code", "refresh_token"],
    },
    state: () => state,
    clientInformation: () => memory.client,
    saveClientInformation(info) { memory.client = info; },
    tokens: () => memory.credentials,
    saveTokens(value: StoredOAuthTokens) { memory.credentials = value; },
    codeVerifier: () => memory.proof!,
    saveCodeVerifier(value) { memory.proof = value; },
    redirectToAuthorization(url) { memory.prompt = url; },
    invalidateCredentials(part) {
      if (part === "all" || part === "tokens") delete memory.credentials;
      if (part === "all" || part === "verifier") delete memory.proof;
      if (part === "all" || part === "client") delete memory.client;
    },
  } satisfies OAuthClientProvider;

  async function fetch(input: RequestInfo | URL, init?: RequestInit) {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const mount = process.env.RESLOPE_BASE_PATH;
    const path = mount && (pathname.startsWith(mount + "/") || pathname.startsWith("/.well-known/"))
      ? pathname.replace(mount, "") : pathname;
    if (path === "/oauth/token") exchanges.push((await request.clone().formData()).get("grant_type") as string);
    if (!routes[path]) throw new Error("No test route for " + path);
    return routes[path](request);
  }
  const options = { authProvider: provider, fetch };
  const classic = () => new ClassicTransport(endpoint, options);
  const current = () => new StreamableHTTPClientTransport(endpoint, options);
  async function connectClassic() {
    const client = new ClassicClient({ name: "Survey", version: "1" });
    opened.push(client);
    await client.connect(classic());
    return async (tool: string, args: Record<string, unknown> = {}) => {
      const reply = await client.callTool({ name: "reslope_" + tool, arguments: args });
      expect(reply.isError).not.toBe(true);
      return JSON.parse((reply.content as { text: string }[])[0].text);
    };
  }
  async function connectCurrent() {
    const client = new Client({ name: "Survey", version: "2" });
    opened.push(client);
    await client.connect(current());
    return () => client.callTool({ name: "reslope_publish", arguments: { html: "<p>Transect A</p>", share: false } });
  }
  async function finish(user: Member) {
    expect(memory.prompt?.searchParams.get("state")).toBe(state);
    const target = await callback(user, memory.prompt!.searchParams);
    expect(target.origin + target.pathname).toBe(app.redirect_uri);
    await classic().finishAuth(target.searchParams.get("code")!);
    return connectClassic();
  }
  async function link(user: Member) {
    await expect(connectClassic()).rejects.toThrow();
    return finish(user);
  }
  return { memory, provider, exchanges, fetch, endpoint, current, connectCurrent, connectClassic, finish, link };
}
