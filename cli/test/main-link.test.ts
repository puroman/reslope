import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = NonNullable<Parameters<typeof administrator>[1]>;
const email = "ann@example.com";
const access = (server: FakeServer, options: Options = {}) => administrator(server, { token: server.token(email), ...options }, "access");
async function publish(server: FakeServer, title = nasty, owner = email) {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }).createPaste("<p>Tide</p>", title);
  server.state.requests = [];
  return slug;
}
const share = (server: FakeServer, slug: string, source: string, audience: string, comments = true) => server.state.followed.set(slug, { source, audience, comments });
const follows = (server: FakeServer, slug: string, source: string, audience: string, comments = true) => server.state.followable.set(slug, { source, audience, comments });
function protect(server: FakeServer, slug: string) {
  share(server, slug, "manual", "passcode");
  server.state.mainLinks.set(slug, { revision: 3, passcode: "ABC234" });
}
const at = (server: FakeServer, slug: string) => server.state.followed.get(slug);
const code = (server: FakeServer, slug: string) => server.state.mainLinks.get(slug)?.passcode;
const puts = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").length;
/** Loses the answer, or gives a broken one, when the server has saved the change or before. */
const lost: [string, Options][] = [
  ["closed", { after: method => { if (method === "PUT") throw new TypeError("socket closed"); } }],
  ["gateway", { intercept: method => method === "PUT" ? new Response("", { status: 502 }) : undefined }],
  ["empty", { intercept: method => method === "PUT" ? Response.json({}) : undefined }],
  ["broken", { intercept: method => method === "PUT" ? new Response("{\"policy\":{\"audience\":\"passcode\"},\"passcode\":\"QX7K99\",}") : undefined }],
];
const forbidden = /\b(sites?|tenants?|scopes?)\b/i;

it("access set gives one artifact a passcode, in a private file and nowhere else", async ({ server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt"), asked: string[] = [], args = ["set", slug, "--audience", "passcode", "--out", file];
  const preview = await access(server)(...args, "--dry-run", "--json");
  expect(preview.value).toMatchObject({ slug, changed: true, dryRun: true, openToMore: true, before: { audience: "private", source: "default" }, after: { audience: "passcode", comments: true, source: "manual" } });
  expect([puts(server), existsSync(file)]).toEqual([0, false]);
  const answering = (word: string) => access(server, { ask: async question => { asked.push(question); return word; } });
  expect(await answering("no")(...args)).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/private, comments on \(from the sharing defaults of its owner\) -> people with the passcode, comments on \(set by hand\); open to more people\n/);
  expect(asked[0]).not.toMatch(controls);
  expect([puts(server), existsSync(file)]).toEqual([0, false]);

  const done = await answering("yes")(...args);
  expect(done).toMatchObject({ code: 0, err: "", out: expect.stringContaining("The passcode is in " + file) });
  expect(at(server, slug)).toEqual({ audience: "passcode", comments: true, source: "manual" });
  expect([readFileSync(file, "utf8"), statSync(file).mode & 0o777]).toEqual([code(server, slug) + "\n", 0o600]);
  expect(done.out).not.toContain(code(server, slug));

  // It is so already: nothing is sent, and the file still gets the passcode.
  const again = await access(server)(...args.slice(0, -1), join(dir, "two.txt"), "--yes", "--json");
  expect(again.value).toMatchObject({ changed: false, audience: "passcode", passcodeFile: join(dir, "two.txt") });
  expect(again.out).not.toContain(code(server, slug));
  expect([puts(server), readFileSync(join(dir, "two.txt"), "utf8")]).toEqual([1, code(server, slug) + "\n"]);
  const quiet = await access(server)("set", slug, "--audience", "passcode", "--comments", "off", "--show-passcode", "--yes", "--json");
  expect(quiet.value).toMatchObject({ changed: true, openToMore: false, passcode: code(server, slug), after: { comments: false } });
});

it("wrong options and an existing file end before anything is sent", async ({ server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt"), out = ["--out", file];
  protect(server, slug);
  writeFileSync(file, "mine");
  for (const args of [["set", slug, "--audience", "passcode", "--yes"], ["set", slug, "other", "--audience", "passcode", "--show-passcode", "--yes"], ["set", slug, "--audience", "passcode", "--yes", ...out],
    ["set", slug, "--audience", "login", "--show-passcode", "--yes"], ["set", slug, "--audience", "passcode", "--show-passcode", "--discover", "--yes"], ["set", slug, "--audience", "passcode", "--show-passcode"],
    ["passcode", slug], ["passcode", slug, ...out], ["passcode", slug, "--reset", "--yes", ...out], ["passcode", slug, "--reset", "--yes"], ["passcode", slug, "--reset", "--show-passcode"], ["passcode", slug, "--show-passcode", "--yes"],
    ["passcode", slug, "--show-passcode", "--dry-run"], ["passcode", slug, "--out", ""], ["passcode", slug, "--out", dir], ...["/", "/new/"].flatMap(end => [["passcode", slug, "--reset", "--yes", "--out", dir + end], ["set", slug, "--audience", "passcode", "--yes", "--out", dir + end]]), ["follow", slug], ["stop", slug]])
    expect(await access(server)(...args, "--json"), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect((await access(server)("passcode", slug, "--reset", "--yes", "--out", join(dir, "nowhere", "code.txt"), "--json")).code).toBe(1);
  expect([server.state.requests, readFileSync(file, "utf8"), code(server, slug)]).toEqual([[], "mine", "ABC234"]);
});

it("access passcode reads it, and says so when there is none", async ({ server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt");
  protect(server, slug);
  expect(await access(server)("passcode", slug, "--show-passcode")).toMatchObject({ code: 0, out: "Passcode: ABC234" });
  expect((await access(server)("passcode", slug, "--show-passcode", "--json")).value).toEqual({ slug, passcode: "ABC234" });
  const filed = await access(server)("passcode", slug, "--out", file, "--json");
  expect([filed.value, readFileSync(file, "utf8")]).toEqual([{ slug, passcodeFile: file }, "ABC234\n"]);
  // The server can still hold a passcode while the link is closed.
  share(server, slug, "manual", "private");
  const none = await access(server)("passcode", slug, "--show-passcode", "--json");
  expect(none).toMatchObject({ code: 1, value: undefined, error: { code: "no_passcode", message: expect.stringContaining("Its main link is for: private") } });
  expect([none.err.includes("ABC234"), puts(server)]).toEqual([false, 0]);
});

it("--reset replaces the passcode, and says that the old one ends at once", async ({ server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt");
  protect(server, slug);
  expect((await access(server)("passcode", slug, "--reset", "--dry-run", "--show-passcode", "--json")).out).not.toContain("ABC234");
  expect(code(server, slug)).toBe("ABC234");
  const { value, out } = await access(server)("passcode", slug, "--reset", "--yes", "--out", file, "--json");
  expect(value).toMatchObject({ changed: true, openToMore: false, passcodeFile: file, effects: [expect.stringContaining("at once, also for people who have entered it already")] });
  expect(code(server, slug)).not.toBe("ABC234");
  expect(readFileSync(file, "utf8")).toBe(code(server, slug) + "\n");
  expect(out).not.toMatch(new RegExp(`ABC234|${code(server, slug)}`));
});

it("a passcode that cannot be written is still valid, and the command that reads it is named", async ({ server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt");
  protect(server, slug);
  const { code: exit, value, error, err } = await access(server, { after: method => { if (method === "PUT") writeFileSync(file, "somebody else"); } })("passcode", slug, "--reset", "--yes", "--out", file, "--json");
  expect([exit, value.changed, value.passcodeFile]).toEqual([5, true, null]);
  expect(error).toMatchObject({ code: "partly_done", message: expect.stringMatching(/^The change is saved, but[^]*access passcode/), next: expect.stringMatching(new RegExp(`access passcode --out=passcode.txt ${slug}$`)) });
  expect([err.includes(code(server, slug)!), readFileSync(file, "utf8")]).toEqual([false, "somebody else"]);
});

it("access follow shows what it will apply, and sends exactly that", async ({ server }) => {
  const slug = await publish(server);
  protect(server, slug);
  follows(server, slug, "fld_a", "login", false);
  const preview = (await access(server)("follow", slug, "--dry-run", "--json")).value;
  expect(preview).toMatchObject({ dryRun: true, openToMore: true, before: { audience: "passcode" }, after: { audience: "login", comments: false, source: "folder", sourceName: "Atlases" } });
  expect(preview.effects.join("\n")).toMatch(/passcode stops working for good[^]*later change[^]*can also edit it/);
  expect(code(server, slug)).toBe("ABC234");
  // The folder is shared with others while the question is open.
  const meanwhile = access(server, { ask: async () => { follows(server, slug, "fld_a", "public"); return "yes"; } });
  expect(await meanwhile("follow", slug)).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed/) });
  expect([at(server, slug)?.audience, puts(server)]).toEqual(["passcode", 1]);
  follows(server, slug, "", "private");
  expect((await access(server)("follow", slug, "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: false, after: { audience: "private", source: "all" } });
  expect((await access(server)("follow", slug, "--yes", "--json")).value).toMatchObject({ changed: false, source: "all" });
  expect(puts(server)).toBe(2);
});

it("access follow never opens further on a server that cannot compare", async ({ server }) => {
  const slug = await publish(server);
  server.state.features = [];
  share(server, slug, "manual", "private");
  follows(server, slug, "fld_a", "login");
  expect(await access(server)("follow", slug, "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "server_too_old", message: expect.stringContaining("follows the folder \"Atlases\"") } });
  expect(puts(server)).toBe(0);
  share(server, slug, "manual", "public");
  expect((await access(server)("follow", slug, "--yes", "--json")).value).toMatchObject({ after: { audience: "login" }, effects: expect.arrayContaining([expect.stringContaining("too old to compare")]) });
});

it("access stop counts what ends for good, and only whoever may stop can start it", async ({ server }) => {
  const slug = await publish(server), c = new ReslopeClient({ baseUrl: server.url, token: server.token(email) }), asked: string[] = [];
  share(server, slug, "fld_a", "public");
  await c.createShare(slug, { policy: "public" });
  server.state.mainLinks.set(slug, { revision: 0, roles: [{ subject_type: "user", role: "editor" }, { subject_type: "tenant", role: "viewer" }] });
  server.state.requests = [];
  expect(await access(server, { token: server.token("ben@example.com") })("stop", slug, "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("only its owner") } });
  expect(puts(server)).toBe(0);
  const { value } = await access(server)("stop", slug, "--dry-run", "--json");
  expect(value).toMatchObject({ dryRun: true, linksEnded: 1, rolesRemoved: 2, openToMore: false, after: { audience: "private", comments: false, source: "manual" } });
  expect((await access(server, { ask: async question => { asked.push(question); return "yes"; } })("stop", slug)).code).toBe(0);
  expect(asked[0]).toMatch(/stop working: 1\nPeople and groups that lose their role: 2\nThese links and roles do not come back[^\n]*\nThen only the owner, administrators of its workspace and administrators of the server can open it\.\n/);
  expect([at(server, slug)?.audience, server.state.shares[0].revoked, server.state.mainLinks.get(slug)?.roles]).toEqual(["private", true, []]);
  expect((await access(server)("stop", slug, "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(puts(server)).toBe(1);
});

it("a taken-down artifact and one of somebody else are refused before the question, in our words", async ({ server }) => {
  const mine = await publish(server), foreign = await publish(server, "Foreign", "ben@example.com"), ask = async () => { throw new Error("asked"); };
  protect(server, mine);
  server.state.takenDown.add(mine);
  for (const [slug, why] of [[mine, /taken down/], [foreign, /you may not manage/], ["nowhere", /it is not there/]] as const)
    for (const args of [["set", slug, "--audience", "passcode", "--comments", "off", "--show-passcode"], ["passcode", slug, "--reset", "--show-passcode"], ["follow", slug], ["stop", slug]]) {
      const { code, out, err } = await access(server, { ask })(...args);
      expect([code, out, err], args.join(" ")).toEqual([1, "", expect.stringMatching(why)]);
      expect(err).not.toMatch(forbidden);
    }
  expect(puts(server)).toBe(0);
  // Reading changes nothing, so it stays possible.
  expect((await access(server)("passcode", mine, "--show-passcode")).out).toContain("ABC234");
});

it.for(lost)("never calls a lost answer done: %s", async ([, options], { server, dir }) => {
  const slug = await publish(server), file = join(dir, "code.txt");
  protect(server, slug);
  for (const args of [["set", slug, "--audience", "passcode", "--comments", "off", "--out", file], ["passcode", slug, "--reset", "--out", file], ["follow", slug], ["stop", slug]]) {
    protect(server, slug);
    server.state.requests = [];
    const { code: exit, value, error, err } = await access(server, options)(...args, "--yes", "--json");
    expect([exit, value, existsSync(file)], args.join(" ")).toEqual([1, undefined, false]);
    expect(error).toMatchObject({ message: expect.stringContaining("may have been saved"), next: expect.stringMatching(new RegExp(` access explain ${slug}$`)) });
    expect(err).not.toMatch(/ABC234|QX7K/);
    expect(err).not.toMatch(forbidden);
    expect(puts(server)).toBeLessThanOrEqual(1);
  }
});

it("exit 4 and nothing sent again when the link changed meanwhile", async ({ server }) => {
  const slug = await publish(server);
  for (const args of [["set", slug, "--audience", "passcode", "--comments", "off", "--show-passcode"], ["passcode", slug, "--reset", "--show-passcode"], ["stop", slug]]) {
    protect(server, slug);
    server.state.requests = [];
    const ask = async () => { server.state.mainLinks.get(slug)!.revision++; return "yes"; };
    expect(await access(server, { ask })(...args), args.join(" ")).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed/) });
    expect([puts(server), code(server, slug)]).toEqual([1, "ABC234"]);
  }
});

it("access explain says what I may do and why, for the owner, a role, the link and a taken-down one", async ({ server }) => {
  const slug = await publish(server), as = (who: string, ...more: string[]) => access(server, { token: server.token(who) })("explain", slug, ...more);
  protect(server, slug);
  server.state.mainLinks.get(slug)!.roles = [{ subject_type: "tenant", role: "editor" }];
  const own = await as(email, "--json");
  expect(own.value).toMatchObject({ slug, owner: true, why: ["You own it."], may: { read: true, comment: true, edit: true, changeAccess: true, managePeople: true, stopSharing: true, delete: true },
    comments: { read: true, write: true }, mainLink: { audience: "passcode", comments: true, source: "manual", independentLinks: 0, roles: 1 } });
  expect(own.out).not.toContain("ABC234");
  expect((await as("ben@example.com", "--json")).value).toMatchObject({ owner: false, why: ["Everyone in its workspace has the role editor."], roles: [{ role: "editor", through: "workspace" }], may: { edit: true, stopSharing: false, delete: false } });
  server.state.mainLinks.get(slug)!.roles = [];
  share(server, slug, "manual", "login", false);
  const reader = await as("ben@example.com", "--json");
  expect(reader.value).toMatchObject({ why: ["Its main link lets you in: signed-in people."], may: { read: true, comment: false, edit: false, changeAccess: false }, mainLink: { audience: "login" } });
  expect(reader.value.mainLink).toEqual({ audience: "login" });
  expect(await access(server)("explain", "nowhere", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: "nowhere: it is not there, or you cannot open it" } });
  server.state.takenDown.add(slug);
  const down = await as(email);
  expect(down.out).toMatch(/You own it\.\nNothing can be changed now: it is taken down[^]*Edit it: no/);
  expect(down.out).not.toMatch(controls);
  expect(down.out).not.toMatch(forbidden);
  expect(puts(server)).toBe(0);
});

it("access explain asks for the rights in the discussion of the link that it was called with", async ({ server }) => {
  const slug = await publish(server), c = new ReslopeClient({ baseUrl: server.url, token: server.token(email) }), first = server.state.sites.get(slug)!.versions[0].id;
  const { token: now } = await c.createShare(slug, { policy: "public", mode: "comment" }), { token: old, share: { id } } = await c.createShare(slug, { policy: "public", mode: "comment", versionId: first }), { token: view } = await c.createShare(slug, { policy: "public" });
  const page = server.state.sites.get(slug)!;
  page.versions.push({ ...page.versions[0], id: "ver_newer" });
  const asked: string[] = [], as = (share: string, options: Options = {}) => {
    vi.stubEnv("RESLOPE_SHARE_TOKEN", share);
    return access(server, { token: server.token("ben@example.com"), after: (_, url) => { if (url.pathname.endsWith("/comments/permissions")) asked.push(url.search); }, ...options })("explain", slug, "--json");
  };
  for (const share of [now, old]) expect((await as(share)).value).toMatchObject({ may: { read: true, comment: true, edit: false }, comments: { read: true, write: true }, why: [expect.stringMatching(/^The independent link of this call lets you in/)], mainLink: { audience: "private" } });
  expect(asked[1]).toBe(`?versionId=${first}&shareId=${id}`);
  // The server hides the discussion of a link that is only for reading.
  expect(await as(view)).toMatchObject({ code: 0, value: { may: { read: true, comment: null }, comments: null } });
  // Only a refusal counts as hidden.
  for (const status of [401, 500]) for (const path of ["/comments/agent-list", "/comments/permissions"])
    expect(await as(now, { intercept: (_, url) => url.pathname.endsWith(path) ? Response.json({ error: "no" }, { status }) : undefined }), path + status).toMatchObject({ code: 1, value: undefined });
});

it("access explain answers the operator token, also where the server hides the comments", async ({ server }) => {
  const slug = await publish(server), as = () => access(server, { token: undefined });
  const { value } = await as()("explain", slug, "--json");
  expect(value).toMatchObject({ why: ["This is the operator token of the server."], comments: null, may: { read: true, comment: null, edit: true, changeAccess: true, stopSharing: true, delete: true }, mainLink: { audience: "private", source: "default" } });
  expect((await as()("explain", slug)).out).toMatch(/Comment on it: the server does not say\n[^]*\nComments: the server does not say\.\n/);
  share(server, slug, "manual", "public");
  expect((await as()("explain", slug, "--json")).value).toMatchObject({ comments: { read: true, write: false }, may: { comment: false } });
});

it("access explain never names a main link that does not let me in", async ({ server }) => {
  const slug = await publish(server), as = async () => (await access(server, { token: null })("explain", slug, "--json")).value;
  // The server gives no sources to whoever has no account.
  server.state.mainLinks.set(slug, { revision: 0, roles: [{ subject_type: "everyone", role: "viewer" }] });
  for (const [audience, words] of [["private", "private"], ["passcode", "people with the passcode"], ["login", "signed-in people"]]) {
    share(server, slug, "manual", audience);
    expect((await as()).why, audience).toEqual([`The server does not name the reason. It is not the main link (${words}).`]);
  }
  share(server, slug, "manual", "anyone");
  expect((await as()).why[0]).toBe("Its main link lets you in: anyone with the link.");
});
