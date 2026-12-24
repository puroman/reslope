import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { beforeAll, expect, onTestFinished, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { LINK_FILE } from "../src/link.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const root = join(import.meta.dirname, "..");
const profile = (dir: string, ...path: string[]) => join(dir, "profile", ...path);
const saved = (dir: string, ...path: string[]) => readFileSync(profile(dir, ...path), "utf8").trim();
const hostFile = (server: { url: string }) => new URL(server.url).host.replace(":", "_");
const mode = (path: string) => statSync(path).mode & 0o777;

/** Runs commands and keeps everything printed, to check that no token is ever shown. */
function terminal(issued: string[] = []) {
  async function command(status: number, ...args: string[]) {
    const output: string[] = [], errors: string[] = [];
    const code = await run(args, { out: line => output.push(line), err: line => errors.push(line), stdin: async () => "<p>Tide</p>", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
    const text = output.join("\n"), error = errors.join("\n");
    expect(code, error).toBe(status);
    for (const token of issued) expect(text + error).not.toContain(token);
    return { text, error, json: () => JSON.parse(output.at(-1)!) };
  }
  return { command, json: async (...args: string[]) => (await command(0, "--json", ...args)).json() };
}

async function second() {
  const server = await startFakeServer();
  onTestFinished(() => server.close());
  return server;
}

/** The files an earlier version leaves behind after `reslope login`. */
function earlier(dir: string, server: FakeServer, email = "dev@example.com") {
  const token = server.token(email);
  put(dir, "profile/config.json", JSON.stringify({ baseUrl: server.url, email }, null, 2) + "\n");
  put(dir, "profile/tokens/" + hostFile(server), token);
  return token;
}

/** Two accounts on one server, both signed in through the device flow. */
async function pair(server: FakeServer) {
  const { command, json } = terminal();
  server.state.loginEmail = "ann@example.com";
  const ann = (await json("--base", server.url, "login", "--no-open")).connection as string;
  server.state.loginEmail = "bob@example.com";
  const bob = (await json("--base", server.url, "login", "--no-open")).connection as string;
  return { ann, bob, command, json };
}

it("takes the stored server and token over as the first connection, and leaves the old files readable", async ({ dir, server }) => {
  const token = earlier(dir, server), config = saved(dir, "config.json");
  const { command, json } = terminal([token]);
  expect(await json("whoami")).toMatchObject({ connection: "dev@127.0.0.1", current: true, email: "dev@example.com", tokenStatus: "ok" });
  expect((await command(0, "whoami")).text).toContain("connection: dev@127.0.0.1 (current)");
  expect((await json("accounts")).accounts).toEqual([
    { name: "dev@127.0.0.1", baseUrl: server.url, email: "dev@example.com", current: true, signedIn: true }]);
  await command(0, "accounts");
  await command(0, "find");
  expect(saved(dir, "config.json")).toBe(config);
  expect(saved(dir, "tokens", hostFile(server))).toBe(token);
  expect(saved(dir, "connections.json")).not.toContain(token);
  const [credential] = readdirSync(profile(dir, "credentials"));
  expect([mode(profile(dir, "connections.json")), mode(profile(dir, "credentials", credential)), mode(profile(dir, "credentials"))])
    .toEqual([0o600, 0o600, 0o700]);
});

it("takes over the single token file of the first versions", async ({ dir, server }) => {
  const token = server.token("dev@example.com");
  put(dir, "profile/config.json", JSON.stringify({ baseUrl: server.url }));
  put(dir, "profile/token", token + "\n");
  const { json } = terminal([token]);
  expect((await json("accounts")).accounts).toMatchObject([{ name: "127.0.0.1", current: true, signedIn: true }]);
  expect((await json("find")).scope).toBe("mine");
  expect(saved(dir, "tokens", hostFile(server))).toBe(token);
});

it("keeps two accounts on one server, renews the same one, and switches between them", async ({ dir, server }) => {
  const { ann, bob, command, json } = await pair(server);
  expect([ann, bob]).toEqual(["ann@127.0.0.1", "bob@127.0.0.1"]);
  const bobToken = saved(dir, "tokens", hostFile(server));
  expect(await json("whoami")).toMatchObject({ connection: bob, email: "bob@example.com" });

  server.state.loginEmail = "bob@example.com";
  expect((await json("--account", bob, "login", "--no-open")).connection).toBe(bob);
  expect((await json("accounts")).accounts.map((row: { name: string }) => row.name)).toEqual([ann, bob]);
  expect(saved(dir, "tokens", hostFile(server))).not.toBe(bobToken);

  expect((await command(0, "accounts", "use", ann)).text).toContain("Current connection: " + ann);
  expect(await json("whoami")).toMatchObject({ connection: ann, email: "ann@example.com" });
  // An earlier version reads the current one.
  expect(JSON.parse(saved(dir, "config.json"))).toEqual({ baseUrl: server.url, email: "ann@example.com" });
  expect(await json("--base", server.url, "whoami")).toMatchObject({ connection: ann });
});

it("acts as another connection for one call and lists the candidates when a name is not enough", async ({ dir, server }) => {
  const other = await second();
  const { ann, bob, command, json } = await pair(server);
  const carol = (await signedIn(other.url, other.token("carol@example.com"), { email: "carol@example.com" }));
  expect(await json("whoami")).toMatchObject({ connection: carol, baseUrl: other.url });
  expect(await json("--account", ann, "whoami")).toMatchObject({ connection: ann, current: false, email: "ann@example.com", baseUrl: server.url });
  expect(await json("whoami", "--account", "bob@example.com")).toMatchObject({ connection: bob });
  expect(await json("whoami")).toMatchObject({ connection: carol });

  for (const args of [["--base", server.url, "find"], ["--account", new URL(server.url).host, "find"]]) {
    const { error } = await command(2, ...args);
    expect(error).toMatch(/--account/);
    expect(error).toContain(`${ann}  ann@example.com  ${server.url}`);
    expect(error).toContain(`${bob}  bob@example.com  ${server.url}`);
  }
  expect((await command(2, "--account", "nobody", "find")).error).toContain("reslope accounts");
  expect((await command(2, "--account", ann, "--base", server.url, "find")).error).toContain("not both");

  // A printed follow-up command stays on the same connection.
  const published = await command(0, "--account", ann, "publish", put(dir, "one.html", "<title>One</title>"), "--share", "none");
  expect(published.text).toContain(`reslope --account=${ann} preview `);
});

it("forgets one account's token on remove, and keeps the connection on logout", async ({ dir, server }) => {
  const { ann, bob, command, json } = await pair(server);
  const credentials = () => readdirSync(profile(dir, "credentials")).length;
  expect(await json("accounts", "remove", bob)).toEqual({ removed: bob, current: ann });
  expect(credentials()).toBe(1);
  expect(await json("whoami")).toMatchObject({ connection: ann, email: "ann@example.com" });

  await command(0, "logout");
  expect(credentials()).toBe(0);
  expect(existsSync(profile(dir, "tokens", hostFile(server)))).toBe(false);
  expect((await json("accounts")).accounts).toMatchObject([{ name: ann, current: true, signedIn: false }]);
  await command(3, "find", "--limit", "1");

  server.state.loginEmail = "ann@example.com";
  expect((await json("login", "--no-open")).connection).toBe(ann);
  expect(await json("accounts", "remove", ann)).toEqual({ removed: ann, current: null });
  expect(JSON.parse(saved(dir, "config.json"))).toEqual({});
  expect(existsSync(profile(dir, "tokens", hostFile(server)))).toBe(false);
  expect((await command(2, "find")).error).toMatch(/--base/);
});

it("removing the other account on a server leaves the current one's stored copy", async ({ dir, server }) => {
  const { ann, json } = await pair(server);
  const token = saved(dir, "tokens", hostFile(server));
  await json("accounts", "remove", ann);
  expect(saved(dir, "tokens", hostFile(server))).toBe(token);
});

it("takes over a sign-in and a sign-out made by an earlier version afterwards", async ({ dir, server }) => {
  const { ann, bob, command, json } = await pair(server);
  const other = await second();
  earlier(dir, other);
  expect(await json("whoami")).toMatchObject({ connection: "dev@127.0.0.1", baseUrl: other.url, current: true });
  expect((await json("accounts")).accounts).toHaveLength(3);
  // The earlier version signs in again as an account that is already listed.
  const token = earlier(dir, server, "ann@example.com");
  expect(await json("whoami")).toMatchObject({ connection: ann });
  expect((await json("accounts")).accounts.map((row: { name: string }) => row.name)).toEqual([ann, bob, "dev@127.0.0.1"]);
  expect(await json("--account", bob, "whoami")).toMatchObject({ email: "bob@example.com" });
  // Its logout removes only the token file.
  rmSync(profile(dir, "tokens", hostFile(server)));
  await command(3, "find", "--limit", "1");
  expect((await json("accounts")).accounts[0]).toMatchObject({ name: ann, signedIn: false });
  expect(readdirSync(profile(dir, "credentials")).map(id => saved(dir, "credentials", id)).join()).not.toContain(token);
});

it("uses the connection of a linked folder's server", async ({ dir, server }) => {
  const other = await second(), { json, command } = terminal();
  const folder = join(dir, "report");
  put(folder, "index.html", "<p>First</p>");
  await signedIn(server.url, server.token("ann@example.com"), { email: "ann@example.com" });
  const { slug } = await json("push", folder);
  const elsewhere = await signedIn(other.url, other.token("carol@example.com"), { email: "carol@example.com" });

  put(folder, "index.html", "<p>Second</p>");
  expect((await json("status", folder)).state).toBe("changed-here");
  expect(await json("push", folder)).toMatchObject({ slug, created: false });
  expect((await json("pull", folder)).updated).toBe(false);
  expect(other.state.sites.size).toBe(0);
  expect((await command(2, "--account", elsewhere, "status", folder)).error).toContain("is linked to " + server.url);
  expect((await command(2, "--base", other.url, "status", folder)).error).toContain("is linked to " + server.url);

  await signedIn(server.url, server.token("bob@example.com"), { email: "bob@example.com" });
  await json("accounts", "use", elsewhere);
  for (const name of ["push", "pull", "status"]) expect((await command(2, name, folder)).error).toMatch(/--account[\s\S]*ann@[\s\S]*bob@/);
  expect((await json("--account", "ann@example.com", "status", folder)).state).toBe("same");
  await json("accounts", "use", "bob@example.com");
  // The current one decides between the two.
  await command(0, "status", folder);
  expect(readFileSync(join(folder, LINK_FILE), "utf8")).not.toMatch(/ahp_|token/i);

  put(folder, LINK_FILE, JSON.stringify({ base: "https://unlisted.example.test", slug, versionId: "v" }));
  expect((await command(2, "status", folder)).error).toContain("is linked to https://unlisted.example.test");
});

it("lets RESLOPE_URL and RESLOPE_TOKEN win over the stored choice", async ({ server }) => {
  const other = await second(), { json, command } = terminal();
  const ann = await signedIn(server.url, server.token("ann@example.com"), { email: "ann@example.com" });
  await signedIn(other.url, other.token("carol@example.com"), { email: "carol@example.com" });
  vi.stubEnv("RESLOPE_URL", server.url);
  expect(await json("whoami")).toMatchObject({ baseUrl: server.url, connection: ann, current: false });
  vi.stubEnv("RESLOPE_TOKEN", server.token("env@example.com"));
  const seen = await json("whoami");
  expect(seen.email).toBe("env@example.com");
  expect(seen).not.toHaveProperty("connection");
  expect((await command(2, "--account", ann, "whoami")).error).toContain("RESLOPE_TOKEN");
});

it("keeps both accounts when two sign-ins finish at once", async ({ server }) => {
  await Promise.all(["ann", "bob"].map(name => signedIn(server.url, server.token(name + "@example.com"), { email: name + "@example.com" })));
  expect((await terminal().json("accounts")).accounts).toHaveLength(2);
});

it("carries the same connection list code as packages/connections", () => {
  for (const file of ["import.ts", "index.ts", "server.ts", "storage.ts"]) {
    const source = readFileSync(join(root, "../packages/connections/src", file), "utf8").replace(/(from "\.\/[\w-]+)"/g, '$1.js"');
    expect(readFileSync(join(root, "src/connections", file), "utf8"), "Run bun run generate:connections")
      .toBe("// Generated by scripts/sync-connections.mjs. Do not edit directly.\n" + source);
  }
});

beforeAll(() => {
  execFileSync(process.execPath, ["run", "build"], { cwd: root, stdio: "ignore" });
}, 120_000);

it("runs two MCP relays as two accounts at once", async ({ dir, server }) => {
  const seen = new Set<string>();
  const http = createServer((request, response) => {
    seen.add(request.headers.authorization!);
    response.writeHead(401).end();
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  onTestFinished(() => { http.closeAllConnections(); http.close(); });
  const url = "http://127.0.0.1:" + (http.address() as { port: number }).port;
  const tokens = ["ahp_ann_relay", "ahp_bob_relay"];
  const names = [await signedIn(url, tokens[0], { email: "ann@example.com" }), await signedIn(url, tokens[1], { email: "bob@example.com" })];

  const inherited = Object.entries(process.env).filter(([name, value]) => value !== undefined && !name.startsWith("RESLOPE_"));
  const env = { ...Object.fromEntries(inherited) as Record<string, string>, HOME: dir, RESLOPE_CONFIG_DIR: profile(dir) };
  let logs = "";
  await Promise.all(names.map(async name => {
    const client = new Client({ name: "agent", version: "1" });
    const io = new StdioClientTransport({ command: process.execPath, args: [join(root, "bin/reslope.js"), "mcp", "--account", name], stderr: "pipe", env });
    io.stderr!.on("data", data => { logs += data; });
    try {
      await client.connect(io);
      logs += JSON.stringify(await client.callTool({ name: "reslope_find", arguments: {} }));
    } finally { await client.close(); }
  }));
  expect([...seen].sort()).toEqual(tokens.map(token => "Bearer " + token));
  expect(logs).toContain("rejected the token");
  for (const token of tokens) expect(logs).not.toContain(token);
  expect((await terminal(tokens).command(2, "mcp", "--account", "nobody")).error).toContain("No connection named");
});
