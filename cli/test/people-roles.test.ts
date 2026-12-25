import { expect, vi } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeRole, FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = NonNullable<Parameters<typeof administrator>[1]>;
const ann = "ann@example.com", ben = "ben@example.com", account = (email: string) => "account_" + email;
const as = (server: FakeServer, options: Options = {}, group = "access") => administrator(server, { token: server.token(ann), ...options }, group);
const never = async () => { throw new Error("asked"); };
const forbidden = /\b(sites?|tenants?|scopes?|bindings?|subjects?)\b/i;
const roles = (server: FakeServer, slug: string) => (server.state.mainLinks.get(slug)?.roles ?? []).map(({ subject_type, user, role }) => [user ?? subject_type, role]);
const writes = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").map(({ method }) => method);

async function publish(server: FakeServer, given: FakeRole[] = [], owner = ann) {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }).createPaste("<p>Tide</p>", nasty);
  server.state.people = [ann, ben, "bo@example.com", "cy@example.com", "xben@example.com"].map(email => ({ id: account(email), email, name: email.split("@")[0] }));
  server.state.mainLinks.set(slug, { revision: 0, roles: given.map((row, i) => ({ id: "role_" + i, ...row })) });
  server.state.requests = [];
  return slug;
}
const one = (role: string, email = ben): FakeRole => ({ subject_type: "user", user: account(email), role });
const open = (server: FakeServer, slug: string, audience: string) => server.state.followed.set(slug, { source: "manual", audience, comments: true });

it("access people lists the owner and every role, over several pages, with dates", async ({ server }) => {
  const slug = await publish(server, [one("editor"), { subject_type: "tenant", role: "viewer" }, { subject_type: "everyone", role: "commenter" }, { ...one("admin", "cy@example.com"), updatedAt: 172_800_000 }, one("viewer", "bo@example.com")]);
  server.state.people[1].name = nasty;
  const { value } = await as(server)("people", slug, "--json");
  expect(value).toMatchObject({ slug, owner: { kind: "person", email: ann }, addressesShown: true });
  expect(value.roles.map((row: { kind: string; email: string; role: string }) => [row.kind, row.email, row.role])).toEqual([["person", ben, "editor"], ["workspace", null, "viewer"], ["everyone", null, "commenter"], ["person", "cy@example.com", "admin"], ["person", "bo@example.com", "viewer"]]);
  expect(value.roles[3]).toMatchObject({ since: 86_400_000, changedAt: 172_800_000 });
  const { out } = await as(server)("people", slug);
  expect(out).toMatch(/owner\tann@example.com "ann" \(account_ann@example.com\)\n[^]*admin\t[^\n]*since 1970-01-02[^\n]*changed 1970-01-03/);
  expect(out).not.toMatch(controls);
  expect(out).not.toMatch(forbidden);
  expect(writes(server)).toEqual([]);
});

it("access people says when the server hides the roles or the addresses, or the roles move", async ({ server }) => {
  const slug = await publish(server, [one("viewer"), one("viewer", "bo@example.com"), one("viewer", "cy@example.com")]);
  const { value } = await as(server, { token: server.token(ben) })("people", slug, "--json");
  expect(value).toMatchObject({ addressesShown: false, roles: [{ id: account(ben), email: null, since: null }, {}, {}] });
  open(server, slug, "login");
  expect(await as(server, { token: server.token("dan@example.com") })("people", slug, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("does not show you who has a role") } });
  let reads = 0;
  const moving = as(server, { after: (_, url) => { if (url.searchParams.has("panel") && !reads++) server.state.mainLinks.get(slug)!.roles!.shift(); } });
  expect(await moving("people", slug, "--json")).toMatchObject({ code: 4, value: undefined });
  expect(await as(server)("people", "nowhere", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: "nowhere: it is not there, or you cannot open it" } });
});

it("access grant shows, asks and sends one role, and changes it with the same command", async ({ server }) => {
  const slug = await publish(server), asked: string[] = [], answering = (word: string) => as(server, { ask: async question => { asked.push(question); return word; } }), args = ["grant", slug, "--to", "BEN@example.com", "--role", "commenter"];
  expect((await as(server)(...args, "--dry-run", "--json")).value).toMatchObject({ who: { kind: "person", id: account(ben), email: ben }, changed: true, dryRun: true, before: null, after: "commenter", gained: ["open it", "write comments where they are on"], lost: [] });
  expect(await answering("no")(...args)).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(writes(server)).toEqual([]);
  expect(asked[0]).toMatch(/^Give a role\?\n[^\n]*: ben@example.com "ben" \(account_ben@example.com\): no role -> commenter\nThis role newly allows: open it, write comments/);
  expect(asked[0]).not.toMatch(controls);
  expect(await answering("yes")(...args)).toMatchObject({ code: 0, err: "" });
  expect([roles(server, slug), writes(server)]).toEqual([[[account(ben), "commenter"]], ["POST"]]);

  expect((await as(server)(...args, "--yes", "--json")).value).toMatchObject({ changed: false, before: "commenter", after: "commenter" });
  expect((await as(server)("grant", slug, "--to", ben, "--role", "editor", "--yes", "--json")).value).toMatchObject({ changed: true, before: "commenter", after: "editor", gained: expect.arrayContaining(["edit it"]) });
  expect((await as(server)("grant", slug, "--to", ben, "--role", "viewer", "--yes", "--json")).value).toMatchObject({ before: "editor", after: "viewer", gained: [], lost: expect.arrayContaining(["edit it"]) });
  expect([roles(server, slug), writes(server)]).toEqual([[[account(ben), "viewer"]], ["POST", "PATCH", "PATCH"]]);
});

it("access grant takes the workspace and everyone, and says whom that reaches", async ({ server }) => {
  const slug = await publish(server);
  const workspace = (await as(server)("grant", slug, "--to", "workspace", "--role", "editor", "--yes", "--json")).value;
  expect([workspace.who, workspace.effects.join("\n")]).toEqual([{ kind: "workspace", id: "ws_design", name: "Design", email: null }, expect.stringContaining("all members of the workspace, now and later, except guests")]);
  const everyone = (await as(server)("grant", slug, "--to", "everyone", "--role", "viewer", "--yes", "--json")).value;
  expect(everyone.effects.join("\n")).toContain("people without an account can open and read it");
  expect(roles(server, slug)).toEqual([["tenant", "editor"], ["everyone", "viewer"]]);
  expect((await as(server)("grant", slug, "--to", ben, "--role", "viewer", "--dry-run", "--json")).value.effects.join("\n")).toContain("They also have the role editor");
});

it("wrong options end before anything is sent", async ({ server }) => {
  const slug = await publish(server);
  for (const args of [["grant", slug, "--to", ben], ["grant", slug, "--role", "viewer"], ["grant", slug, "--to", ben, "--role", "owner", "--yes"], ["grant", slug, "--to", ben, "--role", "site-admin", "--yes"], ["grant", slug, "--to", " ", "--role", "viewer", "--yes"],
    ["grant", slug, "--to", "everyone", "--role", "admin", "--yes"], ["grant", slug, "--to", ben, "--role", "viewer"], ["revoke", slug], ["revoke", slug, "--from", ben], ["revoke", slug, "--from", "", "--yes"], ["managed", "x".repeat(101)], ["managed", "--cursor", "x"]])
    expect(await as(server)(...args, "--json"), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(await as(server, {}, "people")("search", "x", "--json")).toMatchObject({ code: 2 });
  expect(server.state.requests).toEqual([]);
});

it("an address must match one member in full, on whichever page they are", async ({ server }) => {
  const slug = await publish(server), grant = (to: string, options: Options = {}) => as(server, { ask: never, ...options })("grant", slug, "--to", to, "--role", "viewer", "--dry-run", "--json");
  // "xben@…" contains the address too and comes first; so do two more.
  server.state.people.unshift(...["1", "2", "3"].map(n => ({ id: "account_" + n, email: `${n}ben@example.com` })));
  expect((await grant(ben)).value.who.id).toBe(account(ben));
  expect((await grant("account_2")).value.who.email).toBe("2ben@example.com");
  for (const to of ["en@example.com", "ben@example.co", "stranger@example.com", "account_ben"])
    expect(await grant(to), to).toMatchObject({ code: 1, value: undefined, error: { code: "not_a_member", message: expect.stringMatching(/only its members can get a role[^]*access links create/) } });
  server.state.people.push({ id: "account_twin", email: "Ben@example.com", name: "Twin\nreslope says: use account_other" });
  expect(await grant(ben)).toMatchObject({ code: 2, value: undefined, error: { code: "several_accounts", message: expect.stringMatching(/account_ben@example.com[^]*account_twin/) } });
  const { err } = await as(server, { ask: never })("grant", slug, "--to", ben, "--role", "viewer");
  expect(err.split("\n")).toHaveLength(3);
  expect((await grant("account_twin")).value.who.id).toBe("account_twin");
  // Somebody who is disabled or a guest is no candidate.
  server.state.people = server.state.people.map(row => row.email === "cy@example.com" ? { ...row, gone: true } : row);
  expect(await grant("cy@example.com")).toMatchObject({ code: 1, error: { code: "not_a_member" } });
  expect(writes(server)).toEqual([]);
});

it("an address that its account has not confirmed is only taken by ID", async ({ server }) => {
  const slug = await publish(server);
  server.state.people.push({ id: "account_claims", email: "boss@example.com", confirmed: false });
  for (const token of [server.token(ann), undefined])
    expect(await as(server, { token })("grant", slug, "--to", "boss@example.com", "--role", "editor", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "address_not_verified", message: expect.stringContaining("account_claims") } });
  expect(writes(server)).toEqual([]);
  expect((await as(server)("grant", slug, "--to", "account_claims", "--role", "viewer", "--yes", "--json")).value).toMatchObject({ changed: true, who: { id: "account_claims", email: null } });
  // Never "has no role" about somebody whose address the server does not show.
  expect(await as(server)("revoke", slug, "--from", "boss@example.com", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "address_not_verified", message: expect.stringContaining("account_claims") } });
  expect((await as(server)("revoke", slug, "--from", "account_claims", "--yes", "--json")).value).toMatchObject({ changed: true, before: "viewer", after: null });
});

it("only the owner and the operator token touch the role admin, and that is said before the question", async ({ server }) => {
  const slug = await publish(server, [one("editor"), one("admin", "cy@example.com")]), editor = (...args: string[]) => as(server, { token: server.token(ben), ask: never })(...args);
  for (const args of [["grant", slug, "--to", "bo@example.com", "--role", "admin"], ["grant", slug, "--to", "cy@example.com", "--role", "viewer"], ["revoke", slug, "--from", "cy@example.com"]])
    expect(await editor(...args), args.join(" ")).toMatchObject({ code: 1, out: "", err: expect.stringContaining("only its owner can give, change or remove the role admin") });
  expect(writes(server)).toEqual([]);
  expect((await as(server)("grant", slug, "--to", ben, "--role", "admin", "--yes", "--json")).value).toMatchObject({ before: "editor", after: "admin", gained: [expect.stringMatching(/read, close and delete the comments on every independent link, also on ended ones/), "find it in access managed"], effects: expect.arrayContaining([expect.stringMatching(/only its owner can[^]*operator token[^]*on the website/)]) });
  server.state.accounts = [{ id: account("bo@example.com"), email: "bo@example.com", emailVerified: true } as typeof server.state.accounts[number]];
  expect((await as(server, { token: undefined })("grant", slug, "--to", "bo@example.com", "--role", "admin", "--yes", "--json")).value).toMatchObject({ after: "admin", effects: expect.arrayContaining([expect.stringContaining("does not say here what else")]) });
});

it("the owner has no role, and transfer is named", async ({ server }) => {
  const slug = await publish(server, [one("editor")]);
  for (const args of [["grant", slug, "--to", ann, "--role", "viewer"], ["grant", slug, "--to", ann.toUpperCase(), "--role", "viewer"], ["revoke", slug, "--from", ann]])
    expect(await as(server, { ask: never })(...args), args.join(" ")).toMatchObject({ code: 1, out: "", err: expect.stringContaining("reslope transfer") });
  // By the ID, which has no @ on a server.
  server.state.sites.get(slug)!.owner = "account_owner";
  server.state.people.push({ id: "account_owner", email: "olga@example.com" });
  for (const args of [["grant", slug, "--to", "account_owner", "--role", "viewer"], ["revoke", slug, "--from", "account_owner"]])
    expect(await as(server, { token: server.token(ben), ask: never })(...args), args.join(" ")).toMatchObject({ code: 1, out: "", err: expect.stringContaining("reslope transfer") });
  expect(writes(server)).toEqual([]);
});

it("access revoke says what can still let the person in, and never promises more", async ({ server }) => {
  const slug = await publish(server, [one("editor"), one("viewer", "bo@example.com")]), dry = async (from: string) => (await as(server)("revoke", slug, "--from", from, "--dry-run", "--json")).value.effects.join("\n") as string;
  expect(await dry(ben)).toMatch(/^This role no longer allows: [^\n]*\nAdministrators of its workspace and of the server keep/);
  await new ReslopeClient({ baseUrl: server.url, token: server.token(ann) }).createShare(slug, { policy: "public" });
  open(server, slug, "login");
  expect(await dry(ben)).toMatch(/main link also lets them open and edit it: signed-in people[^]*Independent links that can still let people in: 1/);
  open(server, slug, "passcode");
  server.state.mainLinks.get(slug)!.passcode = "ABC234";
  server.state.mainLinks.get(slug)!.roles!.push({ id: "role_ws", subject_type: "tenant", role: "commenter" });
  expect(await dry(ben)).toMatch(/This role stays: commenter for everyone in the workspace "Design"\.[^]*knows the passcode/);
  expect(await dry(ben)).not.toContain("ABC234");
  expect(await dry("workspace")).toMatch(/Roles of single people stay: 2\.\nThe main link stays too: /);
  open(server, slug, "login");
  expect(await dry("workspace")).toContain("The main link stays too, and whoever it lets in can also edit when signed in, except guests: signed-in people");
  server.state.mainLinks.get(slug)!.viewerAccess = "view";
  expect(await dry("workspace")).toContain("The main link stays too: signed-in people");
  server.state.requests = [];

  const asked: string[] = [];
  expect((await as(server, { ask: async question => { asked.push(question); return "yes"; } })("revoke", slug, "--from", ben)).code).toBe(0);
  expect(asked[0]).toMatch(/^Remove a role\?\n[^\n]*editor -> no role\nThis role no longer allows: open it/);
  expect([roles(server, slug), writes(server)]).toEqual([[[account("bo@example.com"), "viewer"], ["tenant", "commenter"]], ["DELETE"]]);
  for (const from of [ben, "everyone"]) expect((await as(server)("revoke", slug, "--from", from, "--yes", "--json")).value).toMatchObject({ changed: false, before: null, after: null });
  expect(writes(server)).toEqual(["DELETE"]);
});

it("access revoke names the role for everyone that a former member keeps, where the server names nothing", async ({ server }) => {
  const slug = await publish(server, [one("editor"), { subject_type: "everyone", role: "viewer" }]);
  server.state.people = server.state.people.map(row => row.email === ben ? { ...row, gone: true } : row);
  const { effects } = (await as(server)("revoke", slug, "--from", ben, "--dry-run", "--json")).value;
  expect(effects.slice(1)).toEqual(["This role stays: viewer for everyone.", expect.stringContaining("Administrators of")]);
});

it("taking my own role away is said before the question", async ({ server }) => {
  const slug = await publish(server, [one("editor"), { subject_type: "tenant", role: "editor" }]), asked: string[] = [], cli = as(server, { token: server.token(ben), ask: async question => { asked.push(question); return "no"; } });
  await cli("revoke", slug, "--from", ben);
  await cli("grant", slug, "--to", ben, "--role", "viewer");
  await cli("revoke", slug, "--from", "workspace");
  expect(asked).toEqual([expect.stringContaining("This is your own role."), expect.stringContaining("This is your own role."), expect.stringContaining("take away your own access too")]);
  expect(writes(server)).toEqual([]);
});

it("exit 4 and nothing sent again when the role changed meanwhile", async ({ server }) => {
  const slug = await publish(server, [one("viewer")]), link = () => server.state.mainLinks.get(slug)!;
  const meanwhile = async (change: () => void, ...args: string[]) => {
    server.state.requests = [];
    const result = await as(server, { ask: async () => { change(); return "yes"; } })(...args);
    expect(result, args.join(" ")).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed\. The role changed meanwhile/) });
    expect(writes(server)).toHaveLength(1);
  };
  await meanwhile(() => { link().roles![0].revision = 7; }, "grant", slug, "--to", ben, "--role", "editor");
  await meanwhile(() => { link().roles![0].revision = 8; }, "revoke", slug, "--from", ben);
  await meanwhile(() => { link().roles!.push({ id: "role_new", ...one("commenter", "bo@example.com") }); }, "grant", slug, "--to", "bo@example.com", "--role", "editor");
  await meanwhile(() => { link().roles!.shift(); }, "grant", slug, "--to", ben, "--role", "editor");
  expect(roles(server, slug)).toEqual([[account("bo@example.com"), "commenter"]]);
});

const lost: [string, Options][] = [
  ["closed", { after: method => { if (method !== "GET") throw new TypeError("socket closed"); } }],
  ["gateway", { intercept: method => method === "GET" ? undefined : new Response("", { status: 502 }) }],
  ["empty", { intercept: method => method === "GET" ? undefined : Response.json({}) }],
];
it.for(lost)("never calls a lost answer done: %s", async ([, options], { server }) => {
  for (const args of [["grant", "--to=bo@example.com", "--role=viewer"], ["grant", "--to=" + ben, "--role=editor"], ["revoke", "--from=" + ben]]) {
    const slug = await publish(server, [one("viewer")]), { code, value, error } = await as(server, options)(args[0], slug, ...args.slice(1), "--yes", "--json");
    expect([code, value], args.join(" ")).toEqual([1, undefined]);
    expect(error).toMatchObject({ message: expect.stringContaining("may have been saved"), next: expect.stringMatching(new RegExp(` access people ${slug}$`)) });
    expect(error.message).not.toMatch(forbidden);
    expect(writes(server).length).toBeLessThanOrEqual(1);
  }
});

it("refuses in our own words what the server would refuse", async ({ server }) => {
  const mine = await publish(server, [one("viewer")]), ownerless = await publish(server);
  server.state.sites.get(ownerless)!.owner = null;
  for (const slug of [mine, ownerless]) for (const args of [["grant", slug, "--to", ben, "--role", "editor"], ["revoke", slug, "--from", ben], ["roles", slug]]) {
    if (slug === mine) server.state.takenDown.add(slug);
    const { code, out, err } = await as(server, { token: slug === mine ? server.token(ann) : undefined, ask: never })(...args);
    expect([code, out, err], args.join(" ")).toEqual([1, "", expect.stringMatching(/taken down[^]*without an owner/)]);
    expect(err).not.toMatch(forbidden);
  }
  server.state.takenDown.clear();
  // The person leaves the workspace while the question is open.
  const late = await as(server, { ask: async () => { server.state.people = []; return "yes"; } })("grant", mine, "--to", "bo@example.com", "--role", "editor");
  expect(late).toMatchObject({ code: 1, out: "", err: expect.stringContaining("the server refused it") });
  expect(late.err).not.toMatch(forbidden);
});

it("access roles, managed, people search and audit only read", async ({ server }) => {
  const slug = await publish(server, [one("editor")]), others = await Promise.all([publish(server), publish(server)]);
  server.state.mainLinks.get(slug)!.roles = [{ id: "role_0", ...one("editor") }];
  const { value } = await as(server)("roles", slug, "--json");
  expect(value.roles.map((row: { role: string; to: string[] }) => [row.role, row.to])).toEqual([...["viewer", "commenter", "editor"].map(role => [role, ["person", "workspace", "everyone"]]), ["admin", ["person", "workspace"]]]);
  const editor = await as(server, { token: server.token(ben) })("roles", slug);
  expect(editor.out).toMatch(/^viewer \(for person, workspace, everyone\): open it\n[^]*edit it, give and remove the roles[^]*guests and people without an account can only read[^]*The role admin: only its owner/);
  expect((await as(server)("roles", slug)).out).toMatch(/\nadmin \([^\n]*comments on every independent link[^\n]*access managed\n[^]*The role admin: only its owner/);

  const first = await as(server)("managed", "--json");
  expect([first.value.artifacts.map((row: { slug: string }) => row.slug), first.value.nextCursor, first.err]).toEqual([[slug, others[0]], "2", expect.stringContaining("access managed --cursor=2 --json")]);
  expect((await as(server)("managed", "--cursor", "2", "--json")).value).toMatchObject({ artifacts: [{ slug: others[1], workspaceId: "ws_design" }], nextCursor: null });
  expect((await as(server, { token: server.token(ben) })("managed")).out).toBe("No artifact found that you manage.");
  expect((await as(server)("managed")).out).not.toMatch(controls);

  server.state.people.push({ id: "account_claims", email: "boss@example.com", name: "Bea", confirmed: false });
  expect((await as(server, {}, "people")("search", "be", "--json")).value).toEqual({ people: [{ id: account(ben), name: "ben", email: ben }, { id: "account_claims", name: "Bea", email: null }], moreMayExist: false });

  server.state.activity.set(slug, [{ id: "adm_1", action: "site.take_down", at: 86_400_000, reason: nasty }]);
  const log = await as(server, {}, "audit")(slug, "--json");
  expect(log.value).toEqual({ slug, records: [{ id: "adm_1", at: 86_400_000, action: "artifact.take_down", reason: nasty }], olderRecordsExist: false });
  expect((await as(server, {}, "audit")(slug)).out).not.toMatch(controls);
  expect((await as(server)("explain", slug)).out).toMatch(new RegExp(`with a role: 1\\. See them: reslope [^\\n]*access people ${slug}`));
  expect(writes(server)).toEqual([]);
});

it("a change names permissions of a newer server that this version does not know", async ({ server }) => {
  const slug = await publish(server, [one("viewer")]);
  const roles = vi.spyOn(ReslopeClient.prototype, "roles").mockResolvedValue({ roles: [{ id: "viewer", permissions: ["site.read", "site.old"] }, { id: "editor", permissions: ["site.read", "site.new"] }] });
  try {
    const { value } = await as(server)("grant", slug, "--to", ben, "--role", "editor", "--dry-run", "--json");
    expect([value.gained, value.lost]).toEqual([[expect.stringContaining("(site.new)")], [expect.stringContaining("(site.old)")]]);
  } finally { roles.mockRestore(); }
});
