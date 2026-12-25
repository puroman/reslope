import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = Omit<NonNullable<Parameters<typeof administrator>[1]>, "token">;
const email = "ann@example.com";
const access = (server: FakeServer, options: Options = {}) => administrator(server, { ...options, token: server.token(email) }, "access");
const defaults = (server: FakeServer, options: Options = {}) => administrator(server, { ...options, token: server.token(email) }, "defaults");
async function publish(server: FakeServer, titles: string[], owner = email) {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }), slugs: string[] = [];
  for (const title of titles) slugs.push((await c.createPaste("<p>Tide</p>", title)).slug);
  server.state.requests = [];
  return slugs;
}
const follow = (server: FakeServer, slug: string, source: string, audience: string, comments = true) => server.state.followed.set(slug, { source, audience, comments });
const sent = (server: FakeServer, method: string) => server.state.requests.filter(row => row.method === method).length;
/** One from the defaults, one of a shared folder, one that is public by hand, and one of somebody else. */
async function fixture(server: FakeServer) {
  const [plain, filed, open] = await publish(server, ["Plain", nasty, "Open"]), [foreign] = await publish(server, ["Foreign"], "ben@example.com");
  follow(server, filed, "fld_a", "login");
  follow(server, open, "manual", "public");
  return { plain, filed, open, foreign };
}
const at = (server: FakeServer, slug: string) => server.state.followed.get(slug);
const dropped = () => { throw new TypeError("socket closed"); };
/** Does this in place of every call with this method from the `nth` on; with `after`, when the server has done it. */
function from(run: typeof access, server: FakeServer, wanted: string, nth: number, then: () => Response | void, after = false) {
  let calls = 0;
  const hook = (method: string) => { if (method === wanted && ++calls >= nth) return then(); };
  return run(server, after ? { after: hook } : { intercept: hook });
}

it("access set shows each artifact, the ones that open first, then changes all with that confirmation", async ({ server }) => {
  const { plain, filed, open } = await fixture(server), asked: string[] = [], slugs = [open, filed, plain];
  const preview = (await access(server)("set", ...slugs, "--audience", "login", "--comments", "off", "--dry-run", "--json")).value;
  expect(preview).toMatchObject({ changed: true, dryRun: true, changing: 3, openToMore: 1, unchanged: 0, setByHand: [open] });
  expect(preview.stopFollowing.sort()).toEqual([plain, filed].sort());
  expect(preview.artifacts.find((row: { slug: string }) => row.slug === filed)).toEqual({ slug: filed, title: nasty, changed: true, openToMore: false,
    before: { audience: "login", comments: true, source: "folder", sourceName: "Atlases" }, after: { audience: "login", comments: false, source: "manual", sourceName: null } });
  expect([at(server, plain), sent(server, "POST")]).toEqual([undefined, 1]);

  const reply = (word: string) => access(server, { ask: async question => { asked.push(question); return word; } });
  expect(await reply("no")("set", ...slugs, "--audience", "login")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect([at(server, plain), asked[0]]).toEqual([undefined, expect.stringMatching(/^Change the access of [^\n]*: signed-in people\?\nArtifacts whose access or comments change: 2\. Open to more people than before: 1\.\nOpen to more people \(1\):\n/)]);
  expect(asked[0]).toContain(`(1):\n  ${plain} "Plain": private, comments on (from your sharing defaults) -> signed-in people, comments on (follows nothing); open to more people\nThe others (1):\n  ${open} "Open": public`);
  expect(asked[0]).toMatch(new RegExp(`Staying as they are: 1\n[^]*Set by hand from now on[^\n]*: ${plain}\n[^]*Independent links`));
  expect(asked[0]).not.toMatch(controls);

  expect((await reply("yes")("set", ...slugs, "--audience", "login")).code).toBe(0);
  expect([plain, open, filed].map(slug => at(server, slug))).toEqual([{ source: "manual", audience: "login", comments: true }, { source: "manual", audience: "login", comments: true }, { source: "fld_a", audience: "login", comments: true }]);
});

it("access set works for one, sends nothing when it is so already, and needs a yes", async ({ server }) => {
  const { plain } = await fixture(server);
  for (const json of [[], ["--json"]]) expect((await access(server)("set", plain, "--audience", "login", ...json)).code).toBe(2);
  expect(server.state.requests).toEqual([]);
  expect((await access(server)("set", plain, plain, "--audience", "login", "--yes", "--json")).value).toMatchObject({ changed: true, changing: 1 });
  expect(sent(server, "POST")).toBe(2);
  expect((await access(server)("set", plain, "--audience", "login", "--comments", "on", "--yes", "--json")).value).toMatchObject({ changed: false, artifacts: [] });
  expect(sent(server, "POST")).toBe(3);
});

it("unlisted takes an artifact out of Discover, and only unlisted takes --discover", async ({ server }) => {
  const { open, plain } = await fixture(server), set = (...args: string[]) => access(server)("set", ...args, "--yes", "--json");
  expect((await set(open, "--audience", "unlisted")).value.artifacts[0]).toMatchObject({ before: { audience: "public" }, after: { audience: "unlisted" } });
  expect((await set(open, plain, "--audience", "unlisted", "--discover")).value).toMatchObject({ changing: 2, openToMore: 2 });
  expect([at(server, open)?.audience, at(server, plain)?.audience]).toEqual(["public", "public"]);
  await set(open, "--audience", "unlisted", "--no-discover");
  await set(plain, "--audience", "public");
  expect([at(server, open)?.audience, at(server, plain)?.audience]).toEqual(["anyone", "public"]);
  server.state.requests = [];
  for (const args of [["--discover"], ["--no-discover", "--comments", "on"], ["--audience", "login", "--discover"], ["--audience", "private", "--no-discover"], ["--audience", "public", "--no-discover"]])
    expect(await set(plain, ...args), args.join(" ")).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringContaining("--audience unlisted") } });
  expect(server.state.requests).toEqual([]);
});

it("an empty artifact, too many of them or no change end before anything is sent", async ({ server }) => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => "tide" + i), login = ["--audience", "login", "--yes"];
  for (const args of [["set", "", ...login], ["set", "tide", " ", ...login], ["set", ...many(13), ...login], ["set", "tide", "--yes"], ["set", "tide", "--audience", "everyone", "--yes"], ["show", ""], ["show", ...many(101)]])
    expect(await access(server)(...args, "--json"), args[0] + args.length).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
});

it("access set names the artifacts that are not there or not mine to share, and changes none", async ({ server }) => {
  const { plain, foreign } = await fixture(server);
  const { code, value, error } = await access(server)("set", plain, foreign, "nowhere", "--audience", "login", "--yes", "--json");
  expect([code, value]).toEqual([1, undefined]);
  expect(error.message).toMatch(new RegExp(`^Nothing was changed\\.\n${foreign}: you may not[^\n]*\nnowhere: it is not there$`));
  expect(at(server, plain)).toBeUndefined();
});

it("team is refused when an artifact or the account has no organization", async ({ server }) => {
  const { plain } = await fixture(server), team = ["set", plain, "--audience", "team", "--yes", "--json"];
  expect((await access(server)(...team)).value).toMatchObject({ artifacts: [{ after: { audience: "team" } }] });
  server.state.organization = false;
  expect(await access(server)(...team)).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("login") } });
});

it("access set stops with exit 4 when something changed meanwhile, and never calls a lost answer done", async ({ server }) => {
  const { plain, open } = await fixture(server), args = ["set", plain, open, "--audience", "private", "--comments", "off", "--yes", "--json"], next = expect.stringMatching(new RegExp(` access show ${plain} ${open}$`));
  expect(await from(access, server, "POST", 2, () => { follow(server, plain, "manual", "login"); })(...args)).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/^Nothing was changed\./), next } });
  expect(at(server, open)?.audience).toBe("public");
  for (const [reply, after] of [[() => new Response("", { status: 502 })], [() => Response.json({})], [dropped, true]] as const) {
    const { code, value, error } = await from(access, server, "POST", 2, reply, after)(...args);
    expect([code, value]).toEqual([1, undefined]);
    expect(error).toMatchObject({ message: expect.stringContaining("may have been saved"), next });
    expect(error.message).not.toMatch(/\b(site|tenant|scope)\b/);
  }
  expect(at(server, open)?.audience).toBe("private");
});

it("access show says who, comments and where it comes from, and names what is not mine", async ({ server }) => {
  const { plain, filed, open, foreign } = await fixture(server);
  expect((await access(server)("show", plain, filed, open, "--json")).value).toEqual({ notFound: [], artifacts: [{ slug: plain, audience: "private", comments: true, source: "default", sourceName: null },
    { slug: filed, audience: "login", comments: true, source: "folder", sourceName: null }, { slug: open, audience: "public", comments: true, source: "manual", sourceName: null }] });
  expect(await access(server)("show", open)).toMatchObject({ code: 0, out: `${open}  public, comments on (set by hand)` });
  expect(await access(server)("show", foreign, open, "constructor", "--json")).toMatchObject({ code: 5, value: { artifacts: [{ slug: open }], notFound: [foreign, "constructor"] }, error: { code: "partly_done", message: expect.stringContaining(foreign + ", constructor") } });
  expect(await access(server)("show", foreign, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: expect.stringContaining(foreign) } });
});

it("defaults show gives my own choice or the workspace's, in my default workspace or the one I name", async ({ server }) => {
  const own = { audience: "tenant", comments: false }, workspaceDefault = { audience: "private", comments: true };
  expect((await defaults(server)("show", "--json")).value).toEqual({ workspace: { id: "ws_design", name: "Design" }, ...workspaceDefault, inherited: true, workspaceDefault });
  server.state.ownDefaults.set("ws_sales", own);
  expect((await defaults(server)("show", "--workspace", "ws_sales", "--json")).value).toEqual({ workspace: { id: "ws_sales", name: "Sales" }, audience: "team", comments: false, inherited: false, workspaceDefault });
  expect((await defaults(server)("show", "--workspace", "ws_sales")).out.split("\n")).toEqual(['Workspace: "Sales" (ws_sales)', "New artifacts that you publish start with: members of the workspace, comments off", "This is your own choice. The default of the workspace: private, comments on"]);
});

it("defaults name the possible workspaces when there is none to use", async ({ server }) => {
  const possible = { value: undefined, error: { message: expect.stringMatching(/ws_design {2}Design\n {2}ws_sales {2}Sales$/) } };
  expect(await defaults(server)("show", "--workspace", "tenant_x", "--json")).toMatchObject({ code: 1, ...possible });
  server.state.home = null;
  expect(await defaults(server)("show", "--json")).toMatchObject({ code: 2, ...possible });
  server.state.home = { id: "ws_old", name: "Old", disabledAt: 1 };
  expect(await defaults(server)("set", "--audience", "private", "--json")).toMatchObject({ code: 2, ...possible });
  server.state.requests = [];
  for (const args of [["show"], ["set", "--audience", "private"], ["clear"]]) expect(await defaults(server)(...args, "--workspace", " ", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(await defaults(server)("set", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(server.state.requests).toEqual([]);
});

/** Ann is in Sales, whose slug is not its ID, and in Old, which is disabled. The list of the defaults has no slugs. */
function slugs({ state }: FakeServer) {
  const ann = state.account(email);
  state.workspaces.push({ id: "ws_sales", slug: "sales", name: "Sales", disabledAt: null }, { id: "tenant_old", slug: "old", name: "Old", disabledAt: 5 }, { id: "tenant_2", slug: "foreign", name: "Foreign", disabledAt: null });
  for (const id of ["ws_sales", "tenant_old"]) state.join(ann, id);
}
const lookups = (server: FakeServer) => server.state.requests.filter(({ path }) => path === "/api/v1/tenants").length;

it("defaults take the slug or the ID of a workspace, and change nothing for an unknown word", async ({ server }) => {
  slugs(server);
  const cli = defaults(server), list = `reslope --base=${server.url} workspace list`;
  expect((await cli("show", "--workspace", "ws_sales", "--json")).value.workspace.id).toBe("ws_sales");
  expect(await cli("show", "--workspace", "tenant_x")).toMatchObject({ code: 1 });
  expect(lookups(server)).toBe(0);
  expect((await cli("show", "--workspace", "sales", "--json")).value.workspace).toEqual({ id: "ws_sales", name: "Sales" });
  expect(lookups(server)).toBe(1);
  expect((await cli("set", "--comments", "off", "--workspace", "sales", "--json")).value).toMatchObject({ changed: true, workspace: { id: "ws_sales" } });
  expect([...server.state.ownDefaults.keys()]).toEqual(["ws_sales"]);
  // What it suggests has the ID.
  expect((await from(defaults, server, "PUT", 1, () => Response.json({}))("clear", "--workspace", "sales", "--json")).error.next).toBe(`reslope --base=${server.url} defaults show --workspace=ws_sales`);
  const puts = sent(server, "PUT");
  for (const word of ["nowhere", "foreign"]) for (const args of [["show"], ["clear", "--yes"], ["set", "--audience", "private"], ["set", "--audience", "private", "--dry-run"]])
    expect(await cli(...args, "--workspace", word, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: list, message: `You see no workspace with the ID or slug ${word}. The ones you see: ${list}` } });
  expect(await cli("clear", "--workspace", "old")).toMatchObject({ code: 1, err: expect.stringMatching(/^You are in no active workspace with the ID or slug old\./) });
  expect(sent(server, "PUT")).toBe(puts);
});

it("defaults set keeps what is not named, and asks only when the default opens further", async ({ server }) => {
  const { plain } = await fixture(server), own = () => server.state.ownDefaults.get("ws_design"), asked: string[] = [];
  expect(await defaults(server)("set", "--audience", "login", "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(await defaults(server, { ask: async question => { asked.push(question); return "no"; } })("set", "--audience", "login")).toMatchObject({ code: 1 });
  expect(asked[0]).toMatch(/^Sharing defaults in "Design" \(ws_design\): private, comments on -> signed-in people, comments on; open to more people\?\nNew artifacts that you publish start with it[^\n]*A copy never opens further[^\n]*guest accounts[^\n]*\nArtifacts that exist already keep their access/);
  expect((await defaults(server)("set", "--audience", "login", "--dry-run", "--json")).value).toMatchObject({ changed: true, dryRun: true, audience: "login", inherited: false, before: { audience: "private", inherited: true } });
  expect([own(), sent(server, "PUT")]).toEqual([undefined, 0]);
  expect((await defaults(server)("set", "--audience", "login", "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: true, audience: "login", comments: true });
  expect((await defaults(server)("set", "--comments", "off", "--json")).value).toMatchObject({ changed: true, openToMore: false, audience: "login", comments: false });
  expect((await defaults(server)("set", "--audience", "login", "--json")).value).toMatchObject({ changed: false, inherited: false });
  expect([own(), sent(server, "PUT")]).toEqual([{ audience: "login", comments: false }, 2]);
  expect((await access(server)("show", plain, "--json")).value.artifacts[0].audience).toBe("private");
});

it("defaults clear goes back to the workspace's default, which can be more open", async ({ server }) => {
  expect((await defaults(server)("clear", "--json")).value).toMatchObject({ changed: false, inherited: true });
  server.state.ownDefaults.set("ws_design", { audience: "private", comments: false });
  server.state.sharingDefault = { audience: "anyone", comments: true };
  expect(await defaults(server)("clear", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(sent(server, "PUT")).toBe(0);
  expect((await defaults(server)("clear", "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: true, audience: "unlisted", inherited: true, before: { audience: "private", inherited: false } });
  expect(server.state.ownDefaults.size).toBe(0);
  // The same policy as my own choice is still a change: it stays when the workspace changes its default.
  expect((await defaults(server)("set", "--comments", "on", "--json")).value).toMatchObject({ changed: true, openToMore: false, inherited: false });
});

it("a lost answer about the defaults is never reported as done", async ({ server }) => {
  for (const [reply, after] of [[() => new Response("", { status: 502 })], [() => Response.json({})], [dropped, true]] as const) {
    const { code, value, error } = await from(defaults, server, "PUT", 1, reply, after)("set", "--comments", "off", "--workspace", "ws_sales", "--json");
    expect([code, value]).toEqual([1, undefined]);
    expect(error).toMatchObject({ message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ defaults show --workspace=ws_sales$/) });
  }
});

it("an option of access that its commands do not use is refused in every position", async ({ server }) => {
  const { plain } = await fixture(server), set = ["set", plain, "--audience", "login", "--yes"];
  for (const args of [["--viewers", "view", ...set], ["--viewers=view", ...set], [...set, "--viewers", "view"], ["set", "--viewers", "view", plain, "--audience", "login", "--yes"], ["show", plain, "--viewers", "view"], ["--viewers", "edit", "links", "list", plain], ["links", "create", plain, "--viewers", "view"]])
    for (const json of [[], ["--json"]]) expect(await access(server)(...args, ...json), args.join(" ")).toMatchObject({ code: 2, value: undefined, ...json.length ? { error: { code: "usage", message: expect.stringContaining("reslope access SLUG --viewers") } } : { err: expect.stringContaining("reslope access SLUG --viewers") } });
  expect(server.state.requests).toEqual([]);
  expect((await access(server)(plain, "--viewers", "view")).code).toBe(0);
});

it("sends new defaults once, also when only the first answer is lost", async ({ server }) => {
  let puts = 0;
  const cli = defaults(server, { after: method => { if (method === "PUT" && ++puts === 1) dropped(); } });
  expect(await cli("set", "--comments", "off", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ defaults show --workspace=ws_design$/) } });
  expect(sent(server, "PUT")).toBe(1);
});

it("defaults that changed after they were shown are exit 4, with and without a question, and nothing is sent", async ({ server }) => {
  const { state } = server, own = (audience: string) => state.ownDefaults.set("ws_design", { audience, comments: true }), changed = { code: 4, value: undefined, error: { message: expect.stringMatching(/^Nothing was changed\./), next: expect.stringMatching(/ defaults show --workspace=ws_design$/) } };
  /** Changes something after the policy was read for the first time. */
  const meanwhile = (then: () => void) => { let reads = 0; return defaults(server, { after: (method, url) => { if (method === "GET" && url.searchParams.has("tenantId") && ++reads === 1) then(); } }); };
  own("public");
  expect(await meanwhile(() => { own("private"); })("set", "--comments", "off", "--json")).toMatchObject(changed);
  state.sharingDefault = { audience: "tenant", comments: true };
  expect(await meanwhile(() => { state.sharingDefault = { audience: "public", comments: true }; })("clear", "--yes", "--json")).toMatchObject(changed);
  state.sharingDefault = { audience: "tenant", comments: true };
  const asked = defaults(server, { ask: async () => { state.sharingDefault = { audience: "public", comments: true }; return "yes"; } });
  expect(await asked("clear")).toMatchObject({ code: 4, err: expect.stringContaining("Nothing was changed.") });
  expect([sent(server, "PUT"), state.ownDefaults.get("ws_design")?.audience]).toEqual([0, "private"]);
});

it("reports the defaults that the server answered, and says when they are more open than shown", async ({ server }) => {
  const { state } = server, atSend = () => defaults(server, { intercept: method => { if (method === "PUT") state.sharingDefault = { audience: "public", comments: true }; } });
  const start = () => { state.ownDefaults.set("ws_design", { audience: "private", comments: true }); state.sharingDefault = { audience: "tenant", comments: true }; };
  start();
  expect((await atSend()("clear", "--yes", "--json")).value).toMatchObject({ changed: true, audience: "public", workspaceDefault: { audience: "public" }, openToMore: true, effects: expect.arrayContaining([expect.stringMatching(/more people than was shown/)]) });
  start();
  expect((await atSend()("clear", "--yes")).out).toMatch(/ -> public, comments on; open to more people\n[^]*more people than was shown/);
  expect((await defaults(server)("set", "--audience", "private", "--json")).value.effects.join()).not.toMatch(/than was shown/);
  const partly = defaults(server, { intercept: method => method === "PUT" ? Response.json({ policy: {} }) : undefined });
  expect(await partly("clear", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved") } });
});

it("a preview that leaves out an artifact or its confirmation changes nothing, and applied: false is not done", async ({ server }) => {
  const { plain, open } = await fixture(server), args = ["set", plain, open, "--audience", "login", "--yes", "--json"], item = (slug: string) => ({ slug, title: "Tide", policy: { audience: "private", comments: true }, after: { audience: "login", comments: true }, changed: true, source: "manual", sourceName: null });
  for (const reply of [{ confirmation: "yes", items: [item(plain)] }, { confirmation: "yes", items: [item(plain), item(plain)] }, { confirmation: "yes", items: [item(plain), item(open), item("other")] }, { confirmation: "", items: [item(plain), item(open)] }, { confirmation: "yes" }]) {
    server.state.requests = [];
    let posts = 0;
    const cli = access(server, { intercept: method => { if (method === "POST") { posts++; return Response.json({ canSelectOrganization: true, ...reply }); } } });
    expect(await cli(...args)).toMatchObject({ code: 1, value: undefined, error: { message: "Nothing was changed. The server did not say what this would change." } });
    expect(posts).toBe(1);
  }
  const refused = () => Response.json({ applied: false });
  expect(await from(access, server, "POST", 2, refused)(...args)).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved") } });
  const folders: typeof access = (server, options) => administrator(server, { ...options, token: server.token(email) }, "folders");
  expect(await from(folders, server, "POST", 2, refused)("share", "all", "--audience", "login", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved") } });
});

it("after an unclear answer about an artifact of somebody else, the next command shows that one too", async ({ server }) => {
  const { plain, open } = await fixture(server), lost = (options: Options = {}) => {
    let posts = 0;
    return access(server, { intercept: (method, url) => {
      if (method === "POST" && ++posts === 2) return new Response("", { status: 502 });
      // An artifact that I only administer is not in this answer.
      if (url.pathname.endsWith("/summary")) return Response.json({ states: { [plain]: {} }, sharedFolders: [], allShared: false });
    }, ...options });
  };
  const { error } = await lost()("set", plain, open, "--audience", "unlisted", "--discover", "--comments", "off", "--yes", "--json");
  expect(error.next).toMatch(new RegExp(` access set --audience=public --comments=off --dry-run ${plain} ${open}$`));
  const words = error.next.split(" "), shown = await access(server)(...words.slice(words.indexOf("set")), "--json");
  expect(shown).toMatchObject({ code: 0, value: { dryRun: true, changing: 2 } });
});
