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
  expect(await defaults(server)("set", "design", "--viewers", "inherit", "--json")).toMatchObject({ code: 2, value: undefined });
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

it("says first that a change for viewers counts for existing artifacts, and otherwise that they stay", async ({ server }) => {
  design(server);
  const effects = async (...args: string[]) => (await defaults(server)("set", "design", ...args, "--dry-run", "--json")).value.effects;
  for (const viewers of ["view", "edit"]) for (const more of [[], ["--audience", "public"]])
    expect((await effects("--viewers", viewers, ...more))[0]).toMatch(/^This also changes artifacts that exist already, at once and whoever owns them, except those with a setting of their own\.$/);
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
    const silent = await defaults(server, { after: (_, url) => { if (url.pathname.endsWith("/viewer-access") && ++reads === 1) change(); } })("set", "design", "--comments", "off", "--json");
    expect(silent).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", next: expect.stringMatching(/workspace defaults show tenant_1/) } });
  }
  expect(writes(server)).toEqual([]);
});

it("a lost or unclear answer is never reported as done, and is sent once", async ({ server }) => {
  design(server);
  const token = server.state.empowered(["workspaces"], lead), both = ["set", "design", "--comments", "off", "--viewers", "view", "--json"];
  const cases: Options[] = [{ after: (method, url) => { if (policyPut(method, url)) dropped(); } }, ...[new Response("", { status: 504 }), Response.json({}), Response.json({ policy: { audience: "public", comments: true } })]
    .map(reply => ({ intercept: (method: string, url: URL) => policyPut(method, url) ? reply : undefined }))];
  for (const options of cases) {
    server.state.workspacePolicies.clear();
    const { code, value, error } = await defaults(server, { ...options, token })(...both);
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/may have been saved[^]*Whether viewers may edit was not sent/) } });
    expect(error.message).toContain("workspace defaults show tenant_1");
    expect(error.next).toMatch(looking);
  }
  expect(writes(server)).toEqual(["PUT tenant_1/sharing-defaults"]);
  const alone = await defaults(server, { after: (method, url) => { if (viewersPut(method, url)) dropped(); } })("set", "design", "--viewers", "view", "--json");
  expect(alone).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(looking) } });
});

it("exit 5 says what was saved when the second change fails", async ({ server }) => {
  design(server);
  const run = (reply: () => Response) => defaults(server, { intercept: (method, url) => viewersPut(method, url) ? reply() : undefined })("set", "design", "--comments", "off", "--viewers", "view", "--json");
  const refused = await run(() => Response.json({ error: "Not now" }, { status: 403 }));
  expect(refused).toMatchObject({ code: 5, value: { changed: true, comments: false, inherited: false, viewers: "edit", before: { comments: true }, failed: { viewers: "view", maybeSaved: false } },
    error: { code: "partly_done", message: expect.stringMatching(/^Saved: new artifacts start with private, comments off\.\nNot saved: viewers may not edit\.\n.*Not now/), next: expect.stringMatching(looking) } });
  server.state.workspacePolicies.clear();
  const lost = await run(() => new Response("", { status: 502 }));
  expect(lost).toMatchObject({ code: 5, value: { viewers: null, failed: { viewers: "view", maybeSaved: true } }, error: { message: expect.stringMatching(/\nNot confirmed: viewers may not edit\.\n[^]*may have been saved/) } });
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
    expect(await defaults(server, { token: server.token(lead) })(...args, "--json")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringContaining("login --allow workspaces") } });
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
