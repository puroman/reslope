import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { controls, nasty } from "./administrator.js";
import { tokenId, type FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const ANN = "ann@example.com", BOB = "bob@example.com";
type Send = (input: string, init: RequestInit) => Promise<Response>;
/** Runs commands as Ann. Whatever they print or put into an address must not contain a token. */
async function ann(server: FakeServer, powers?: string[]) {
  const { state } = server, everyday = state.token(ANN);
  state.loginEmail = ANN;
  state.tokens.get(everyday)!.name = "Laptop";
  const name = await signedIn(server.url, everyday, { id: "account_" + ANN, email: ANN });
  const terminal = (send: Send = fetch as Send, ask?: (question: string) => Promise<string>) => async (...args: string[]) => {
    const out: string[] = [], err: string[] = [], opened: string[] = [], addresses: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", ask, openUrl: async url => { opened.push([url, ...err].join("\n")); } },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: ((input: string, init: RequestInit) => { addresses.push(input); return send(input, init); }) as typeof fetch }));
    const text = out.join("\n"), errors = err.join("\n"), json = args.includes("--json");
    for (const [token] of state.tokens) expect([text, errors, ...addresses].join("\n"), args.join(" ")).not.toContain(token);
    expect(text + errors).not.toMatch(controls);
    return { code, out: text, err: errors, opened, value: json && text ? JSON.parse(text) : undefined, error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
  };
  const cli = terminal();
  if (powers) expect((await cli("login", "--allow", powers.join())).code).toBe(0);
  const power = powers && [...state.tokens.keys()].at(-1)!;
  state.requests = [];
  return { everyday, power: power!, name, terminal, cli };
}
/** A token for another program. */
function other(server: FakeServer, name: string, lastUsedAt: number | null = null, email = ANN) {
  const key = server.state.token(email);
  Object.assign(server.state.tokens.get(key)!, { name, lastUsedAt });
  return { key, id: tokenId(key) };
}
const works = ({ state }: FakeServer, key: string) => !state.tokens.get(key)!.ended;
const sent = ({ state }: FakeServer, method = "DELETE") => state.requests.filter(row => row.method === method).map(row => row.path.split("/").at(-1));
const powerFile = (dir: string) => readdirSync(join(dir, "profile/credentials")).filter(name => name.endsWith(".powers"));
/** The server does it, and the answer gets lost. */
const losing = (part: string, method = "DELETE"): Send => async (input, init) => {
  const reply = await fetch(input, init);
  if (init.method === method && input.includes(part)) throw new TypeError("connection lost");
  return reply;
};

it("tokens list shows each token and marks the two that this connection uses", async ({ dir, server }) => {
  const { everyday, power, cli, terminal } = await ann(server, ["sign-ins"]), backup = other(server, nasty, 86_400_000);
  other(server, "Bob's", null, BOB);
  const { value } = await cli("tokens", "list", "--json");
  expect(value.tokens).toEqual([
    { id: tokenId(everyday), name: "Laptop", createdAt: 1000, lastUsedAt: null, access: "full", powers: [], expiresAt: null, usedHere: "sign-in" },
    { id: tokenId(power), name: expect.stringMatching(/^reslope on/), createdAt: 1000, lastUsedAt: null, access: "full", powers: ["sign-ins"], expiresAt: expect.any(Number), usedHere: "extra-powers" },
    { id: backup.id, name: nasty, createdAt: 1000, lastUsedAt: 86_400_000, access: "full", powers: [], expiresAt: null, usedHere: null }]);
  const { out } = await cli("tokens", "list");
  expect(out.split("\n")).toEqual(["3 tokens", expect.stringMatching(/Laptop\tcreated 1970.*\tnever used\tno extra powers\tno end\tthis connection: everyday sign-in$/),
    expect.stringMatching(/extra powers: sign-ins\tuntil \d{4}-.*this connection: extra powers$/), expect.stringMatching(/last used 1970-01-02T.*no end$/)]);
  // The server does not say which ones they are, so the list does not either.
  const silent = await terminal(async (input, init) => input.endsWith("/auth/me") ? Response.json({ user: { id: "account_" + ANN } }) : fetch(input, init))("tokens", "list", "--json");
  expect(silent.value.tokens.map((row: object) => "usedHere" in row)).toEqual([false, false, false]);
});

it("needs the power sign-ins, which admin does not include, and asking for it keeps admin", async ({ dir, server }) => {
  const { name, cli } = await ann(server, ["admin", "workspaces"]), next = `reslope --account=${name} login --allow sign-ins`;
  for (const args of [["tokens", "list"], ["tokens", "revoke", "x", "--yes"], ["apps", "list"], ["apps", "disconnect", "x", "--yes"], ["connectors", "disconnect", "bay", "metrics", "--yes"]])
    expect(await cli(...args, "--json"), args.join(" ")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next } });
  expect(server.state.requests).toEqual([]);
  const { opened, code } = await cli("login", "--allow", "sign-ins");
  expect({ code, opened }).toEqual({ code: 0, opened: [expect.stringMatching(/has extra powers: admin, workspaces, artifacts, until .*asked for admin, workspaces, sign-ins, artifacts now.*logout --powers/)] });
  expect((await cli("whoami", "--json")).value.powers.scopes).toEqual(["admin", "workspaces", "sign-ins", "artifacts"]);
  expect((await cli("tokens", "list")).code).toBe(0);
  const help = (await cli("login", "--help")).out;
  expect(help).toContain("you are asked for them and the new ones together");
  expect(help).not.toContain("no command");
});

it("says which token can only read, and ends with 3 when it should change something", async ({ server }) => {
  const { state } = server, { cli, terminal } = await ann(server, ["sign-ins"]), reader = other(server, "Reader");
  state.tokens.get(reader.key)!.access = "read";
  // An older server has only tokens with full access, and says nothing.
  expect((await cli("whoami", "--json")).value).toMatchObject({ access: "full" });
  state.features.push("token-read");
  expect((await cli("tokens", "list", "--json")).value.tokens).toContainEqual(expect.objectContaining({ id: reader.id, access: "read", powers: [] }));
  expect((await cli("tokens", "list")).out).toMatch(/\tReader\t.*\tonly reads\tno end$/m);
  expect((await cli("whoami")).out).not.toContain("only read");

  const refuse: Send = async (input, init) => init.method === "GET" || !new Headers(init.headers).get("authorization")?.endsWith(reader.key) ? fetch(input, init)
    : Response.json({ error: "This personal token can only read. Use one with full access for this.", code: "insufficient_scope", scope: "artifacts:write" }, { status: 403 });
  const program = terminal(refuse);
  vi.stubEnv("RESLOPE_TOKEN", reader.key);
  expect((await program("whoami", "--json")).value).toMatchObject({ email: ANN, tokenStatus: "ok", access: "read", powers: null });
  expect((await program("whoami")).out).toContain("This token can only read.");
  state.requests = [];
  const refused = await program("folders", "create", "New", "--json");
  expect(refused).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringMatching(/can only read. Use one with full access for this.$/) } });
  // A new sign-in would not be used, and nothing else has to be asked.
  expect(refused.error).not.toHaveProperty("next");
  expect(state.requests.filter(row => row.path.endsWith("/auth/me"))).toEqual([]);

  // What is missing is missing for every token, and reading is allowed.
  expect(await program("pull", "nowhere", join(tmpdir(), "reslope-nowhere"), "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(await program("info", "nowhere", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("tokens revoke asks with name and last use, and ends only what was named", async ({ dir, server }) => {
  const { everyday, power, cli, terminal } = await ann(server, ["sign-ins"]), a = other(server, "Backup", 86_400_000), b = other(server, "Build"), foreign = other(server, "Bob's", null, BOB);
  for (const args of [[a.id], [a.id, "--json"], ["", "--yes"], [" ", "--yes"], ["..", "--yes"]]) expect((await cli("tokens", "revoke", ...args)).code, args.join()).toBe(2);
  expect(server.state.requests).toEqual([]);
  expect((await cli("tokens", "revoke", a.id, b.id, a.id, "--dry-run", "--json")).value).toMatchObject({ dryRun: true, ended: [], notEnded: [a.id, b.id], tokens: [{ name: "Backup" }, { name: "Build" }] });
  for (const wrong of ["current", foreign.id]) expect(await cli("tokens", "revoke", a.id, wrong, "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: `Nothing was ended. Not in your list: ${wrong}`, next: expect.stringMatching(/ tokens list$/) } });
  const asked: string[] = [], answer = (word: string) => terminal(undefined, async question => { asked.push(question); return word; });
  expect(await answer("no")("tokens", "revoke", a.id)).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/^End 1 token\?\n.*Backup.*last used 1970-01-02T.*\nEvery program that uses one of them is signed out at once/);
  expect(sent(server)).toEqual([]);
  expect(await answer("yes")("tokens", "revoke", a.id)).toMatchObject({ code: 0, out: "Ended: " + a.id });
  expect([a.key, b.key, foreign.key, everyday, power].map(key => works(server, key))).toEqual([false, true, true, true, true]);
});

it("tokens revoke refuses the everyday sign-in, and ends its own extra powers last and forgets them", async ({ dir, server }) => {
  const { everyday, power, cli, terminal } = await ann(server, ["sign-ins"]), a = other(server, "Backup");
  const refused = await cli("tokens", "revoke", a.id, tokenId(everyday), "--yes", "--json");
  expect(refused).toMatchObject({ code: 2, error: { code: "own_sign_in", message: expect.stringMatching(/Nothing was ended.*everyday sign-in.*reslope --account=\S+ logout$/) } });
  expect(refused.error).not.toHaveProperty("next");
  // Without knowing which one that is, nothing is ended.
  const unsure: [string, Send][] = [["silent", async (input, init) => input.endsWith("/auth/me") ? Response.json({ user: { id: "account_" + ANN } }) : fetch(input, init)],
    ["busy", async (input, init) => input.endsWith("/auth/me") && new Headers(init.headers).get("authorization")!.endsWith(everyday) ? new Response("busy", { status: 503 }) : fetch(input, init)]];
  for (const [name, send] of unsure) expect((await terminal(send)("tokens", "revoke", tokenId(everyday), "--yes")).code, name).toBe(1);
  expect(sent(server)).toEqual([]);

  const { value } = await cli("tokens", "revoke", tokenId(power), a.id, "--yes", "--json");
  expect(value).toMatchObject({ ended: [a.id, tokenId(power)], notEnded: [], changed: true, effects: [expect.any(String), expect.stringContaining("you stay signed in")] });
  expect(sent(server)).toEqual([a.id, tokenId(power)]);
  expect([powerFile(dir), works(server, power), works(server, everyday)]).toEqual([[], false, true]);
  expect(await cli("tokens", "list", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
});

it("tokens revoke does not call it done when an answer is lost, and says what is left", async ({ dir, server }) => {
  const { power, terminal } = await ann(server, ["sign-ins"]), a = other(server, "A"), b = other(server, "B"), c = other(server, "C");
  const lost = await terminal(losing(b.id))("tokens", "revoke", a.id, b.id, c.id, "--yes", "--json");
  expect(lost).toMatchObject({ code: 5, value: { ended: [a.id], unclear: [b.id], notEnded: [c.id] }, error: { message: expect.stringContaining("Look before you repeat it"), next: expect.stringMatching(/ tokens list$/) } });
  // An answer that does not confirm it counts as lost.
  for (const reply of [{}, { ok: false }, { ok: "true" }]) expect(await terminal(async (input, init) => init.method === "DELETE" ? Response.json(reply) : fetch(input, init))("tokens", "revoke", c.id, "--yes", "--json"))
    .toMatchObject({ code: 5, value: { ended: [], unclear: [c.id], changed: null } });
  expect(await terminal(losing("tokens/"))("tokens", "revoke", tokenId(power), "--yes", "--json")).toMatchObject({ code: 5, value: { ended: [], unclear: [tokenId(power)] } });
  // The next command finds out.
  expect(await terminal()("tokens", "list", "--json")).toMatchObject({ code: 3, error: { code: "token_revoked", next: expect.stringMatching(/login --allow sign-ins$/) } });
  expect(powerFile(dir)).toEqual([]);
});

it("tokens revoke and apps disconnect never take a 404 for an end", async ({ dir, server }) => {
  const { terminal, power } = await ann(server, ["sign-ins"]), a = other(server, "A"), b = other(server, "B");
  server.state.apps = [{ id: "app_1", clientName: "Reader", clientHost: null, scope: "artifacts:read", connectedAt: 1000, lastUsedAt: null }];
  // Something in front of the server answers, like the server or as a page, with its header or without.
  for (const reply of [() => Response.json({ error: "Not found" }, { status: 404 }), () => Response.json({ error: "No active token with this id" }, { status: 404, headers: { "reslope-api-version": "1" } }), () => new Response("<h1>No</h1>", { status: 404 })]) {
    const cli = terminal(async (input, init) => init.method === "DELETE" ? reply() : fetch(input, init));
    for (const [list, ...args] of [["tokens list", "tokens", "revoke", tokenId(power)], ["tokens list", "tokens", "revoke", a.id, tokenId(power)], ["apps list", "apps", "disconnect", "app_1"]])
      expect(await cli(...args, "--yes", "--json"), args.join(" ")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: expect.stringMatching(new RegExp(` ${list}$`)) } });
  }
  expect([powerFile(dir).length, works(server, power), works(server, a.key)]).toEqual([1, true, true]);
  const second = terminal(async (input, init) => init.method === "DELETE" && input.includes(b.id) ? Response.json({ error: "Not found" }, { status: 404 }) : fetch(input, init));
  expect(await second("tokens", "revoke", a.id, b.id, tokenId(power), "--yes", "--json")).toMatchObject({ code: 5, value: { ended: [a.id], unclear: [], notEnded: [b.id, tokenId(power)] }, error: { next: expect.stringMatching(/ tokens list$/) } });
  expect(powerFile(dir)).toHaveLength(1);
});

it("RESLOPE_TOKEN goes first: its own token is named so, and the operator token is refused", async ({ dir, server }) => {
  const { cli } = await ann(server, ["sign-ins"]), mine = server.state.empowered(["sign-ins"], ANN);
  vi.stubEnv("RESLOPE_TOKEN", mine);
  expect((await cli("tokens", "list", "--json")).value.tokens.filter((row: { usedHere: string | null }) => row.usedHere)).toMatchObject([{ id: tokenId(mine), usedHere: "RESLOPE_TOKEN" }]);
  expect((await cli("tokens", "revoke", tokenId(mine), "--yes", "--json")).value).toMatchObject({ ended: [tokenId(mine)], effects: [expect.any(String), expect.stringContaining("unset it")] });
  expect(powerFile(dir)).toHaveLength(1);
  vi.stubEnv("RESLOPE_TOKEN", server.state.operatorToken);
  const operator = await cli("tokens", "list", "--json");
  expect(operator).toMatchObject({ code: 1, error: { code: "personal_sign_in_required" } });
  vi.stubEnv("RESLOPE_TOKEN", server.state.token(ANN));
  expect(await cli("apps", "list", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope", message: expect.stringContaining("unset it") } });
});

it("tokens create writes an ordinary token to a private file and shows it nowhere", async ({ dir, server }) => {
  const { everyday, cli } = await ann(server, ["admin"]), file = join(dir, "backup.token"), before = readFileSync(join(dir, "profile/connections.json"), "utf8");
  const { code, value, opened, err } = await cli("tokens", "create", " Nightly backup ", "--out", file, "--json");
  const key = [...server.state.tokens.keys()].at(-1)!;
  expect({ code, value }).toEqual({ code: 0, value: { created: true, id: tokenId(key), name: "Nightly backup", access: "full", file, email: ANN, baseUrl: server.url } });
  expect([readFileSync(file, "utf8"), statSync(file).mode & 0o777, opened.length]).toEqual([key + "\n", 0o600, 1]);
  expect(err).toContain("approve, as " + ANN);
  expect([...server.state.grants.values()].at(-1)).toMatchObject({ name: "Nightly backup", scopes: undefined });
  expect(server.state.tokens.get(key)).toMatchObject({ name: "Nightly backup", id: "account_" + ANN });
  expect(server.state.tokens.get(key)).not.toHaveProperty("scopes");
  expect([readFileSync(join(dir, "profile/connections.json"), "utf8"), works(server, everyday), powerFile(dir).length]).toEqual([before, true, 1]);
  const shown = await cli("tokens", "create", "Two", "--no-open", "--out", join(dir, "two"));
  expect(shown).toMatchObject({ code: 0, opened: [], out: expect.stringMatching(/Token "Two" written to [^\n]*two\. Only you can read the file\.\nEnd it with: reslope --account=\S+ tokens revoke [0-9a-f]{64}$/) });
});

it("tokens create refuses a bad name or place before the browser opens", async ({ dir, server }) => {
  const { cli } = await ann(server), taken = put(dir, "taken", "mine"), folder = join(dir, "closed");
  mkdirSync(folder, { mode: 0o500 });
  for (const [name, ...rest] of [["Backup"], ["Backup", "--out", taken], ["Backup", "--out", dir], ["Backup", "--out", "-"], ["Backup", "--out="], ["Backup", "--out", join(dir, "none/x")], ["Backup", "--out", join(folder, "x")], ["Backup", "--out", join(taken, "x")],
    ["", "--out", join(dir, "x")], ["a\nb", "--out", join(dir, "x")], ["a".repeat(61), "--out", join(dir, "x")]])
    expect(await cli("tokens", "create", name, ...rest, "--json"), [name, ...rest].join(" ")).toMatchObject({ code: 2, opened: [], error: { code: "usage" } });
  expect((await cli("tokens", "create", "Backup", "--out", taken)).err).toMatch(/exists already\. Name a new file\.$/);
  expect([server.state.requests, readFileSync(taken, "utf8")]).toEqual([[], "mine"]);
  server.state.features = ["token-sign-out"];
  expect(await cli("tokens", "create", "Backup", "--out", join(dir, "x"), "--json")).toMatchObject({ code: 1, opened: [], error: { code: "not_supported" } });
  chmodSync(folder, 0o700);
});

it("tokens create --read-only makes a token that can only read, or none", async ({ dir, server }) => {
  const { cli } = await ann(server), { state } = server, make = (name: string, ...more: string[]) => cli("tokens", "create", name, "--read-only", "--out", join(dir, name), ...more), last = () => [...state.tokens.keys()].at(-1)!;
  // An older server would give full access.
  expect(await make("Old", "--json")).toMatchObject({ code: 1, opened: [], error: { code: "not_supported" } });
  expect(state.grants.size).toBe(0);
  state.features.push("token-read");
  const { code, value } = await make("Reader", "--json"), key = last();
  expect({ code, value }).toMatchObject({ code: 0, value: { created: true, id: tokenId(key), name: "Reader", access: "read" } });
  expect([readFileSync(join(dir, "Reader"), "utf8"), state.tokens.get(key)!.access]).toEqual([key + "\n", "read"]);
  expect([...state.grants.values()].at(-1)).toMatchObject({ name: "Reader", scopes: ["read"] });
  expect((await make("Two")).out).toMatch(/Only you can read the file\.\nIt can only read\.\nEnd it with: /);
  state.givenScopes = [];
  for (const said of [undefined, "read"]) {
    state.saidAccess = said;
    expect(await make("More", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "other_access", message: expect.stringContaining("new token was ended") } });
    expect([existsSync(join(dir, "More")), works(server, last())]).toEqual([false, false]);
  }
});

it("tokens create ends the new token when it cannot be kept", async ({ dir, server }) => {
  const { cli, terminal } = await ann(server), file = join(dir, "x"), last = () => [...server.state.tokens.keys()].at(-1)!, args = ["tokens", "create", "Backup", "--out", file, "--json"];
  server.state.loginEmail = BOB;
  expect(await cli(...args)).toMatchObject({ code: 1, value: undefined, error: { code: "other_account", message: expect.stringMatching(/bob@example\.com[^]*new token was ended/) } });
  expect([existsSync(file), works(server, last())]).toEqual([false, false]);
  server.state.loginEmail = ANN;
  const late: Send = async (input, init) => { if (input.endsWith("/device/poll")) writeFileSync(file, "theirs"); return fetch(input, init); };
  const appeared = await terminal(late)(...args);
  expect(appeared.error).not.toHaveProperty("next");
  expect(appeared).toMatchObject({ code: 1, error: { code: "failed", message: expect.stringMatching(/exists already[^]*new token was ended/) } });
  expect([readFileSync(file, "utf8"), works(server, last()), readdirSync(dir).filter(name => name.startsWith("x."))]).toEqual(["theirs", false, []]);
  const extra = args.with(4, join(dir, "y")), offline: Send = async (input, init) => { if (init.method === "DELETE") throw new TypeError("connection lost"); return input.endsWith("/device/poll") ? Response.json({ ...await (await fetch(input, init)).json(), scopes: ["admin"] }) : fetch(input, init); };
  expect(await terminal(offline)(...extra)).toMatchObject({ code: 1, error: { code: "other_powers", message: expect.stringMatching(/still works on the server\. End it in the browser: .*\/account\?tab=tokens/) } });
  expect(existsSync(join(dir, "y"))).toBe(false);
});

it("tokens create writes to the folder that it checked, and leaves no part of a file", async ({ dir, server }) => {
  const { terminal, cli } = await ann(server), [good, bad, link] = ["good", "bad", "link"].map(name => join(dir, name)), last = () => [...server.state.tokens.keys()].at(-1)!;
  mkdirSync(good);
  mkdirSync(bad);
  symlinkSync(good, link);
  const swap: Send = async (input, init) => { if (input.endsWith("/device/poll")) { rmSync(link); symlinkSync(bad, link); } return fetch(input, init); };
  expect((await terminal(swap)("tokens", "create", "Backup", "--out", join(link, "x"))).code).toBe(0);
  expect([readdirSync(bad), readdirSync(good), readFileSync(join(good, "x"), "utf8")]).toEqual([[], ["x"], last() + "\n"]);

  const probe = await open(join(dir, "probe"), "w"), full = vi.spyOn(Object.getPrototypeOf(probe), "writeFile").mockRejectedValueOnce(new Error("no space left"));
  await probe.close();
  expect(await cli("tokens", "create", "Backup", "--out", join(good, "y"), "--json")).toMatchObject({ code: 1, error: { message: expect.stringMatching(/no space left[^]*new token was ended/) } });
  expect([full.mock.calls.length, readdirSync(good), works(server, last())]).toEqual([1, ["x"], false]);
});

it("tokens create says when the server does not know the token in RESLOPE_TOKEN", async ({ dir, server }) => {
  const { cli } = await ann(server), args = ["tokens", "create", "Backup", "--out", join(dir, "x"), "--json"];
  vi.stubEnv("RESLOPE_TOKEN", "wrong-token");
  const unknown = await cli(...args);
  expect(unknown).toMatchObject({ code: 3, opened: [], error: { code: "token_unknown" } });
  expect(unknown.error).not.toHaveProperty("next");
  vi.stubEnv("RESLOPE_TOKEN", server.state.operatorToken);
  expect(await cli(...args)).toMatchObject({ code: 1, opened: [], error: { code: "personal_sign_in_required" } });
});

it("apps list says in plain words what each may do, and disconnect ends what was named", async ({ server }) => {
  const { cli, terminal } = await ann(server, ["sign-ins"]);
  const row = (id: string, clientName: string, scope: string, clientHost: string | null = null) => ({ id, clientName, clientHost, scope, connectedAt: 1000, lastUsedAt: null });
  server.state.apps = [row("app_1", nasty, "artifacts:read openid"), row("app_2", "ChatGPT", "artifacts:read artifacts:write", "chatgpt.example"), row("app_3", "ChatGPT (chatgpt.example)", "session")];
  const { value } = await cli("apps", "list", "--json");
  expect(value.apps.map((app: { access: string }) => app.access)).toEqual(["read", "change", "full"]);
  expect(value.apps[1]).toEqual({ id: "app_2", name: "ChatGPT", host: "chatgpt.example", access: "change", connectedAt: 1000, lastUsedAt: null });
  expect((await cli("apps", "list")).out).toMatch(/^3 connected apps\n[^\n]*only read your artifacts[^\n]*\napp_2\tchatgpt\.example\tChatGPT\tread and change your artifacts\tsince 1970[^\n]*\tnever used\napp_3\t\(no address: it chose its name itself\)\tChatGPT \(chatgpt\.example\)\teverything you can do in the browser/);
  expect((await cli("apps", "disconnect", "app_1", "--json")).code).toBe(2);
  expect(await cli("apps", "disconnect", "app_1", "nope", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect((await cli("apps", "disconnect", "app_1", "--dry-run")).out).toContain("Nothing was sent");
  expect(sent(server)).toEqual([]);
  const asked: string[] = [];
  expect(await terminal(undefined, async question => { asked.push(question); return "yes"; })("apps", "disconnect", "app_1")).toMatchObject({ code: 0, out: "Ended: app_1" });
  expect(asked[0]).toMatch(/^Disconnect 1 app\?\n[^\n]*chose its name itself[^]*What it published or changed stays/);
  expect(await terminal(losing("app_2"))("apps", "disconnect", "app_2", "app_3", "--yes", "--json")).toMatchObject({ code: 5, value: { ended: [], unclear: ["app_2"], notEnded: ["app_3"] }, error: { next: expect.stringMatching(/ apps list$/) } });
});

it("tokens approve shows what a program asks for, and approves exactly that once it is confirmed", async ({ server }) => {
  const { cli, terminal, name } = await ann(server, ["sign-ins"]), { state } = server, c = new ReslopeClient({ baseUrl: server.url, token: null });
  const waiting = () => [...state.grants.values()].at(-1)!.status;
  await c.deviceStart({ name: nasty });
  expect((await cli("tokens", "approve", "ABCD-EFGH", "--json")).code).toBe(2);
  expect((await cli("tokens", "approve", "ABCD-EFGH", "--dry-run", "--json")).value).toEqual({ name: nasty, powers: [], access: "full", expiresAt: expect.any(Number), approved: false, dryRun: true });
  const asked: string[] = [], answering = (word: string) => terminal(undefined, async question => { asked.push(question); return word; });
  expect((await answering("no")("tokens", "approve", "ABCD-EFGH")).code).toBe(1);
  expect(asked[0]).toMatch(/^Give [^\n]* a token for your account\?\nIt publishes and changes[^]*It ends on \d{4}-/);
  expect(waiting()).toBe("pending");
  expect((await answering("yes")("tokens", "approve", "ABCD-EFGH")).code).toBe(0);
  expect(waiting()).toBe("approved");
  expect(await cli("tokens", "approve", "ABCD-EFGH", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "code_invalid" } });
  await c.deviceStart({ name: "Root", scopes: ["admin"] });
  expect(await cli("tokens", "approve", "ABCD-EFGH", "--yes", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${name} login --allow admin` } });
  expect(waiting()).toBe("pending");
  state.features = state.features.filter(feature => feature !== "token-approvals");
  expect(await cli("tokens", "approve", "ABCD-EFGH", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
});

it("apps approve shows the app, and prints the address that finishes the answer", async ({ server }) => {
  const { cli } = await ann(server, ["sign-ins"]), { state } = server, url = server.url + "/oauth/authorize?client_id=notes&state=a%26b";
  expect(await cli("apps", "approve", url, "--yes", "--json")).toMatchObject({ code: 1, error: { code: "app_refused", message: expect.stringContaining("Unknown application") } });
  state.appRequest = { kind: "consent", requestId: "req_1", clientName: nasty, clientHost: null, returnHost: "127.0.0.1:4510", returnKind: "loopback", scopes: ["artifacts:read"] };
  expect((await cli("apps", "approve", "https://elsewhere.example/oauth/authorize?client_id=notes", "--yes")).code).toBe(2);
  expect((await cli("apps", "approve", url, "--json")).code).toBe(2);
  expect((await cli("apps", "approve", url, "--dry-run")).out).toMatch(/Nothing was sent[^]*It chose its name itself[^]*The answer goes to 127\.0\.0\.1:4510[^]*artifacts:read/);
  expect(state.decision).toBeUndefined();
  expect((await cli("apps", "approve", url, "--decline", "--json")).value).toMatchObject({ decision: "decline", location: expect.stringContaining("access_denied") });
  const { code, value } = await cli("apps", "approve", url, "--yes", "--json");
  expect({ code, value, decided: state.decision }).toEqual({ code: 0, decided: "allow", value: { app: { name: nasty, host: null, returnHost: "127.0.0.1:4510", scopes: ["artifacts:read"] }, decision: "allow", location: "http://127.0.0.1:4510/complete?code=once" } });
});

it("connectors disconnect removes a stored key once it is confirmed, and says what stops", async ({ dir, server }) => {
  const { cli, terminal, power } = await ann(server, ["sign-ins"]), { state } = server;
  const c = new ReslopeClient({ baseUrl: server.url, token: other(server, "Mine").key }), { slug } = await c.createPaste("<p>Tide</p>");
  const key = () => state.connectors.get(slug)![0], fill = () => state.connectors.set(slug, [{ name: "metrics", host: "api.example.com", state: "live", addedAt: 1000 }]);
  fill();
  state.requests = [];
  const args = ["connectors", "disconnect", slug, "metrics"];
  expect((await cli(...args, "--json")).code).toBe(2);
  for (const names of [["..", "metrics"], [slug, ".."], [slug, "."], [slug, ""]]) expect((await cli("connectors", "disconnect", ...names, "--yes")).code, names.join()).toBe(2);
  expect(state.requests).toEqual([]);
  expect((await cli(...args, "--dry-run", "--json")).value).toMatchObject({ slug, connector: { name: "metrics", host: "api.example.com" }, changed: true, dryRun: true });
  expect(await cli("connectors", "disconnect", slug, "other", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("It has: metrics") } });
  expect(key().addedAt).toBe(1000);
  const asked: string[] = [];
  expect((await terminal(undefined, async question => { asked.push(question); return "yes"; })(...args)).code).toBe(0);
  expect(asked[0]).toMatch(/^Remove the key or connection of metrics \(api\.example\.com\)[^]*The connector stops[^]*stays valid at api\.example\.com/);
  expect(key().addedAt).toBeNull();
  expect((await cli(...args, "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(sent(server)).toHaveLength(1);

  for (const send of [losing("/secret"), (async (input, init) => init.method === "DELETE" ? Response.json({}) : fetch(input, init)) as Send]) {
    fill();
    expect(await terminal(send)(...args, "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ connectors status /) } });
  }
  // The artifact went to somebody else after it was read.
  fill();
  const moved: Send = async (input, init) => { if (init.method === "DELETE") state.sites.get(slug)!.owner = "account_" + BOB; return fetch(input, init); };
  const refused = await terminal(moved)(...args, "--yes", "--json");
  expect(refused).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringContaining("Only the owner of the artifact") } });
  state.tokens.get(power)!.ended = "token_revoked";
  expect(await cli(...args, "--yes", "--json")).toMatchObject({ code: 3, error: { code: "token_revoked", next: expect.stringMatching(/login --allow sign-ins$/) } });
});

it("connectors disconnect stops before it shows or asks anything without the power sign-ins", async ({ server }) => {
  const { terminal } = await ann(server), mine = other(server, "Mine").key, asked: string[] = [], cli = terminal(undefined, async question => { asked.push(question); return "yes"; });
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: mine }).createPaste("<p>Tide</p>");
  for (const [token, code, word] of [[mine, 3, "insufficient_scope"], ["wrong-token", 3, "token_unknown"], [server.state.operatorToken, 1, "personal_sign_in_required"]] as const) for (const addedAt of [1000, null]) {
    vi.stubEnv("RESLOPE_TOKEN", token);
    server.state.connectors.set(slug, [{ name: "metrics", host: "api.example.com", state: "live", addedAt }]);
    server.state.requests = [];
    for (const flag of [["--dry-run"], ["--yes"]]) expect(await cli("connectors", "disconnect", slug, "metrics", ...flag, "--json"), word).toMatchObject({ code, value: undefined, error: { code: word } });
    expect((await cli("connectors", "disconnect", slug, "metrics")).code).toBe(code);
    expect(server.state.requests.filter(row => !row.path.endsWith("/auth/me"))).toEqual([]);
  }
  expect(asked).toEqual([]);
});

const message = (n: number, more: object = {}) => ({ id: "ntf_" + n, createdAt: n * 1000, readAt: null, available: true as const, threadId: "thr_1", messageId: "msg_" + n, author: "Bob", agent: false, mentioned: n % 2 === 0,
  excerpt: "Tide " + n, siteTitle: "Report", versionNumber: 2, shared: false, shareLabel: null, ...more });

it("notifications list goes through the pages with the everyday sign-in", async ({ server }) => {
  const { cli, everyday } = await ann(server, ["sign-ins"]), { state } = server;
  state.notifications = [message(8, { excerpt: nasty, siteTitle: nasty, author: null }), message(7, { agent: true, excerpt: "" }), message(6, { readAt: 9, artifact: { slug: "report", versionId: "ver_2", thumbnailVersion: "ver_3" } }), message(5), { id: "ntf_4", createdAt: 4000, readAt: null, available: false }, message(3), message(2), message(1)];
  const ids = ({ value }: { value: { notifications: { id: string }[] } }) => value.notifications.map(row => row.id.slice(4)).join("");
  const all = await cli("notifications", "list", "--json");
  expect([ids(all as never), all.value.nextCursor]).toEqual(["87654321", null]);
  expect(state.requests.filter(row => row.path.endsWith("/notifications")).every(row => row.auth === "Bearer " + everyday)).toBe(true);
  expect(all.value.notifications[3]).toEqual({ id: "ntf_5", createdAt: 5000, readAt: null, available: true, mentioned: false, author: "Bob", agent: false, excerpt: "Tide 5", title: "Report", version: 2, shared: false, link: null, threadId: "thr_1", messageId: "msg_5" });
  expect(all.value.notifications[2]).toMatchObject({ title: "Report", slug: "report", versionId: "ver_2" });
  const first = await cli("notifications", "list", "--limit", "4", "--json");
  expect([ids(first as never), first.value.nextCursor]).toEqual(["8765", "5000:ntf_5"]);
  expect(first.err).toMatch(/^Next page: reslope --account=\S+ notifications list --limit 4 --cursor 5000:ntf_5 --json$/);
  expect(ids(await cli("notifications", "list", "--limit", "4", "--cursor", "5000:ntf_5", "--json") as never)).toBe("4321");
  expect(ids(await cli("notifications", "list", "--unread", "--json") as never)).toBe("875321");
  expect((await cli("notifications", "list")).out).toMatch(/^ntf_8\t[^\n]*\tunread\tSomebody mentioned you in [^\n]*\n[^\n]*Bob \(through an agent\) replied in "Report", v2\t\(only an image\)\n[^\n]*\tread\t[^]*cannot be opened any more/);
  expect((await cli("notifications", "list", "--cursor", "soon")).code).toBe(2);
  expect(state.notifications.filter(row => row.readAt === null)).toHaveLength(7);
  state.notifications.unshift(message(9, { id: nasty }));
  expect((await cli("notifications", "list", "--limit", "1", "--json")).err).toMatch(/^Next page: .*--cursor '9000:Eve /);
  state.features = [];
  expect(await cli("notifications", "list", "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
});

it("notifications show says where one leads and leaves it unread", async ({ server }) => {
  const { cli, everyday } = await ann(server), { state } = server;
  state.notifications = [message(3, { artifact: { slug: "report", versionId: "ver_2" } }), message(2, { shared: true, siteTitle: nasty }), { id: "ntf_1", createdAt: 1000, readAt: null, available: false }];
  expect((await cli("notifications", "show", "ntf_3", "--json")).value).toEqual({ id: "ntf_3", slug: "report", title: "Report", versionId: "ver_2", shareId: null, filePath: "index.html", threadId: "thr_1", messageId: "msg_3" });
  expect(state.requests.at(-1)).toMatchObject({ path: expect.stringMatching(/\/notifications\/ntf_3$/), auth: "Bearer " + everyday });
  expect((await cli("notifications", "show", "ntf_2", "--json")).value).toMatchObject({ shareId: "shr_1" });
  const { out } = await cli("notifications", "show", "ntf_2");
  expect(out).toContain("Thread: thr_1");
  expect(out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  for (const id of ["ntf_1", "ntf_9"]) expect(await cli("notifications", "show", id, "--json")).toMatchObject({ value: undefined, error: { message: expect.stringContaining("Notification not available") } });
  expect(state.notifications.every(row => row.readAt === null)).toBe(true);
  state.features = ["token-notifications"];
  expect(await cli("notifications", "show", "ntf_3", "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
});

it("notifications mark-read marks what was named, or all that were there when it looked", async ({ server }) => {
  const { cli, terminal } = await ann(server), { state } = server, unread = () => state.notifications.filter(row => row.readAt === null).map(row => row.id);
  state.notifications = [message(5), message(4), message(3), message(2), message(1, { readAt: 9 })];
  for (const args of [[], ["ntf_1", "--all"], [""]]) expect((await cli("notifications", "mark-read", ...args)).code).toBe(2);
  expect(await cli("notifications", "mark-read", "ntf_5", "ntf_9", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: "Nothing was marked. Not among your notifications: ntf_9" } });
  expect(sent(server, "POST")).toEqual([]);
  expect((await cli("notifications", "mark-read", "ntf_2", "ntf_1", "--json")).value).toEqual({ marked: ["ntf_2"], alreadyRead: ["ntf_1"], unclear: [], notMarked: [], changed: true });
  expect(unread()).toEqual(["ntf_5", "ntf_4", "ntf_3"]);
  expect(await terminal(losing("/notifications", "POST"))("notifications", "mark-read", "ntf_3", "ntf_4", "--json")).toMatchObject({ code: 5, value: { marked: [], unclear: ["ntf_3"], notMarked: ["ntf_4"] } });
  // One arrives between the look and the change.
  const late: Send = async (input, init) => { if (init.method === "POST") state.notifications.unshift(message(6)); return fetch(input, init); };
  expect((await terminal(late)("notifications", "mark-read", "--all", "--json")).value).toEqual({ through: 5000, changed: true });
  expect(unread()).toEqual(["ntf_6"]);
  expect(await terminal(losing("/notifications", "POST"))("notifications", "mark-read", "--all", "--json")).toMatchObject({ code: 1, value: undefined, error: { next: expect.stringMatching(/notifications list --unread$/) } });
  state.notifications = [];
  expect((await cli("notifications", "mark-read", "--all", "--json")).value).toEqual({ through: null, changed: false });
});
