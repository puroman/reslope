/** What agents get and keep, with a library that only pretends. parts/agents.test.mts has the real one. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { createAccess } from "../src/agents/access";
import { createBridge } from "../src/agents/bridge";
import { listen } from "./server.mts";

let library = "", tokens: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[] = [], status = 0, asked: string[] = [], said: string[] = [];
beforeEach(() => {
  library = mkdtempSync(join(tmpdir(), "reslope-agents-"));
  [tokens, status, asked, said] = [[], 0, [], []];
});
afterEach(() => rmSync(library, { recursive: true, force: true }));
const access = (command = ["/opt/bun", "bridge.mjs"]) => createAccess({ library, command, name: "reslope-here", say: text => { said.push(text); }, ask: async (method, id, body) => {
  asked.push([method, id].filter(Boolean).join(" "));
  if (status) return { status, body: null };
  if (method === "GET") return { status: 200, body: { tokens } };
  if (method === "DELETE") {
    const there = tokens.some(token => token.id === id);
    tokens = tokens.filter(token => token.id !== id);
    return { status: there ? 200 : 404, body: null };
  }
  const made = { id: "t" + asked.length, name: (body as { name: string }).name, createdAt: 5, lastUsedAt: null };
  tokens.push(made);
  return { status: 201, body: { id: made.id, token: "ahp_" + made.id } };
} });
const kept = () => { try { return readdirSync(join(library, "agents")); } catch { return []; } };

it("makes one token for each agent, also when it is asked twice at once", async () => {
  const agents = access();
  await Promise.all([agents.connect("claude"), agents.connect("claude"), agents.list(), agents.connect("cursor")]);
  assert.deepEqual(tokens.map(({ name }) => name), ["Claude Code", "Cursor"]);
  assert.deepEqual((await agents.list()).map(({ agent, since, used }) => [agent, since, used]), [["claude", 5, undefined], ["cursor", 5, undefined]]);
});

it("keeps an access that the library has not ended", async () => {
  const agents = access();
  await agents.connect("codex");
  status = 503;
  await assert.rejects(agents.disconnect("codex"), /did not end the access/);
  // Without its answer nobody knows the times, or whether the token is still good.
  assert.deepEqual((await agents.list()).map(({ agent, since }) => [agent, since]), [["codex", undefined]]);
  status = 0;
  await agents.disconnect("codex");
  assert.deepEqual([kept(), tokens], [[], []]);
  await agents.disconnect("codex");
});

it("forgets an access whose token is gone, and can end it too", async () => {
  const agents = access();
  await agents.connect("codex");
  await agents.connect("claude");
  tokens = [];
  await agents.disconnect("codex");
  assert.deepEqual(await agents.list(), []);
  assert.deepEqual(kept(), []);
});

it("does not take a damaged file for an access, and lists the others", async () => {
  const agents = access();
  await agents.connect("codex");
  for (const damaged of ["", "{ \"id\": \"t9\", \"tok", "null", "[]", "{}", `{ "id": "t9" }`, `{ "id": 9, "token": "ahp_9" }`]) {
    writeFileSync(join(library, "agents/claude.json"), damaged);
    assert.deepEqual((await agents.list()).map(({ agent }) => agent), ["codex"], damaged);
    await assert.rejects(createBridge(join(library, "agents/claude.json"), fetch)(), /no longer connected/, damaged);
  }
  await agents.connect("claude");
  assert.deepEqual((await agents.list()).map(({ agent, since }) => [agent, since]), [["claude", 5], ["codex", 5]]);
});

it("lists the others when one file cannot be read, and says so in the log", { skip: process.getuid!() === 0 }, async () => {
  const agents = access(), file = join(library, "agents/claude.json");
  await agents.connect("claude");
  await agents.connect("cursor");
  chmodSync(file, 0);
  assert.deepEqual((await agents.list()).map(({ agent }) => agent), ["cursor"]);
  assert.deepEqual(said.map(line => line.replace(/:.*/, "")), ["The file of an agent cannot be read"]);
  // Not taken for one whose access has ended.
  assert.equal(tokens.length, 2);
  chmodSync(file, 0o600);
  assert.deepEqual((await agents.list()).map(({ agent }) => agent), ["claude", "cursor"]);
});

it("disconnects an agent also when its file cannot be removed, and never takes that file for an access", { skip: process.getuid!() === 0 }, async () => {
  const agents = access(), folder = join(library, "agents"), path = join(folder, "codex.json");
  await agents.connect("codex");
  const before = readFileSync(path, "utf8");
  chmodSync(folder, 0o500);
  try {
    await agents.disconnect("codex");
    assert.deepEqual([tokens, await agents.list()], [[], []]);
    assert.match(said.join("\n"), /codex\.json/);
    // Also while the library does not run, and nobody can ask it.
    status = 503;
    assert.deepEqual(await agents.list(), []);
    status = 0;
    // As a backup brings it back. The library does not know this token any more.
    writeFileSync(path, before);
    assert.deepEqual(await agents.list(), []);
    writeFileSync(path, before);
  } finally { chmodSync(folder, 0o700); }
  await agents.connect("codex");
  assert.equal(tokens.length, 1);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).id, tokens[0].id);
});

it("leaves no token that nobody can use or end", async () => {
  // The library has made the token by the time that its file cannot be written.
  mkdirSync(join(library, "agents/claude.json.next"), { recursive: true });
  await assert.rejects(access().connect("claude"));
  assert.ok(asked.some(call => call.startsWith("DELETE ")), asked.join());
  assert.deepEqual(tokens, []);
  rmSync(join(library, "agents"), { recursive: true });
  writeFileSync(join(library, "agents"), "not a folder");
  await assert.rejects(access().connect("claude"));
  rmSync(join(library, "agents"));
  assert.deepEqual(tokens, []);
  status = 400;
  await assert.rejects(access().connect("claude"), /made no access/);
  assert.deepEqual(kept(), []);
});

it("writes a command that a shell takes as it is", () => {
  const { textFor } = access(["/Users/o'neil/My $HOME/bun", "--config=/dev/null"]);
  assert.equal(textFor("claude"), `claude mcp add --scope user reslope-here -- '/Users/o'\\''neil/My $HOME/bun' --config=/dev/null ${join(library, "agents/claude.json")}`);
  assert.ok(textFor("codex").startsWith("codex mcp add reslope-here -- "));
  assert.deepEqual(JSON.parse(textFor("cursor")), { mcpServers: { "reslope-here": { command: "/Users/o'neil/My $HOME/bun", args: ["--config=/dev/null", join(library, "agents/cursor.json")] } } });
});

it("sends the token only to the library itself, and never on to another address", async () => {
  const heard: (string | undefined)[][] = [];
  let answer = 200;
  const server = createServer((request, response) => {
    const { host, origin, authorization } = request.headers;
    heard.push([request.url, host, origin, authorization, request.socket.localAddress]);
    response.writeHead(answer, { location: "/elsewhere" }).end();
  });
  await listen(server);
  const { port } = server.address() as AddressInfo, stranger = createServer((request, response) => { heard.push(["::1", request.headers.authorization]); response.end(); });
  // The library's name leads there too. Not every computer has this address.
  await new Promise<void>((done, failed) => stranger.once("error", error => (error as NodeJS.ErrnoException).code === "EADDRNOTAVAIL" ? done() : failed(error)).listen(port, "::1", done));
  const path = join(library, "agents/claude.json"), running = join(library, "running.json"), name = `ab.reslope.localhost:${port}`;
  const bridge = createBridge(path, fetch), post = () => bridge({ method: "POST", headers: { authorization: "Bearer other", origin: "http://other.test" }, body: "{}" });
  try {
    await assert.rejects(post(), /no longer connected/);
    mkdirSync(join(library, "agents"));
    writeFileSync(path, JSON.stringify({ id: "t1", token: "ahp_1" }));
    await assert.rejects(post(), /Reslope is not open/);
    writeFileSync(running, JSON.stringify({ address: `http://${name}`, pid: process.pid }));
    assert.equal((await post()).status, 200);
    assert.deepEqual(heard, [["/mcp", name, `http://${name}`, "Bearer ahp_1", "127.0.0.1"]]);
    answer = 307;
    await assert.rejects(post());
    answer = 401;
    await assert.rejects(post(), /no longer connected/);
    assert.deepEqual(heard.map(([address]) => address), ["/mcp", "/mcp", "/mcp"]);
    // No process has this number.
    writeFileSync(running, JSON.stringify({ address: `http://${name}`, pid: 2 ** 30 }));
    await assert.rejects(post(), /Reslope is not open/);
    assert.equal(heard.length, 3);
    writeFileSync(running, JSON.stringify({ address: `http://${name}`, pid: process.pid }));
  } finally {
    for (const one of [server, stranger]) {
      one.closeAllConnections();
      await new Promise(done => one.close(done));
    }
  }
  await assert.rejects(post(), /Reslope is not open/);
  assert.ok(existsSync(path));
});

it("can end or replace access after its file is damaged", async () => {
  const path = join(library, "agents/claude.json");
  for (const action of ["disconnect", "connect"] as const) {
    for (const broken of ["{", "wrong token"]) {
      await access().connect("claude");
      const { id } = tokens[0];
      writeFileSync(path, broken === "{" ? broken : JSON.stringify({ id, token: broken }));
      assert.deepEqual(await access().list(), []);
      await access()[action]("claude");
      assert.ok(!tokens.some(token => token.id === id));
      assert.equal(tokens.length, action === "connect" ? 1 : 0);
      await access().disconnect("claude");
    }
  }
});
