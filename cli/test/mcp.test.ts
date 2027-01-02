import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { json } from "node:stream/consumers";
import { beforeAll, describe, expect, onTestFinished } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { completable } from "@modelcontextprotocol/sdk/server/completable.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { bundledManifest, createLocalMcpServer, describeRemoteError, type LocalMcpOptions } from "../src/mcp.js";
import { it } from "./workspace.js";

const key = "ahp_terminal";
const base = "https://relay.example.test";
const guidance = "This connection was authorized for reading only; authorize it again with artifacts:write to use this tool";
const insufficient = { error: guidance, scope: "artifacts:write", code: "insufficient_scope" };
const prompt = "tidy-artifact";
const query = { name: "reslope_find", arguments: {} };
const reply = (text: string) => ({ content: [{ type: "text" as const, text }] });
const echo = (text: string) => ({ name: "reslope_echo", arguments: { text } });
const content = (response: Awaited<ReturnType<Client["callTool"]>>) => (response.content as { text: string }[])[0].text;
const peer = () => new Client({ name: "desktop", version: "2" });

async function local(options: Partial<LocalMcpOptions> = {}) {
  const client = peer();
  const logs: string[] = [];
  const relay = await createLocalMcpServer({
    baseUrl: null, token: null, version: "fixture", log: line => logs.push(line),
    connectTimeoutMs: 3000, requestTimeoutMs: 3000, ...options,
  });
  let ended = false;
  const close = async () => {
    if (ended) return;
    ended = true;
    await client.close();
    await relay.close();
  };
  onTestFinished(close);
  const [terminal, upstream] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(terminal), relay.server.connect(upstream)]);
  const complete = (value: string) => client.complete({ ref: { type: "ref/prompt", name: prompt }, argument: { name: "slug", value } });
  return { client, complete, close, logs };
}

async function listen(listener: RequestListener) {
  const server = createServer(listener);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = server.address();
  if (!endpoint || typeof endpoint === "string") throw new Error("No test port");
  const close = async () => {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  onTestFinished(close);
  return { url: "http://127.0.0.1:" + endpoint.port, close };
}

function catalog(prompts: boolean) {
  const source = new McpServer({ name: "catalog", title: "Harbor Library", websiteUrl: base, version: "2" }, { instructions: "remote instructions" });
  source.registerTool("reslope_echo", {
    title: "Echo", description: "Echo", annotations: { readOnlyHint: true }, inputSchema: { text: z.string() },
  }, async ({ text }) => reply("echo:" + text));
  source.registerTool("reslope_fail", { description: "Fails", inputSchema: {} },
    async () => ({ isError: true, ...reply("remote said no") }));
  const markdown = { mimeType: "text/markdown" };
  const resource = (url: URL, text: string) => ({ contents: [{ ...markdown, uri: url.href, text }] });
  source.registerResource("skill", "reslope://skill", markdown, async url => resource(url, "# remote skill"));
  source.registerResource("templates", new ResourceTemplate("reslope://templates/{slug}", { list: undefined }), markdown,
    async (url, fields) => resource(url, "# Template: " + fields.slug));
  if (prompts) {
    const slug = completable(z.string(), input => ["q3-churn", "q4-plan"].filter(item => item.startsWith(input ?? "")));
    source.registerPrompt(prompt, { description: "Tidy", argsSchema: { slug } }, fields => ({
      messages: [{ role: "user", content: { type: "text", text: "tidy " + fields.slug } }],
    }));
  }
  return source;
}

async function deployment() {
  const seen: (string | undefined)[] = [];
  const tenants = new Set<string | string[] | undefined>();
  const cookies: (string | undefined)[] = [];
  const { url } = await listen(async (request, response) => {
    if (request.method !== "POST") return response.writeHead(405).end();
    const header = request.headers.authorization;
    seen.push(header);
    tenants.add(request.headers["x-artifact-tenant"]);
    cookies.push(request.headers.cookie);
    const body = await json(request) as { method: string };
    const reject = (status: number, data: object) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    const credential = header?.slice("Bearer ".length);
    if (!credential || ![key, "ahp_reader", "ahp_earlier"].includes(credential)) {
      return reject(401, { error: "The Bearer token is invalid, expired or revoked", code: "invalid_token" });
    }
    if (credential === "ahp_reader" && body.method === "tools/call") return reject(403, insufficient);
    const server = catalog(credential !== "ahp_earlier");
    const http = new StreamableHTTPServerTransport({ enableJsonResponse: true, sessionIdGenerator: undefined });
    response.once("close", () => { void server.close(); });
    await server.connect(http);
    await http.handleRequest(request, response, body);
  });
  return { url, seen, tenants, cookies };
}

it("advertises the complete offline catalog and its capability fields", async () => {
  const { client, complete, logs } = await local();
  const bundled = bundledManifest();
  expect(client.getServerVersion()?.name).toBe("reslope");
  expect(client.getInstructions()).toBe(bundled.instructions);
  expect(client.getInstructions()).toContain("reslope login");
  expect(JSON.stringify(bundled)).not.toMatch(/artifact[-_]site|Sample Library/i);
  const { tools } = await client.listTools();
  expect(tools).toEqual(bundled.tools);
  for (const item of tools) {
    expect(item.name).toMatch(/^reslope_/);
    expect(item.description).toBeTruthy();
    expect(item.inputSchema.type).toBe("object");
  }
  const byName = new Map(tools.map(t => [t.name, t]));
  for (const tool of ["reslope_publish", "reslope_update", "reslope_edit"]) {
    expect(byName.get(tool)?.inputSchema.properties).toHaveProperty("capabilities");
  }
  expect(byName.get("reslope_export")?.outputSchema?.properties).toHaveProperty("capabilities");
  expect(byName.get("reslope_data_read")?.annotations?.readOnlyHint).toBe(true);
  expect(byName.get("reslope_data_write")?.annotations?.readOnlyHint).toBe(false);
  expect((await client.listResources()).resources.map(r => r.uri)).toEqual([
    "reslope://guide", "reslope://skill", "skill://reslope/SKILL.md", "skill://reslope/references/guide.md",
    "skill://reslope/references/import.md", "reslope://preview-skill", "reslope://preview-template",
  ]);
  expect((await client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate)).toEqual(["reslope://templates/{slug}", "reslope://template-library/{id}"]);
  expect((await client.listPrompts()).prompts.map(p => p.name)).toEqual([
    "publish", "update-artifact", "find-artifacts", "publish-to-team", "share-with-team", "iterate-on-comments",
    "find-template", "tidy-artifact", "make-it-live", "refresh-data", "import-claude-artifact", "import-from-provider",
  ]);
  expect((await complete("")).completion.values).toEqual([]);
  expect(logs.join(" ")).toMatch(/Not signed in/);
});

for (const call of [query, { name: "reslope_data_read", arguments: { slug: "bay", action: "describe" } },
  { name: "reslope_data_write", arguments: { slug: "bay", action: "delete" } }]) {
  it("gives exact sign-in instructions for offline " + call.name, async () => {
    const { client } = await local();
    const result = await client.callTool(call);
    expect(result.isError).toBe(true);
    expect(content(result)).toBe('Not signed in. Run "reslope login --base <url>" or set RESLOPE_URL and RESLOPE_TOKEN.');
    if (call !== query) expect(result).toEqual(await client.callTool(query));
  });
}

it("requires sign-in to open the advertised skill", async () => {
  const { client } = await local();
  await expect(client.readResource({ uri: "reslope://skill" })).rejects.toThrow(/Not signed in/);
});

it("requires sign-in to run a bundled prompt", async () => {
  const { client } = await local();
  await expect(client.getPrompt({ name: prompt, arguments: { slug: "cove" } })).rejects.toThrow(/Not signed in/);
});

it("includes a configured base in the login command", async () => {
  const { client } = await local({ baseUrl: base });
  expect(content(await client.callTool(query))).toBe('Not signed in to ' + base + '. Run "reslope login --base ' + base + '" or set RESLOPE_TOKEN.');
});

it("passes through a deployment's tools, prompt completions and resources under the same identity", async () => {
  const { url, seen, tenants } = await deployment();
  const { client, complete } = await local({ baseUrl: url, token: key, tenantId: "tenant_design" });
  expect(client.getInstructions()).toBe("remote instructions");
  expect(client.getServerVersion()).toMatchObject({ name: "reslope", version: "fixture", title: "Harbor Library", websiteUrl: base });
  const { tools } = await client.listTools();
  expect(tools.map(t => t.name)).toEqual(["reslope_echo", "reslope_fail"]);
  expect(tools[0]).toMatchObject({
    title: "Echo", description: "Echo", annotations: { readOnlyHint: true },
    inputSchema: { required: ["text"], properties: { text: { type: "string" } } },
  });
  expect(await client.callTool(echo("bay"))).toEqual(reply("echo:bay"));
  const read = async (uri: string) => (await client.readResource({ uri })).contents[0];
  expect(await read("reslope://skill")).toMatchObject({ text: "# remote skill" });
  expect((await client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate)).toEqual(["reslope://templates/{slug}"]);
  expect(await read("reslope://templates/brief")).toMatchObject({ text: "# Template: brief" });
  expect((await client.listPrompts()).prompts.map(item => item.name)).toEqual([prompt]);
  const answer = await client.getPrompt({ name: prompt, arguments: { slug: "q3-churn" } });
  expect(answer.messages[0].content).toEqual({ type: "text", text: "tidy q3-churn" });
  expect((await complete("q3")).completion.values).toEqual(["q3-churn"]);
  expect(seen.length).toBeGreaterThan(3);
  expect(new Set(seen)).toEqual(new Set(["Bearer " + key]));
  expect(tenants).toEqual(new Set(["tenant_design"]));
});

it("sends this computer's anonymous proof beside the sign-in, also one that was stored later", async () => {
  const { url, seen, cookies } = await deployment();
  let stored: string | null = null;
  const { client } = await local({ baseUrl: url, token: key, proof: () => stored });
  await client.callTool(echo("ebb"));
  expect(new Set(cookies)).toEqual(new Set([undefined]));
  stored = "reslope_anon=anon_kept";
  await client.callTool(echo("flow"));
  expect(cookies.at(-1)).toBe(stored);
  expect(new Set(seen)).toEqual(new Set(["Bearer " + key]));
});

it("retains the failure flag and exact text of a remote tool refusal", async () => {
  const { url } = await deployment();
  const { client } = await local({ baseUrl: url, token: key });
  const result = await client.callTool({ name: "reslope_fail", arguments: {} });
  expect(result.isError).toBe(true);
  expect(content(result)).toBe("remote said no");
});

it("declines prompts on an earlier server that only offers tools", async () => {
  const { url } = await deployment();
  const { client } = await local({ baseUrl: url, token: "ahp_earlier" });
  expect((await client.listTools()).tools.map(t => t.name)).toEqual(["reslope_echo", "reslope_fail"]);
  expect((await client.listPrompts()).prompts).toEqual([]);
  await expect(client.getPrompt({ name: prompt, arguments: { slug: "q3-churn" } })).rejects.toThrow();
});

it("continues offering discovery and renewal guidance after a revoked credential", async () => {
  const { url } = await deployment();
  const { client, logs } = await local({ baseUrl: url, token: "ahp_withdrawn" });
  expect(logs.join(" ")).toMatch(/rejected the token/);
  expect((await client.listTools()).tools).toEqual(bundledManifest().tools);
  const reason = url + ' rejected the token: it is invalid, expired or revoked. Run "reslope login --base ' + url + '" again, or set a new RESLOPE_TOKEN.';
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await client.callTool(query);
    expect(result.isError).toBe(true);
    expect(content(result)).toBe(reason);
  }
});

it("keeps the server's exact scope guidance", async () => {
  const { url } = await deployment();
  const { client } = await local({ baseUrl: url, token: "ahp_reader" });
  const result = await client.callTool(echo("cove"));
  expect(result.isError).toBe(true);
  expect(content(result)).toBe(guidance);
});

it("reports a refused connection without losing the offline catalog", async () => {
  const endpoint = await listen(() => {});
  await endpoint.close();
  const { client } = await local({ baseUrl: endpoint.url, token: key });
  expect(client.getInstructions()).toContain("reslope login");
  expect(client.getInstructions()).toContain("These tools are for " + endpoint.url + " only.");
  expect((await client.listTools()).tools).toEqual(bundledManifest().tools);
  const result = await client.callTool(query);
  expect(result.isError).toBe(true);
  expect(content(result)).toBe("Cannot reach " + endpoint.url + "/mcp: ECONNREFUSED");
});

it("aborts a pending second handshake and never announces initialization", async () => {
  const gate = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  };
  const pending = gate();
  const proceed = gate();
  const methods: string[] = [];
  const endpoint = await listen(async (request, response) => {
    if (request.method !== "POST") return response.writeHead(405).end();
    const { method, id } = await json(request) as { method: string; id: number };
    methods.push(method);
    const respond = (status: number, body: object) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (method.startsWith("notifications/")) return response.writeHead(202).end();
    if (methods.length === 1) return respond(503, { error: "starting" });
    pending.resolve();
    await proceed.promise;
    respond(200, { id, jsonrpc: "2.0", result: {
      serverInfo: { name: "paused", version: "1" }, capabilities: { tools: {} }, protocolVersion: "2025-06-18",
    } });
  });
  try {
    const { logs, client, close } = await local({ baseUrl: endpoint.url, token: key });
    expect(logs.join(" ")).toMatch(/answered HTTP 503/);
    const result = client.callTool(query).catch(error => error);
    await pending.promise;
    expect(methods).toEqual(["initialize", "initialize"]);
    const start = performance.now();
    await close();
    expect(performance.now() - start).toBeLessThan(1500);
    expect(await result).toBeInstanceOf(Error);
    proceed.resolve();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(methods).not.toContain("notifications/initialized");
  } finally { proceed.resolve(); }
});

it("closes an established connection without cancelling the completed handshake", async () => {
  const { url } = await deployment();
  const methods: string[] = [];
  const { close } = await local({ baseUrl: url, token: key, fetch: (input, options) => {
    if (typeof options?.body === "string") methods.push(JSON.parse(options.body).method);
    return fetch(input, options);
  } });
  await close();
  expect(methods).toContain("initialize");
  expect(methods).not.toContain("notifications/cancelled");
});

it.each(["Error POSTing to endpoint: ", "Error POSTing to endpoint (HTTP 403): ", "POST https://x/mcp failed (403): "])(
  "extracts the write scope from %s", prefix => {
    const error = new StreamableHTTPError(403, prefix + JSON.stringify(insufficient));
    expect(describeRemoteError(error, base)).toBe(guidance);
  },
);

it.each([
  [403, 'Error POSTing to endpoint: {"error":"Cross-site request rejected"}',
    base + ' refused the request (Cross-site request rejected): the token may be invalid or expired. Run "reslope login --base ' + base + '" again, or set a new RESLOPE_TOKEN.'],
  [401, 'Error POSTing to endpoint: {"error":"Only people of example.com may sign in.","code":"token_not_admitted"}',
    "Only people of example.com may sign in. The server does not admit the account of this token. Signing in again with this account does not help: ask an administrator of the server."],
  [429, "Error POSTing to endpoint: ", base + "/mcp answered HTTP 429"],
  [502, "Error POSTing to endpoint: <html>Bad Gateway</html>", base + "/mcp answered HTTP 502: <html>Bad Gateway</html>"],
  [502, "Streamable HTTP error: Error POSTing to endpoint: error code: 502", base + "/mcp answered HTTP 502: error code: 502"],
] as const)("formats status %i and message %s", (status, message, expected) => {
  expect(describeRemoteError(new StreamableHTTPError(status, message), base)).toBe(expected);
});

it("removes reflected credentials from both connection logging and sign-in errors", async () => {
  const { client, logs } = await local({ baseUrl: base, token: key,
    fetch: async () => Response.json({ error: "declined " + key }, { status: 403 }) });
  const failure = await client.callTool(query);
  expect(failure.isError).toBe(true);
  expect(content(failure)).toContain("reslope login");
  expect(logs.join("") + content(failure)).not.toContain(key);
});

it.each(["protocol", "tool"])("redacts a %s refusal within a successful HTTP response", async kind => {
  const { url } = await deployment();
  const { client } = await local({ baseUrl: url, token: key, fetch: async (input, options) => {
    const packet = typeof options?.body === "string" && JSON.parse(options.body);
    if (packet?.method !== "tools/call") return fetch(input, options);
    const message = "Denied " + key;
    const body = kind === "tool" ? { result: { ...reply(message), isError: true } }
      : { error: { code: -32602, message, data: { detail: message } } };
    return Response.json({ id: packet.id, jsonrpc: "2.0", ...body });
  } });
  const answer = await client.callTool({ name: "reslope_fail", arguments: {} })
    .catch(({ code, message, data }) => ({ code, message, data }));
  expect(answer).toMatchObject(kind === "tool" ? { isError: true } : { code: -32602 });
  expect(JSON.stringify(answer)).toContain("Denied");
  expect(JSON.stringify(answer)).not.toContain(key);
});

describe("installed executable", () => {
  const root = join(import.meta.dirname, "..");
  const bin = join(root, "bin/reslope.js");
  function environment(dir: string) {
    const inherited = Object.entries(process.env).filter(([name, value]) => value !== undefined && !name.startsWith("RESLOPE_"));
    return { ...Object.fromEntries(inherited), HOME: dir, RESLOPE_CONFIG_DIR: join(dir, "settings"), XDG_CONFIG_HOME: join(dir, ".config") };
  }
  beforeAll(() => {
    execFileSync(process.execPath, ["run", "build"], { cwd: root, stdio: "ignore" });
  }, 120_000);

  it("preserves the exit code and writes URL errors exclusively to stderr", ({ dir }) => {
    const child = spawnSync(process.execPath, [bin, "--base", "file:///example", "find"], { env: environment(dir), encoding: "utf8" });
    expect(child.status).toBe(2);
    expect(child.stdout).toBe("");
    expect(child.stderr).toBe("Base URL must start with http:// or https://: file:///example\n");
  });

  it("lists the bundled tools but cannot run find over anonymous stdio", async ({ dir }) => {
    const client = peer();
    const io = new StdioClientTransport({ command: process.execPath, args: [bin, "mcp"], stderr: "pipe", env: environment(dir) });
    try {
      await client.connect(io);
      expect((await client.listTools()).tools).toEqual(bundledManifest().tools);
      expect((await client.callTool(query)).isError).toBe(true);
    } finally { await client.close(); }
  });

  it("limits stdout to protocol replies and exits cleanly at EOF", async ({ dir }) => {
    const { url } = await deployment();
    const env = { ...environment(dir), RESLOPE_URL: url, RESLOPE_TOKEN: key };
    const processIO = spawn(process.execPath, [bin, "mcp"], { env, timeout: 20_000 });
    let log = "";
    processIO.stderr.setEncoding("utf8").on("data", text => { log += text; });
    const exit = once(processIO, "close");
    const output = createInterface({ input: processIO.stdout });
    const packets = [
      { id: 1, method: "initialize", params: { capabilities: {}, protocolVersion: "2025-06-18", clientInfo: { name: "probe", version: "2" } } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/call", params: echo("tides") },
    ];
    try {
      for (const packet of packets) processIO.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
      const responses = new Map();
      for await (const line of output) {
        const response = JSON.parse(line);
        expect(response.jsonrpc).toBe("2.0");
        responses.set(response.id, response.result);
        if (responses.has(1) && responses.has(2)) processIO.stdin.end();
      }
      expect((await exit)[0]).toBe(0);
      expect(responses.get(1).instructions).toBe("remote instructions");
      expect(responses.get(2)).toEqual(reply("echo:tides"));
      expect(log).toMatch(/forwarding to/);
    } finally {
      output.close();
      if (processIO.exitCode === null) processIO.kill();
    }
  });
});
