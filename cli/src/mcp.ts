import { t } from "./i18n.js";
import { NOT_ADMITTED, ReslopeClient } from "./client.js";
import { notAdmitted } from "./outcome.js";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolRequestSchema, CallToolResultSchema, CompleteRequestSchema, CompleteResultSchema, ErrorCode, GetPromptRequestSchema, GetPromptResultSchema,
  ListPromptsRequestSchema, ListPromptsResultSchema, ListResourcesRequestSchema, ListResourcesResultSchema,
  ListResourceTemplatesRequestSchema, ListResourceTemplatesResultSchema, ListToolsRequestSchema, ListToolsResultSchema, McpError, ReadResourceRequestSchema,
  ReadResourceResultSchema, type ServerResult, type ListPromptsResult, type ListResourcesResult, type ListResourceTemplatesResult, type ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";

export interface BundledManifest {
  instructions: string;
  tools: ListToolsResult["tools"];
  resources: ListResourcesResult["resources"];
  resourceTemplates: ListResourceTemplatesResult["resourceTemplates"];
  prompts?: ListPromptsResult["prompts"];
}

export interface LocalMcpOptions {
  baseUrl: string | null;
  token: string | null;
  tenantId?: string;
  /** The proof of what this computer published without an account there. Read for each call, because it can come later. */
  proof?: () => string | null;
  baseError?: string;
  version: string;
  log: (line: string) => void;
  fetch?: typeof fetch;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export function bundledManifest(): BundledManifest {
  const path = new URL("../src/mcp-tools.json", import.meta.url);
  return JSON.parse(readFileSync(path, "utf8"));
}

export function describeRemoteError(error: unknown, base: string): string {
  const endpoint = base + "/mcp";
  if (error instanceof StreamableHTTPError) {
    const { code, message } = error;
    let reason = message.replace(/^.*?Error POSTing to endpoint[^:]*:\s*/s, "").trim();
    try {
      const body = JSON.parse(message.match(/\{.*/s)?.[0] ?? "");
      reason = typeof body?.error === "string" ? body.error : "";
      if (body?.code === NOT_ADMITTED) return [reason, notAdmitted()].filter(Boolean).join(" ");
      if (code === 403 && body?.code === "insufficient_scope") return reason || message;
    } catch { /* Some gateways return plain text. */ }
    const login = t('Run "reslope login --base {base}" again, or set a new RESLOPE_TOKEN.', { base });
    if (code === 401) return t("{base} rejected the token: it is invalid, expired or revoked. {login}", { base, login });
    if (code === 403) return t("{base} refused the request{detail}: the token may be invalid or expired. {login}", { base, detail: reason ? " (" + reason + ")" : "", login });
    return t("{endpoint} answered HTTP {code}{detail}", { endpoint, code: String(code), detail: reason ? ": " + reason : "" });
  }
  if (error instanceof McpError) {
    if (error.code === ErrorCode.RequestTimeout) return t("Timed out waiting for {endpoint}. Check the network and try again.", { endpoint });
    if (error.code === ErrorCode.ConnectionClosed) return t("The connection to {endpoint} closed unexpectedly. Try again.", { endpoint });
  }
  const { code, message } = (error instanceof Error ? error.cause ?? error : {}) as NodeJS.ErrnoException;
  const reason = typeof code === "string" ? code : message ?? String(error);
  return t("Cannot reach {endpoint}: {reason}", { endpoint, reason });
}

function signIn({ baseUrl, baseError }: LocalMcpOptions) {
  if (baseUrl) return t('Not signed in to {baseUrl}. Run "reslope login --base {baseUrl}" or set RESLOPE_TOKEN.', { baseUrl });
  return (baseError ? baseError + ". " : "") + t('Not signed in. Run "reslope login --base <url>" or set RESLOPE_URL and RESLOPE_TOKEN.');
}

export async function createLocalMcpServer(opts: LocalMcpOptions) {
  const { baseUrl, token, log, version } = opts;
  const bundled = bundledManifest();
  const http = baseUrl && token ? new ReslopeClient({ baseUrl, token, tenantId: opts.tenantId, fetch: opts.fetch }) : null;
  const stop = new AbortController();
  const describe = (error: unknown) => http ? http.redact(describeRemoteError(error, http.baseUrl)) : signIn(opts);
  const warn = (error: unknown, fallback: string) => log(t("reslope mcp: warning: {reason} {fallback}", { reason: describe(error), fallback }));

  // Share one handshake. Only a failed connection may be started again.
  let ready: Promise<Client> | undefined, connected = false;
  async function open() {
    const remote = new Client({ name: "reslope-cli", version });
    const transport = new StreamableHTTPClientTransport(new URL(http!.baseUrl + "/mcp"), {
      fetch: (input, init) => {
        http!.setContext({ tenantId: opts.tenantId, anonymous: { cookie: opts.proof?.() ?? null } });
        return http!.mcpFetch(input, init);
      },
      requestInit: { headers: { "user-agent": "reslope-cli/" + version + " (mcp)" } },
    });
    try {
      await remote.connect(transport, { signal: stop.signal, timeout: opts.connectTimeoutMs ?? 15000 });
      stop.signal.throwIfAborted();
      connected = true;
      return remote;
    } catch (error) {
      await remote.close().catch(() => {});
      ready = undefined;
      throw error;
    }
  }
  function connect() {
    stop.signal.throwIfAborted();
    return ready ??= open();
  }

  let instructions = bundled.instructions, identity: { title?: string; websiteUrl?: string } = {};
  if (!http) log(t("reslope mcp: {reason} Listing the bundled tools only.", { reason: signIn(opts) }));
  else {
    try {
      const remote = await connect(), { title, websiteUrl } = remote.getServerVersion() ?? {};
      instructions = remote.getInstructions() ?? instructions;
      identity = { title, websiteUrl };
      log(t("reslope mcp: forwarding to {base}/mcp", { base: http.baseUrl }));
    } catch (error) {
      instructions += ` These tools are for ${http.baseUrl} only. If it stays unreachable, tell the user. Never use another library in its place.`;
      warn(error, t("Listing the bundled tools; calls will retry the connection."));
    }
  }
  const server = new Server({ name: "reslope", version, ...identity }, {
    instructions, capabilities: { tools: {}, prompts: {}, resources: {}, completions: {} },
  });

  // JSON-RPC failures and tool errors can arrive on successful HTTP streams.
  function clean<T>(value: T): T {
    return JSON.parse(JSON.stringify(value), (_, v) => typeof v === "string" ? http!.redact(v) : v);
  }
  const timeout = { timeout: opts.requestTimeoutMs ?? 120000 };
  const empty = { completion: { values: [] } };
  async function relay(method: string, send: (remote: Client) => Promise<ServerResult>, fallback?: ServerResult): Promise<ServerResult> {
    if (http) {
      try {
        const remote = await connect();
        if (method === "prompts/list" && !remote.getServerCapabilities()?.prompts) return { prompts: [] };
        const result = await send(remote);
        return "isError" in result && result.isError ? clean(result) : result;
      } catch (error) {
        const protocol = error instanceof McpError && ![ErrorCode.RequestTimeout, ErrorCode.ConnectionClosed].includes(error.code);
        if (protocol && method === "prompts/list") return { prompts: [] };
        if (protocol && (!fallback || method === "completion/complete")) {
          throw Object.assign(error, clean({ message: error.message, data: error.data }));
        }
        if (!fallback) return failure(method, describe(error), ErrorCode.InternalError);
        if (method !== "completion/complete") warn(error, t("Listing the bundled {kind} instead.", { kind: method === "resources/templates/list" ? t("resource templates") : method.split("/")[0] }));
      }
    }
    return fallback ?? failure(method, signIn(opts), ErrorCode.InvalidRequest);
  }
  function failure(method: string, text: string, code: ErrorCode): ServerResult {
    if (method === "tools/call") return { isError: true, content: [{ type: "text", text }] };
    throw new McpError(code, text);
  }

  server.setRequestHandler(ListToolsRequestSchema, r => relay(r.method, c => c.request(r, ListToolsResultSchema, timeout), { tools: bundled.tools }));
  server.setRequestHandler(CallToolRequestSchema, r => relay(r.method, c => c.request(r, CallToolResultSchema, timeout)));
  server.setRequestHandler(ListResourcesRequestSchema, r => relay(r.method, c => c.request(r, ListResourcesResultSchema, timeout), { resources: bundled.resources }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, r => relay(r.method, c => c.request(r, ListResourceTemplatesResultSchema, timeout), { resourceTemplates: bundled.resourceTemplates }));
  server.setRequestHandler(ReadResourceRequestSchema, r => relay(r.method, c => c.request(r, ReadResourceResultSchema, timeout)));
  server.setRequestHandler(ListPromptsRequestSchema, r => relay(r.method, c => c.request(r, ListPromptsResultSchema, timeout), { prompts: bundled.prompts ?? [] }));
  server.setRequestHandler(GetPromptRequestSchema, r => relay(r.method, c => c.request(r, GetPromptResultSchema, timeout)));
  server.setRequestHandler(CompleteRequestSchema, r => relay(r.method, c => c.request(r, CompleteResultSchema, timeout), empty));

  async function close() {
    // After the handshake, an abort would ask the server to cancel a finished request.
    if (!connected) stop.abort(new McpError(ErrorCode.ConnectionClosed, t("The local server is shutting down")));
    await server.close().catch(() => {});
    await ready?.then(remote => remote.close()).catch(() => {});
  }
  return { server, close };
}

export async function serveMcp(options: LocalMcpOptions, transport: Transport, closed: Promise<void>) {
  const { server, close } = await createLocalMcpServer(options);
  const disconnected = new Promise<void>(resolve => { server.onclose = resolve; });
  try {
    await server.connect(transport);
    await Promise.race([closed, disconnected]);
  } finally { await close(); }
}
