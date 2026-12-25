import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import { keepPowers, signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const ANN = "ann@example.com", BOB = "bob@example.com", CARA = "cara@example.com", CARA_ID = "usr_cara", REASON = "Prüfung für die Kundin";
type Options = Parameters<typeof administrator>[1];
const person = (email: string, fields: object = {}) => ({ id: "account_" + email, email, emailVerified: true, displayName: null, tenantId: "ws_design", memberships: [{ id: "ws_design", name: "Design" }], lastLoginAt: 1, disabledAt: null, disabledReason: null, ...fields });

/** The private artifact of Bob, in a workspace with Cara. */
async function bobs(server: FakeServer) {
  const { state } = server, { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(BOB) }).createPaste("<p>Tide</p>", "Tide"), page = state.sites.get(slug)!;
  page.admin = { tenantId: "ws_design" };
  state.accounts = [person(BOB), person(CARA, { id: CARA_ID, displayName: "Cara" })] as typeof state.accounts;
  state.people = [{ id: "account_" + BOB, email: BOB }, { id: CARA_ID, name: "Cara", email: CARA }] as typeof state.people;
  state.followed.set(slug, { audience: "private", comments: true, source: "manual" });
  state.requests = [];
  return { slug, page };
}
/** What was asked with a reason, below the artifact. Empties the list. */
function asked(server: FakeServer, slug: string) {
  const { state } = server, calls = state.reasons.map(([call, reason]) => { expect(reason).toBe(REASON); return call.replace(`/api/v1/admin/artifacts/${slug}/`, ""); });
  expect(state.adminLog.filter(row => row.action.startsWith("site.access_")).map(({ reason }) => reason)).toEqual(calls.map(() => REASON));
  state.reasons = [];
  state.adminLog = [];
  return calls;
}
/** Runs `reslope admin artifacts access` with the operator token. Whatever it tells to run next has to work for an administrator, and repeats no reason. */
function operator(server: FakeServer, options?: Options) {
  const admin = administrator(server, options);
  return async (words: string, slug: string, ...args: string[]) => {
    const result = await admin("artifacts", "access", ...words.split(" "), slug, "--reason", REASON, ...args), text = result.out + "\n" + result.err;
    for (const [command] of text.matchAll(/reslope --[^"\n]*/g)) expect(command).toMatch(/^reslope --(base|account)=\S+ admin (artifacts (access \S.* --reason=REASON|restore|set-owner|list)|users list)/);
    expect(text).not.toMatch(/reslope (access|transfer)\b|\byour own role\b/);
    expect(text).not.toContain(REASON);
    return result;
  };
}
/** A terminal of Ann, who administers the server and is signed in here with these extra powers. */
async function ann(server: FakeServer, scopes?: string[], baseUrl = server.url, send: typeof fetch = fetch) {
  server.state.administrators.add(ANN);
  return signedInAs(server, ANN, scopes, baseUrl, send);
}
async function signedInAs(server: FakeServer, email: string, scopes?: string[], baseUrl = server.url, send: typeof fetch = fetch) {
  const token = server.token(email), me = { id: "account_" + email, email }, name = await signedIn(baseUrl, token, me), power = scopes && server.state.empowered(scopes, email);
  if (power) {
    const { connections } = JSON.parse(readFileSync(join(process.env.RESLOPE_CONFIG_DIR!, "connections.json"), "utf8"));
    await keepPowers(connections.at(-1).id, { baseUrl, token, userId: me.id }, { token: power, scopes: scopes!, expiresAt: Date.now() + 86_400_000 });
  }
  const cli = async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: send }));
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, error: code ? JSON.parse(err.at(-1)!).error : undefined };
  };
  return { cli, power, name, access: (words: string, slug: string, ...args: string[]) => cli("admin", "artifacts", "access", ...words.split(" "), slug, "--reason", REASON, ...args) };
}

it("shows the main link, the people and the links with one request for each, and no secret", async ({ server }) => {
  const { slug, page } = await bobs(server), { state } = server, access = operator(server);
  await access("set", slug, "--audience", "passcode", "--show-passcode", "--yes");
  await access("links create", slug, "--policy", "passcode", "--label", "Board");
  const secrets = [state.mainLinks.get(slug)!.passcode!, state.shares[0].token, state.shares[0].passcode!];
  Object.assign(state.mainLinks.get(slug)!, { roles: [{ id: "b1", subject_type: "user", role: "editor", user: CARA_ID }, { id: "b2", subject_type: "tenant", role: "viewer" }, { id: "b3", subject_type: "everyone", role: "viewer" }] });
  asked(server, slug);
  const { value, err } = await access("show", slug, "--json");
  expect(value).toMatchObject({ slug, title: "Tide", owner: { kind: "person", email: BOB }, mainLink: { audience: "passcode", comments: true, source: "manual", hasPasscode: true, viewers: { choice: "inherit", effective: "edit" } },
    roles: [{ kind: "person", email: CARA, role: "editor" }, { kind: "workspace", role: "viewer" }], roleCount: 3, nextCursor: "2", links: [{ label: "Board", policy: "passcode", hasPasscode: true }] });
  expect(err).toMatch(/3 in all\): reslope --base=\S+ admin artifacts access show --cursor=2 --json --reason=REASON /);
  expect(asked(server, slug).sort()).toEqual(["GET main-sharing", "GET shares", "GET sharing"]);
  const rest = await access("show", slug, "--cursor", "2", "--json");
  expect(rest.value).toEqual({ slug, title: "Tide", owner: expect.anything(), roles: [expect.objectContaining({ kind: "everyone", role: "viewer" })], roleCount: 3, nextCursor: null });
  expect(asked(server, slug)).toEqual(["GET sharing"]);

  page.title = nasty;
  state.shares[0].label = nasty;
  const { out } = await access("show", slug);
  expect(out).toMatch(/It has a passcode\./);
  expect(out).not.toMatch(controls);
  for (const secret of secrets) expect(out + JSON.stringify(value)).not.toContain(secret);
  // Only the two lists and the tokenless question for the features go without a reason.
  expect([...new Set(state.requests.map(({ path }) => path))].filter(path => !path.startsWith(`/api/v1/admin/artifacts/${slug}/`)).sort()).toEqual(["/api/v1/admin/artifacts", "/api/v1/instance"]);
  expect(state.requests.filter(({ path }) => path === "/api/v1/instance").every(({ auth }) => auth === null)).toBe(true);
});

it("previews and changes who can open it, and says that also a preview is recorded", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server), now = () => server.state.followed.get(slug);
  const preview = await access("set", slug, "--audience", "login", "--comments", "off", "--dry-run");
  expect(preview).toMatchObject({ code: 0, err: expect.stringMatching(/has recorded this look with your reason.*can still refuse.*guest/) });
  expect(preview.out).toMatch(/Nothing was changed\. This would happen:[^]*private, comments on \(set by hand\) -> signed-in people, comments off \(set by hand\); open to more people[^]*This changes that: reslope \S+ admin artifacts access set --viewers=view --reason=REASON /);
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect(now()).toMatchObject({ audience: "private" });
  const saved = await access("set", slug, "--audience", "login", "--comments", "off", "--yes", "--json");
  expect(saved).toMatchObject({ code: 0, err: "", value: { changed: true, openToMore: true, before: { audience: "private" }, after: { audience: "login", comments: false } } });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "PUT main-sharing"]);
  expect(now()).toMatchObject({ audience: "login", comments: false, source: "manual" });
  expect((await access("set", slug, "--audience", "login", "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect((await access("set", slug, "--comments", "on", "--yes", "--json")).value).toMatchObject({ after: { audience: "login", comments: true } });
  expect((await access("set", slug, "--audience", "team", "--yes", "--json")).value).toMatchObject({ after: { audience: "team" } });
  expect((await access("set", slug, "--audience", "private", "--yes", "--json")).value).toMatchObject({ openToMore: false });
  server.state.home = { id: "init", name: "Shared", disabledAt: null };
  expect(await access("set", slug, "--audience", "team", "--yes", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("team is not possible") } });
  expect(now()).toMatchObject({ audience: "private" });
});

it("asks before a change, and sends nothing for a command that is not complete", async ({ server }) => {
  const { slug } = await bobs(server), questions: string[] = [], answers = ["no", "yes"];
  const access = operator(server, { ask: async question => { questions.push(question); return answers.shift()!; } });
  expect(await access("set", slug, "--audience", "public")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect(questions[0]).toContain('"Tide": private, comments on (set by hand) -> public');
  expect((await access("set", slug, "--audience", "public")).code).toBe(0);
  asked(server, slug);
  const admin = administrator(server);
  for (const args of [["--audience", "login"], ["--yes"], ["--viewers", "view", "--audience", "login", "--yes"], ["--audience", "login", "--show-passcode", "--yes"], ["--audience", "passcode", "--yes"], ["--audience", "nobody"]])
    expect((await access("set", slug, ...args, "--json")).code, args.join(" ")).toBe(2);
  for (const words of ["show", "set --audience login --yes", "grant --to workspace --role viewer --yes", "revoke --from everyone --yes", "links list", "links create --policy public", "links revoke", "links update --label x"])
    for (const reason of [[], ["--reason", " "], ["--reason", "x".repeat(501)]]) expect((await admin("artifacts", "access", ...words.split(" "), ...reason, slug, ...words.includes("revoke") || words.includes("update") ? ["share_1"] : [])).code, words).toBe(2);
  for (const name of [" ", ".", ".."]) expect((await access("links list", name)).code).toBe(2);
  expect(server.state.reasons).toEqual([]);
});

it("hands out a passcode only when asked, into a private file or to the output", async ({ dir, server }) => {
  const { slug } = await bobs(server), access = operator(server), file = join(dir, "code.txt"), old = put(dir, "old.txt", "before");
  expect((await access("set", slug, "--audience", "passcode", "--out", old, "--yes")).code).toBe(2);
  expect(server.state.reasons).toEqual([]);
  const made = await access("set", slug, "--audience", "passcode", "--out", file, "--yes", "--json"), code = server.state.mainLinks.get(slug)!.passcode!;
  expect(made).toMatchObject({ code: 0, value: { changed: true, passcodeFile: file } });
  expect(readFileSync(file, "utf8")).toBe(code + "\n");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(made.out).not.toContain(code);
  // It has one already, so this only reads it.
  asked(server, slug);
  expect((await access("set", slug, "--audience", "passcode", "--show-passcode", "--yes", "--json")).value).toMatchObject({ changed: false, passcode: code });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
});

it("replaces the passcode of somebody else's artifact, and reads it without a change", async ({ dir, server }) => {
  const { slug } = await bobs(server), access = operator(server), { state } = server, code = () => state.mainLinks.get(slug)!.passcode!;
  expect(await access("passcode", slug, "--show-passcode", "--json")).toMatchObject({ code: 1, error: { code: "no_passcode", message: expect.stringContaining("admin artifacts access set --audience passcode gives it one") } });
  await access("set", slug, "--audience", "passcode", "--show-passcode", "--yes");
  const old = code(), file = join(dir, "new.txt");
  asked(server, slug);
  expect(await access("passcode", slug, "--reset", "--yes")).toMatchObject({ code: 2 });
  expect(await access("passcode", slug, "--reset", "--show-passcode")).toMatchObject({ code: 2 });
  state.reasons = [];
  expect((await access("passcode", slug, "--show-passcode", "--json")).value).toEqual({ slug, passcode: old });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  const preview = await access("passcode", slug, "--reset", "--dry-run", "--show-passcode", "--json");
  expect(preview.value).toMatchObject({ changed: true, dryRun: true });
  expect(preview.out).not.toContain(old);
  expect(preview.err).toContain("has recorded this look");
  expect(code()).toBe(old);
  asked(server, slug);
  const made = await access("passcode", slug, "--reset", "--yes", "--out", file, "--json");
  expect(made).toMatchObject({ code: 0, value: { changed: true, passcodeFile: file } });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "PUT main-sharing"]);
  expect(code()).not.toBe(old);
  expect(readFileSync(file, "utf8")).toBe(code() + "\n");
  expect(made.out).not.toContain(code());
});

it("lets somebody else's artifact follow its folder again, and shows what that means first", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server), { state } = server;
  state.followable.set(slug, { audience: "login", comments: true, source: "Atlases" } as never);
  const preview = await access("follow", slug, "--dry-run");
  expect(preview.out).toMatch(/private.* -> .*follows the folder "Atlases".*open to more people/);
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect(state.followed.get(slug)).toMatchObject({ audience: "private" });
  expect(await access("follow", slug)).toMatchObject({ code: 2 });
  state.reasons = [];
  expect((await access("follow", slug, "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: true, after: { audience: "login", source: "folder" } });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "PUT main-sharing"]);
  expect((await access("follow", slug, "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
});

it("stops all sharing of somebody else's artifact with one change", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server), { state } = server;
  await access("set", slug, "--audience", "login", "--yes");
  await access("grant", slug, "--to", CARA, "--role", "viewer", "--yes");
  await access("links create", slug, "--policy", "public");
  asked(server, slug);
  const preview = await access("stop", slug, "--dry-run", "--json");
  expect(preview.value).toMatchObject({ dryRun: true, linksEnded: 1, rolesRemoved: 1, after: { audience: "private", comments: false } });
  expect(preview.out).toContain("admin artifacts access follow or admin artifacts access set later");
  expect(state.followed.get(slug)).toMatchObject({ audience: "login" });
  asked(server, slug);
  expect((await access("stop", slug, "--yes", "--json")).value).toMatchObject({ changed: true, linksEnded: 1, rolesRemoved: 1 });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "PUT main-sharing"]);
  expect(state.followed.get(slug)).toMatchObject({ audience: "private", comments: false });
  expect(state.shares.every(({ revoked }) => revoked)).toBe(true);
  expect(state.mainLinks.get(slug)!.roles).toEqual([]);
  expect((await access("stop", slug, "--yes", "--json")).value).toMatchObject({ changed: false });
});

it("changes whether viewers may edit, on its own", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server);
  const preview = await access("set", slug, "--viewers", "view", "--dry-run");
  expect(preview.out).toMatch(/edit -> view/);
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect((await access("set", slug, "--viewers", "view", "--yes", "--json")).value).toEqual({ slug, title: "Tide", changed: true, before: { choice: "inherit", effective: "edit" }, after: { choice: "view", effective: "view" }, effects: ["The main link is for: private."] });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "PUT sharing"]);
  expect((await access("set", slug, "--viewers", "view", "--yes", "--json")).value).toMatchObject({ changed: false });
  // The default is not known here, and it can be the wider one.
  expect((await access("set", slug, "--viewers", "inherit", "--dry-run")).out).toMatch(/The main link is for: private\.\nThat default can let them edit\./);
  expect((await access("set", slug, "--viewers", "inherit", "--yes", "--json")).value).toMatchObject({ after: { choice: "inherit", effective: "edit" } });
});

it("gives, changes and takes a role, and does not guess what a role allows", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server), roles = () => (server.state.mainLinks.get(slug)?.roles ?? []).map(({ subject_type, user, role }) => [subject_type, user, role]);
  const preview = await access("grant", slug, "--to", CARA, "--role", "editor", "--dry-run");
  expect(preview.out).toContain(`${CARA} "Cara" (${CARA_ID}): no role -> editor`);
  expect(asked(server, slug)).toEqual(["GET sharing", "GET main-sharing"]);
  const { value } = await access("grant", slug, "--to", CARA.toUpperCase(), "--role", "editor", "--yes", "--json");
  expect(value).toMatchObject({ changed: true, before: null, after: "editor", who: { id: CARA_ID, email: CARA } });
  expect(value).not.toHaveProperty("gained");
  expect(asked(server, slug)).toEqual(["GET sharing", "GET main-sharing", "POST bindings"]);
  expect((await access("grant", slug, "--to", CARA_ID, "--role", "admin", "--yes", "--json")).value).toMatchObject({ before: "editor", after: "admin" });
  expect(asked(server, slug)[2]).toMatch(/^PATCH bindings\/binding_/);
  for (const who of ["workspace", "everyone"]) expect((await access("grant", slug, "--to", who, "--role", "viewer", "--yes", "--json")).value).toMatchObject({ changed: true, who: { kind: who } });
  expect(roles()).toEqual([["user", CARA_ID, "admin"], ["tenant", undefined, "viewer"], ["everyone", undefined, "viewer"]]);
  asked(server, slug);
  // The fake server gives two on a page, and the role has to be found.
  expect((await access("revoke", slug, "--from", CARA, "--yes", "--json")).value).toMatchObject({ changed: true, before: "admin", after: null });
  expect(asked(server, slug)).toEqual(["GET sharing", "GET sharing", "GET main-sharing", expect.stringMatching(/^DELETE bindings\//)]);
  expect((await access("revoke", slug, "--from", CARA, "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(roles()).toHaveLength(2);
});

it("says who cannot have a role, and what to do instead", async ({ server }) => {
  const { slug, page } = await bobs(server), access = operator(server), grant = (to: string) => access("grant", slug, "--to", to, "--role", "viewer", "--yes", "--json");
  server.state.accounts.push(person("eve@example.com", { emailVerified: false }), person("dan@example.com", { memberships: [] }), person("gone@example.com", { disabledAt: 1 }));
  expect(await grant(BOB)).toMatchObject({ code: 1, error: { code: "is_owner" } });
  for (const who of ["dan@example.com", "gone@example.com"]) expect(await grant(who), who).toMatchObject({ code: 1, error: { code: "not_a_member", message: expect.stringMatching(/admin artifacts access links create --to=EMAIL --reason=REASON/) } });
  expect(await grant("eve@example.com")).toMatchObject({ code: 1, error: { code: "address_not_verified", message: expect.stringContaining("account_eve@example.com") } });
  expect(await grant("nobody@example.com")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(asked(server, slug).every(call => call === "GET sharing")).toBe(true);
  page.owner = null;
  expect(await grant(CARA)).toMatchObject({ code: 1, error: { code: "no_owner", next: `reslope --base=${server.url} admin artifacts set-owner ${slug} PERSON` } });
});

it("lists, makes, changes and ends links", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server), { state } = server;
  // The everyday command makes a public link then.
  expect(await access("links create", slug)).toMatchObject({ code: 2, err: expect.stringContaining("Say who can open the link") });
  expect(server.state.requests).toEqual([]);
  const made = await access("links create", slug, "--to", CARA, "--expires", "7", "--json"), { id } = made.value.share;
  expect(made.value).toMatchObject({ url: expect.stringContaining("/v/"), people: [{ email: CARA }] });
  expect(asked(server, slug)).toEqual(["POST shares", "PATCH shares/" + id]);
  const listed = await access("links list", slug, "--json");
  expect(listed.value).toMatchObject({ links: [{ id, policy: "people" }] });
  expect(listed.out).not.toContain(state.shares[0].token);
  expect(asked(server, slug)).toEqual(["GET shares"]);
  const preview = await access("links update", slug, id, "--version-id", "ver_other", "--dry-run");
  expect(preview).toMatchObject({ code: 0, out: expect.stringContaining("Not checked: whether the artifact has this version"), err: expect.stringContaining("recorded this look") });
  expect(asked(server, slug)).toEqual(["GET shares"]);
  expect((await access("links update", slug, id, "--mode", "comment", "--json")).value).toMatchObject({ changed: true, link: { mode: "comment" } });
  expect(asked(server, slug)).toEqual(["GET shares", "PATCH shares/" + id]);
  // A path that leaves the links would delete the artifact.
  for (const odd of ["..", "."]) expect(await access("links revoke", slug, odd)).toMatchObject({ code: 1, err: expect.stringContaining("nothing was sent") });
  expect(state.reasons).toEqual([]);
  expect(await access("links revoke", slug, "share_none", "--json")).toMatchObject({ code: 1, error: { code: "not_found", next: expect.stringContaining("admin artifacts access show --reason=REASON " + slug) } });
  expect((await access("links revoke", slug, id)).code).toBe(0);
  expect(state.shares).toEqual([]);
  expect((await access("links create", slug, "--policy", "people")).err).toMatch(/Invite people with: reslope \S+ admin artifacts access links update --add=EMAIL --reason=REASON/);
});

it("ends with 4 when something changed meanwhile, and shows where to look", async ({ server }) => {
  const { slug } = await bobs(server), { state } = server, look = { code: 4, error: { next: `reslope --base=${server.url} admin artifacts access show --reason=REASON ${slug}` } };
  await operator(server)("links create", slug, "--policy", "public");
  await operator(server)("grant", slug, "--to", CARA, "--role", "viewer", "--yes");
  const moved = operator(server, { intercept: method => { if (method === "GET") return; state.mainLinks.get(slug)!.revision++; state.shares[0].revision!++; state.mainLinks.get(slug)!.roles![0].revision = state.shares[0].revision! + 5; } });
  expect(await moved("set", slug, "--audience", "login", "--yes", "--json")).toMatchObject(look);
  expect(await moved("set", slug, "--viewers", "view", "--yes", "--json")).toMatchObject(look);
  expect(await moved("stop", slug, "--yes", "--json")).toMatchObject(look);
  expect(await moved("follow", slug, "--yes", "--json")).toMatchObject(look);
  expect(await moved("grant", slug, "--to", CARA, "--role", "editor", "--yes", "--json")).toMatchObject(look);
  expect(await moved("links update", slug, state.shares[0].id, "--label", "x", "--json")).toMatchObject(look);
  expect(state.followed.get(slug)).toMatchObject({ audience: "private" });
});

it("asks once, and says after a lost answer that it may be recorded", async ({ server }) => {
  const { slug } = await bobs(server);
  await operator(server)("links create", slug, "--policy", "public");
  const { id } = server.state.shares[0];
  for (const [method, words, ...args] of [["GET", "links list"], ["PUT", "set", "--audience", "login", "--yes"], ["POST", "grant", "--to", CARA, "--role", "viewer", "--yes"], ["PATCH", "links update", id, "--label", "x"], ["DELETE", "links revoke", id], ["GET", "show"]]) {
    asked(server, slug);
    const access = operator(server, { after: (sent, { pathname }) => { if (sent === method && pathname.includes(slug)) throw new TypeError("connection lost"); } });
    expect(await access(words, slug, ...args, "--json"), words).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/connection lost\nThe server may have recorded this with your reason already/) } });
    const calls = asked(server, slug).filter(call => call.startsWith(method));
    expect(new Set(calls).size, words).toBe(calls.length);
  }
});

it("does not send the reason again to the address of an older server", async ({ server }) => {
  const { slug } = await bobs(server);
  for (const args of [["links list"], ["set", "--audience", "login", "--yes"], ["links create", "--policy", "public"]]) {
    const sent: string[] = [];
    const access = operator(server, { intercept: (method, url) => { if (url.pathname.includes(slug)) { sent.push(`${method} ${url.pathname}`); return new Response("", { status: 404 }); } } });
    expect(await access(args[0], slug, ...args.slice(1), "--json"), args[0]).toMatchObject({ code: 1, error: { code: "not_found" } });
    expect(sent.filter(call => !call.includes(` /api/v1/admin/artifacts/${slug}/`)), args[0]).toEqual([]);
    expect(new Set(sent).size, args[0]).toBe(sent.length);
  }
});

it("sends the reason once, also when its own server redirects, and never calls an empty answer a success", async ({ server }) => {
  const { slug } = await bobs(server), sent: string[] = [];
  await operator(server)("links create", slug, "--policy", "public");
  const { id } = server.state.shares[0];
  for (const [method, words, ...args] of [["GET", "links list"], ["POST", "links create", "--policy", "public"], ["PATCH", "links update", id, "--label", "x"], ["DELETE", "links revoke", id]])
    for (const status of [307, 204]) {
      if (method === "GET" && status === 204) continue;
      const access = operator(server, { intercept: (asked, url) => { if (asked !== method || !url.pathname.includes(slug)) return; sent.push(url.pathname); return new Response(null, { status, headers: status === 307 ? { location: url.pathname + "/" } : {} }); } });
      sent.length = 0;
      const { code, value, error } = await access(words, slug, ...args, "--json");
      expect({ code, value }, words + status).toEqual({ code: 1, value: undefined });
      expect(sent, words + status).toHaveLength(1);
      if (method === "GET") expect(error.message).toContain("may have recorded this");
      else expect(error).toMatchObject({ message: expect.stringContaining("Look before you repeat it"), next: expect.stringContaining("admin artifacts access links list --reason=REASON " + slug) });
    }
});

it("says that a page is empty, and refuses a cursor before anything is recorded", async ({ server }) => {
  const { slug } = await bobs(server), access = operator(server);
  await access("grant", slug, "--to", CARA, "--role", "viewer", "--yes");
  expect((await access("show", slug, "--cursor", "50")).out).toMatch(/Nobody is on this page\. Roles in all: 1\./);
  server.state.requests = [];
  expect((await access("show", slug, "--cursor", "1000000")).code).toBe(2);
  expect(server.state.requests).toEqual([]);
});

it("keeps the notice about the record when a gateway gives no reason", async ({ server }) => {
  const { slug } = await bobs(server);
  for (const [method, words, ...args] of [["PUT", "set", "--audience", "login", "--yes"], ["PUT", "set", "--viewers", "view", "--yes"], ["POST", "grant", "--to", CARA, "--role", "viewer", "--yes"], ["POST", "links create", "--policy", "public"]])
    for (const status of [307, 408, 504]) {
      const access = operator(server, { intercept: sent => { if (sent === method) return new Response(null, { status }); } });
      expect(await access(words, slug, ...args, "--json"), words + status).toMatchObject({ code: 1, error: { message: expect.stringMatching(/may have recorded this with your reason already\.\n.*may have been saved/) } });
    }
});

it("sends no reason to an address from before 0.3, also when the lists come from there", async () => {
  const sent: string[] = [], send = (async (input: string, init: RequestInit) => {
    const { pathname } = new URL(input);
    sent.push(pathname + (new Headers(init.headers).has("x-management-reason") ? " with the reason" : ""));
    return pathname === "/api/v1/admin/artifacts" ? new Response("", { status: 404 }) : Response.json({ sites: [], total: 0, shares: [] });
  }) as typeof fetch;
  const c = new ReslopeClient({ baseUrl: "https://shelf.example.test", token: "x", fetch: send }).administering("tide", REASON, async () => {});
  await c.adminArtifacts({ limit: 1, offset: 0 });
  await c.listShares("tide");
  expect(sent).toEqual(["/api/v1/admin/artifacts", "/api/admin/sites", "/api/v1/admin/artifacts/tide/shares with the reason"]);
});

it("sends no reason to a server without the feature", async ({ server }) => {
  const { slug } = await bobs(server), { access } = await ann(server, ["admin", "artifacts"]);
  server.state.features = server.state.features.filter(name => name !== "admin-sharing");
  for (const args of [["show"], ["set", "--audience", "login", "--yes"], ["grant", "--to", CARA, "--role", "viewer", "--yes"], ["links list"], ["links create", "--policy", "public"]])
    expect(await access(args[0], slug, ...args.slice(1)), args[0]).toMatchObject({ code: 1, value: undefined, error: { code: "not_supported" } });
  expect(server.state.reasons).toEqual([]);
  // Nothing left this computer, so nothing may read as if it had.
  const lost = operator(server, { intercept: (_, url) => { if (url.pathname.endsWith("/instance")) return new Response(null, { status: 504 }); } });
  for (const args of [["links create", "--policy", "public"], ["links revoke", "share_1"]]) {
    const { code, error } = await lost(args[0], slug, ...args.slice(1), "--json");
    expect({ code, error }, args[0]).toMatchObject({ code: 1, error: { message: expect.stringMatching(/^Nothing was sent[^]*504/) } });
    expect(error.message).not.toMatch(/may have been/);
  }
  expect(server.state.reasons).toEqual([]);
});

it("needs the power, and never uses the everyday sign-in", async ({ server }) => {
  const { slug } = await bobs(server);
  const only = await ann(server, ["admin"]);
  server.state.requests = [];
  expect(await only.access("show", slug)).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${only.name} login --allow admin`, message: expect.stringMatching(/changing who can open it.*approved now does/) } });
  expect(server.state.requests).toEqual([]);
  vi.stubEnv("RESLOPE_TOKEN", server.token(ANN));
  expect(await only.access("links list", slug)).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
  vi.stubEnv("RESLOPE_TOKEN", server.state.empowered(["admin"], ANN));
  expect(await only.access("set", slug, "--audience", "login", "--yes")).toMatchObject({ code: 3, error: { code: "insufficient_scope", message: expect.not.stringContaining("--allow artifacts") } });
  vi.stubEnv("RESLOPE_TOKEN", server.state.empowered(["admin", "artifacts"], "eve@example.com"));
  expect(await only.access("links list", slug)).toMatchObject({ code: 1, error: { code: "role_required" } });
  expect(server.state.adminLog).toEqual([]);
  expect(server.state.followed.get(slug)).toMatchObject({ audience: "private" });
});

it("sends the token with the power of the chosen connection only, below the path of its server", async ({ server }) => {
  const { slug } = await bobs(server), sent: string[] = [], host = "https://shelf.example.test";
  const send = (async (input: string, init: RequestInit) => {
    const url = new URL(input), [, first, ...rest] = url.pathname.split("/"), headers = new Headers(init.headers);
    if (headers.has("x-management-reason")) sent.push(`${first} ${headers.get("authorization")?.slice(7)}`);
    return fetch(server.url + "/" + rest.join("/") + url.search, init);
  }) as typeof fetch;
  const a = await ann(server, ["admin", "artifacts"], host + "/a", send), b = await ann(server, undefined, host + "/b", send);
  expect(await b.access("links list", slug)).toMatchObject({ code: 3, error: { next: `reslope --account=${b.name} login --allow admin` } });
  expect(sent).toEqual([]);
  expect(await b.cli("--account", a.name, "admin", "artifacts", "access", "links", "list", slug, "--reason", REASON)).toMatchObject({ code: 0 });
  expect(sent).toEqual(["a " + a.power]);
});

it("follows no redirect to another host with the token or the reason", async ({ server }) => {
  const { slug } = await bobs(server), seen: unknown[] = [], other = createServer((request, reply) => { seen.push(request.headers); reply.end("{}"); });
  await new Promise<void>(resolve => other.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => { other.close(); });
  const location = `http://127.0.0.1:${(other.address() as AddressInfo).port}/x`;
  const access = operator(server, { intercept: (_, url) => url.pathname.endsWith("/shares") ? new Response(null, { status: 307, headers: { location } }) : undefined });
  expect(await access("links list", slug, "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("may have recorded this") } });
  expect(seen).toEqual([]);
});

it("says that a personal sign-in cannot act while it is taken down, and what is not there", async ({ server }) => {
  const { slug, page } = await bobs(server), { access, cli } = await ann(server, ["admin", "artifacts"]), restore = { code: 1, error: { code: "taken_down", next: expect.stringMatching(new RegExp(`admin artifacts restore ${slug}$`)), message: expect.stringContaining("operator token") } };
  server.state.takenDown.add(slug);
  page.admin = { ...page.admin, takenDownAt: 5, takenDownReason: "x" };
  server.state.mainLinks.set(slug, { revision: 0, roles: [{ id: "b1", subject_type: "user", role: "editor", user: CARA_ID }] } as never);
  server.state.shares.push({ id: "share_1", slug, policy: "login", mode: "view", token: "t", revision: 0, grants: [] } as never);
  // It may look, but the server names nobody then, and that must not read as nobody.
  expect((await access("show", slug)).value).toMatchObject({ takenDown: true, owner: { id: "account_" + BOB }, roles: null, roleCount: null, mainLink: { audience: "private" } });
  expect((await access("links list", slug)).code).toBe(0);
  expect(await access("show", slug, "--cursor", "2")).toMatchObject(restore);
  for (const args of [["set", "--audience", "public"], ["set", "--viewers", "view"], ["grant", "--to", CARA, "--role", "viewer"], ["revoke", "--from", CARA], ["follow"], ["stop"], ["links update", "share_1", "--label", "x"]])
    for (const how of ["--dry-run", ...args[0].startsWith("links") ? [] : ["--yes"]]) expect(await access(args[0], slug, ...args.slice(1), how), args.join(" ") + how).toMatchObject(restore);
  expect(await access("links update", slug, "share_1", "--label", "x")).toMatchObject(restore);
  server.state.reasons = [];
  for (const args of [["show"], ["links list"]]) expect(await access(args[0], "nowhere")).toMatchObject({ code: 1, error: { code: "not_found", next: expect.stringContaining("admin artifacts list --query=nowhere") } });
  page.deleted = true;
  page.admin = { ...page.admin, deletedAt: 6 };
  expect(await access("show", slug)).toMatchObject({ code: 1, error: { code: "artifact_deleted", next: expect.stringContaining("admin artifacts undelete") } });
  // The list of all artifacts knows it before a reason is sent.
  expect(server.state.reasons.map(([call]) => call)).toEqual(["GET /api/v1/admin/artifacts/nowhere/shares"]);
  expect((await cli("whoami")).code).toBe(0);
});

it("never says that nobody has a role when it is taken down between two looks", async ({ server }) => {
  const { slug } = await bobs(server);
  server.state.mainLinks.set(slug, { revision: 0, roles: [{ id: "b1", subject_type: "user", role: "editor", user: CARA_ID }] } as never);
  const send = (async (input: string, init: RequestInit) => {
    if (new URL(input).searchParams.has("panel")) server.state.takenDown.add(slug);
    try { return await fetch(input, init); } finally { server.state.takenDown.delete(slug); }
  }) as typeof fetch, { access } = await ann(server, ["admin", "artifacts"], server.url, send);
  // It is back right after, so only the answer about the people shows it.
  expect((await access("show", slug)).value).toMatchObject({ owner: { id: "account_" + BOB }, roles: null, roleCount: null });
  expect(await access("show", slug, "--cursor", "2")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("so look again") } });
});

it("does not hold up the operator token while it is taken down", async ({ server }) => {
  const { slug, page } = await bobs(server), access = operator(server);
  server.state.takenDown.add(slug);
  page.admin = { ...page.admin, takenDownAt: 5, takenDownReason: "x" };
  expect((await access("grant", slug, "--to", CARA, "--role", "editor", "--yes", "--json")).value).toMatchObject({ changed: true });
  expect((await access("set", slug, "--audience", "login", "--yes", "--json")).value).toMatchObject({ changed: true });
  expect((await access("show", slug, "--json")).value).toMatchObject({ takenDown: true, owner: { email: BOB }, roles: [{ email: CARA, role: "editor" }], roleCount: 1 });
});

it("reaches nothing else of the artifact", async ({ server }) => {
  const { slug } = await bobs(server), c = new ReslopeClient({ baseUrl: server.url, token: server.state.operatorToken }).administering(slug, REASON, async () => {});
  const others: (() => Promise<unknown>)[] = [() => c.getSite(slug), () => c.permissions(slug), () => c.siteTitle(slug), () => c.listVersions(slug), () => c.roles(slug, "user"), () => c.candidates(slug, "x"), () => c.workspaceOf(slug), () => c.effective(slug), () => c.changeAccess([slug], {}),
    () => c.sharingSummary([slug]), () => c.adminActivity(slug), () => c.listShares("another"), () => c.revokeShare(slug, ".."), () => c.setArtifactState(slug, { takenDown: false }),
    () => c.setContext({ passcode: "x" }).unlock({ slug }), () => c.mcpFetch(server.url + "/mcp"), () => c.revokeShare(slug, "."), () => c.revokeShare(slug, "")];
  for (const [index, work] of others.entries()) await expect((async () => work())(), String(index)).rejects.toThrow("nothing was sent");
  expect(server.state.requests).toEqual([]);
});

it("everyday commands send no reason and use no address for administrators, also with the power", async ({ dir, server }) => {
  const { cli } = await ann(server, ["admin", "artifacts"]), { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(ANN) }).createPaste("<p>Mine</p>", "Mine");
  server.state.people = [{ id: "account_" + ANN, email: ANN }, { id: CARA_ID, name: "Cara", email: CARA }] as typeof server.state.people;
  server.state.requests = [];
  const code = join(dir, "code.txt");
  for (const args of [["show", slug], ["set", slug, "--audience", "login", "--yes"], ["set", slug, "--audience", "passcode", "--out", code, "--yes"], ["explain", slug], ["people", slug], ["grant", slug, "--to", CARA, "--role", "editor", "--yes"], ["revoke", slug, "--from", CARA, "--yes"], ["roles", slug], ["links", "create", slug], ["links", "list", slug], ["stop", slug, "--yes"]])
    expect(await cli("access", ...args), args.join(" ")).toMatchObject({ code: 0 });
  expect(existsSync(code)).toBe(true);
  expect(server.state.reasons).toEqual([]);
  expect(server.state.requests.filter(({ path }) => path.includes("/admin/"))).toEqual([]);
  const everyday = new Set(server.state.requests.map(({ auth }) => auth));
  expect(everyday.size).toBe(1);
});

it("an everyday command does not take dots for an identifier, because that leads to the artifact itself", async ({ server }) => {
  const { cli } = await ann(server), { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(ANN) }).createPaste("<p>Mine</p>", "Mine");
  server.state.requests = [];
  for (const odd of ["..", "."]) expect(await cli("access", "links", "revoke", slug, odd)).toMatchObject({ code: 1, error: { message: expect.stringContaining("is no identifier") } });
  expect(server.state.requests).toEqual([]);
});

/** What the server has in its two lists, and says to nobody else. */
const listed = (server: FakeServer) => server.state.requests.map(({ path }) => path).filter(path => ["/api/v1/admin/artifacts", "/api/v1/admin/users"].includes(path));
const takeDown = (server: FakeServer, slug: string) => { server.state.takenDown.add(slug); Object.assign(server.state.sites.get(slug)!.admin!, { takenDownAt: 5, takenDownReason: "x" }); };

/** Dora administers the workspace of Bob's artifact and another one, but not the server. `scopes` are the powers that she is signed in with here. */
async function dora(server: FakeServer, scopes: string[] | null = ["workspaces", "artifacts"]) {
  const { slug, page } = await bobs(server), { state } = server, DORA = "dora@example.com", account = person(DORA, { memberships: [] });
  state.features = [...state.features, "workspace-admin-sharing"];
  state.workspaces.push({ id: "ws_design", slug: "design", name: "Design", disabledAt: null }, { id: "ws_studio", slug: "studio", name: "Studio", disabledAt: null }, { id: "ws_other", slug: "other", name: "Other", disabledAt: null });
  state.accounts.push(account as (typeof state.accounts)[number]);
  for (const id of ["ws_design", "ws_studio"]) state.join(state.accounts.at(-1)!, id, true);
  const { cli, access, name } = await signedInAs(server, DORA, scopes ?? undefined);
  state.requests = [];
  /** Whatever she is told has to be something that she can do. */
  const checked = async (words: string, to: string, ...args: string[]) => {
    const result = await access(words, to, ...args), text = JSON.stringify(result);
    expect(text).not.toMatch(/admin artifacts (list|restore|undelete|set-owner|export)|admin users|admin log/);
    expect(listed(server)).toEqual([]);
    return result;
  };
  return { slug, page, cli, access: checked, name, account: state.accounts.at(-1)! };
}

it("lets an administrator of a workspace see and change who can open an artifact in it, without the lists of the server", async ({ server }) => {
  const { slug, access } = await dora(server), { state } = server, roles = () => (state.mainLinks.get(slug)?.roles ?? []).map(({ subject_type, user, role }) => [subject_type, user, role]);
  expect(await access("show", slug)).toMatchObject({ code: 0, value: { slug, title: "Tide", owner: { email: BOB }, mainLink: { audience: "private" }, roles: [], roleCount: 0, links: [] } });
  expect(asked(server, slug).sort()).toEqual(["GET main-sharing", "GET shares", "GET sharing"]);
  expect(await access("set", slug, "--audience", "login", "--dry-run")).toMatchObject({ code: 0, value: { title: "Tide", dryRun: true, openToMore: true } });
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
  expect(state.followed.get(slug)).toMatchObject({ audience: "private" });
  expect(await access("set", slug, "--audience", "login", "--yes")).toMatchObject({ code: 0, value: { changed: true, after: { audience: "login" } } });
  expect(await access("set", slug, "--viewers", "view", "--yes")).toMatchObject({ code: 0, value: { changed: true } });
  expect(state.followed.get(slug)).toMatchObject({ audience: "login" });
  expect(await access("set", slug, "--audience", "passcode", "--show-passcode", "--yes")).toMatchObject({ code: 0 });
  const old = state.mainLinks.get(slug)!.passcode;
  expect((await access("passcode", slug, "--reset", "--show-passcode", "--yes")).value.passcode).not.toBe(old);
  state.followable.set(slug, { audience: "login", comments: true, source: "Atlases" } as never);
  expect(await access("follow", slug, "--yes")).toMatchObject({ code: 0, value: { changed: true, after: { source: "folder" } } });
  expect(await access("stop", slug, "--yes")).toMatchObject({ code: 0, value: { changed: true, after: { audience: "private" } } });
  asked(server, slug);

  // The address becomes an account as in the share panel.
  expect(await access("grant", slug, "--to", CARA.toUpperCase(), "--role", "viewer", "--yes")).toMatchObject({ code: 0, value: { title: "Tide", before: null, after: "viewer", who: { id: CARA_ID, email: CARA } } });
  // One look at the artifact, one at the people, one for the address. None is made twice.
  expect(asked(server, slug)).toEqual(["GET main-sharing", "GET sharing", "GET sharing", "POST bindings"]);
  expect(await access("grant", slug, "--to", CARA_ID, "--role", "editor", "--yes")).toMatchObject({ code: 0, value: { before: "viewer", after: "editor" } });
  expect(await access("grant", slug, "--to", "workspace", "--role", "viewer", "--yes")).toMatchObject({ code: 0, value: { who: { kind: "workspace", id: "ws_design" } } });
  expect(asked(server, slug)).toEqual(["GET main-sharing", "GET sharing", expect.stringMatching(/^PATCH bindings\//), "GET main-sharing", "GET sharing", "POST bindings"]);
  expect(roles()).toEqual([["user", CARA_ID, "editor"], ["tenant", undefined, "viewer"]]);
  for (const who of [CARA, "workspace"]) expect(await access("revoke", slug, "--from", who, "--yes")).toMatchObject({ code: 0, value: { changed: true, after: null } });
  expect(roles()).toEqual([]);

  const { value } = await access("links create", slug, "--policy", "public"), { id } = value.share;
  expect(await access("links update", slug, id, "--label", "x", "--dry-run")).toMatchObject({ code: 0, value: { changed: true } });
  expect(await access("links update", slug, id, "--label", "x")).toMatchObject({ code: 0 });
  expect((await access("links list", slug)).value.links).toMatchObject([{ id, label: "x" }]);
  expect(await access("links revoke", slug, id)).toMatchObject({ code: 0 });
  expect(asked(server, slug).length).toBeGreaterThan(0);
});

it("does not claim that an address it cannot find is no member, and leaves an ID to the server", async ({ server }) => {
  const { slug, access } = await dora(server), { state } = server, grant = (to: string) => access("grant", slug, "--to", to, "--role", "viewer", "--yes");
  state.people.push({ id: "usr_eve", name: "Eve", email: "eve@example.com", confirmed: false } as (typeof state.people)[number]);
  for (const who of ["eve@example.com", "nobody@example.com"]) {
    const result = await grant(who);
    expect(result, who).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringMatching(/could not be found for this sign-in[^]*only confirmed addresses[^]*user ID[^]*links create --to=EMAIL --reason=REASON/) } });
    expect(result.error.message).not.toMatch(/no active member|only its members/);
  }
  expect(await access("grant", slug, "--to", "usr_nobody", "--role", "viewer", "--dry-run")).toMatchObject({ code: 0, value: { dryRun: true, notChecked: expect.stringContaining("this ID") } });
  expect((await access("grant", slug, "--to", CARA, "--role", "viewer", "--dry-run")).value).not.toHaveProperty("notChecked");
  expect(await grant("usr_nobody")).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringContaining("no active member") } });
  expect(await grant("usr_eve")).toMatchObject({ code: 0 });
  expect(await grant(BOB)).toMatchObject({ code: 1, error: { code: "is_owner" } });
  expect(state.mainLinks.get(slug)!.roles).toMatchObject([{ user: "usr_eve" }]);
});

it("gives no role by an address that two accounts can have, also when the server cut its answer", async ({ server }) => {
  const { slug, access } = await dora(server), { state } = server, grant = () => access("grant", slug, "--to", CARA, "--role", "viewer", "--yes"), people = [...state.people];
  // Whoever chooses the address as a name comes up in the same search.
  const more = (n: number, email: (i: number) => string) => Array.from({ length: n }, (_, i) => ({ id: "usr_more" + i, name: CARA, email: email(i) }) as (typeof state.people)[number]);
  for (const added of [more(1, () => CARA), more(9, i => `x${i}@example.com`)]) {
    state.people = [...people, ...added];
    expect(await grant()).toMatchObject({ code: 2, error: { code: "several_accounts", message: expect.stringContaining("user ID") } });
  }
  expect(state.mainLinks.get(slug)?.roles ?? []).toEqual([]);
  state.people = [...people, ...more(8, i => `x${i}@example.com`)];
  expect(await grant()).toMatchObject({ code: 0, value: { who: { id: CARA_ID } } });
});

it("takes the workspace from the artifact, also when another one has the same name", async ({ server }) => {
  const { slug, page, access } = await dora(server), { state } = server, grant = (role: string, ...more: string[]) => access("grant", slug, "--to", "workspace", "--role", role, ...more);
  state.workspaces.find(({ id }) => id === "ws_studio")!.name = "Design";
  page.admin = { tenantId: "ws_studio" };
  for (const more of ["--dry-run", "--yes"]) expect(await grant("viewer", more), more).toMatchObject({ code: 0, value: { before: null, after: "viewer", who: { kind: "workspace", id: "ws_studio" } } });
  expect(state.mainLinks.get(slug)!.roles).toMatchObject([{ subject_type: "tenant", tenant: "ws_studio" }]);
  // Of a role that is there, the server says whose it is.
  state.mainLinks.get(slug)!.roles![0].tenant = "ws_of_the_role";
  for (const role of ["viewer", "editor"]) expect(await grant(role, "--yes"), role).toMatchObject({ code: 0, value: { before: "viewer", after: role, who: { kind: "workspace", id: "ws_of_the_role" } } });
});

it("serves an administrator of the server who has only the power artifacts, for every artifact", async ({ server }) => {
  const { slug, page } = await bobs(server), { state } = server;
  state.features = [...state.features, "workspace-admin-sharing"];
  state.workspaces.push({ id: "ws_design", slug: "design", name: "Design", disabledAt: null }, { id: "ws_mine", slug: "mine", name: "Design", disabledAt: null });
  state.accounts.push(person(ANN, { memberships: [] }) as (typeof state.accounts)[number]);
  state.join(state.accounts.at(-1)!, "ws_mine", true);
  const { access } = await ann(server, ["artifacts"]);
  expect(await access("show", slug)).toMatchObject({ code: 0, value: { title: "Tide", owner: { email: BOB } } });
  expect(await access("grant", slug, "--to", "workspace", "--role", "viewer", "--yes")).toMatchObject({ code: 0, value: { who: { id: "ws_design" } } });
  // Cara is a member there, but the server searches only in workspaces that Ann belongs to.
  expect(await access("grant", slug, "--to", CARA, "--role", "viewer", "--yes")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("could not be found for this sign-in") } });
  expect(await access("grant", slug, "--to", CARA_ID, "--role", "viewer", "--yes")).toMatchObject({ code: 0 });
  page.admin = { tenantId: "ws_mine" };
  expect(await access("show", slug)).toMatchObject({ code: 0 });
  expect(listed(server)).toEqual([]);
});

it("changes the main link and the links of an artifact without an owner, and refuses only roles", async ({ server }) => {
  const { slug, page, access } = await dora(server);
  page.owner = null;
  expect(await access("show", slug)).toMatchObject({ code: 0, value: { title: "Tide", owner: null, roles: [], roleCount: 0 } });
  expect(await access("set", slug, "--audience", "login", "--yes")).toMatchObject({ code: 0, value: { changed: true } });
  expect(await access("links create", slug, "--policy", "public")).toMatchObject({ code: 0 });
  for (const args of [["grant", "--to", CARA, "--role", "viewer", "--yes"], ["revoke", "--from", CARA, "--yes"]]) {
    const { code, error } = await access(args[0], slug, ...args.slice(1));
    expect({ code, error }).toMatchObject({ code: 1, error: { code: "no_owner", message: expect.stringMatching(/only an artifact with an owner has roles[^]*main link and its independent links work without one/) } });
    expect(error).not.toHaveProperty("next");
  }
});

for (const [command, ...args] of [["grant", "--to", CARA_ID, "--role", "editor"], ["revoke", "--from", CARA_ID]]) it(`says that the role ended when it ends before the change is sent: ${command}`, async ({ server }) => {
  const { slug } = await dora(server), { state } = server;
  state.mainLinks.set(slug, { revision: 0, roles: [{ id: "b1", subject_type: "user", role: "viewer", user: CARA_ID }] } as never);
  const send: typeof fetch = (input, init) => {
    if (["PATCH", "DELETE"].includes(init?.method ?? "")) state.workspaceAdmins.clear();
    return fetch(input, init);
  };
  const { access } = await signedInAs(server, "dora@example.com", ["artifacts"], server.url, send);
  const { code, error } = await access(command, slug, ...args, "--yes");
  expect({ code, error }).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringContaining("administers neither the server nor a workspace") } });
  expect(error).not.toHaveProperty("next");
  expect(state.mainLinks.get(slug)!.roles).toMatchObject([{ role: "viewer" }]);
});

it("keeps the first failure when it cannot find out who asks", async ({ server }) => {
  const { slug } = await dora(server);
  const send: typeof fetch = async (input, init) => String(input).endsWith("/api/v1/auth/me") ? new Response("{}", { status: 500 }) : fetch(input, init);
  const { access } = await signedInAs(server, "dora@example.com", ["artifacts"], server.url, send);
  expect(await access("links revoke", slug, "share_none")).toMatchObject({ code: 1, error: { message: "error 404: share not found" } });
  takeDown(server, slug);
  expect(await access("links create", slug, "--policy", "public")).toMatchObject({ code: 1, error: { message: expect.stringContaining("taken down by an administrator") } });
});

it("stops before a change when the server does not say which artifact it is", async ({ server }) => {
  const { slug } = await dora(server);
  const send: typeof fetch = async (input, init) => {
    const answer = await fetch(input, init);
    if (init?.method !== "GET" || !String(input).endsWith("/main-sharing")) return answer;
    const { artifact, ...link } = await answer.json();
    expect(artifact).toBeDefined();
    return Response.json(link, { headers: answer.headers });
  };
  const { access } = await signedInAs(server, "dora@example.com", ["artifacts"], server.url, send);
  for (const [command, ...args] of [["show"], ["set", "--audience", "login", "--yes"], ["grant", "--to", CARA_ID, "--role", "viewer", "--yes"]])
    expect(await access(command, slug, ...args)).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(asked(server, slug).filter(call => !call.startsWith("GET "))).toEqual([]);
});

it("answers the same for an artifact of another workspace, a deleted one and none", async ({ server }) => {
  const { slug, page, access } = await dora(server), { state } = server;
  for (const args of [["show"], ["set", "--audience", "login", "--yes"], ["set", "--viewers", "view", "--dry-run"], ["grant", "--to", CARA, "--role", "viewer", "--yes"], ["grant", "--to", "workspace", "--role", "viewer", "--yes"], ["revoke", "--from", "everyone", "--yes"], ["links list"], ["links create", "--policy", "public"], ["links revoke", "share_1"]]) {
    const run = async (to: string) => JSON.parse(JSON.stringify(await access(args[0], to, ...args.slice(1))).replaceAll(to, "SLUG"));
    Object.assign(page, { deleted: false, admin: { tenantId: "ws_other" } });
    const other = await run(slug);
    Object.assign(page, { deleted: true, admin: { tenantId: "ws_design" } });
    const [deleted, none] = [await run(slug), await run("nowhere")];
    expect(other, args.join(" ")).toMatchObject({ code: 1, error: { code: "not_found" } });
    expect(other.error, args.join(" ")).not.toHaveProperty("next");
    expect([deleted, none], args.join(" ")).toEqual([other, other]);
  }
  expect(state.adminLog).toEqual([]);
});

it("says what is missing: the power, the role, or a newer server", async ({ server }) => {
  const { slug, access, name, account, cli } = await dora(server, ["workspaces"]), { state } = server;
  expect(await access("show", slug)).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${name} login --allow artifacts`, message: expect.not.stringContaining("--allow admin") } });
  // Only what the server can do, and without a token.
  expect(state.requests.map(({ path, auth }) => [path, auth])).toEqual([["/api/v1/instance", null]]);
  // Nobody can tell here whether a sign-in without powers, or whose powers have ended, belongs to one of the server or of a workspace.
  expect(await cli("logout", "--powers")).toMatchObject({ code: 0 });
  expect(await access("show", slug)).toMatchObject({ code: 3, error: { message: expect.stringMatching(/administrator of the artifact's workspace can use \S+ \S+ login --allow artifacts[^]*administrator of the server can use \S+ \S+ login --allow admin/) } });
  vi.stubEnv("RESLOPE_TOKEN", state.empowered(["artifacts"], "dora@example.com"));
  expect(await access("show", slug)).toMatchObject({ code: 0 });
  state.reasons = [];
  state.workspaceAdmins.clear();
  for (const args of [["show"], ["links list"], ["set", "--audience", "login", "--yes"]])
    expect(await access(args[0], slug, ...args.slice(1))).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringMatching(/administers neither the server nor a workspace\. An administrator of the workspace/) } });
  state.workspaceAdmins.add("ws_design " + account.id);
  state.reasons = [];
  state.features = state.features.filter(feature => feature !== "admin-sharing");
  expect(await access("show", slug)).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(state.reasons).toEqual([]);
  expect(state.followed.get(slug)).toMatchObject({ audience: "private" });
});

it("names the same power again when it has ended", async ({ server }) => {
  const { slug, access, name } = await dora(server, ["artifacts"]);
  for (const row of server.state.tokens.values()) if (row.scopes) row.ended = "token_expired";
  expect(await access("show", slug)).toMatchObject({ code: 3, error: { code: "token_expired", next: `reslope --account=${name} login --allow artifacts`, message: expect.not.stringContaining("--allow admin") } });
  expect(server.state.adminLog).toEqual([]);
});

it("advises the power artifacts only where the server gives it to administrators of a workspace", async ({ server }) => {
  const { slug, access, name, cli } = await dora(server, ["workspaces"]), { state } = server, admin = `reslope --account=${name} login --allow admin`;
  state.features = state.features.filter(feature => feature !== "workspace-admin-sharing");
  const without = async () => {
    const result = await access("show", slug);
    expect(result).toMatchObject({ code: 3, error: { next: admin } });
    expect(result.error.message).not.toContain("--allow artifacts");
  };
  await without();
  await cli("logout", "--powers");
  await without();
  vi.stubEnv("RESLOPE_TOKEN", state.empowered(["artifacts"], "dora@example.com"));
  const { code, error } = await access("links list", slug);
  expect({ code, error }).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringContaining("RESLOPE_ADMIN_EMAILS") } });
  expect(error.message).not.toContain("nor a workspace");
});

it("tells an administrator of a workspace that it is taken down, and never that nobody has a role", async ({ server }) => {
  const { slug, access } = await dora(server);
  takeDown(server, slug);
  server.state.mainLinks.set(slug, { revision: 0, roles: [{ id: "b1", subject_type: "user", role: "editor", user: CARA_ID }] } as never);
  expect(await access("show", slug)).toMatchObject({ code: 0, value: { title: "Tide", takenDown: true, owner: { id: "account_" + BOB }, roles: null, roleCount: null, mainLink: { audience: "private" } } });
  for (const args of [["set", "--audience", "login", "--dry-run"], ["grant", "--to", CARA, "--role", "viewer", "--yes"], ["show", "--cursor", "2"], ["links create", "--policy", "public"]]) {
    const { code, error } = await access(args[0], slug, ...args.slice(1));
    expect({ code, error }, args.join(" ")).toMatchObject({ code: 1, error: { code: "taken_down", message: expect.stringMatching(/has taken \S+ down[^]*Only an administrator of the server can end it/) } });
    expect(error, args.join(" ")).not.toHaveProperty("next");
  }
  // Its record already says so, so the people are not looked at for it.
  asked(server, slug);
  await access("set", slug, "--audience", "login", "--dry-run");
  expect(asked(server, slug)).toEqual(["GET main-sharing"]);
});

it("changes nothing for an administrator of the server when administrators of workspaces can do it too", async ({ server }) => {
  const { slug } = await bobs(server), { access, cli } = await ann(server, ["admin", "artifacts"]), { state } = server;
  const run = async () => { state.requests = []; return [await access("show", slug), await access("grant", slug, "--to", CARA, "--role", "viewer", "--dry-run"), await access("set", "nowhere", "--audience", "login", "--yes"), await cli("admin", "artifacts", "list")]; };
  const before = await run();
  expect(before[0]).toMatchObject({ value: { title: "Tide" } });
  state.features = [...state.features, "workspace-admin-sharing"];
  expect(await run()).toEqual(before);
  expect(state.requests.some(({ path }) => path === "/api/v1/admin/artifacts")).toBe(true);
});
