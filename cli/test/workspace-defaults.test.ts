import { expect } from "vitest";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = NonNullable<Parameters<typeof administrator>[1]>;
const lead = "lead@example.com";
/** Runs `reslope workspace defaults …` as the administrator of the workspace Design. */
const defaults = (server: FakeServer, options: Options = {}) => {
  const cli = administrator(server, { token: server.state.empowered(["workspaces"], lead), ...options }, "workspace");
  return (...args: string[]) => cli("defaults", ...args);
};
function design({ state }: FakeServer) {
  const row = { id: "tenant_1", slug: "design", name: "Design", disabledAt: null as number | null };
  state.workspaces.push(row);
  state.join(state.account(lead), "tenant_1", true);
  return row;
}
const writes = ({ state }: FakeServer) => state.requests.filter(({ method }) => method !== "GET").map(({ method, path }) => method + " " + path.slice("/api/v1/tenants/".length));
const policyPut = (method: string, url: URL) => method === "PUT" && url.pathname.endsWith("/sharing-defaults"), viewersPut = (method: string, url: URL) => method === "PUT" && url.pathname.endsWith("/viewer-access");
const dropped = () => { throw new TypeError("connection lost"); };
const looking = / workspace defaults show tenant_1$/;

it("show tells what counts and whether it comes from the server or the workspace", async ({ server }) => {
  design(server).name = nasty;
  const { value, code } = await defaults(server)("show", "design", "--json");
  expect({ code, value }).toEqual({ code: 0, value: { workspace: expect.objectContaining({ id: "tenant_1", slug: "design", role: "admin" }), audience: "private", comments: true, inherited: true, viewers: "edit", viewersInherited: true } });
  expect(JSON.stringify(value)).not.toMatch(/tenant(?!_1)|site|scope|installation|organization/i);
  server.state.workspacePolicies.set("tenant_1", { audience: "tenant", comments: false });
  server.state.workspaceViewers.set("tenant_1", "view");
  expect((await defaults(server)("show", "tenant_1", "--json")).value).toMatchObject({ audience: "team", comments: false, inherited: false, viewers: "view", viewersInherited: false });
  const { out } = await defaults(server)("show", "design");
  expect(out).not.toMatch(controls);
  expect(out.split("\n").slice(1)).toEqual(["New artifacts start with: members of the workspace, comments off (set for this workspace)", "All artifacts without a setting of their own: viewers may not edit (set for this workspace)"]);
});

it("set changes only what is named, sends it once, and asks for what opens more", async ({ server }) => {
  design(server);
  const { state } = server, asked: string[] = [], no = { ask: async (question: string) => { asked.push(question); return "no"; } };
  expect(await defaults(server)("set", "design", "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(await defaults(server)("set", "design", "--viewers", "follow", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(state.requests).toEqual([]);
  for (const args of [["--audience", "login"], ["--viewers", "edit"], ["--comments", "off", "--viewers", "edit"]]) {
    expect(await defaults(server)("set", "design", ...args, "--json"), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
    expect(await defaults(server, no)("set", "design", ...args), args.join(" ")).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  }
  expect(asked[0]).toMatch(/^Defaults of Design \(tenant_1\): private, comments on, viewers may edit -> signed-in people, comments on, viewers may edit; new artifacts open to more people\?\nWho can open it, and comments, count for new artifacts[^\n]*no sharing defaults of their own[^\n]*\nArtifacts that exist already keep their access\./);
  expect((await defaults(server)("set", "design", "--audience", "login", "--viewers", "view", "--dry-run", "--json")).value).toMatchObject({ changed: true, dryRun: true, openToMore: true, audience: "login", viewers: "view", before: { audience: "private", viewers: "edit" } });
  expect(writes(server)).toEqual([]);

  expect((await defaults(server)("set", "design", "--audience", "login", "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: true, audience: "login", comments: true, inherited: false, viewers: "edit", viewersInherited: true, effects: expect.arrayContaining([expect.stringContaining("no way back")]) });
  expect((await defaults(server)("set", "design", "--comments", "off", "--json")).value).toMatchObject({ changed: true, openToMore: false, audience: "login", comments: false });
  expect(state.workspacePolicies.get("tenant_1")).toEqual({ audience: "login", comments: false });
  expect(state.workspaceViewers.size).toBe(0);
  expect(writes(server)).toEqual(["PUT tenant_1/sharing-defaults", "PUT tenant_1/sharing-defaults"]);
  expect((await defaults(server)("set", "design", "--viewers", "view", "--json")).value).toMatchObject({ changed: true, viewers: "view", viewersInherited: false, audience: "login" });
  expect((await defaults(server)("set", "design", "--viewers", "edit", "--audience", "private", "--yes", "--json")).value).toMatchObject({ changed: true, viewers: "edit", audience: "private", openToMore: false });
  expect(writes(server).slice(2)).toEqual(["PUT tenant_1/viewer-access", "PUT tenant_1/sharing-defaults", "PUT tenant_1/viewer-access"]);

  const same = await defaults(server)("set", "design", "--viewers", "edit", "--audience", "private", "--comments", "off", "--json");
  expect(same).toMatchObject({ code: 0, value: { changed: false, audience: "private", viewers: "edit" } });
  expect(writes(server)).toHaveLength(5);
});

it("set --viewers inherit follows the server again, and asks if viewers may edit then", async ({ server }) => {
  design(server);
  const { state } = server, set = (...args: string[]) => defaults(server)("set", "design", ...args, "--json");
  expect(await set("--viewers", "inherit")).toMatchObject({ code: 0, value: { changed: false, viewers: "edit", viewersInherited: true } });
  await set("--viewers", "view");
  expect(await set("--viewers", "inherit")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(state.workspaceViewers.get("tenant_1")).toBe("view");
  const { value } = await set("--viewers", "inherit", "--yes");
  expect(value).toMatchObject({ changed: true, viewers: "edit", viewersInherited: true, before: { viewers: "view", viewersInherited: false }, effects: expect.arrayContaining(["Viewers may then change the content and read its source.", expect.stringContaining("follows the server")]) });
  expect(JSON.stringify(value.effects)).not.toContain("Until now this followed");
  expect(writes(server).slice(-1)).toEqual(["PUT tenant_1/viewer-access"]);
  // Where the server says "view", it opens nothing, so nobody is asked, and it goes before what opens.
  state.viewersDefault = "view";
  await set("--viewers", "edit", "--yes");
  expect(await set("--viewers", "inherit")).toMatchObject({ code: 0, value: { viewers: "view", viewersInherited: true } });
  await set("--viewers", "edit", "--yes");
  await set("--viewers", "inherit", "--audience", "login", "--yes");
  expect(writes(server).slice(-2)).toEqual(["PUT tenant_1/viewer-access", "PUT tenant_1/sharing-defaults"]);
});

it("says first that a change for viewers counts for existing artifacts, and otherwise that they stay", async ({ server }) => {
  design(server);
  const effects = async (...args: string[]) => (await defaults(server)("set", "design", ...args, "--dry-run", "--json")).value.effects;
  for (const viewers of ["view", "edit"]) for (const more of [[], ["--audience", "public"]])
    expect((await effects("--viewers", viewers, ...more))[0]).toMatch(/^This also changes artifacts that exist already, at once and whoever owns them, except those with a setting of their own\.$/);
  // The server gives viewers `site.content.edit` and `site.source.export`, and only to accounts that the main link itself lets in.
  const reach = "This counts for accounts that the main link lets in by itself (team, login, unlisted, public), not for guests, people who came in with a passcode, or artifacts without an owner. Whoever can open an artifact can download it, with either setting.";
  expect((await effects("--viewers", "edit")).slice(1, 3)).toEqual(["Viewers may then change the content and read its source.", reach]);
  expect((await effects("--viewers", "view")).slice(1, 3)).toEqual(["Viewers may then no longer change the content or read its source, unless a role allows it.", reach]);
  expect((await effects("--comments", "off")).join("\n")).toMatch(/Artifacts that exist already keep their access/);
  expect((await effects("--comments", "off")).join("\n")).not.toMatch(/also changes artifacts/);
});

it("defaults that change before they are sent are exit 4, and nothing is sent", async ({ server }) => {
  design(server);
  const { state } = server, changes = [() => { state.workspacePolicies.set("tenant_1", { audience: "public", comments: true }); }, () => { state.workspaceViewers.set("tenant_1", "view"); }];
  for (const change of changes) {
    state.workspacePolicies.clear(); state.workspaceViewers.clear();
    const stopped = await defaults(server, { ask: async () => { change(); return "yes"; } })("set", "design", "--audience", "login");
    expect(stopped).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed\./) });
    state.workspacePolicies.clear(); state.workspaceViewers.clear();
    let reads = 0;
    const silent = await defaults(server, { after: (_, url) => { if (url.pathname.endsWith("/viewer-access") && ++reads === 1) change(); } })("set", "design", "--comments", "off", "--yes", "--json");
    expect(silent).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", next: expect.stringMatching(/workspace defaults show tenant_1/) } });
  }
  expect(writes(server)).toEqual([]);
});

it("set --viewers inherit stops when the server starts to let viewers edit meanwhile", async ({ server }) => {
  design(server);
  const { state } = server, run = (options: Options) => { state.viewersDefault = "view"; state.workspaceViewers.set("tenant_1", "edit"); return defaults(server, options)("set", "design", "--viewers", "inherit", "--audience", "public", "--yes", "--json"); };
  let reads = 0;
  expect(await run({ after: (_, url) => { if (url.pathname.endsWith("/viewer-access") && ++reads === 1) state.viewersDefault = "edit"; } })).toMatchObject({ code: 4, value: undefined });
  expect(writes(server)).toEqual([]);
  // At the very last moment: what opens is then not sent.
  const late = await run({ intercept: method => { if (method === "PUT") state.viewersDefault = "edit"; } });
  expect(late).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("Not sent: new artifacts start with public") } });
  expect(writes(server)).toEqual(["PUT tenant_1/viewer-access"]);
});

it("a lost or unclear first answer is never reported as done, and the second change is not sent", async ({ server }) => {
  design(server);
  const token = server.state.empowered(["workspaces"], lead), lost = [new Response("", { status: 504 }), Response.json({})];
  const cases = [
    { viewers: "view", first: viewersPut, path: "viewer-access", unsent: "Not sent: new artifacts start with private, comments off.", replies: [...lost, Response.json({ choice: "edit", effective: "edit" })] },
    { viewers: "edit", first: policyPut, path: "sharing-defaults", unsent: "Not sent: viewers may edit.", replies: [...lost, Response.json({ policy: { audience: "public", comments: true } })] },
  ];
  for (const { viewers, first, path, unsent, replies } of cases) {
    const from = writes(server).length, both = ["set", "design", "--comments", "off", "--viewers", viewers, "--yes", "--json"];
    for (const options of [{ after: (method: string, url: URL) => { if (first(method, url)) dropped(); } }, ...replies.map(reply => ({ intercept: (method: string, url: URL) => first(method, url) ? reply.clone() : undefined }))] as Options[]) {
      server.state.workspacePolicies.clear(); server.state.workspaceViewers.clear();
      const { code, value, error } = await defaults(server, { ...options, token })(...both);
      expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(looking) } });
      expect(error.message).toContain(unsent);
    }
    expect(writes(server).slice(from)).toEqual(["PUT tenant_1/" + path]);
    const refused = await defaults(server, { token, intercept: (method, url) => first(method, url) ? Response.json({ error: "Not now" }, { status: 400 }) : undefined })(...both);
    expect(refused).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/^Nothing was changed\. .*Not now/) } });
    expect(writes(server)).toHaveLength(from + 1);
  }
  const alone = await defaults(server, { after: (method, url) => { if (viewersPut(method, url)) dropped(); } })("set", "design", "--viewers", "view", "--json");
  expect(alone).toMatchObject({ code: 1, value: undefined, error: { message: expect.not.stringContaining("Not sent"), next: expect.stringMatching(looking) } });
});

it("what closes goes first, and exit 5 says what was saved when the second change fails", async ({ server }) => {
  design(server);
  const { state } = server, clear = () => { state.workspacePolicies.clear(); state.workspaceViewers.clear(); };
  const run = (viewers: string, second: typeof policyPut, reply: () => Response | undefined) => { clear(); return defaults(server, { intercept: (method, url) => second(method, url) ? reply() : undefined })("set", "design", "--audience", "public", "--comments", "off", "--viewers", viewers, "--yes", "--json"); };
  for (const [viewers, order] of [["view", ["viewer-access", "sharing-defaults"]], ["edit", ["sharing-defaults", "viewer-access"]]] as const) {
    const from = writes(server).length;
    expect(await run(viewers, policyPut, () => undefined)).toMatchObject({ code: 0, value: { audience: "public", viewers } });
    expect(writes(server).slice(from)).toEqual(order.map(path => "PUT tenant_1/" + path));
  }
  const no = () => Response.json({ error: "Not now" }, { status: 403 }), gone = () => new Response("", { status: 502 });

  // The new artifacts are not public while viewers may still edit.
  const closed = await run("view", policyPut, no);
  expect(closed).toMatchObject({ code: 5, value: { changed: true, audience: "private", comments: true, inherited: true, viewers: "view", openToMore: false, failed: { audience: "public", comments: false, maybeSaved: false } },
    error: { code: "partly_done", message: expect.stringMatching(/^Saved: viewers may not edit\.\nNot saved: new artifacts start with [^\n]*, comments off\.\n.*Not now/), next: expect.stringMatching(looking) } });
  expect(state.workspacePolicies.size).toBe(0);
  expect(await run("view", policyPut, gone)).toMatchObject({ code: 5, value: { audience: null, comments: null, inherited: null, openToMore: null, viewers: "view", failed: { audience: "public", maybeSaved: true } }, error: { message: expect.stringMatching(/\nNot confirmed: new artifacts start with [^]*may have been saved/) } });

  expect(await run("edit", viewersPut, no)).toMatchObject({ code: 5, value: { audience: "public", comments: false, inherited: false, viewers: "edit", viewersInherited: true, openToMore: true, failed: { viewers: "edit", maybeSaved: false } },
    error: { message: expect.stringMatching(/^Saved: new artifacts start with [^\n]*, comments off\.\nNot saved: viewers may edit\.\n.*Not now/) } });
  expect(await run("edit", viewersPut, gone)).toMatchObject({ code: 5, value: { audience: "public", viewers: null, viewersInherited: null, failed: { viewers: "edit", maybeSaved: true } }, error: { message: expect.stringMatching(/\nNot confirmed: viewers may edit\./) } });
});

it("asks before the workspace stops following the server, also if nothing opens", async ({ server }) => {
  design(server);
  const asked: string[] = [], no = { ask: async (question: string) => { asked.push(question); return "no"; } };
  // Already so on the server, but saving it for the workspace is what cannot be taken back.
  for (const comments of ["off", "on"]) {
    expect(await defaults(server)("set", "design", "--comments", comments, "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("--yes") } });
    expect(await defaults(server, no)("set", "design", "--comments", comments)).toMatchObject({ code: 1, err: "Nothing was changed." });
    expect(asked.pop()).toMatch(/Until now new artifacts followed the default of the server\. The server offers no way back to that\./);
  }
  expect(writes(server)).toEqual([]);
  expect((await defaults(server)("set", "design", "--comments", "off", "--yes", "--json")).value).toMatchObject({ changed: true, openToMore: false });
  expect((await defaults(server)("set", "design", "--comments", "on", "--json")).value).toMatchObject({ changed: true });
});

it("names the way for the operator token, a member, a stranger, a sign-in without the power and a disabled workspace", async ({ server }) => {
  const row = design(server), { state } = server, member = state.account("member@example.com");
  state.join(member, "tenant_1");
  state.administrators.add("boss@example.com");
  const all = [["show", "design"], ["set", "design", "--viewers", "view"], ["set", "design", "--comments", "off", "--dry-run"]];
  for (const args of all) {
    const operator = await defaults(server, { token: state.operatorToken })(...args, "--json");
    expect(operator, args.join(" ")).toMatchObject({ code: 1, value: undefined, error: { code: "personal_sign_in_required", message: expect.stringMatching(/operator token cannot.*Unset RESLOPE_TOKEN.*login --allow workspaces$/) } });
    expect(operator.error).not.toHaveProperty("next");
    const plain = await defaults(server, { token: server.token(lead) })(...args, "--json");
    expect(plain).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringContaining("login --allow workspaces") } });
    expect(plain.error.message).not.toMatch(/operator token|RESLOPE_PUBLISH_API_TOKEN/);
    const others = [await defaults(server, { token: state.empowered(["workspaces"], "member@example.com") })(...args, "--json"), await defaults(server, { token: state.empowered(["workspaces"], "nobody@example.com") })(...args, "--json")];
    expect(others).toMatchObject([{ code: 1, value: undefined, error: { code: "role_required", message: expect.stringContaining("does not administer the workspace") } }, { code: 1, value: undefined, error: { code: "not_found" } }]);
    for (const { error } of [operator, ...others]) expect(error.message).not.toMatch(/tenant(?!_1)|\bsite|scope/i);
  }
  row.disabledAt = 5;
  for (const args of all) expect(await defaults(server)(...args, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "workspace_disabled" } });
  expect(writes(server)).toEqual([]);
  const boss = defaults(server, { token: state.empowered(["admin"], "boss@example.com") });
  expect((await boss("show", "design")).out).toMatch(/The workspace is disabled\./);
  expect((await boss("set", "design", "--viewers", "view", "--json")).value).toMatchObject({ changed: true, effects: expect.arrayContaining([expect.stringContaining("The workspace is disabled.")]) });
  expect(await boss("show", "anonymous", "--json")).toMatchObject({ code: 1, error: { code: "builtin_workspace" } });
});
