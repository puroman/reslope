import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import { keepPowers, signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { approval } from "../src/login.js";
import { parsePowers, programName } from "../src/powers.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { it as base, put } from "./workspace.js";

const ANN = "ann@example.com", BOB = "bob@example.com";
/** Ann administers the server and the workspace design. */
const it = base.extend<{ server: FakeServer }>({
  server: async ({ dir }, exercise) => {
    const server = await prepared();
    try { await exercise(server); } finally { await server.close(); }
  },
});
async function prepared() {
  const server = await startFakeServer(), { state } = server;
  // The tests about downloads turn it on again.
  state.features = state.features.filter(name => name !== "admin-download");
  state.administrators.add(ANN);
  state.loginEmail = ANN;
  state.workspaces.push({ id: "tenant_1", slug: "design", name: "Design", disabledAt: null });
  state.join(state.account(ANN), "tenant_1", true);
  state.join(state.account(BOB), "tenant_1");
  return server;
}
async function another() {
  const server = await prepared();
  onTestFinished(() => server.close());
  return server;
}
const credentials = (dir: string) => join(dir, "profile", "credentials");
const powerFiles = (dir: string) => existsSync(credentials(dir)) ? readdirSync(credentials(dir)).filter(name => name.endsWith(".powers")) : [];
const stored = (dir: string) => JSON.parse(readFileSync(join(credentials(dir), powerFiles(dir)[0]), "utf8"));
const tokens = ({ state }: FakeServer) => [...state.tokens];
/** Tokens with powers that still work on the server. */
const alive = (server: FakeServer) => tokens(server).filter(([, row]) => row.scopes && !row.ended).map(([key]) => key);
const sentAs = ({ state }: FakeServer, path: string) => state.requests.filter(row => row.path === path).at(-1)?.auth?.slice(7);

type Send = (input: string, init: RequestInit) => Promise<Response>;
/** Runs one command. Whatever it prints must not contain a token. */
function terminal(server: FakeServer, send: Send = fetch as Send) {
  const opened: string[] = [];
  const cli = async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "<p>Tide</p>", openUrl: async url => { opened.push([url, ...err].join("\n")); } },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: send as typeof fetch }));
    const text = out.join("\n"), errors = err.join("\n");
    for (const [token] of tokens(server)) expect(text + errors, args.join(" ")).not.toContain(token);
    const json = args.includes("--json");
    return { code, out: text, err: errors, value: json && text ? JSON.parse(text) : undefined, error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
  };
  const done = async (...args: string[]) => {
    const result = await cli(...args, "--json");
    expect(result.code, args.join(" ") + ": " + result.err).toBe(0);
    return result.value;
  };
  return { cli, done, opened };
}
/** Signed in as Ann, or as somebody else. */
async function signIn(server: FakeServer, email = ANN, baseUrl = server.url) {
  const token = server.token(email);
  return { token, name: await signedIn(baseUrl, token, { id: "account_" + email, email }) };
}

it("keeps the powers in a second private file, and only the commands that need them send that token", async ({ dir, server }) => {
  const { token, name } = await signIn(server), { cli, done, opened } = terminal(server), list = readFileSync(join(dir, "profile/connections.json"), "utf8");
  const answer = await done("login", "--allow", "admin");
  expect(answer).toEqual({ signedIn: true, email: ANN, baseUrl: server.url, connection: name, powers: { scopes: ["admin"], expiresAt: expect.any(Number) } });
  expect(opened).toHaveLength(1);
  const [file] = powerFiles(dir), [power] = alive(server);
  expect(statSync(join(credentials(dir), file)).mode & 0o777).toBe(0o600);
  expect(stored(dir)).toEqual({ baseUrl: server.url, userId: "account_" + ANN, token: power, scopes: ["admin"], expiresAt: answer.powers.expiresAt });
  expect(readFileSync(join(dir, "profile/connections.json"), "utf8")).toBe(list);
  expect(JSON.parse(readFileSync(join(credentials(dir), file.replace(".powers", "")), "utf8")).tokens.accessToken).toBe(token);
  const [{ name: program, scopes }] = [...server.state.grants.values()];
  expect({ program, scopes }).toEqual({ program: expect.stringMatching(/^reslope on /), scopes: ["admin"] });

  await done("admin", "status");
  expect(sentAs(server, "/api/v1/admin/overview")).toBe(power);
  expect((await done("workspace", "list")).workspaces).toHaveLength(3);
  expect(sentAs(server, "/api/v1/tenants")).toBe(power);
  await done("workspace", "create", "sales", "Sales", "--admin", ANN);
  await done("workspace", "disable", "sales", "--yes");
  const { slug } = await done("publish", "-");
  expect(sentAs(server, "/api/v1/artifacts")).toBe(token);
  await done("find");
  await done("info", slug);
  expect(sentAs(server, "/api/v1/artifacts/" + slug)).toBe(token);
  expect((await cli("login", "--allow", "admin")).out).toMatch(/extra powers: admin, until \d{4}-/);
});

it("explains the words, takes commas and repeats, and refuses any other", async ({ dir, server }) => {
  await signIn(server);
  const { cli, done, opened } = terminal(server);
  expect(parsePowers("workspaces, admin", ["admin"])).toEqual(["admin", "workspaces"]);
  for (const wrong of ["root", "admin,root", "", "admin,"]) {
    const { code, error } = await cli("login", "--allow=" + wrong, "--json");
    expect({ code, error }, wrong).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringMatching(/admin \(the server.*workspaces \(the workspaces.*sign-ins \(your own tokens/) } });
  }
  expect(opened).toEqual([]);
  expect((await done("login", "--allow", "sign-ins,workspaces", "--allow", "admin")).powers.scopes).toEqual(["admin", "workspaces", "sign-ins"]);
  expect((await cli("login", "--help")).out).toMatch(/A person has to\s+approve/);
});

it("names the program in a way the server accepts", () => {
  expect(programName("Ann\u202es\u0000 Mac\n")).toBe("reslope on Anns Mac");
  expect([...programName("😀".repeat(80))]).toHaveLength(60);
});

it("needs a sign-in and a server that knows powers, before anything opens", async ({ dir, server }) => {
  const { cli, opened } = terminal(server), next = "reslope login --base " + server.url;
  expect(await cli("--base", server.url, "login", "--allow", "admin", "--json")).toMatchObject({ code: 3, error: { code: "sign_in_required", next } });
  const { token } = await signIn(server);
  server.state.features = ["token-sign-out"];
  expect(await cli("login", "--allow", "admin", "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
  server.state.features = ["token-scopes", "token-sign-out"];
  server.state.tokens.get(token)!.ended = "token_revoked";
  expect(await cli("login", "--allow", "admin", "--json")).toMatchObject({ code: 3, error: { code: "sign_in_required", next } });
  expect(opened).toEqual([]);
  expect(server.state.grants.size).toBe(0);
});

it("ends the new token and keeps nothing when another account approved, or the powers are not those asked for", async ({ dir, server }) => {
  const { name } = await signIn(server), { cli, done } = terminal(server);
  server.state.loginEmail = BOB;
  const other = await cli("login", "--allow", "admin", "--json");
  expect(other).toMatchObject({ code: 1, out: "", error: { code: "other_account", message: expect.stringMatching(/bob@example\.com.*ann@example\.com[^]*new token was ended/) } });
  expect(other.error).not.toHaveProperty("next");
  server.state.loginEmail = ANN;
  for (const given of [[], ["admin"], ["admin", "workspaces", "sign-ins"]]) {
    server.state.givenScopes = given;
    expect(await cli("login", "--allow", "admin,workspaces", "--json"), given.join()).toMatchObject({ code: 1, error: { code: "other_powers" } });
  }
  expect([powerFiles(dir), alive(server)]).toEqual([[], []]);
  expect((await done("accounts")).accounts).toMatchObject([{ name, current: true, powers: null }]);

  // A token that cannot be ended is not passed over in silence.
  const offline = terminal(server, async (input, init) => { if (init.method === "DELETE") throw new TypeError("connection lost"); return fetch(input, init); });
  expect((await offline.cli("login", "--allow", "admin,workspaces", "--json")).error.message).toContain(`still works on the server. End it in the browser: ${server.url}/account?tab=tokens`);
});

it("asking again adds to the powers, says so before the browser opens, and ends the old token last", async ({ dir, server }) => {
  await signIn(server);
  const { done, opened, cli } = terminal(server);
  await done("login", "--allow", "admin");
  const [first] = alive(server);
  server.state.givenScopes = ["workspaces"];
  expect((await cli("login", "--allow", "workspaces")).code).toBe(1);
  expect([stored(dir).token, alive(server)]).toEqual([first, [first]]);
  server.state.givenScopes = undefined;
  expect((await done("login", "--allow", "workspaces")).powers.scopes).toEqual(["admin", "workspaces"]);
  expect(opened.at(-1)).toMatch(/has extra powers: admin, until .*You are asked for admin, workspaces now/);
  expect(alive(server)).toEqual([stored(dir).token]);
  expect(stored(dir).token).not.toBe(first);

  const offline = terminal(server, async (input, init) => { if (init.method === "DELETE") throw new TypeError("connection lost"); return fetch(input, init); });
  const renewed = await offline.cli("login", "--allow", "admin", "--json");
  expect(renewed).toMatchObject({ code: 0, err: expect.stringMatching(/did not end it. It still works there until \d{4}-/) });
});

it("workspaces opens the commands for one's own workspaces, and names the power that the others need", async ({ dir, server }) => {
  const { token, name } = await signIn(server), { cli, done } = terminal(server), bob = server.state.accounts[1];
  await done("login", "--allow", "workspaces");
  expect((await done("workspace", "list")).workspaces.map((row: { id: string }) => row.id)).toEqual(["init", "tenant_1"]);
  // The list does not need this power, so it goes with the everyday sign-in.
  expect(sentAs(server, "/api/v1/tenants")).toBe(token);
  expect((await done("workspace", "show", "design")).workspace).toMatchObject({ id: "tenant_1", role: "admin" });
  expect(await done("workspace", "rename", "design", "Brand")).toMatchObject({ changed: true });
  expect((await done("workspace", "members", "list", "design")).members).toHaveLength(2);
  expect(await done("workspace", "members", "set", "design", BOB, "--role", "admin")).toMatchObject({ changed: true });
  expect(await cli("workspace", "members", "set", "design", "nobody@example.com", "--role", "admin", "--json")).toMatchObject({ code: 1, error: { code: "not_a_member" } });
  expect(await done("workspace", "members", "remove", "design", bob.id, "--yes")).toMatchObject({ changed: true });
  expect(await done("workspace", "members", "add", "design", BOB)).toMatchObject({ changed: true, member: { userId: bob.id } });
  const before = server.state.requests.length;
  for (const args of [["create", "sales", "Sales", "--admin", ANN], ["disable", "design", "--yes"], ["enable", "design"]])
    expect(await cli("workspace", ...args, "--json"), args.join(" ")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${name} login --allow admin` } });
  expect(await cli("admin", "status", "--json")).toMatchObject({ code: 3, error: { next: `reslope --account=${name} login --allow admin` } });
  expect(server.state.requests.slice(before)).toEqual([]);
  // A member, but not an administrator.
  expect(await cli("workspace", "show", "init", "--json")).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringContaining("administrator of the workspace") } });
  expect(await cli("workspace", "show", "nowhere", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(sentAs(server, "/api/v1/admin/log")).toBeUndefined();
  server.state.tokens.get(stored(dir).token)!.ended = "token_revoked";
  expect((await done("workspace", "list")).workspaces).toHaveLength(2);
});

it("names the smaller power to somebody who administers only the workspace now", async ({ dir, server }) => {
  const { name } = await signIn(server), { cli, done } = terminal(server);
  await done("login", "--allow", "admin");
  server.state.administrators.clear();
  for (const args of [["show", "design"], ["rename", "design", "Brand"], ["members", "list", "design"], ["members", "add", "design", "new@example.com"], ["members", "remove", "design", BOB, "--yes"]])
    expect(await cli("workspace", ...args, "--json"), args.join(" ")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${name} login --allow workspaces` } });
  expect(await cli("workspace", "disable", "design", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "role_required" } });
  await done("login", "--allow", "workspaces");
  await done("workspace", "show", "design");
});

it("asks about the token when a refusal has no code, and forgets one that ended while the command ran", async ({ dir, server }) => {
  const { name } = await signIn(server), { done } = terminal(server), args = ["workspace", "show", "design", "--json"];
  await done("login", "--allow", "workspaces");
  const { cli } = terminal(server, async (input, init) => {
    const reply = await fetch(input, init);
    if (input.endsWith("/api/v1/tenants")) server.state.tokens.get(stored(dir).token)!.ended = "token_revoked";
    return reply;
  });
  expect(await cli(...args)).toMatchObject({ code: 3, error: { code: "token_revoked", message: expect.stringMatching(/^error 403/), next: `reslope --account=${name} login --allow workspaces` } });
  expect(powerFiles(dir)).toEqual([]);

  // The token is good, and the server refuses the change itself.
  await done("login", "--allow", "workspaces");
  const last = terminal(server, async (input, init) => init.method === "PUT" ? Response.json({ error: "Cannot remove the last active tenant administrator" }, { status: 403 }) : fetch(input, init));
  const refused = await last.cli("workspace", "members", "set", "design", BOB, "--role", "admin", "--json");
  expect(refused).toMatchObject({ code: 1, error: { code: "forbidden", message: "error 403: Cannot remove the last active tenant administrator" } });
  expect(powerFiles(dir)).toHaveLength(1);

  // A server from before the powers.
  server.state.features = [];
  vi.stubEnv("RESLOPE_TOKEN", server.token(ANN));
  expect(await terminal(server).cli(...args)).toMatchObject({ code: 1, error: { code: "administrator_required" } });
});

it("keeps the powers of an account that the server does not admit, and never says to sign in again", async ({ dir, server }) => {
  const { token } = await signIn(server), { cli, done } = terminal(server);
  await done("login", "--allow", "admin");
  const power = stored(dir).token, refused = { code: 3, error: { code: "token_not_admitted", message: expect.stringMatching(/does not admit the account[^]*ask an administrator of the server/) } };
  for (const key of [token, power]) server.state.tokens.get(key)!.ended = "token_not_admitted";
  for (const command of [["admin", "status"], ["workspace", "list"], ["whoami"], ["find"], ["info", "NotThereAtAl"], ["login", "--allow", "sign-ins"]]) {
    const result = await cli(...command, "--json");
    expect(result, command.join(" ")).toMatchObject(refused);
    expect(result.error, command.join(" ")).not.toHaveProperty("next");
    expect(result.error!.message.match(/does not admit/g), command.join(" ")).toHaveLength(1);
    expect(result.error!.message).not.toMatch(/reslope login|does not accept/);
  }
  for (const key of [token, power]) delete server.state.tokens.get(key)!.ended;
  await done("admin", "status");
  expect(stored(dir).token).toBe(power);
  // It would work again, so signing out does not call it ended.
  server.state.tokens.get(token)!.ended = "token_not_admitted";
  expect(await done("logout")).toMatchObject({ signedIn: false, endedOnServer: false });
});

it("says without a request which power is missing, and forgets one that the server ended", async ({ dir, server }) => {
  const { token, name } = await signIn(server), { cli, done } = terminal(server), next = (word: string) => `reslope --account=${name} login --allow ${word}`;
  for (const [word, ...args] of [["admin", "admin", "status"], ["workspaces", "workspace", "show", "design"], ["admin", "workspace", "disable", "design", "--yes"]])
    expect(await cli(...args, "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: next(word), message: expect.stringContaining("a person approves") } });
  expect(server.state.requests).toEqual([]);
  expect((await done("workspace", "list")).workspaces).toHaveLength(2);

  for (const ended of ["token_expired", "token_revoked"] as const) for (const command of [["admin", "status"], ["workspace", "list"]]) {
    await done("login", "--allow", "admin");
    server.state.tokens.get(stored(dir).token)!.ended = ended;
    expect(await cli(...command, "--json"), command.join(" ")).toMatchObject({ code: 3, error: { code: ended, next: next("admin") } });
    expect(powerFiles(dir)).toEqual([]);
  }
  await done("login", "--allow", "admin");
  server.state.tokens.get(stored(dir).token)!.ended = "token_expired";
  expect(await done("whoami")).toMatchObject({ tokenStatus: "ok", powers: null });
  expect(powerFiles(dir)).toEqual([]);
  expect(sentAs(server, "/api/v1/auth/me")).not.toBe(token);

  // By the clock of this machine they have ended: nothing is sent.
  await done("login", "--allow", "admin");
  writeFileSync(join(credentials(dir), powerFiles(dir)[0]), JSON.stringify({ ...stored(dir), expiresAt: Date.now() - 1 }));
  expect(await cli("admin", "status", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
  expect((await done("accounts")).accounts[0].powers).toBeNull();

  await done("login", "--allow", "admin");
  server.state.administrators.clear();
  const role = await cli("admin", "status", "--json");
  expect(role).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringContaining("RESLOPE_ADMIN_EMAILS") } });
  expect(role.error).not.toHaveProperty("next");
  expect(powerFiles(dir)).toHaveLength(1);
});

it("whoami and accounts show the powers and their end", async ({ dir, server }) => {
  await signIn(server);
  const { cli, done } = terminal(server);
  expect(await done("whoami")).toMatchObject({ powers: null });
  const { powers } = await done("login", "--allow", "admin");
  expect((await done("whoami")).powers).toEqual(powers);
  server.state.requests = [];
  expect((await done("accounts")).accounts).toMatchObject([{ signedIn: true, powers }]);
  expect(server.state.requests).toEqual([]);
  for (const command of ["whoami", "accounts"]) expect((await cli(command)).out).toContain("extra powers: admin, until " + new Date(powers.expiresAt).toISOString());
});

it("RESLOPE_TOKEN goes first, and logout leaves it alone", async ({ dir, server }) => {
  await signIn(server);
  const { cli, done } = terminal(server), mine = server.state.empowered(["workspaces"], ANN);
  vi.stubEnv("RESLOPE_TOKEN", mine);
  expect((await cli("login", "--allow", "admin", "--json")).err).toContain("RESLOPE_TOKEN is set and goes first");
  expect(await done("whoami")).toMatchObject({ powers: { scopes: ["workspaces"] } });
  await done("workspace", "show", "design");
  expect(sentAs(server, "/api/v1/tenants/tenant_1")).toBe(mine);
  const refused = await cli("admin", "status", "--json");
  expect(refused).toMatchObject({ code: 3, error: { code: "insufficient_scope", message: expect.stringContaining("unset it") } });
  expect(refused.error).not.toHaveProperty("next");
  expect(powerFiles(dir)).toHaveLength(1);
  expect(await done("logout")).toEqual({ signedIn: false, endedOnServer: true });
  expect(alive(server)).toEqual([mine]);
});

it("keeps the powers of two accounts on one server apart", async ({ dir, server }) => {
  const ann = await signIn(server), bob = await signIn(server, BOB), { cli, done } = terminal(server);
  expect((await done("--account", ann.name, "login", "--allow", "admin")).connection).toBe(ann.name);
  expect((await done("accounts")).accounts).toMatchObject([{ name: ann.name, current: false, powers: { scopes: ["admin"] } }, { name: bob.name, current: true, powers: null }]);
  expect(await cli("admin", "status", "--json")).toMatchObject({ code: 3, error: { next: `reslope --account=${bob.name} login --allow admin` } });
  await done("--account", ann.name, "admin", "status");
  expect(await done("logout")).toEqual({ signedIn: false, endedOnServer: true });
  expect(alive(server)).toHaveLength(1);
  expect(await done("accounts", "remove", ann.name)).toMatchObject({ removed: ann.name, endedOnServer: true });
  expect([alive(server), readdirSync(credentials(dir))]).toEqual([[], []]);
});

it("sends the powers only to the server that gave them, also with two on one host", async ({ dir, server }) => {
  const other = await another(), host = "https://shelf.example.test", sent: string[] = [];
  const { cli, done } = terminal(server, (input, init) => {
    const url = new URL(input), [, first, ...rest] = url.pathname.split("/"), auth = new Headers(init.headers).get("authorization");
    if (auth) sent.push(first + " " + auth.slice(7));
    return fetch((first === "a" ? server : other).url + "/" + rest.join("/") + url.search, init);
  });
  other.token("spare@example.com");
  const a = await signIn(server, ANN, host + "/a"), b = await signIn(other, ANN, host + "/b");
  await done("--account", a.name, "login", "--allow", "admin");
  const [power] = alive(server);
  await done("--base", host + "/a", "admin", "status");
  expect(sent).toContain("a " + power);
  expect(await cli("--base", host + "/b", "admin", "status", "--json")).toMatchObject({ code: 3, error: { next: `reslope --account=${b.name} login --allow admin` } });
  expect(await cli("--base", host + "/c", "admin", "status", "--json")).toMatchObject({ code: 3 });
  // A file that belongs to another address counts as none.
  writeFileSync(join(credentials(dir), powerFiles(dir)[0]), JSON.stringify({ ...stored(dir), baseUrl: host + "/b" }));
  expect(await cli("--base", host + "/a", "admin", "status", "--json")).toMatchObject({ code: 3 });
  expect(sent).not.toContain("b " + power);
});

it("logout --powers ends only the powers, and logout both", async ({ dir, server }) => {
  const { token } = await signIn(server), { cli, done } = terminal(server);
  expect(await done("logout", "--powers")).toEqual({ powers: null, removed: false });
  await done("login", "--allow", "admin");
  expect(await done("logout", "--powers")).toEqual({ powers: null, endedOnServer: true });
  expect([powerFiles(dir), alive(server), server.state.tokens.get(token)!.ended]).toEqual([[], [], undefined]);
  expect(await cli("admin", "status", "--json")).toMatchObject({ code: 3 });
  await done("publish", "-");
  await done("login", "--allow", "admin");
  expect(await done("logout")).toEqual({ signedIn: false, endedOnServer: true });
  expect([readdirSync(credentials(dir)), alive(server), server.state.tokens.get(token)!.ended]).toEqual([[], [], "token_revoked"]);
  // It had ended there already.
  const again = await signIn(server);
  server.state.tokens.get(again.token)!.ended = "token_revoked";
  expect(await done("logout")).toEqual({ signedIn: false, endedOnServer: true });
});

it("logout forgets the tokens here when the server cannot end them, and says until when they work", async ({ dir, server }) => {
  /** Something in front of the server answers, or nothing does. Neither ends a token. */
  const instead = (method: string, answer: () => Response): Send => async (input, init) => init.method === method ? answer() : fetch(input, init);
  const lost = () => { throw new TypeError("connection lost"); };
  const failures: [string, Send?][] = [["old"], ["words", instead("GET", () => Response.json({ features: "token-sign-out" }))]];
  for (const method of ["GET", "DELETE"]) failures.push([method + " lost", instead(method, lost)], [method + " empty", instead(method, () => new Response(null, { status: 204 }))], [method + " {}", instead(method, () => Response.json({}))],
    ...[401, 404, 503].map((status): [string, Send] => [`${method} ${status}`, instead(method, () => new Response("<h1>No</h1>", { status }))]));
  for (const [name, send] of failures) {
    server.state.features = ["token-scopes", "token-sign-out"];
    await signIn(server);
    await terminal(server).done("login", "--allow", "admin");
    if (!send) server.state.features = ["token-scopes"];
    const result = await terminal(server, send).cli("logout", "--json");
    expect(result, name).toMatchObject({ code: 0, value: { signedIn: false, endedOnServer: false } });
    expect(result.err, name).toMatch(/extra powers is forgotten here.*still works there until \d{4}-.*\nThe token is forgotten here.*\/account\?tab=tokens/);
    expect(readdirSync(credentials(dir)), name).toEqual([]);
    expect(server.state.requests.filter(row => row.method === "DELETE")).toEqual([]);
  }
});

it("goes on after a lost answer, and says so when that one held the token", async ({ dir, server }) => {
  await signIn(server);
  /** Loses the answers with these numbers, after the server has worked on them. */
  const losing = (...lost: number[]) => {
    let polls = 0;
    return terminal(server, async (input, init) => {
      const reply = await fetch(input, init);
      if (input.endsWith("/device/poll") && lost.includes(++polls)) throw new TypeError("connection lost");
      return reply;
    });
  };
  server.state.approveAfterPolls = 4;
  expect((await losing(1, 3).done("login", "--allow", "admin")).powers.scopes).toEqual(["admin"]);
  await terminal(server).done("logout", "--powers");
  server.state.approveAfterPolls = 2;
  const { code, error } = await losing(2).cli("login", "--allow", "admin", "--json");
  expect({ code, error }).toMatchObject({ code: 1, error: { message: expect.stringMatching(/got lost.*a token may exist.*account\?tab=tokens/) } });
  expect(powerFiles(dir)).toEqual([]);
  server.state.approveAfterPolls = 100;
  expect((await losing(...Array(50).keys()).cli("login", "--allow", "admin")).code).toBe(1);
});

it("does not call it a timeout when the last answer before the end got lost, and waits 30 seconds for one", async ({ server }) => {
  const limits = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
  onTestFinished(() => limits.mockRestore());
  const wait = async (late: boolean) => {
    const c = new ReslopeClient({ baseUrl: server.url, fetch: (async (input: string, init: RequestInit) => {
      const reply = await fetch(input, { ...init, signal: undefined });
      if (late && input.endsWith("/device/poll")) init.signal!.throwIfAborted();
      return reply;
    }) as typeof fetch });
    return approval(c, await c.deviceStart(), { timeoutSeconds: 0 });
  };
  await expect(wait(true)).rejects.toThrow(/got lost.*a token may exist.*account\?tab=tokens/);
  expect(limits).toHaveBeenCalledWith(30_000);
  server.state.approveAfterPolls = 9;
  await expect(wait(false)).rejects.toThrow(/^Timed out/);
});

it("plain login keeps the powers of the same person, and ends those of anybody else", async ({ dir, server }) => {
  const { name } = await signIn(server), { cli, done } = terminal(server), list = () => JSON.parse(readFileSync(join(dir, "profile/connections.json"), "utf8")).connections;
  const { powers } = await done("login", "--allow", "admin"), [power] = alive(server);
  expect(await done("login")).toMatchObject({ connection: name });
  expect((await done("accounts")).accounts).toMatchObject([{ name, powers }]);

  // The server does not say who signed in, only the same address.
  const unsure = terminal(server, async (input, init) => input.endsWith("/auth/me") ? new Response("busy", { status: 503 }) : fetch(input, init));
  expect(await unsure.cli("login", "--json")).toMatchObject({ code: 0, value: { connection: name }, err: expect.stringContaining("extra powers of this connection are removed") });
  expect([alive(server), powerFiles(dir), list()[0].account]).toEqual([[], [], { email: ANN }]);
  expect(server.state.tokens.get(power)!.ended).toBe("token_revoked");
  // The next one brings the ID.
  await done("login");
  expect(list().map((row: { account: object }) => row.account)).toEqual([{ subject: "account_" + ANN, email: ANN }]);

  // Powers of somebody else beside this sign-in are not used, but logout ends them.
  await done("login", "--allow", "admin");
  writeFileSync(join(credentials(dir), powerFiles(dir)[0]), JSON.stringify({ ...stored(dir), userId: "account_" + BOB }));
  expect(await cli("admin", "status", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
  expect(await done("logout")).toEqual({ signedIn: false, endedOnServer: true });
  expect(alive(server)).toEqual([]);
});

it("login --read-only keeps a token that can only read, without the extra powers there were", async ({ dir, server }) => {
  const { name } = await signIn(server), { cli, done, opened } = terminal(server), last = () => server.state.tokens.get([...server.state.tokens.keys()].at(-1)!)!, before = opened.length;
  await done("login", "--allow", "admin");
  const grants = server.state.grants.size;
  expect(await cli("login", "--read-only", "--json")).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("version is too old") } });
  expect(await cli("login", "--read-only", "--allow", "admin", "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect([server.state.grants.size, opened.length, powerFiles(dir).length]).toEqual([grants, before + 1, 1]);
  server.state.features.push("token-read");
  // A server that gives more than was asked for, also one that denies it at first: nothing changes here.
  server.state.givenScopes = [];
  for (const said of [undefined, "read"]) {
    server.state.saidAccess = said;
    expect(await cli("login", "--read-only", "--json")).toMatchObject({ code: 1, error: { code: "other_access", message: expect.stringMatching(/did not give a token that can only read[^]*new token was ended/) } });
    expect([last().ended, powerFiles(dir).length, (await done("whoami")).access]).toEqual(["token_revoked", 1, "full"]);
  }
  server.state.givenScopes = server.state.saidAccess = undefined;

  const reads = await cli("login", "--read-only", "--json");
  expect(reads).toMatchObject({ code: 0, value: { signedIn: true, connection: name, access: "read" }, err: expect.stringContaining("extra powers of this connection are removed: this sign-in can only read") });
  expect([...server.state.grants.values()].at(-1)).toMatchObject({ name: expect.stringMatching(/^reslope on /), scopes: ["read"] });
  expect([powerFiles(dir), alive(server)]).toEqual([[], []]);
  expect(await done("whoami")).toMatchObject({ connection: name, access: "read", powers: null });
  expect((await cli("login", "--read-only")).out).toContain("can only read. For full access again: reslope login --base " + server.url);
  expect(await done("login")).toMatchObject({ connection: name, access: "full" });
  expect(await done("whoami")).toMatchObject({ access: "full" });
});

it("ends powers that are over only by the clock of this machine", async ({ dir, server }) => {
  await signIn(server);
  const { done } = terminal(server), late = async () => {
    await done("login", "--allow", "admin");
    writeFileSync(join(credentials(dir), powerFiles(dir)[0]), JSON.stringify({ ...stored(dir), expiresAt: Date.now() - 1 }));
  };
  await late();
  expect(await done("logout", "--powers")).toEqual({ powers: null, endedOnServer: true });
  expect(alive(server)).toEqual([]);
  await late();
  await done("login", "--allow", "admin");
  expect(alive(server)).toEqual([stored(dir).token]);
  await late();
  await done("logout");
  expect(alive(server)).toEqual([]);
});

it("ends what is forgotten here also when another file cannot be written", async ({ dir, server }) => {
  const folder = join(dir, "profile/tokens"), offline: Send = async () => { throw new TypeError("connection lost"); };
  for (const command of [["logout"], ["accounts", "remove", ANN]]) for (const send of [undefined, offline]) {
    const { token } = await signIn(server), { cli, done } = terminal(server, send);
    await terminal(server).done("login", "--allow", "admin");
    const [power] = alive(server).slice(-1);
    chmodSync(folder, 0o500);
    if (!send && command[0] === "logout") {
      // The powers are in none of the other files.
      expect(await done("logout", "--powers")).toEqual({ powers: null, endedOnServer: true });
      await done("login", "--allow", "admin");
    }
    const result = await cli(...command).finally(() => chmodSync(folder, 0o700));
    expect(result.code, result.err).toBe(1);
    expect(powerFiles(dir)).toEqual([]);
    if (send) expect(result.err).toMatch(/still works there until \d{4}-[^]*still works there until you end it/);
    else expect([token, power].map(key => server.state.tokens.get(key)!.ended)).toEqual(["token_revoked", "token_revoked"]);
  }
});

it("finds the connection however the address is written", async ({ server }) => {
  await signIn(server);
  expect(await terminal(server).done("--base", server.url.replace("http:", "HTTP:") + "/", "login", "--allow", "admin")).toMatchObject({ baseUrl: server.url, powers: { scopes: ["admin"] } });
});

it("two processes at once leave one working token, and one that is refused does not remove a newer one", async ({ dir, server }) => {
  const { token, name } = await signIn(server), { cli, done } = terminal(server);
  await Promise.all([done("login", "--allow", "admin"), done("login", "--allow", "admin"), done("login", "--allow", "admin")]);
  expect(alive(server)).toEqual([stored(dir).token]);

  const id = powerFiles(dir)[0].replace(".powers", ""), old = stored(dir).token, fresh = server.state.empowered(["admin"], ANN);
  server.state.tokens.get(old)!.ended = "token_revoked";
  const late = terminal(server, async (input, init) => {
    if (input.endsWith("/admin/overview")) await keepPowers(id, { baseUrl: server.url, token, userId: "account_" + ANN }, { token: fresh, scopes: ["admin"], expiresAt: Date.now() + 1000_000 });
    return fetch(input, init);
  });
  expect(await late.cli("admin", "status", "--json")).toMatchObject({ code: 3 });
  expect(stored(dir).token).toBe(fresh);

  // The connection goes while the browser is open.
  const removed = terminal(server, async (input, init) => { if (input.endsWith("/device/poll")) await cli("accounts", "remove", name); return fetch(input, init); });
  expect(await removed.cli("login", "--allow", "admin", "--json")).toMatchObject({ code: 1, error: { message: expect.stringMatching(/removed meanwhile[^]*new token was ended/) } });
  expect([alive(server), powerFiles(dir)]).toEqual([[], []]);
});

it("ends the new token when it cannot be stored", async ({ dir, server }) => {
  await signIn(server);
  const { cli, done } = terminal(server);
  chmodSync(credentials(dir), 0o500);
  try {
    expect(await cli("login", "--allow", "admin", "--json")).toMatchObject({ code: 1, out: "", error: { message: expect.stringContaining("the new token was ended") } });
    expect([alive(server), powerFiles(dir)]).toEqual([[], []]);
    // Nothing is ended if it cannot be forgotten: it would stay here as a token that does not work.
    expect((await cli("logout")).code).toBe(1);
    expect(tokens(server).filter(([, row]) => !row.ended)).toHaveLength(1);
  } finally { chmodSync(credentials(dir), 0o700); }
  await done("find");
});

it("reads a list from before the powers, and a damaged file counts as none", async ({ dir, server }) => {
  const row = { id: "conn_1", baseUrl: server.url, allowInsecureHttp: true, account: { email: ANN }, label: "ann@work", createdAt: 1, updatedAt: 1 };
  put(dir, "profile/connections.json", JSON.stringify({ connections: [row] }));
  put(dir, "profile/credentials/conn_1", JSON.stringify({ baseUrl: server.url, tokens: { accessToken: server.token(ANN) } }));
  const { cli, done } = terminal(server);
  expect((await done("accounts")).accounts).toMatchObject([{ name: "ann@work", signedIn: true, powers: null }]);
  await done("login", "--allow", "admin");
  await done("admin", "status");
  for (const text of ["", "{", "null", "[]", JSON.stringify({ ...stored(dir), scopes: "admin" })]) {
    put(dir, "profile/credentials/conn_1.powers", text);
    expect(await cli("admin", "status", "--json"), text).toMatchObject({ code: 3 });
    await done("find");
  }
});
