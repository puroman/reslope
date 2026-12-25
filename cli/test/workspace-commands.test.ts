import { expect } from "vitest";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

/** Runs `reslope workspace …` as the operator. */
const workspace = (server: FakeServer, options?: Parameters<typeof administrator>[1]) => administrator(server, options, "workspace");
const writes = (server: FakeServer) => server.state.requests.filter(request => request.method !== "GET").map(({ method, path }) => method + " " + path.slice("/api/v1/".length));
const refusing = (method: string, answer: () => Response) => (sent: string) => sent === method ? answer() : undefined;
/** A workspace with Ann as administrator and Bo as member. Nobody has it as default workspace. */
function design({ state }: FakeServer) {
  state.workspaces.push({ id: "tenant_1", slug: "design", name: "Design", disabledAt: null });
  const ann = state.join(state.account("ann@example.com", { displayName: "Ann" }), "tenant_1", true), bo = state.join(state.account("bo@example.com"), "tenant_1");
  return { ann, bo, row: state.workspaces.at(-1)!, role: (id: string) => !state.accounts.find(row => row.id === id)!.memberships.some(row => row.id === "tenant_1") ? null : state.workspaceAdmins.has("tenant_1 " + id) ? "admin" : "member" };
}

it("list shows the operator every workspace with numbers, and a person their own with their role", async ({ server }) => {
  const { ann, row } = design(server), { state } = server;
  state.artifact("Plan", ann, { tenantId: "tenant_1" });
  Object.assign(row, { name: nasty, disabledAt: 86_400_000 });
  const { code, value, out, err } = await workspace(server)("list", "--json");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(value).toEqual({ workspaces: [
    expect.objectContaining({ id: "anonymous" }), { id: "init", slug: "init", name: "Shared", role: null, disabledAt: null, defaultAccountCount: 2, artifactCount: 0 },
    { id: "tenant_1", slug: "design", name: nasty, role: null, disabledAt: 86_400_000, defaultAccountCount: 0, artifactCount: 1 }] });
  expect(out).not.toMatch(/"(tenant|site)\w*":|platform/i);
  const lines = (await workspace(server)("list")).out;
  expect(lines).not.toMatch(controls);
  expect(lines).toMatch(/\ninit\tinit\tShared\t0 artifacts\tdefault of 2 accounts\ntenant_1\tdesign\tEve \[2J 31m root \t1 artifact\tdefault of 0 accounts\tdisabled 1970-01-02T00:00:00\.000Z$/);

  const token = server.token("ann@example.com");
  expect((await workspace(server, { token })("list", "--json")).value).toEqual({ workspaces: [
    { id: "init", slug: "init", name: "Shared", role: "member", disabledAt: null, defaultAccountCount: null, artifactCount: null }, expect.objectContaining({ id: "tenant_1", role: "admin" })] });
  expect((await workspace(server, { token })("list")).out).toContain("tenant_1\tdesign\tEve [2J 31m root \tadministrator\tdisabled");
  expect((await workspace(server, { token: server.token("nobody@example.com") })("list")).out).toBe("You are in no workspace.");
});

it("show gives artifacts and records with the words of the command line, and a reason as text", async ({ server }) => {
  const { ann } = design(server), { state } = server, reason = JSON.stringify({ previousTenantId: "init", note: nasty });
  state.artifact(nasty, ann, { slug: "plan", tenantId: "tenant_1" });
  state.artifact("Gone", ann, { slug: "gone", tenantId: "tenant_1", deletedAt: 5 });
  state.records.push({ tenant: "tenant_1", actor_id: null, action: "user.default_tenant.change", target_id: ann.id, reason, created_at: 1 },
    { tenant: "tenant_1", actor_id: ann.id, action: "site.member.change", target_id: "site_plan", reason: null, created_at: 0 });
  const { value } = await workspace(server)("show", "design", "--json");
  expect(value).toEqual({ workspace: expect.objectContaining({ id: "tenant_1", artifactCount: 1 }), moreArtifactsMayExist: false, olderRecordsMayExist: false,
    artifacts: [{ id: "site_plan", slug: "plan", title: nasty, state: "live", ownerId: ann.id }, expect.objectContaining({ slug: "gone", state: "deleted" })],
    records: [{ createdAt: 1, action: "user.default_workspace.change", actorUserId: null, targetId: ann.id, reason }, expect.objectContaining({ action: "artifact.member.change", actorUserId: ann.id, reason: null })] });
  const { out } = await workspace(server)("show", "tenant_1");
  expect(out).not.toMatch(controls);
  expect(out).toMatch(/^tenant_1\tdesign\tDesign\t.*\nArtifacts, .*\n  plan\tEve .*\tlive\t.*\n  gone\t.*\nLatest records:\n  1970-01-01T00:00:00\.001Z\tuser\.default_workspace\.change\t.*\tby the operator token or the server\t\{"previousTenantId":"init".*\n.*\tartifact\.member\.change\tsite_plan\tby usr_\S+$/);
  for (let i = 0; i < 200; i++) state.records.push({ tenant: "tenant_1", actor_id: null, action: "tenant.update", target_id: "tenant_1", reason: null, created_at: 0 });
  expect((await workspace(server)("show", "design", "--json")).value.olderRecordsMayExist).toBe(true);
  expect((await workspace(server)("show", "design")).out.split("\n")).toHaveLength(16);
});

it("names a workspace by its whole ID or slug, and refuses a word that fits two", async ({ server }) => {
  design(server);
  server.state.workspaces.push({ id: "design", slug: "old-design", name: "Old", disabledAt: null });
  const several = await workspace(server)("rename", "design", "New", "--json");
  expect(several).toMatchObject({ code: 2, value: undefined, error: { code: "several_workspaces", message: expect.stringMatching(/tenant_1\tdesign[^]*design\told-design/) } });
  expect((await workspace(server)("show", "old-design", "--json")).value.workspace.id).toBe("design");
  for (const word of ["desig", "Design", "nowhere"]) expect(await workspace(server)("show", word, "--json"))
    .toMatchObject({ code: 1, error: { code: "not_found", next: `reslope --base=${server.url} workspace list` } });
  expect(await workspace(server)("show", " ")).toMatchObject({ code: 2 });
  for (const args of [["show"], ["disable", "--yes"], ["members", "list"]]) {
    const [command, ...rest] = args[0] === "members" ? [args.join(" ")] : args;
    expect(await workspace(server)(...command.split(" "), "anonymous", ...rest, "--json")).toMatchObject({ code: 1, error: { code: "builtin_workspace", message: expect.stringContaining("--without-owner") } });
  }
  expect(writes(server)).toEqual([]);
});

it("create checks the slug, names the administrator by ID and says what is permanent before it sends", async ({ server }) => {
  const { state } = server, ann = state.account("Ann@Example.com"), cy = state.account("cy@example.com", { disabledAt: 5 });
  const create = (...args: string[]) => workspace(server)("create", ...args, "--json");
  const preview = await create("Sales", " Sales team ", "--admin", "ann@example.com", "--dry-run");
  expect(preview).toMatchObject({ code: 0, err: "", value: { dryRun: true, changed: true, slugAvailable: true, workspace: { id: null, slug: "sales", name: "Sales team" }, notChecked: expect.stringContaining("guest") } });
  expect(writes(server)).toEqual([]);
  const seen: string[] = [];
  const created = await workspace(server, { intercept: method => { if (method === "POST") seen.push("sent"); } })("create", "sales", "Sales team", "--admin", "ann@example.com", "--json");
  expect(created).toMatchObject({ code: 0, err: expect.stringMatching(/slug and the ID.*can never be changed/), value: { changed: true, administrator: { userId: ann.id }, workspace: { slug: "sales", name: "Sales team", id: state.workspaces.at(-1)!.id } } });
  expect(created.value).not.toHaveProperty("dryRun");
  expect(created.value.effects).toEqual(preview.value.effects);
  expect(ann.memberships).toHaveLength(2);
  expect(ann.tenantId).toBe("init");
  expect(seen).toEqual(["sent"]);

  for (const flags of [[], ["--dry-run"]]) expect(await create("SALES", "Again", "--admin", ann.id, ...flags)).toMatchObject({ code: 1, value: undefined, error: { code: "slug_taken", message: expect.stringContaining("Sales team") } });
  expect(await create("9lives", "Nine", "--admin", ann.id)).toMatchObject({ code: 2, error: { message: expect.stringContaining("2 to 63") } });
  expect(await create("init", "Nine", "--admin", ann.id)).toMatchObject({ code: 2 });
  for (const name of [" ", "x".repeat(101)]) expect(await create("nine", name, "--admin", ann.id)).toMatchObject({ code: 2 });
  expect(await create("nine", "Nine")).toMatchObject({ code: 2 });
  expect(await create("nine", "Nine", "--admin", cy.id)).toMatchObject({ code: 1, error: { code: "account_disabled" } });
  expect(await create("nine", "Nine", "--admin", "nobody@example.com")).toMatchObject({ code: 1, error: { code: "not_found" } });
  state.account("ann@example.com");
  expect(await create("nine", "Nine", "--admin", "ann@example.com")).toMatchObject({ code: 2, error: { code: "several_accounts" } });
  expect(writes(server)).toEqual(["POST tenants"]);
});

it("create looks for the workspace when the answer is lost, and does not send it twice", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com");
  const create = (intercept: (method: string, url: URL) => Response | void) => workspace(server, { intercept })("create", "sales", "Sales", "--admin", ann.id, "--json");
  let sent = 0;
  const nothing = await create(method => { if (method === "POST") { sent++; return new Response("<h1>504</h1>", { status: 504 }); } });
  expect(nothing).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/No workspace has the slug sales so far, but the server may still finish/) } });
  expect(nothing.error.message).not.toMatch(/resume|You can repeat/);
  const arrived = await create(method => { if (method === "POST") { sent++; state.workspaces.push({ id: "tenant_9", slug: "sales", name: nasty, disabledAt: null }); throw new TypeError("connection lost"); } });
  expect(arrived).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/exists now: Eve .*\(tenant_9\)\. .*do not repeat/) } });
  state.workspaces.pop();
  const blind = await create((method, url) => {
    if (method === "POST") { sent++; return Response.json({ error: "internal error" }, { status: 500 }); }
    if (sent === 3 && url.pathname.endsWith("/tenants")) return Response.json({ error: "down" }, { status: 400 });
  });
  expect(blind).toMatchObject({ code: 1, error: { message: expect.stringMatching(/may have been created\. Look before/) } });
  expect(sent).toBe(3);
  // Somebody else took the slug between the check and the request.
  expect(await create(refusing("POST", () => Response.json({ error: "A workspace already uses that slug" }, { status: 409 })))).toMatchObject({ code: 4 });
});

it("rename and enable change what is not so already, and record nothing otherwise", async ({ server }) => {
  const { row } = design(server), run = workspace(server);
  expect((await run("rename", "design", "Brand", "--dry-run", "--json")).value).toMatchObject({ dryRun: true, before: { name: "Design" }, workspace: { name: "Brand" } });
  expect((await run("enable", "design", "--json")).value).toEqual({ workspace: expect.objectContaining({ id: "tenant_1" }), changed: false });
  expect((await run("rename", "design", " Design ", "--json")).value).toMatchObject({ changed: false });
  expect(writes(server)).toEqual([]);
  expect((await run("rename", "design", "Brand")).out).toMatch(/^Renamed: Brand \(tenant_1\)\n  The slug and the ID .* can never be changed/);
  expect(row.name).toBe("Brand");
  row.disabledAt = 5;
  expect((await run("enable", "tenant_1", "--dry-run", "--json")).value).toMatchObject({ dryRun: true, workspace: { disabledAt: null } });
  expect(row.disabledAt).toBe(5);
  expect((await run("enable", "tenant_1", "--json")).value).toMatchObject({ changed: true, before: { disabledAt: 5 }, workspace: { disabledAt: null } });
  expect(writes(server)).toEqual(["PATCH tenants/tenant_1", "PATCH tenants/tenant_1"]);
  expect(await run("rename", "design", " ")).toMatchObject({ code: 2 });
});

it("disable says who loses what, asks, and reads again before it sends", async ({ server }) => {
  const { bo, row } = design(server), { state } = server;
  bo.tenantId = "tenant_1";
  const asked: string[] = [], answering = (answer: string, meanwhile = () => {}) => workspace(server, { ask: async question => { asked.push(question); meanwhile(); return answer; } });
  for (const stopped of [await workspace(server)("disable", "design"), await answering("yes")("disable", "design", "--json")]) expect(stopped).toMatchObject({ code: 2, out: "" });
  expect(state.requests).toEqual([]);
  expect(await answering("no")("disable", "design")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/^Disable the workspace Design \(tenant_1\)\?\nNobody can open its artifacts any more, not even their owners and administrators\..*\n.*publish into it\.\nIt is the default workspace of 1 account: [^]*Type yes/);
  expect((await workspace(server)("disable", "design", "--dry-run", "--json")).value).toMatchObject({ dryRun: true, workspace: { disabledAt: expect.any(Number) }, effects: expect.arrayContaining([expect.stringContaining("deletes nothing")]) });
  expect(await answering("yes", () => { row.name = "Renamed"; })("disable", "design")).toMatchObject({ code: 4, out: "", err: expect.stringContaining("Renamed") });
  expect(await answering("yes", () => { state.accounts[0].tenantId = "tenant_1"; })("disable", "design")).toMatchObject({ code: 4, out: "" });
  expect(await answering("yes", () => { row.disabledAt = 7; })("disable", "design")).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  row.disabledAt = null;
  expect(writes(server)).toEqual([]);
  expect(await answering("yes")("disable", "design")).toMatchObject({ code: 0, out: expect.stringMatching(/^Disabled: Renamed/) });
  expect(row.disabledAt).not.toBeNull();
  expect((await workspace(server)("disable", "design", "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(writes(server)).toHaveLength(1);
  expect(await workspace(server)("disable", "init", "--dry-run", "--json")).toMatchObject({ code: 1, error: { code: "builtin_workspace" } });
});

it("members list says in words what blocks a removal", async ({ server }) => {
  const { ann, bo } = design(server), { state } = server;
  Object.assign(bo, { tenantId: "tenant_1", displayName: nasty, disabledAt: 5 });
  state.artifact("Plan", bo, { tenantId: "tenant_1" });
  state.artifact("Elsewhere", ann);
  const { value, out } = await workspace(server)("members", "list", "design", "--json");
  expect(value.members).toEqual([
    { workspaceId: "tenant_1", userId: ann.id, email: "ann@example.com", displayName: "Ann", role: "admin", disabledAt: null, defaultWorkspace: false, artifactCount: 0, removalBlockers: [{ code: "last_administrator", text: expect.stringContaining("workspace members set --role admin tenant_1 PERSON") }] },
    { workspaceId: "tenant_1", userId: bo.id, email: "bo@example.com", displayName: nasty, role: "member", disabledAt: 5, defaultWorkspace: true, artifactCount: 1, removalBlockers: [
      { code: "default_workspace", text: expect.stringContaining(`admin users set-workspace ${bo.id} WORKSPACE_ID`) }, { code: "owns_artifacts", text: expect.stringMatching(new RegExp(`workspaceId tenant_1 .*admin artifacts list --owner ${bo.id} --json`)) }] }]);
  expect(out).not.toMatch(/"(tenant|site)\w*":/i);
  const lines = (await workspace(server)("members", "list", "design")).out;
  expect(lines).not.toMatch(controls);
  expect(lines).toMatch(/^Members of Design \(tenant_1\):\nusr_\S+\tann@example\.com\tAnn\tadministrator\t0 artifacts\n  Cannot be removed: They are its only active administrator[^]*\tmember\t1 artifact\tdefault workspace\taccount disabled\n  Cannot be removed: It is their default[^]*\n  Cannot be removed: They own 1 artifact in it/);
});

it("members add sends the one verified address and compares the members afterwards", async ({ server }) => {
  const { ann, bo, role } = design(server), { state } = server, cy = state.account("Cy@example.com"), dee = state.account("dee@example.com");
  const add = (...args: string[]) => workspace(server)("members", "add", "design", ...args, "--json");
  expect(await add("cy@example.com", "--dry-run")).toMatchObject({ code: 0, value: { dryRun: true, before: { role: null }, member: { userId: cy.id, role: "member" }, notChecked: expect.stringContaining("guest") } });
  expect(role(cy.id)).toBeNull();
  expect(await add("cy@example.com")).toMatchObject({ code: 0, err: "", value: { changed: true, before: { role: null, artifactCount: null }, member: { role: "member", artifactCount: 0, defaultWorkspace: false } } });
  expect((await add(dee.id, "--role", "admin")).value.effects.join()).toMatch(/administrator.*artifacts of others in it, also private ones, but not deleted ones/);
  expect([role(cy.id), role(dee.id)]).toEqual(["member", "admin"]);
  // Already in it: only another role that was asked for is a failure.
  for (const args of [["cy@example.com"], [ann.id], [ann.id, "--role", "admin"]]) expect((await add(...args)).value).toMatchObject({ changed: false });
  expect(await add(bo.id, "--role", "admin")).toMatchObject({ code: 1, error: { code: "already_member", message: expect.stringContaining(`workspace members set --role admin tenant_1 ${bo.id}`) } });
  expect(writes(server)).toHaveLength(2);
  expect(await add("cy@example.com", "--role", "owner")).toMatchObject({ code: 2 });
});

it("members add refuses an address that several accounts verified, or nobody did", async ({ server }) => {
  design(server);
  const { state } = server, one = state.account("cy@example.com"), two = state.account("CY@example.com"), open = state.account("eve@example.com", { emailVerified: false }), off = state.account("off@example.com", { disabledAt: 5 });
  const add = (person: string) => workspace(server)("members", "add", "design", person, "--json");
  expect(await add("cy@example.com")).toMatchObject({ code: 2, error: { code: "several_accounts", message: expect.stringContaining(two.id) } });
  expect(await add(two.id)).toMatchObject({ code: 1, error: { code: "several_accounts", message: expect.stringMatching(new RegExp(`${one.id}, ${two.id}.*users set-workspace ${two.id} tenant_1`)) } });
  expect(await add(open.id)).toMatchObject({ code: 1, error: { code: "address_not_verified", message: expect.stringContaining("set-workspace") } });
  expect(await add(off.id)).toMatchObject({ code: 1, error: { code: "account_disabled" } });
  expect(await add("nobody@example.com")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(writes(server)).toEqual([]);
  // The second account has not verified the address, so the server can only mean the first.
  two.emailVerified = false;
  expect((await add(one.id)).value).toMatchObject({ changed: true, member: { userId: one.id } });
  // The server looks for an address without spaces around it, and would find Fay.
  const spaced = state.account(" fay@example.com"), fay = state.account("fay@example.com");
  expect(await add(spaced.id)).toMatchObject({ code: 1, error: { code: "address_not_verified" } });
  expect(fay.memberships).toHaveLength(1);
  expect(writes(server)).toHaveLength(1);
});

it("members add sends nothing when the address moved to another account before", async ({ server }) => {
  design(server);
  const { state } = server, cy = state.account("cy@example.com"), other = state.account("other@example.com");
  for (const person of [cy.id, "cy@example.com"]) {
    let lookups = 0;
    const moved = await workspace(server, { intercept: (_, url) => { if (url.pathname.endsWith("/admin/users") && ++lookups === 2) { cy.email = "moved@example.com"; other.email = "cy@example.com"; } } })("members", "add", "design", person, "--role", "admin", "--json");
    expect(moved).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(new RegExp(`${cy.id}.* was not added to this workspace: cy@example.com is not their address`)) } });
    Object.assign(cy, { email: "cy@example.com" });
    other.email = "other@example.com";
  }
  expect(writes(server)).toEqual([]);
});

it("members add says so when the server added another account, or somebody else was faster", async ({ server }) => {
  const { role } = design(server), { state } = server, cy = state.account("cy@example.com"), other = state.account("other@example.com");
  const moved = await workspace(server, { intercept: method => { if (method === "PUT") { cy.email = "moved@example.com"; other.email = "cy@example.com"; } } })("members", "add", "design", "cy@example.com", "--json");
  expect(moved).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(new RegExp(`${other.id}\\) now, who is new.*${cy.id}.*workspace members list tenant_1`)) } });
  // Also when somebody else has added the right one, and nobody would miss them.
  state.leave(other, "tenant_1");
  Object.assign(other, { email: "other@example.com" });
  cy.email = "cy@example.com";
  const both = await workspace(server, { intercept: method => { if (method === "PUT") { cy.email = "moved@example.com"; other.email = "cy@example.com"; state.join(cy, "tenant_1"); } } })("members", "add", "design", cy.id, "--json");
  expect(both).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(new RegExp(`${other.id}.*${cy.id}`)) } });
  for (const row of [cy, other]) state.leave(row, "tenant_1");
  Object.assign(other, { email: "other@example.com" });
  cy.email = "cy@example.com";
  // Other new members say nothing about this command.
  expect(await workspace(server, { intercept: method => { if (method === "PUT") state.join(other, "tenant_1"); } })("members", "add", "design", cy.id, "--json")).toMatchObject({ code: 0, value: { changed: true, member: { userId: cy.id } } });
  state.leave(cy, "tenant_1");
  expect(await workspace(server, { intercept: method => { if (method === "PUT") state.join(cy, "tenant_1"); } })("members", "add", "design", cy.id, "--json")).toMatchObject({ code: 0, value: { changed: false, member: { role: "member" } } });
  state.leave(cy, "tenant_1");
  let saved = false;
  const unread = (...args: string[]) => workspace(server, { intercept: (method, url) => {
    if (method === "PUT") saved = true;
    else if (saved && url.pathname.endsWith("/members")) return Response.json({ error: "down" }, { status: 400 });
  } })("members", ...args, "--json");
  expect(await unread("add", "design", cy.id)).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(new RegExp(`accepted the change, but who was added could not be checked.*${cy.id}.*members list tenant_1`)) } });
  expect(role(cy.id)).toBe("member");
  // To a user ID the server cannot give the role to anybody else.
  saved = false;
  expect(await unread("set", "design", cy.id, "--role", "admin")).toMatchObject({ code: 0, value: { changed: true, member: { role: "admin" } }, err: expect.stringContaining("reading it again failed") });
});

it("members set promotes at once, asks before it demotes, and keeps the last administrator", async ({ server }) => {
  const { ann, bo, role } = design(server), { state } = server, set = (...args: string[]) => workspace(server)("members", "set", "design", ...args, "--json");
  const demote = ["members", "set", "design", "ann@example.com", "--role", "member"];
  for (const flags of [["--yes"], ["--dry-run"]]) expect(await set(ann.id, "--role", "member", ...flags)).toMatchObject({ code: 1, value: undefined, error: { code: "last_administrator" } });
  expect((await set("BO@example.com", "--role", "admin", "--dry-run")).value).toMatchObject({ dryRun: true, member: { role: "admin" } });
  expect((await set("BO@example.com", "--role", "admin")).value).toMatchObject({ changed: true, before: { role: "member" }, member: { userId: bo.id, role: "admin" } });
  expect((await set(bo.id, "--role", "admin")).value).toMatchObject({ changed: false });

  expect(await workspace(server)(...demote)).toMatchObject({ code: 2 });
  const asked: string[] = [], answering = (meanwhile = () => {}) => workspace(server, { ask: async question => { asked.push(question); meanwhile(); return "yes"; } });
  // Bo loses the role meanwhile, so Ann has become the last administrator.
  expect(await answering(() => { state.workspaceAdmins.delete("tenant_1 " + bo.id); })(...demote)).toMatchObject({ code: 4, out: "" });
  state.workspaceAdmins.add("tenant_1 " + bo.id);
  expect(await answering(() => { state.workspaceAdmins.delete("tenant_1 " + ann.id); })(...demote)).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  state.workspaceAdmins.add("tenant_1 " + ann.id);
  expect(writes(server)).toHaveLength(1);
  expect(await answering()(...demote)).toMatchObject({ code: 0, out: expect.stringMatching(/^Role is now member: ann@example\.com/) });
  expect(asked[0]).toMatch(/^Take the administrator role in Design \(tenant_1\) from ann@example\.com .*\nThey lose the rights of an administrator[^]*They stay a member/);
  expect(role(ann.id)).toBe("member");

  const cy = state.account("cy@example.com");
  expect(await set(cy.id, "--role", "admin")).toMatchObject({ code: 1, error: { code: "not_a_member", message: expect.stringContaining("members add --role admin tenant_1 " + cy.id) } });
  expect(await set(ann.id)).toMatchObject({ code: 2 });
  ann.disabledAt = 5;
  expect(await set(ann.id, "--role", "admin")).toMatchObject({ code: 1, error: { code: "account_disabled" } });
});

it("members remove names every blocker before anything is sent", async ({ server }) => {
  const { ann, role } = design(server), { state } = server;
  ann.tenantId = "tenant_1";
  state.artifact("Plan", ann, { tenantId: "tenant_1", slug: "plan" });
  for (const flags of [["--yes"], ["--dry-run"]]) {
    const { error, ...rest } = await workspace(server)("members", "remove", "design", ann.id, ...flags, "--json");
    expect({ ...rest, error }).toMatchObject({ code: 1, value: undefined, error: { code: "removal_blocked", message: expect.stringMatching(/default workspace[^]*set-workspace[^]*own 1 artifact[^]*only active administrator[^]*--role admin/) } });
  }
  expect(writes(server)).toEqual([]);
  expect(role(ann.id)).toBe("admin");
});

it("members remove says before the question that roles on artifacts go for good", async ({ server }) => {
  const { bo, role } = design(server), { state } = server, asked: string[] = [];
  const remove = ["members", "remove", "design", "bo@example.com"], answering = (answer: string, meanwhile = () => {}) => workspace(server, { ask: async question => { asked.push(question); meanwhile(); return answer; } });
  expect(await workspace(server)(...remove)).toMatchObject({ code: 2 });
  expect(state.requests).toEqual([]);
  expect((await workspace(server)(...remove, "--dry-run", "--json")).value).toMatchObject({ dryRun: true, before: { role: "member" }, member: { role: null } });
  expect(await answering("n")(...remove)).toMatchObject({ code: 1 });
  expect(asked[0]).toMatch(/^Remove bo@example\.com .* from the workspace Design \(tenant_1\)\?\n[^]*Roles given to this person on single artifacts of this workspace are removed for good\. What comes with membership comes back/);
  for (const meanwhile of [() => { bo.tenantId = "tenant_1"; }, () => { bo.email = "new@example.com"; }, () => { state.workspaceAdmins.add("tenant_1 " + bo.id); }]) {
    expect(await answering("yes", meanwhile)(...remove)).toMatchObject({ code: 4, out: "", err: expect.stringContaining("Nothing was changed") });
    Object.assign(bo, { tenantId: "init", email: "bo@example.com" });
  }
  state.workspaceAdmins.delete("tenant_1 " + bo.id);
  expect(await answering("yes", () => state.leave(bo, "tenant_1"))(...remove)).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed: .*not a member/) });
  state.join(bo, "tenant_1");
  expect(writes(server)).toEqual([]);
  expect((await workspace(server)(...remove, "--yes", "--json")).value).toMatchObject({ changed: true, before: { role: "member" }, member: { userId: bo.id, role: null, artifactCount: null } });
  expect(role(bo.id)).toBeNull();
  expect((await workspace(server)(...remove, "--yes", "--json")).value).toMatchObject({ changed: false, member: { userId: bo.id, role: null } });
  expect(await workspace(server)("members", "remove", "design", "typo@example.com", "--yes", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(writes(server)).toEqual(["PUT tenants/tenant_1/members"]);
});

it("an address of several accounts is refused, also when only one is a member, and a disabled workspace keeps its members", async ({ server }) => {
  const { bo, row, role } = design(server), { state } = server, twin = state.account("BO@example.com");
  for (const args of [["set", "design", "bo@example.com", "--role", "admin"], ["remove", "design", "bo@example.com", "--yes"]])
    expect(await workspace(server)("members", ...args, "--json"), args[0]).toMatchObject({ code: 2, value: undefined, error: { code: "several_accounts", message: expect.stringMatching(new RegExp(`(?=[^]*${bo.id})[^]*${twin.id}`)) } });
  expect(writes(server)).toEqual([]);
  expect((await workspace(server)("members", "set", "design", bo.id, "--role", "admin", "--dry-run", "--json")).value).toMatchObject({ member: { userId: bo.id, role: "admin" } });
  expect(role(bo.id)).toBe("member");
  row.disabledAt = 5;
  const cy = state.account("cy@example.com");
  for (const args of [["add", "design", cy.id], ["set", "design", bo.id, "--role", "admin"], ["remove", "design", bo.id, "--yes"]])
    expect(await workspace(server)("members", ...args, "--json"), args[0]).toMatchObject({ code: 1, error: { code: "workspace_disabled", message: expect.stringContaining("workspace enable tenant_1") } });
  expect(writes(server)).toEqual([]);
});

it("says when nobody knows whether a change was saved, sends it once, and exits 4 when it was reversed", async ({ server }) => {
  const { bo, row } = design(server), { state } = server, cy = state.account("cy@example.com");
  const commands = [["rename", "design", "Brand"], ["disable", "design", "--yes"], ["members", "add", "design", cy.id], ["members", "set", "design", bo.id, "--role", "admin"], ["members", "remove", "design", bo.id, "--yes"]];
  for (const args of commands) {
    for (const broken of [() => new Response("<h1>504</h1>", { status: 504 }), () => { throw new TypeError("connection lost"); }, () => new Response("{}")]) {
      let sent = 0;
      const lost = await workspace(server, { intercept: method => { if (method !== "GET") { sent++; return broken(); } } })(...args, "--json");
      expect(lost, args.join(" ")).toMatchObject({ code: 1, value: undefined, error: { message: args[0] === "members" ? expect.stringMatching(/usr_\S+\) may (be|have been).*Look before you decide.*workspace members list tenant_1/) : expect.stringMatching(/may have been saved. You can repeat/) } });
      if (args[0] === "members") expect(lost.error.message).not.toMatch(/repeat/);
      expect(sent).toBe(1);
    }
    const reversed = await workspace(server, { intercept: method => method === "GET" ? undefined : Response.json({ ok: true }) })(...args, "--json");
    expect(reversed, args.join(" ")).toMatchObject({ code: 4, value: undefined });
  }
  expect(row).toMatchObject({ name: "Design", disabledAt: null });
});

it("passes on a refusal, and says who may when the token is a person's", async ({ server }) => {
  const { ann, bo } = design(server), { state } = server, cy = state.account("cy@example.com");
  const guest = await workspace(server, { intercept: refusing("PUT", () => Response.json({ error: "Guest accounts cannot be added\u001b[2J" }, { status: 403 })) })("members", "add", "design", cy.id);
  expect(guest).toMatchObject({ code: 1, out: "", err: "error 403: Guest accounts cannot be added [2J" });

  // Ann administers the workspace, but her token has no power. Cy is not in it, and Dee is in none: they learn no more than Ann.
  const texts = new Set<string>();
  for (const token of ["ann", "cy", "dee"].map(name => server.token(name + "@example.com"))) for (const args of [["show", "design"], ["show", "nowhere"], ["rename", "design", "Mine", "--dry-run"], ["disable", "design", "--yes"], ["enable", "design"], ["members", "list", "design"], ["members", "add", "design", cy.id],
    ["members", "set", "design", bo.id, "--role", "admin"], ["members", "remove", "design", bo.id, "--yes"], ["create", "sales", "Sales", "--admin", ann.id]]) {
    const { error, ...rest } = await workspace(server, { token })(...args, "--json");
    expect({ ...rest, error }, args.join(" ")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringMatching(new RegExp(`login --allow ${["create", "disable", "enable"].includes(args[0]) ? "admin" : "workspaces"}: `)) } });
    texts.add(error.message);
    expect(error).not.toHaveProperty("next");
    expect(rest.err).not.toMatch(/tenant|design/i);
  }
  expect(texts.size).toBe(2);
  // The operator of a server that lists no workspaces is still the operator.
  const empty = await workspace(server, { intercept: (_, url) => url.pathname.endsWith("/v1/tenants") ? Response.json({ tenants: [] }) : undefined })("show", "design", "--json");
  expect(empty).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(writes(server)).toEqual([]);
});

it("a token that the server rejects after the list needs a sign-in, and one that it accepts an administrator", async ({ server }) => {
  design(server);
  const token = server.token("ann@example.com"), rejected = { user: null, operator: false }, accepted = { user: { id: "usr_1" }, operator: false };
  for (const [status, code, me, expected, asked] of [[401, undefined, rejected, "token_unknown", 1], [403, undefined, rejected, "token_unknown", 1], [401, "token_expired", rejected, "token_expired", 0], [403, "token_revoked", rejected, "token_revoked", 0],
    [401, undefined, accepted, undefined, 1], [403, undefined, accepted, undefined, 1], [403, "forbidden", rejected, "token_unknown", 1],
    [401, "administrator_required", accepted, undefined, 1], [401, "administrator_required", rejected, "token_unknown", 1]] as const) {
    let times = 0;
    // The server answers the question about the token only once.
    const intercept = (_: string, url: URL) => url.pathname.endsWith("/tenants/tenant_1") ? Response.json({ error: "Administrator access required", code }, { status })
      : url.pathname.endsWith("/auth/me") ? times++ ? Response.json({ error: "Busy" }, { status: 503 }) : Response.json(me) : undefined;
    expect(await workspace(server, { token, intercept })("show", "design", "--json"), `${status} ${code}`).toMatchObject({ code: expected ? 3 : 1, value: undefined, error: { code: expected ?? "administrator_required" } });
    expect(times, `${status} ${code}`).toBe(asked);
  }
});

it("members add names exactly one account where the server takes its ID", async ({ server }) => {
  const { role } = design(server), { state } = server;
  state.features.push("exact-account");
  const one = state.account("cy@example.com"), two = state.account("CY@example.com"), silent = state.account("silent@example.com", { emailVerified: false });
  const add = (options: Parameters<typeof administrator>[1], ...args: string[]) => workspace(server, options)("members", "add", "design", ...args, "--json");
  expect(await add({}, "cy@example.com")).toMatchObject({ code: 2, error: { code: "several_accounts", message: expect.stringContaining(two.id) } });
  expect(await add({}, silent.id)).toMatchObject({ code: 1, error: { code: "address_not_verified" } });
  expect(await add({}, two.id)).toMatchObject({ code: 0, value: { changed: true, member: { userId: two.id, role: "member" } } });
  expect([role(one.id), role(two.id)]).toEqual([null, "member"]);
  // The members cannot be read afterwards: nobody else can have been added, so it counts as done.
  let sent = false;
  const unread = await add({ intercept: method => { if (method === "PUT") sent = true; else if (sent) return Response.json({}, { status: 500 }); } }, one.id, "--role", "admin");
  expect(unread).toMatchObject({ code: 0, value: { changed: true, member: { userId: one.id, role: "admin" } } });
  expect(role(one.id)).toBe("admin");
});

it("members add takes an address from somebody who administers only the workspace, and never looks among all accounts", async ({ server }) => {
  const { ann, bo, role } = design(server), { state } = server, cy = state.account("Cy@example.com", { displayName: "Cy" }), dee = state.account("dee@example.com"), eve = state.account("eve@example.com", { emailVerified: false });
  const token = state.empowered(["workspaces"], "ann@example.com");
  const add = (options: Parameters<typeof administrator>[1], ...args: string[]) => workspace(server, { token, ...options })("members", "add", "design", ...args, "--json");
  expect(await add({}, "cy@example.com", "--role", "admin", "--dry-run")).toMatchObject({ code: 0, value: { dryRun: true, before: { role: null }, member: { userId: null, email: "cy@example.com", role: "admin" }, notChecked: expect.stringMatching(/confirmed this address.*guest/), effects: expect.arrayContaining([expect.stringContaining("As an administrator they can")]) } });
  expect((await workspace(server, { token })("members", "add", "design", "cy@example.com", "--dry-run")).out).toMatch(/^Nothing was sent\. This would happen:\nAdded as member: cy@example\.com\n/);
  // Only an administrator of the server can look an ID up.
  expect(await add({}, cy.id)).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringContaining("by the email address") } });
  for (const who of ["eve@example.com", "nobody@example.com"]) expect(await add({}, who), who).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("has to sign in once") } });
  expect(await add({}, bo.id)).toMatchObject({ code: 0, value: { changed: false, member: { userId: bo.id } } });
  expect(await add({}, "BO@example.com", "--role", "admin")).toMatchObject({ code: 1, error: { code: "already_member", message: expect.stringContaining(`members set --role admin tenant_1 ${bo.id}`) } });
  expect([role(cy.id), role(eve.id)]).toEqual([null, null]);

  // An older server only says "ok", a newer one also whom it took.
  expect(await add({}, " cy@example.com ")).toMatchObject({ code: 0, err: "", value: { changed: true, before: { userId: cy.id, role: null, artifactCount: null }, member: { userId: cy.id, displayName: "Cy", role: "member", artifactCount: 0 } } });
  state.features.push("exact-account");
  expect(await add({}, "dee@example.com", "--role", "admin")).toMatchObject({ code: 0, value: { member: { userId: dee.id, role: "admin" } } });
  expect([role(cy.id), role(dee.id)]).toEqual(["member", "admin"]);
  expect(state.requests.filter(({ path }) => path.startsWith("/api/v1/admin/"))).toEqual([]);

  const fay = state.account("fay@example.com"), gil = state.account("gil@example.com"), hal = state.account("hal@example.com");
  let sent = false;
  const unread = await add({ intercept: method => { if (method === "PUT") sent = true; else if (sent) return Response.json({}, { status: 500 }); } }, "fay@example.com");
  expect(unread).toMatchObject({ code: 0, err: expect.stringContaining("reading it again failed"), value: { changed: true, member: { userId: fay.id, role: "member" } } });
  // The text names the account too, if the server did.
  sent = false;
  const ida = state.account("ida@example.com"), text = await workspace(server, { token, intercept: method => { if (method === "PUT") sent = true; else if (sent) return Response.json({}, { status: 500 }); } })("members", "add", "design", "ida@example.com");
  expect(text.out).toContain(`Added as member: ida@example.com (${ida.id})`);
  const lost = await add({ intercept: refusing("PUT", () => new Response("", { status: 504 })) }, "gil@example.com");
  expect(lost).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/gil@example\.com may be member in Design \(tenant_1\) now\. Look[^]*members list tenant_1/) } });
  expect(role(gil.id)).toBeNull();
  const guest = await add({ intercept: refusing("PUT", () => Response.json({ error: "Guest accounts cannot be added" }, { status: 403 })) }, "hal@example.com");
  expect(guest).toMatchObject({ code: 1, error: { message: "error 403: Guest accounts cannot be added" } });
  expect(role(hal.id)).toBeNull();

  // Bo is only a member, and the server decides that itself.
  expect(await workspace(server, { token: state.empowered(["workspaces"], "bo@example.com") })("members", "add", "design", "gil@example.com", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "role_required" } });
  expect(role(ann.id)).toBe("admin");
});

it("members add never takes a member for the account that has confirmed the address, because the list does not say who has", async ({ server }) => {
  const { role } = design(server), { state } = server, token = state.empowered(["workspaces"], "ann@example.com");
  const claims = state.account("cy@example.com", { emailVerified: false, displayName: "Not Cy" });
  state.join(claims, "tenant_1");
  const add = (options: Parameters<typeof administrator>[1], ...args: string[]) => workspace(server, { token, ...options })("members", "add", "design", "cy@example.com", ...args, "--json");
  for (const args of [[], ["--role", "admin"]]) expect(await add({}, ...args)).toMatchObject({ code: 1, value: undefined, error: { code: "not_found" } });
  expect(await add({}, "--dry-run")).toMatchObject({ code: 0, value: { notChecked: expect.stringContaining("a member already") } });
  const cy = state.account("cy@example.com", { displayName: "Cy" });
  expect(await add({})).toMatchObject({ code: 0, value: { changed: true, member: { userId: cy.id, role: "member" } } });
  expect([role(claims.id), role(cy.id)]).toEqual(["member", "member"]);
  // The server says that the right one is in it, but not which of the two that is.
  for (const args of [[], ["--role", "admin"]]) {
    const { error, ...rest } = await add({}, ...args);
    expect({ ...rest, error }).toMatchObject({ code: 1, value: undefined, error: { code: "already_member", message: expect.stringMatching(/^Nothing was changed\.[^]*members list tenant_1/) } });
    expect(error.message).not.toContain(claims.id);
  }
  // Two join at the same moment, and an older server does not say whom it took.
  const fay = state.account("fay@example.com"), other = state.account("fay@example.com", { emailVerified: false });
  const both = await workspace(server, { token, after: method => { if (method === "PUT") state.join(other, "tenant_1"); } })("members", "add", "design", "fay@example.com", "--json");
  expect(both).toMatchObject({ code: 0, value: { changed: true, member: { userId: null, email: "fay@example.com" } } });
  expect(role(fay.id)).toBe("member");
});

it("members add adds nobody when the address belongs to another ID by then", async ({ server }) => {
  const { role } = design(server), { state } = server, cy = state.account("cy@example.com"), other = state.account("other@example.com");
  state.features.push("exact-account");
  const moved = await workspace(server, { intercept: method => { if (method === "PUT") { cy.email = "moved@example.com"; other.email = "cy@example.com"; } } })("members", "add", "design", cy.id, "--json");
  expect(moved).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(new RegExp(`${cy.id}.* was not added to this workspace: cy@example.com is not their address`)) } });
  expect([role(cy.id), role(other.id)]).toEqual([null, null]);
});

it("artifacts finds any artifact in a workspace for its administrator, 50 at once, and opens none", async ({ server }) => {
  const { ann, bo } = design(server), { state } = server, token = state.empowered(["workspaces"], "ann@example.com"), run = (...args: string[]) => workspace(server, { token })("artifacts", ...args);
  for (let n = 0; n < 60; n++) state.artifact(`Tide ${n}`, bo, { tenantId: "tenant_1", slug: `tide-${n}` });
  state.artifact("Tide gone", bo, { tenantId: "tenant_1", slug: "gone", deletedAt: 5 });
  state.artifact("Tide down", bo, { tenantId: "tenant_1", slug: "down", takenDownAt: 5 });
  state.artifact("Tide elsewhere", ann, { tenantId: "init", slug: "elsewhere" });
  state.requests = [];
  const first = await run("design", "--query", "tide", "--json");
  expect(first).toMatchObject({ code: 0, value: { workspace: { id: "tenant_1" }, nextCursor: "50" }, err: expect.stringMatching(/^Next page: reslope \S+ workspace artifacts --query=tide --cursor 50 --json tenant_1$/) });
  const second = await run("design", "--query", "tide", "--cursor", "50", "--json"), slugs = [...first.value.artifacts, ...second.value.artifacts].map(({ slug }: { slug: string }) => slug);
  expect(second).toMatchObject({ err: "", value: { nextCursor: null } });
  expect([slugs.length, new Set(slugs).size, slugs.includes("gone"), slugs.includes("elsewhere")]).toEqual([61, 61, false, false]);
  expect((await run("design", "--query", "DOWN", "--json")).value.artifacts).toEqual([{ id: "site_down", slug: "down", title: "Tide down", state: "taken-down", ownerId: bo.id }]);
  expect((await run("design", "--query", "tide-59")).out).toBe(`tide-59\tTide 59\tlive\t${bo.id}`);
  expect((await run("design", "--query", "nothing")).out).toBe("No artifacts match.");
  expect(state.requests.filter(({ path }) => path.startsWith("/api/v1/admin/") || path.startsWith("/api/v1/artifacts/"))).toEqual([]);

  state.requests = [];
  for (const args of [["--query", "x".repeat(101)], ["--cursor", "-1"]]) expect((await run("design", ...args)).code).toBe(2);
  expect(state.requests).toEqual([]);
  for (const reply of [{}, { artifacts: [] }, { nextCursor: null }, { artifacts: [], nextCursor: "\u001b[2J" }])
    expect(await workspace(server, { token, intercept: (_, url) => url.pathname.endsWith("/artifacts") ? Response.json(reply) : undefined })("artifacts", "design", "--json"), JSON.stringify(reply)).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("incomplete answer") } });
  // Bo is only a member, and nobody asks with the everyday sign-in.
  expect(await workspace(server, { token: state.empowered(["workspaces"], "bo@example.com") })("artifacts", "design", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "role_required" } });
  expect(await workspace(server, { token: server.token("ann@example.com") })("artifacts", "design", "--json")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope" } });
  state.features = state.features.filter(name => name !== "workspace-artifacts");
  expect(await run("design", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_supported", next: expect.stringMatching(/workspace show tenant_1$/) } });
});
