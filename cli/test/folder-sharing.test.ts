import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { opensFurther } from "../src/audience.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = Omit<NonNullable<Parameters<typeof administrator>[1]>, "token">;
const email = "ann@example.com", me = "account_" + email;
const folders = (server: FakeServer, options: Options = {}) => administrator(server, { ...options, token: server.token(email) }, "folders");
async function publish(server: FakeServer, titles: string[], owner = email) {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }), slugs: string[] = [];
  for (const title of titles) slugs.push((await c.createPaste("<p>Tide</p>", title)).slug);
  server.state.requests = [];
  return slugs;
}
const follow = (server: FakeServer, slug: string, source: string, audience: string, comments = true) => server.state.followed.set(slug, { source, audience, comments });
const changes = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").length;
const scope = (server: FakeServer, id = "fld_a") => server.state.scopes.get(id);
/** Four artifacts in a folder: one follows the defaults, two were set by hand, and one belongs to somebody else. */
async function fixture(server: FakeServer) {
  const [plain, hidden, open] = await publish(server, ["Plain", nasty, "Open"]), [foreign] = await publish(server, ["Foreign"], "ben@example.com");
  server.state.filing.set(me, { folders: [{ id: "fld_a", name: "Atlases", createdAt: 1 }], assign: Object.fromEntries([plain, hidden, open, foreign].map(slug => [slug, "fld_a"])) });
  follow(server, hidden, "manual", "private");
  follow(server, open, "manual", "public");
  return { plain, hidden, open, foreign };
}
/** Does this in place of the change that has a confirmation; with `after`, when the server has done it. */
function atChange(server: FakeServer, then: () => Response | void, after = false) {
  let calls = 0;
  const hook = (method: string) => { if (method === "POST" && ++calls === 2) return then(); };
  return folders(server, after ? { after: hook } : { intercept: hook });
}
const dropped = () => { throw new TypeError("socket closed"); };

it("share shows every change first, names what was set by hand, and sends the confirmation of that preview", async ({ server }) => {
  const { plain, hidden, open, foreign } = await fixture(server), asked: string[] = [];
  const preview = (await folders(server)("share", "fld_a", "--audience", "login", "--comments", "off", "--dry-run", "--json")).value;
  expect(preview).toMatchObject({ folderId: "fld_a", folder: "Atlases", shared: true, audience: "login", comments: false, link: null, changed: true, dryRun: true, before: { shared: false, audience: null, link: null },
    changing: 3, openToMore: 2, unchanged: 0, notIncluded: 1 });
  expect(preview.setByHand.sort()).toEqual([hidden, open].sort());
  expect(preview.artifacts.find((row: { slug: string }) => row.slug === open)).toEqual({ slug: open, title: "Open", workspace: "Design", changed: true, openToMore: false,
    before: { audience: "public", comments: true, source: "manual", sourceName: null }, after: { audience: "login", comments: false, source: "folder", sourceName: "Atlases" } });
  expect(JSON.stringify(preview)).not.toContain(foreign);
  expect(scope(server)).toBeUndefined();

  const reply = (word: string) => folders(server, { ask: async question => { asked.push(question); return word; } });
  expect(await reply("no")("share", "fld_a", "--audience", "login")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect([scope(server), changes(server)]).toEqual([undefined, 2]);
  expect(asked[0]).toMatch(new RegExp(`^Share the folder "Atlases" \\(fld_a\\): signed-in people, comments on\\?\\nArtifacts whose access or comments change: 3\\. Open to more people than before: 2\\.\\nSet by hand before, which this replaces \\(2\\):\\n`));
  expect(asked[0]).toContain(`  ${plain} "Plain": private, comments on (follows your sharing defaults) -> signed-in people, comments on (follows the folder "Atlases"); open to more people`);
  expect(asked[0]).toMatch(/Not included[^\n]*: 1\n[^]*can usually edit it too[^]*put into the folder follow it too/);
  expect(asked[0]).not.toMatch(controls);

  const shared = await reply("yes")("share", "fld_a", "--audience", "login");
  expect(shared.out).toContain(`${server.url}/c/${scope(server)!.token}`);
  expect(shared.out).toContain(`${plain} "Plain"`);
  expect(shared.out).not.toMatch(controls);
  expect(server.state.followed.get(hidden)).toEqual({ source: "fld_a", audience: "login", comments: true });
  expect(server.state.followed.has(foreign)).toBe(false);
});

it("share needs a yes and, to start, an audience; a repeat sends nothing", async ({ server }) => {
  await fixture(server);
  for (const args of [["share", "fld_a", "--audience", "login"], ["unshare", "fld_a"]]) for (const json of [[], ["--json"]]) expect((await folders(server)(...args, ...json)).code).toBe(2);
  expect(server.state.requests).toEqual([]);
  expect(await folders(server)("share", "fld_a", "--audience", "everyone", "--yes", "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect(await folders(server)("share", "fld_a", "--yes", "--json")).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringContaining("--audience private, team, login, unlisted, public") } });
  expect(await folders(server)("share", "fld_x", "--audience", "login", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("fld_x") } });
  expect(changes(server)).toBe(0);
  expect(await folders(server)("share", "fld_a", "--audience", "unlisted", "--yes", "--json")).toMatchObject({ code: 0, value: { audience: "unlisted", comments: true, changed: true } });
  expect(changes(server)).toBe(2);
  for (const args of [["--audience", "unlisted"], ["--comments", "on"], []]) expect((await folders(server)("share", "fld_a", ...args, "--yes", "--json")).value).toMatchObject({ changed: false, shared: true, audience: "unlisted", link: expect.stringContaining("/c/") });
  expect(changes(server)).toBe(2);
});

it("a change of a shared folder keeps what is not named, its link, and what was set by hand since", async ({ server }) => {
  const { plain, hidden } = await fixture(server), cli = folders(server);
  const { link } = (await cli("share", "fld_a", "--audience", "login", "--comments", "off", "--yes", "--json")).value;
  follow(server, hidden, "manual", "private");
  expect((await cli("share", "fld_a", "--audience", "public", "--yes", "--json")).value).toMatchObject({ audience: "public", comments: false, link, before: { shared: true, audience: "login", comments: false, link }, unchanged: 1, setByHand: [], openToMore: 2 });
  expect([server.state.followed.get(plain)?.audience, server.state.followed.get(hidden)?.audience]).toEqual(["public", "private"]);
  expect((await cli("share", "fld_a", "--comments", "on", "--yes")).out).toMatch(/^Change the sharing of the folder "Atlases" \(fld_a\): public, comments on\n[^]*Open to more people than before: 0\./);
});

it("unshare shows what follows then, also when that is more open, and a new start makes a new link", async ({ server }) => {
  const { plain } = await fixture(server), cli = folders(server);
  expect((await cli("unshare", "fld_a", "--yes", "--json")).value).toMatchObject({ changed: false, shared: false, link: null });
  expect(changes(server)).toBe(0);
  const { link } = (await cli("share", "fld_a", "--audience", "team", "--yes", "--json")).value;
  server.state.sharingDefault = { audience: "anyone", comments: false };
  const { out } = await cli("unshare", "fld_a", "--dry-run");
  expect(out).toMatch(/^Nothing was changed\. This would happen:\nStop sharing the folder[^]*stops working for good/);
  expect(out).toContain(`${plain} "Plain": members of the workspace "Design", comments on (follows the folder "Atlases") -> anyone with the link, comments off (follows your sharing defaults); open to more people`);
  expect(out).not.toMatch(/private/);
  expect(scope(server)!.enabled).toBe(true);
  expect((await cli("unshare", "fld_a", "--yes", "--json")).value).toMatchObject({ changed: true, shared: false, audience: null, link: null, before: { audience: "team", link }, openToMore: 3 });
  expect(server.state.followed.get(plain)).toEqual({ source: "default", audience: "anyone", comments: false });
  expect((await cli("share", "fld_a", "--audience", "private", "--yes", "--json")).value.link).not.toBe(link);
});

it("the library is shared as all, and a shared folder in it counts first", async ({ server }) => {
  const { plain, hidden, open } = await fixture(server), [loose] = await publish(server, ["Loose"]), cli = folders(server);
  await cli("share", "fld_a", "--audience", "private", "--yes");
  const { value } = await cli("share", "all", "--audience", "login", "--yes", "--json");
  expect(value).toMatchObject({ folderId: null, folder: null, shared: true, unchanged: 3, artifacts: [{ slug: loose, after: { source: "all" } }] });
  follow(server, open, "manual", "public");
  expect((await cli("sharing", "all", "--json")).value).toEqual({ folderId: null, folder: null, shared: true, audience: "login", comments: true, link: value.link,
    artifacts: 4, following: 1, setByHand: 1, followingFolder: 2, followingOther: 0, notIncluded: 0 });
  // Out of the shared folder, they follow the shared library.
  expect((await cli("unshare", "fld_a", "--yes", "--json")).value.artifacts.map((row: { slug: string; after: object }) => [row.slug, row.after])).toEqual([plain, hidden].map(slug => [slug, { audience: "login", comments: true, source: "all", sourceName: null }]));
});

it("sharing says who, the link and what follows it, in plain words", async ({ server }) => {
  const { open } = await fixture(server), cli = folders(server);
  expect((await cli("sharing", "fld_a", "--json")).value).toEqual({ folderId: "fld_a", folder: "Atlases", shared: false, audience: null, comments: null, link: null,
    artifacts: 3, following: 0, setByHand: 2, followingFolder: 0, followingOther: 1, notIncluded: 1 });
  await cli("share", "fld_a", "--audience", "unlisted", "--yes");
  follow(server, open, "manual", "public");
  expect((await cli("sharing", "fld_a")).out.split("\n")).toEqual(['Shared: the folder "Atlases" (fld_a)', "Who can open what follows it: anyone with the link, comments on", expect.stringContaining(server.url + "/c/"),
    "Artifacts: 3", "  follow it: 2", "  set by hand: 1", "  follow your whole library or your sharing defaults: 0", expect.stringMatching(/^Never included.*other people: 1$/)]);
  expect(await cli("sharing", "fld_x", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("team is refused before anything is sent when the account has no organization", async ({ server }) => {
  await fixture(server);
  server.state.organization = false;
  expect(await folders(server)("share", "fld_a", "--audience", "team", "--yes", "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("login") } });
  expect(changes(server)).toBe(0);
});

it("a change meanwhile is exit 4, and nothing is changed", async ({ server }) => {
  const { hidden } = await fixture(server);
  expect(await atChange(server, () => { follow(server, hidden, "manual", "login"); })("share", "fld_a", "--audience", "public", "--yes", "--json")).toMatchObject({ code: 4, value: undefined,
    error: { message: expect.stringMatching(/^Nothing was changed\..*look again/), next: expect.stringMatching(/ folders sharing fld_a$/) } });
  expect(scope(server)).toBeUndefined();
});

it("an empty folder ID never means the library, and sends nothing", async ({ server }) => {
  await fixture(server);
  for (const target of ["", "  "]) for (const args of [["sharing", target], ["share", target, "--audience", "public", "--yes"], ["unshare", target, "--yes"]])
    expect(await folders(server)(...args, "--json"), args[0]).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("write all") } });
  expect(server.state.requests).toEqual([]);
});

it("stops with exit 4 when the sharing was stopped or changed between reading it and the preview", async ({ server }) => {
  const { hidden } = await fixture(server), cli = folders(server);
  await cli("share", "fld_a", "--audience", "public", "--yes");
  follow(server, hidden, "manual", "private");
  for (const [args, change] of [[["share", "fld_a", "--comments", "off"], { enabled: false, revision: 2 }], [["share", "fld_a", "--comments", "off"], { audience: "private", revision: 3 }], [["unshare", "fld_a"], { enabled: true, revision: 4 }]] as const) {
    let done = false;
    server.state.requests = [];
    const meanwhile = folders(server, { intercept: method => { if (method === "POST" && !done) { done = true; Object.assign(scope(server)!, change); } } });
    if (!scope(server)!.enabled) scope(server)!.enabled = true;
    expect(await meanwhile(...args, "--yes", "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/^Nothing was changed\./), next: expect.stringMatching(/ folders sharing fld_a$/) } });
    expect(changes(server)).toBe(1);
  }
  expect(server.state.followed.get(hidden)).toEqual({ source: "manual", audience: "private", comments: true });
});

it("says before and after that the link also shows what is more open than the audience", async ({ server }) => {
  await fixture(server);
  await folders(server)("share", "fld_a", "--audience", "unlisted", "--yes");
  const text = /The link shows each person everything in it that they can open, also artifacts that are open to more people/;
  expect((await folders(server)("share", "all", "--audience", "private", "--dry-run", "--json")).value).toMatchObject({ unchanged: 3, effects: expect.arrayContaining([expect.stringMatching(text)]) });
  for (const args of [["--audience", "private"], ["--comments", "off"]]) expect((await folders(server)("share", "all", ...args, "--yes")).out).toMatch(text);
  expect((await folders(server)("unshare", "all", "--yes")).out).not.toMatch(text);
});

it("a lost answer is never reported as done, also when the server has done it", async ({ server }) => {
  await fixture(server);
  const start = ["share", "fld_a", "--audience", "login", "--yes", "--json"], stop = ["unshare", "fld_a", "--yes", "--json"];
  for (const args of [start, stop]) {
    for (const [reply, after] of [[() => new Response("", { status: 502 })], [() => Response.json({})], [dropped, true]] as const) {
      const { code, value, error } = await atChange(server, reply, after)(...args);
      expect([code, value]).toEqual([1, undefined]);
      expect(error).toMatchObject({ message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ folders sharing fld_a$/) });
      expect(error.message).not.toMatch(/\b(rerun|site|tenant|scope)\b/);
    }
    expect(scope(server)!.enabled).toBe(args === start);
  }
});

it("gives no link of a sharing that somebody changed right after", async ({ server }) => {
  await fixture(server);
  let posts = 0;
  const cli = folders(server, { after: method => { if (method === "POST" && ++posts === 2) scope(server)!.audience = "public"; } });
  expect(await cli("share", "fld_a", "--audience", "private", "--yes", "--json")).toMatchObject({ code: 0, value: { audience: "private", link: null, notChecked: expect.stringContaining("changed it since") } });
});

it("a saved sharing whose link cannot be read is still reported as saved", async ({ server }) => {
  await fixture(server);
  let saved = 0;
  const cli = folders(server, { intercept: (method, url) => { if (method === "POST") saved++; else if (saved === 2 && url.pathname.endsWith("/scopes")) return Response.json({ error: "busy" }, { status: 500 }); } });
  expect(await cli("share", "fld_a", "--audience", "login", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: true, link: null, notChecked: expect.stringMatching(/was saved, but its link could not be read.*folders sharing fld_a/) } });
});

it("reads what more than a hundred artifacts follow in several calls", async ({ server }) => {
  const slugs = await publish(server, Array.from({ length: 130 }, (_, i) => "Tide " + i));
  for (const slug of slugs) follow(server, slug, "manual", "private");
  expect((await folders(server)("share", "all", "--audience", "login", "--dry-run", "--json")).value).toMatchObject({ changing: 130, openToMore: 130, setByHand: { length: 130 } });
});

it("a passcode or an unknown audience counts as open to more people when in doubt", () => {
  for (const [before, after, more] of [["private", "tenant", true], ["tenant", "private", false], ["login", "tenant", false], ["passcode", "login", true], ["passcode", "private", false], ["anyone", "passcode", false], ["public", "anyone", false], ["login", "new", true]] as const)
    expect(opensFurther(before, after), `${before} -> ${after}`).toBe(more);
});
