import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { beforeAll, expect, onTestFinished, vi } from "vitest";
import { select, signedIn } from "../src/accounts.js";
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
function terminal(issued: string[] = [], send?: typeof fetch) {
  async function command(status: number, ...args: string[]) {
    const output: string[] = [], errors: string[] = [];
    const code = await run(args, { out: line => output.push(line), err: line => errors.push(line), stdin: async () => "<p>Tide</p>", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: send }));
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
function earlier(dir: string, server: FakeServer, email: string | null = "dev@example.com") {
  const token = server.token(email ?? "");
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
    { name: "dev@127.0.0.1", baseUrl: server.url, email: "dev@example.com", current: true, signedIn: true, powers: null }]);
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

it("says that the earlier sign-in still works after a renewal, and how to end it", async ({ dir, server }) => {
  const issued: string[] = [], { command, json } = terminal(issued), login = () => json("--base", server.url, "login", "--no-open");
  server.state.loginEmail = "ann@example.com";
  const current = () => { const token = saved(dir, "tokens", hostFile(server)); issued.push(token); return token; };
  const alive = (token: string) => !server.state.tokens.get(token)!.ended;
  expect(await login()).not.toHaveProperty("earlierSignIn");
  const first = current(), again = await login(), { confirmed, id, next } = again.earlierSignIn, second = current();
  expect([confirmed, id]).toEqual([true, expect.any(String)]);
  expect(next).toBe("reslope --account=ann@127.0.0.1 tokens revoke " + id);
  expect([alive(first), alive(second)]).toEqual([true, true]);

  // The named command ends that one and no other.
  await command(0, "login", "--allow", "sign-ins", "--no-open");
  expect(await json("tokens", "revoke", id, "--yes")).toMatchObject({ ended: [id] });
  expect([alive(first), alive(second)]).toEqual([false, true]);

  // In words, and without the ID if the server does not say it.
  expect((await command(0, "login", "--no-open")).error).toMatch(/earlier sign-in of this connection still works.*tokens revoke \S+ \(needs the power sign-ins\), or in the browser: \S+tab=tokens$/m);
  const third = current(), quiet = terminal(issued, (async (input: string, init: RequestInit) => {
    const reply = await fetch(input, init);
    return input.endsWith("/auth/me") ? Response.json({ ...await reply.json() as object, token: undefined }) : reply;
  }) as typeof fetch);
  const unnamed = await quiet.command(0, "login", "--no-open", "--json");
  expect(unnamed.json().earlierSignIn).toEqual({ confirmed: true, id: null, next: null });
  expect(unnamed.error).toContain(server.url + "/account?tab=tokens");
  expect(alive(third)).toBe(true);

  // Without an answer it claims nothing, and the new sign-in is stored all the same.
  const held = current(), silent = terminal(issued, (async (input: string, init: RequestInit) =>
    input.endsWith("/auth/me") && new Headers(init.headers).get("authorization") === "Bearer " + held ? new Response("busy", { status: 503 }) : fetch(input, init)) as typeof fetch);
  const unsure = await silent.command(0, "login", "--no-open", "--json");
  expect(unsure.json().earlierSignIn).toEqual({ confirmed: false, id: null, next: null });
  expect(unsure.error).toContain("the server did not say whether it still works");
  expect(unsure.error).not.toContain("still works on the server");
  expect(current()).not.toBe(held);

  // One that the server refuses already is not worth a word, and neither is the sign-in of somebody else.
  server.state.tokens.get(current())!.ended = "token_revoked";
  expect(await login()).not.toHaveProperty("earlierSignIn");
  server.state.loginEmail = "bob@example.com";
  expect(await login()).not.toHaveProperty("earlierSignIn");
  // The command names the connection that was renewed, not the one that this call asked for.
  expect((await json("--account", "ann@127.0.0.1", "login", "--no-open")).earlierSignIn.next).toContain("--account=bob@127.0.0.1 ");
  await command(0, "logout");
  expect(await login()).not.toHaveProperty("earlierSignIn");

  // Two connections with one name, from an earlier list: the command names the ID, which only one has.
  const file = profile(dir, "connections.json"), list = JSON.parse(readFileSync(file, "utf8"));
  for (const row of list.connections) row.label = "work";
  writeFileSync(file, JSON.stringify(list));
  const twin = await login(), { id: bob } = list.connections.find((row: { account: { email: string } }) => row.account.email === "bob@example.com");
  expect([twin.connection, twin.earlierSignIn.next]).toEqual([bob, expect.stringContaining(`--account=${bob} `)]);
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
  expect(await json("accounts", "remove", bob)).toEqual({ removed: bob, current: ann, endedOnServer: true });
  expect(credentials()).toBe(1);
  expect(await json("whoami")).toMatchObject({ connection: ann, email: "ann@example.com" });

  await command(0, "logout");
  expect(credentials()).toBe(0);
  expect(existsSync(profile(dir, "tokens", hostFile(server)))).toBe(false);
  expect((await json("accounts")).accounts).toMatchObject([{ name: ann, current: true, signedIn: false }]);
  await command(3, "find", "--limit", "1");

  server.state.loginEmail = "ann@example.com";
  expect((await json("login", "--no-open")).connection).toBe(ann);
  expect(await json("accounts", "remove", ann)).toEqual({ removed: ann, current: null, endedOnServer: true });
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

it("leaves the list alone when an earlier version signs in after the take-over", async ({ dir, server }) => {
  const other = await second(), { command, json } = terminal();
  earlier(dir, server, "ann@example.com");
  const ann = (await json("whoami")).connection;
  earlier(dir, server, "eve@example.com");
  earlier(dir, other, "zed@example.com");
  expect(await json("whoami")).toMatchObject({ connection: ann, current: true, email: "ann@example.com", baseUrl: server.url });
  expect(await json("--base", server.url, "whoami")).toMatchObject({ connection: ann, email: "ann@example.com" });
  expect((await json("accounts")).accounts).toHaveLength(1);
  // A server with nothing listed is still read from the earlier version's files.
  expect(await json("--base", other.url, "whoami")).toMatchObject({ email: "zed@example.com" });
  await command(0, "logout");
  await command(3, "find", "--limit", "1");
});

it("never reads the single token file of the first versions for another server", async ({ dir, server }) => {
  const [b, c] = [await second(), await second()];
  // Every fixture numbers its tokens from one, and this one must not look like one of the others.
  for (let i = 0; i < 20; i++) server.token("spare@example.com");
  const first = server.token("ann@example.com");
  put(dir, "profile/token", first);
  earlier(dir, b, "bob@example.com");
  const { command, json } = terminal([first]);
  const bob = (await json("accounts")).accounts[0].name;
  c.state.loginEmail = "carol@example.com";
  await json("--base", c.url, "login", "--no-open");
  await command(0, "--account", bob, "logout");
  await command(0, "accounts", "use", bob);
  expect(await json("whoami")).toMatchObject({ connection: bob, tokenStatus: "none" });
  expect((await json("accounts")).accounts[0]).toMatchObject({ name: bob, signedIn: false });
  expect(b.state.requests.map(request => request.auth)).not.toContain("Bearer " + first);
  expect(existsSync(profile(dir, "token"))).toBe(false);
});

it("signs in accounts without an email, and keeps two of them apart", async ({ dir, server }) => {
  const { command, json } = terminal();
  server.state.loginEmail = null;
  const signIn = async (id: string) => {
    server.state.loginId = id;
    return (await json("--base", server.url, "login", "--no-open")).connection as string;
  };
  const first = await signIn("account_1"), other = await signIn("account_2");
  expect(other).not.toBe(first);
  expect(await signIn("account_1")).toBe(first);
  expect((await json("accounts")).accounts.map((row: { name: string }) => row.name)).toEqual([first, other]);
  expect(await json("whoami")).toMatchObject({ connection: first, email: null, tokenStatus: "ok" });
  expect((await command(0, "accounts")).text).toContain("(unknown account)");
});

it("takes over a sign-in without an email", async ({ dir, server }) => {
  earlier(dir, server, null);
  expect((await terminal().json("accounts")).accounts).toMatchObject([{ email: null, current: true, signedIn: true }]);
});

it("gives no token to another path or scheme on a listed host, and signs nothing out there", async ({ dir, server }) => {
  const { command, json } = terminal();
  await signedIn(server.url + "/a", server.token("ann@example.com"), { email: "ann@example.com" });
  expect((await select({ base: server.url + "/b" }))?.token).toBeNull();
  await command(0, "--base", server.url + "/b", "logout");
  expect((await json("accounts")).accounts).toMatchObject([{ signedIn: true }]);
  expect(existsSync(profile(dir, "tokens", hostFile(server)))).toBe(true);

  await signedIn("https://shelf.example.test", "ahp_shelf", { email: "ann@example.com" });
  expect((await select({ base: "http://shelf.example.test" }))?.token).toBeNull();
});

it("stops when the list cannot be read, instead of using a token for an address that only the list knows", async ({ dir, server }) => {
  await signedIn(server.url + "/a", server.token("ann@example.com"), { email: "ann@example.com" });
  const { command } = terminal(), file = profile(dir, "connections.json"), list = readFileSync(file, "utf8");
  const { connections: [row] } = JSON.parse(list), changed = (more: object) => JSON.stringify({ ...JSON.parse(list), ...more });
  for (const broken of [list.slice(0, -20), "", "null", changed({ version: 2 }), changed({ version: 0 }), changed({ connections: [{}] }), changed({ connections: [row, { ...row, id: "../x" }] })]) {
    writeFileSync(file, broken);
    server.state.requests = [];
    for (const args of [["--base", server.url + "/b", "find"], ["find"], ["--account", "ann", "find"], ["accounts"], ["logout"], ["--base", server.url, "login", "--no-open"]])
      expect((await command(2, ...args)).error, args.join(" ")).toContain("cannot be read, so no sign-in was used and nothing was sent: " + file);
    expect([server.state.requests, readFileSync(file, "utf8")]).toEqual([[], broken]);
    // Neither of these needs the list.
    await command(0, "--base", server.url, "find", "--anonymous");
    vi.stubEnv("RESLOPE_TOKEN", server.token("ann@example.com"));
    await command(0, "--base", server.url, "find");
    vi.stubEnv("RESLOPE_TOKEN", undefined);
  }
});

it("ends a new sign-in on the server when it cannot be stored here", async ({ dir, server }) => {
  await signedIn(server.url, server.token("ann@example.com"), { email: "ann@example.com" });
  let given = "";
  const { command } = terminal([], (async (input: string, init: RequestInit) => {
    const reply = await fetch(input, init);
    if (!input.endsWith("/device/poll")) return reply;
    given = (await reply.clone().json()).token;
    chmodSync(profile(dir), 0o500);
    return reply;
  }) as typeof fetch);
  const { error, text } = await command(1, "--base", server.url, "login", "--no-open").finally(() => chmodSync(profile(dir), 0o700));
  expect(error).toContain("could not be stored, so the new token was ended");
  expect(given).toBeTruthy();
  expect(text + error).not.toContain(given);
  expect(await new ReslopeClient({ baseUrl: server.url, token: given }).standing()).toMatchObject({ refused: expect.any(String) });
});

it("says so when logout has no token to remove for an address", async ({ server }) => {
  const { command, json } = terminal();
  await signedIn(server.url + "/a", server.token("ann@example.com"), { email: "ann@example.com" });
  expect((await command(0, "--base", server.url + "/b", "logout")).text).toBe("No token is stored for this address.");
  expect(await json("--base", server.url + "/b", "logout")).toEqual({ signedIn: false, removed: false });
  // The fixture answers at the root only, like a server that cannot be asked.
  expect(await json("--base", server.url + "/a", "logout")).toEqual({ signedIn: false, endedOnServer: false });
  expect(await json("--base", server.url + "/a", "logout")).toEqual({ signedIn: false });
});

/** For a host with listed connections, `tokens/<host>` holds the current one's token if it is there, and nothing otherwise. */
function expectCopies(dir: string) {
  const { connections, currentId } = JSON.parse(saved(dir, "connections.json"));
  const current = connections.find((row: { id: string }) => row.id === currentId);
  const token = current && existsSync(profile(dir, "credentials", current.id))
    ? JSON.parse(saved(dir, "credentials", current.id)).tokens.accessToken : undefined;
  for (const row of connections) {
    const host = hostFile({ url: row.baseUrl }), file = profile(dir, "tokens", host);
    expect(existsSync(file) ? readFileSync(file, "utf8").trim() : undefined, row.label)
      .toBe(token && hostFile({ url: current.baseUrl }) === host ? token : undefined);
  }
}

it("keeps the copy for earlier versions in step after login, use, logout and remove", async ({ dir, server }) => {
  const other = await second(), { command, json } = terminal();
  const signIn = async (target: FakeServer, email: string) => {
    target.state.loginEmail = email;
    const { connection } = await json("--base", target.url, "login", "--no-open");
    expectCopies(dir);
    return connection as string;
  };
  const ann = await signIn(server, "ann@example.com"), carol = await signIn(other, "carol@example.com");
  const bob = await signIn(server, "bob@example.com");
  for (const args of [["use", carol], ["use", ann], ["use", bob]]) {
    await command(0, "accounts", ...args);
    expectCopies(dir);
  }
  await command(0, "--account", ann, "logout");
  expectCopies(dir);
  await command(0, "logout");
  expectCopies(dir);
  await signIn(server, "bob@example.com");
  await signIn(server, "ann@example.com");
  await command(0, "accounts", "use", bob);
  // An earlier version renews ann, then signs in elsewhere.
  const renewed = earlier(dir, server, "ann@example.com");
  earlier(dir, other, "carol@example.com");
  await command(0, "accounts", "remove", ann);
  expectCopies(dir);
  expect(saved(dir, "tokens", hostFile(server))).not.toBe(renewed);
  await command(0, "accounts", "remove", carol);
  expectCopies(dir);
  expect(existsSync(profile(dir, "tokens", hostFile(other)))).toBe(false);
});

it("prints no control characters from the server, and keeps --account in retry hints", async ({ dir, server }) => {
  const refuse: typeof fetch = async (url, init) => /\/(description|shares?)$/.test(new URL(String(url)).pathname) && init?.method !== "GET"
    ? Response.json({ error: "refused" }, { status: 403 }) : fetch(url, init);
  const { command, json } = terminal([], refuse);
  server.state.loginEmail = "eve\u001b[2J\u009b31m@example.com";
  const login = await command(0, "--base", server.url, "login", "--no-open");
  const name = (await json("accounts")).accounts[0].name;
  const printed = [login, await command(0, "accounts"), await command(0, "whoami"), await command(0, "accounts", "use", name),
    await command(2, "--account", "nobody", "find")];
  for (const { text, error } of printed) expect(text + error).not.toMatch(/[\u001b\u009b]/);

  const file = put(dir, "note.html", "<title>Note</title>");
  for (const flags of [["--description", "Tide"], ["--share", "public"]]) {
    const { error } = await command(5, "--account", name, "publish", file, ...flags);
    expect(error).toContain(`reslope --account=${name} `);
    expect(error).not.toMatch(/(?<!`)reslope (set|access) /);
  }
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

it("says where to end a token when Ctrl+C stops the wait for an approval", async ({ dir, server }) => {
  await signedIn(server.url, server.token("ann@example.com"), { id: "account_ann@example.com", email: "ann@example.com" });
  const before = readdirSync(join(profile(dir), "credentials"));
  server.state.approveAfterPolls = 1000;
  const inherited = Object.entries(process.env).filter(([name, value]) => value !== undefined && !name.startsWith("RESLOPE_"));
  const env = { ...Object.fromEntries(inherited) as Record<string, string>, HOME: dir, RESLOPE_CONFIG_DIR: profile(dir) };
  await Promise.all([["login"], ["login", "--allow", "sign-ins"], ["tokens", "create", "Backup", "--out", join(dir, "backup.token")]].map(async args => {
    const child = spawn(process.execPath, [join(root, "bin/reslope.js"), ...args, "--no-open"], { env, timeout: 20_000 });
    let log = "", sent = false;
    child.stderr.setEncoding("utf8").on("data", text => {
      log += text;
      // The first dot comes after the first answer of the server.
      if (!sent && /^\.$/m.test(log)) sent = child.kill("SIGINT");
    });
    expect([args, (await once(child, "close"))[0]], log).toEqual([args, 130]);
    expect(log).toContain("If you had approved, a token may exist that nobody has. End it in the browser: " + server.url + "/account?tab=tokens");
  }));
  expect(readdirSync(join(profile(dir), "credentials"))).toEqual(before);
  expect(existsSync(join(dir, "backup.token"))).toBe(false);
});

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
