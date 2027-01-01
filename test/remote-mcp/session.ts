import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { POST as issue } from "@/lib/application/identity/tokens";
import { closeDbForTests } from "@/lib/db";
import { insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { POST, GET } from "@/lib/mcp/transport";
import { createPublishTokenSecret, personalTokenIdOf } from "@/lib/publish-token";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";

export const origin = "https://shelf.example.test";
export const tokenUrl = origin + "/api/v1/me/tokens";
const endpoint = origin + "/mcp";
const peers = new Set<Client>();
export let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "library-protocol-"));
  vi.stubEnv("RESLOPE_DATA_DIR", directory);
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.test");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "library");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "local-fixture");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(Array.from(peers, peer => peer.close()));
  peers.clear();
  await closeDbForTests();
  __resetRateLimitForTests();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

export const bearer = (token: string) => ({ authorization: "Bearer " + token });
export const rpc = (action: string, args = {}, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name: "reslope_" + action, arguments: args },
});
export const jsonHeaders = { "content-type": "application/json" };
export const streamHeaders = { ...jsonHeaders, accept: "application/json, text/event-stream" };
export function post(headers: Record<string, string>, payload: unknown = {}) {
  return POST(new Request(endpoint, {
    method: "POST", headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  }));
}

export async function account(name = "curator") {
  const user = await upsertUser({
    authProvider: "fixture", providerSubject: name, email: name + "@example.test", emailVerified: true,
  });
  const session = await mintSession(new Request(origin), user.id);
  const headers = { origin, cookie: session.cookie.split(";")[0], "content-type": "application/json" };
  const response = await issue(new Request(tokenUrl, { headers, method: "POST", body: JSON.stringify({ name }) }));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { token, id } = await response.json() as { token: string; id: string };
  return { headers, userId: user.id, token, id };
}

/** `cookie` is the proof of anonymous work that `reslope mcp` sends along. */
export async function open(token: string, cookie?: string) {
  const sdk = new Client({ name: "bookshelf", version: "2" });
  peers.add(sdk);
  await sdk.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { ...bearer(token), ...cookie && { cookie } } },
    fetch: async (url, options) => {
      const request = new Request(url, options);
      return request.method === "POST" ? POST(request) : GET();
    },
  }));
  const invoke = (action: string, args: object = {}) => sdk.callTool(rpc(action, args).params);
  function check(failure: boolean) {
    return async (action: string, args: object = {}) => {
      const reply = await invoke(action, args);
      const [part] = reply.content as { type: string; text: string }[];
      expect(part.type).toBe("text");
      expect(!!reply.isError, action + (reply.isError ? " " + part.text : "")).toBe(failure);
      try { return JSON.parse(part.text); } catch (error) {
        if (!failure) throw error;
        return { error: part.text };
      }
    };
  }
  return { sdk, invoke, ok: check(false), refused: check(true) };
}
export async function member(name?: string) {
  const credentials = await account(name);
  return { ...credentials, ...await open(credentials.token) };
}
/** A personal token of this account that can only read. */
export async function issueReadOnly(userId: string) {
  const token = createPublishTokenSecret("read");
  await insertPublishToken({ id: personalTokenIdOf(token), userId, name: "reader", createdAt: Date.now(), scopes: "read" });
  return token;
}
export type Peer = Awaited<ReturnType<typeof open>>;
export const encoded = (input: string | Buffer) => Buffer.from(input).toString("base64");
export const file = (content: string | Buffer, path = "index.html", index = 0, final = true) =>
  ({ path, base64: encoded(content), index, final });

export async function draft({ ok }: Peer, initial = {}) {
  const { versionId } = await ok("upload_start", initial);
  const upload = { upload_id: versionId };
  return { ...upload, write: (part: object) => ok("upload_write", { ...upload, ...part }) };
}
