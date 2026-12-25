import { expect } from "vitest";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

type Options = Parameters<typeof administrator>[1];
type Row = Record<string, any>;
/** Design with Ann as administrator and Bo as member, Sales without anybody, and Cy and Di outside of both. */
function fill({ state }: FakeServer) {
  state.workspaces.push({ id: "tenant_1", slug: "design", name: "Design", disabledAt: null }, { id: "tenant_2", slug: "sales", name: "Sales", disabledAt: null });
  const [ann, bo, cy, di] = ["ann", "bo", "cy", "di"].map(name => state.account(name + "@example.com"));
  state.join(ann, "tenant_1", true); state.join(bo, "tenant_1");
  return { ann, bo, cy, di, design: state.workspaces.at(-2)!, sales: state.workspaces.at(-1)! };
}
const sent = (server: FakeServer) => server.state.requests.filter(({ method }) => method !== "GET").map(({ method, path }) => method + " " + path.replace("/api/v1/", ""));
const file = (dir: string, text: string) => put(dir, "server.yaml", "version: 1\n" + text);
const apply = (server: FakeServer, dir: string, text: string, options?: Options, ...flags: string[]) => administrator(server, options)("apply", file(dir, text), ...flags.length ? flags : ["--yes"], "--json");
const titles = (rows: Row[]) => rows.map(({ title }) => title);
const role = ({ state }: FakeServer, id: string, workspace = "tenant_1") => !state.accounts.find(row => row.id === id)!.memberships.some(row => row.id === workspace) ? null : state.workspaceAdmins.has(workspace + " " + id) ? "admin" : "member";
/** A change of every kind: Bo takes over from Ann, Cy joins, and there is a new workspace that is closed. */
const everything = `settings: {createPolicy: login, auditRetentionDays: 30, signInDomains: [], signInEmails: [z@x.example, a@x.example]}
tagGroups: [{name: client, label: Client}, {name: project, label: Projects}]
workspaces:
  - slug: legal
    name: Legal
    disabled: true
    members: [{email: di@example.com, role: member}, {email: cy@example.com, role: admin}, {email: ann@example.com, role: admin}]
  - id: tenant_1
    name: Studio
    disabled: false
    members: [{email: ann@example.com, role: member}, {email: bo@example.com, role: admin}, {email: cy@example.com, role: member}]
  - {slug: sales, disabled: true, members: [{email: bo@example.com, role: member}]}
`;

it("brings the server to the file, whoever gets a role before another one loses it, and then has nothing to do", async ({ dir, server }) => {
  const { ann, bo, cy, di, design } = fill(server), { state } = server;
  design.disabledAt = 5;
  const preview = await apply(server, dir, everything, undefined, "--dry-run");
  expect(preview).toMatchObject({ code: 0, err: "", value: { changed: true, dryRun: true, done: [], failed: null, notChecked: expect.stringMatching(/too high.*guest/) } });
  expect(sent(server)).toEqual([]);
  const { code, value, err } = await apply(server, dir, everything), id = value.done.find((row: Row) => row.step === "workspace.create").workspace.id;
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(id).toMatch(/^tenant_/);
  const legal = `Legal (${id})`, named = (row: { email: string | null; id: string }) => `${row.email} (${row.id})`;
  expect(titles(value.done)).toEqual([
    "Change settings for everybody: createPolicy, auditRetentionDays, signInDomains, signInEmails", "Add the tag group client (Client)", "Change the label of the tag group project to Projects",
    `Create the workspace ${legal}`, `Add ${named(di)} to ${legal} as member`, `Add ${named(ann)} to ${legal} as administrator`, `Disable the workspace ${legal}`,
    "Enable the workspace Design (tenant_1)", "Rename the workspace Design (tenant_1) to Studio", `Change the role of ${named(bo)} in Studio (tenant_1) to administrator`, `Add ${named(cy)} to Studio (tenant_1) as member`,
    `Change the role of ${named(ann)} in Studio (tenant_1) to member`, `Add ${named(bo)} to Sales (tenant_2) as member`, "Disable the workspace Sales (tenant_2)"]);
  expect(value).toMatchObject({ changed: true, failed: null, notDone: [], differences: [], revision: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(value.done.every((row: Row) => row.changed && row.places.length)).toBe(true);
  // The same consequences as before the change, and as the single commands show.
  expect(value.done.map((row: Row) => row.effects)).toEqual(preview.value.notDone.map((row: Row) => row.effects));
  const all = value.done.flatMap((row: Row) => row.effects).join("\n");
  for (const part of ["Publishing without an account stops", "Removes entries older than 30 days for good", "is its first administrator", "Nobody can open its artifacts any more", "They lose the rights of an administrator", "can never be changed"]) expect(all).toContain(part);
  expect(sent(server)).toHaveLength(14);
  expect([ann, bo, cy].map(row => role(server, row.id))).toEqual(["member", "admin", "member"]);
  expect([ann, cy, di].map(row => role(server, row.id, id))).toEqual(["admin", "admin", "member"]);
  expect(Object.fromEntries(state.settings.filter(row => row.source === "console").map(row => [row.key, row.value]))).toEqual({ createPolicy: "login", auditRetentionDays: 30, signInDomains: "", signInEmails: "a@x.example,z@x.example" });
  expect(state.workspaces.map(row => [row.slug, row.name, row.disabledAt !== null]).slice(2)).toEqual([["design", "Studio", false], ["sales", "Sales", true], ["legal", "Legal", true]]);

  expect(await administrator(server)("diff", file(dir, everything), "--json")).toMatchObject({ code: 0, value: { same: true, revision: value.revision } });
  expect(await apply(server, dir, everything + "revision: old")).toMatchObject({ code: 0, value: { changed: false, done: [], failed: null, notDone: [], revision: value.revision } });
  expect(sent(server)).toHaveLength(14);
});

it("removes nobody and deletes nothing, lists what stays, and null returns a setting to the environment", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server;
  state.settings = state.settings.map(row => row.key === "createPolicy" ? { ...row, value: "token", source: "console", updatedAt: 5 } : row);
  const { value } = await apply(server, dir, "settings: {createPolicy: null}\ntagGroups: []\nworkspaces: [{id: tenant_1, members: []}]");
  expect(value).toMatchObject({ changed: true, done: [{ step: "settings", places: ["settings.createPolicy"] }] });
  expect(state.settings[0]).toMatchObject({ value: "open", source: "environment" });
  expect(value.onlyOnServer.filter(({ kind }: Row) => ["tagGroup", "member"].includes(kind))).toHaveLength(4);
  expect(state.groups).toHaveLength(2);
  expect([ann, bo].map(row => role(server, row.id))).toEqual(["admin", "member"]);
  const { out } = await administrator(server)("apply", file(dir, "tagGroups: [{name: client, label: Client}]"), "--yes");
  expect(out).toMatch(/^Done:\n  Add the tag group client \(Client\)\n    People see [^]*\nRevision of the server now: \w+\nNot in the file, so they stay: /);
});

it("finds everything that the server would refuse before it sends anything, with its place", async ({ dir, server }) => {
  const { ann, bo, sales } = fill(server), { state } = server, long = "x".repeat(101);
  sales.disabledAt = 5;
  const off = state.account("off@example.com", { disabledAt: 5 }), silent = state.account("silent@example.com", { emailVerified: false }), twin = state.account("twin@example.com"), other = state.account("TWIN@example.com");
  const { code, error, value } = await apply(server, dir, `settings: {createPolicy: closed}
tagGroups: [{name: project, label: " Project"}, {name: client, label: ${"x".repeat(41)}}]
workspaces:
  - {slug: init, disabled: true}
  - {slug: design, name: ${long}, members: [{id: ${ann.id}, role: member}, {id: ${off.id}, role: admin}, {id: ${silent.id}, role: member}, {id: ${twin.id}, role: member}]}
  - {slug: sales, members: [{id: ${bo.id}, role: member}]}
  - {slug: a b, name: " Spaces "}
  - {slug: legal, members: [{id: ${bo.id}, role: member}]}
  - {id: tenant_9, name: Nine, members: [{id: ${bo.id}, role: admin}]}
  - {slug: first, name: First, members: [{id: ${silent.id}, role: admin}, {id: ${other.id}, role: admin}]}
  - {slug: known, name: Known, members: [{email: nobody@example.com, role: admin}]}
`);
  expect({ code, value, kind: error.code }).toEqual({ code: 2, value: undefined, kind: "invalid_file" });
  expect(error.message.split("\n").map((line: string) => line.slice(0, line.indexOf(": ")))).toEqual(["settings.createPolicy", "workspaces[7].members[0].email", "tagGroups[0].label", "tagGroups[1].label", "workspaces[1].name", "workspaces[0].disabled",
    "workspaces[1].members[1]", "workspaces[1].members[2]", "workspaces[1].members[3]", "workspaces[1].members", "workspaces[2].members[0]", "workspaces[3].slug", "workspaces[3].name", "workspaces[3].members",
    "workspaces[4].name", "workspaces[4].members", "workspaces[5].id", "workspaces[6].members[1]"]);
  for (const part of [/tenant_9.*leave the id out/, /off@example\.com.*disabled/, /silent@example\.com.*no verified address/, /2 accounts have the verified address/, /letters, digits or hyphens/]) expect(error.message).toMatch(part);
  expect(sent(server)).toEqual([]);
});

it("an administrator with a disabled account does not count, and members come before a workspace closes", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server;
  state.join(state.account("off@example.com", { disabledAt: 5 }), "tenant_1", true);
  const demote = `workspaces: [{slug: design, disabled: true, members: [{id: ${ann.id}, role: member}`;
  expect(await apply(server, dir, demote + "]}]")).toMatchObject({ code: 2, error: { message: expect.stringMatching(/^workspaces\[0\]\.members: nobody would be left/) } });
  expect(await apply(server, dir, demote + `, {id: ${bo.id}, role: admin}]}]`)).toMatchObject({ code: 0, value: { done: [{ member: { id: bo.id } }, { member: { id: ann.id } }, { step: "workspace.disable" }], differences: [] } });
});

it("asks with every consequence, and needs --yes where nobody can answer", async ({ dir, server }) => {
  fill(server);
  server.state.workspaces.find(row => row.id === "tenant_2")!.name = nasty;
  expect(await administrator(server)("apply", file(dir, everything), "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
  let question = "";
  const no = await administrator(server, { ask: async text => { question = text; return "no"; } })("apply", file(dir, everything));
  expect(no).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  expect(question).not.toMatch(controls);
  for (const part of [`Change the server ${server.url}`, "createPolicy: open → login", "Removes entries older than 30 days for good", "They lose the rights of an administrator", "Nobody can open its artifacts any more", "Nobody is removed"]) expect(question).toContain(part);
  expect(sent(server)).toEqual([]);
  const text = "settings: {signInPolicy: restricted}\nworkspaces: [{slug: design, name: Studio}]";
  const yes = await administrator(server, { ask: async text => { question = text; return "yes"; } })("apply", file(dir, text));
  expect(yes).toMatchObject({ code: 0, err: "" });
  expect(question).toContain("this locks out everybody");
  expect(yes.out).toMatch(/^Done:\n  Change settings for everybody: signInPolicy\n    signInPolicy: open → restricted[^]*locks out everybody[^]*\n  Rename the workspace/);
});

it("a change during the question is exit 4, and nothing is sent", async ({ dir, server }) => {
  const { cy, design } = fill(server), { state } = server;
  // Each change with what undoes it. The last one gives the address to a second account.
  const changes = [[() => { design.name = "Other"; }, () => { design.name = "Design"; }], [() => { state.groups.push({ name: "x", label: "X" }); }, () => { state.groups.pop(); }],
    [() => { cy.disabledAt = 5; }, () => { cy.disabledAt = null; }], [() => { state.accounts[0].tenantId = "tenant_1"; }, () => { state.accounts[0].tenantId = "init"; }], [() => { state.account("CY@example.com"); }, () => {}]];
  for (const [change, undo] of changes) {
    expect(await administrator(server, { ask: async () => { change(); return "yes"; } })("apply", file(dir, `workspaces: [{slug: design, disabled: true, members: [{id: ${cy.id}, role: member}]}]`)))
      .toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed\..*admin diff/) });
    undo();
  }
  expect(sent(server)).toEqual([]);
});

it("a file of an older state is exit 4 and says what helps, also with --dry-run", async ({ dir, server }) => {
  const { design } = fill(server), exported = (await administrator(server)("export")).out, text = exported.replace("name: Sales", "name: Sale").replace("version: 1\n", "");
  design.name = "Other";
  for (const flag of ["--yes", "--dry-run"]) expect(await apply(server, dir, text, undefined, flag)).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/admin diff[^]*export again[^]*"revision"/) } });
  expect(sent(server)).toEqual([]);
  expect(await apply(server, dir, text.replace(/revision: .*\n/, ""))).toMatchObject({ code: 0, value: { done: [{ step: "workspace.rename" }, { step: "workspace.rename" }] } });
  // With the revision of the answer, the file fits again.
  const { value: { revision } } = await apply(server, dir, "workspaces: [{slug: sales, name: Sold}]");
  expect(await apply(server, dir, `revision: ${revision}\nworkspaces: [{slug: sales, name: Sales}]`)).toMatchObject({ code: 0, value: { changed: true } });
});

it("the first step fails: its own exit code, and the rest is listed as not done", async ({ dir, server }) => {
  fill(server);
  const text = "settings: {auditRetentionDays: 4000}\ntagGroups: [{name: client, label: Client}]";
  const refused = await apply(server, dir, text);
  expect(refused).toMatchObject({ code: 1, value: { changed: false, done: [], failed: { step: "settings", maybeSaved: false, message: expect.stringContaining("between 0 and 3650") }, notDone: [{ step: "tagGroup" }], differences: [{}, {}] }, error: { message: expect.stringContaining("3650") } });
  expect(sent(server)).toEqual(["PUT admin/settings"]);
  const lost = await apply(server, dir, text, { intercept: method => method === "PUT" ? new Response("<html>", { status: 502 }) : undefined });
  expect(lost).toMatchObject({ code: 1, value: { changed: null, done: [], failed: { maybeSaved: true }, notDone: [{}] }, error: { message: expect.stringMatching(/may have been saved.*admin diff/) } });
  expect(lost.error.message).not.toMatch(/repeat|rerun|again/i);
  expect(await apply(server, dir, text, { intercept: method => method === "PUT" ? Response.json({ error: "Administrator access required" }, { status: 401 }) : undefined })).toMatchObject({ code: 1, value: { failed: { maybeSaved: false } }, error: { code: "administrator_required" } });
  expect(sent(server)).toHaveLength(1);
  const { out, err } = await administrator(server)("apply", file(dir, text), "--yes");
  expect(out).toMatch(/^Failed:\n  Change settings for everybody: auditRetentionDays\n    auditRetentionDays: 0 → 4000\n[^]*\nNot done:\n  Add the tag group client \(Client\)\n    People see /);
  expect(err).toContain("3650");
});

it("a later step fails or gets no answer: exit 5, and what is done stays", async ({ dir, server }) => {
  const { cy } = fill(server), { state } = server;
  const text = "settings: {createPolicy: login}\nworkspaces: [{slug: design, name: Studio, members: [{email: cy@example.com, role: member}]}]", at = "/tenants/tenant_1/members";
  const answers = (answer: () => Response): Options => ({ intercept: (method, url) => method === "PUT" && url.pathname.endsWith(at) ? answer() : undefined });
  const refused = await apply(server, dir, text, answers(() => Response.json({ error: "Guests cannot join" }, { status: 403 })));
  expect(refused).toMatchObject({ code: 5, value: { changed: true, done: [{ step: "settings" }, { step: "workspace.rename" }], failed: { step: "member.add", maybeSaved: false, member: { id: cy.id } }, notDone: [], differences: [{ kind: "member" }] },
    error: { code: "partly_done", message: expect.stringMatching(/only in part\.\n.*Guests cannot join\n.*admin diff/) } });
  // The answer is lost, although the server saved the change.
  state.settings = state.settings.map(row => ({ ...row, value: row.envValue, source: "environment", updatedAt: null }));
  const lost = await apply(server, dir, text, answers(() => { state.join(cy, "tenant_1"); return new Response("", { status: 504 }); }));
  expect(lost).toMatchObject({ code: 5, value: { done: [{ step: "settings" }], failed: { step: "member.add", maybeSaved: true }, differences: [] }, error: { message: expect.stringContaining("may have been saved") } });
  expect(await apply(server, dir, text)).toMatchObject({ code: 0, value: { changed: false } });
});

it("a new workspace without an answer: nothing is sent for it any more", async ({ dir, server }) => {
  fill(server);
  const text = "tagGroups: [{name: client, label: Client}]\nworkspaces: [{slug: legal, name: Legal, members: [{email: ann@example.com, role: admin}, {email: bo@example.com, role: member}]}]";
  const { code, value } = await apply(server, dir, text, { intercept: (method, url) => method === "POST" && url.pathname.endsWith("/tenants") ? new Response("", { status: 504 }) : undefined });
  expect({ code, value }).toMatchObject({ code: 5, value: { done: [{ step: "tagGroup" }], failed: { step: "workspace.create", maybeSaved: true, workspace: { id: null, slug: "legal" } }, notDone: [{ step: "member.add" }], differences: [{ kind: "workspace" }] } });
  expect(sent(server)).toEqual(["POST admin/tag-groups"]);
});

it("notices what somebody else does between the steps", async ({ dir, server }) => {
  const { ann, bo, cy, design } = fill(server), { state } = server;
  const during = (change: () => void): Options => { let first = true; return { intercept: method => { if (method !== "GET" && first) { first = false; change(); } } }; };
  const text = `tagGroups: [{name: client, label: Client}]\nworkspaces: [{slug: design, members: [{id: ${cy.id}, role: member}]}]`;
  expect(await apply(server, dir, text, during(() => state.join(cy, "tenant_1")))).toMatchObject({ code: 0, value: { done: [{ changed: true }, { step: "member.add", changed: false }] } });
  state.leave(cy, "tenant_1"); state.groups.pop();
  expect(await apply(server, dir, text, during(() => state.join(cy, "tenant_1", true)))).toMatchObject({ code: 5, value: { failed: { maybeSaved: false, code: "conflict" }, differences: [{ server: "admin" }] } });
  state.leave(cy, "tenant_1"); state.groups.pop();
  // The address belongs to somebody else by now.
  const moved = await apply(server, dir, text, during(() => { cy.email = "new@example.com"; bo.email = "cy@example.com"; }));
  expect(moved).toMatchObject({ code: 5, value: { failed: { saved: false, maybeSaved: false, message: expect.stringContaining(`cy@example.com (${cy.id}) was not added to this workspace`) } } });
  expect(role(server, cy.id)).toBeNull();
  // The same person got a role in another workspace just before: the message must not deny that.
  bo.email = "bo@example.com";
  const twice = await apply(server, dir, `workspaces: [{slug: design, members: [{id: ${bo.id}, role: admin}]}, {slug: sales, members: [{id: ${bo.id}, role: member}]}]`, during(() => { bo.email = "newer@example.com"; }));
  expect(twice).toMatchObject({ code: 5, value: { changed: true, done: [{ step: "member.role", changed: true }], failed: { step: "member.add", saved: false, maybeSaved: false, message: expect.stringContaining("was not added to this workspace") } } });
  expect(JSON.stringify(twice)).not.toContain("Nothing was changed");
  expect([role(server, bo.id), role(server, bo.id, "tenant_2")]).toEqual(["admin", null]);
  // Undone right after the last step.
  let named = false;
  const undone = await apply(server, dir, "workspaces: [{slug: design, name: Studio}, {slug: sales, name: Sold}]", { intercept: (method, url) => { if (method === "PATCH" && url.pathname.endsWith("tenant_2")) named = true; else if (named) design.name = "Design"; } });
  expect(undone).toMatchObject({ code: 4, value: { done: [{}, {}], failed: null, differences: [{ kind: "workspace.name" }] }, error: { message: expect.stringContaining("somebody else") } });
  expect(role(server, ann.id)).toBe("admin");
});

it("says so when the server cannot be read after the last step", async ({ dir, server }) => {
  fill(server);
  let saved = false;
  const { code, value, err } = await apply(server, dir, "tagGroups: [{name: client, label: Client}]", { intercept: method => { if (method === "POST") saved = true; else if (saved) return Response.json({ error: "No" }, { status: 400 }); } });
  expect({ code, value }).toMatchObject({ code: 0, value: { changed: true, done: [{}], revision: null, differences: null, onlyOnServer: null } });
  expect(err).toMatch(/confirmed every step.*admin diff/);
});

it("needs the operator token, and a file for this server", async ({ dir, server }) => {
  expect(await apply(server, dir, "", { token: server.token("ann@example.com") })).toMatchObject({ code: 1, value: undefined, error: { code: "administrator_required" } });
  expect(await apply(server, dir, "server: https://other.example")).toMatchObject({ code: 2, value: undefined, error: { code: "invalid_file" } });
});

it("says who administers a workspace afterwards without a verified address, and does not refuse it", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), text = `workspaces: [{slug: design, members: [{id: ${bo.id}, role: admin}, {id: ${ann.id}, role: member}]}]`, warning = /no active administrator of this workspace has a verified address.*may be unable to sign in/;
  const effects = async (...flags: string[]) => { const { code, value } = await apply(server, dir, text, undefined, ...flags); expect(code).toBe(0); return [...value.done, ...value.notDone].map((row: Row) => row.effects.join(" ")); };
  expect((await effects("--dry-run")).join()).not.toMatch(warning);
  bo.emailVerified = false;
  const off = server.state.join(cy, "tenant_1", true);
  // One whose account is disabled does not help.
  off.disabledAt = 5;
  let question = "";
  await administrator(server, { ask: async text => { question = text; return "no"; } })("apply", file(dir, text));
  expect(question).toMatch(warning);
  for (const flag of ["--dry-run", "--yes"]) expect(await effects(flag)).toEqual([expect.not.stringMatching(warning), expect.stringMatching(warning)]);
});

it("the text of --yes has the values, the people and what each step does, done or not", async ({ dir, server }) => {
  const { ann } = fill(server);
  const text = "settings: {signInPolicy: restricted, auditRetentionDays: 1}\nworkspaces: [{slug: legal, name: Legal, members: [{email: ann@example.com, role: admin}]}, {slug: sales, disabled: true}]";
  const { out, code } = await administrator(server, { intercept: method => method === "PATCH" ? Response.json({ error: "No" }, { status: 400 }) : undefined })("apply", file(dir, text + "\ntagGroups: [{name: client, label: Client}]"), "--yes");
  expect(code).toBe(5);
  for (const part of ["signInPolicy: open → restricted", "locks out everybody", "older than 1 days for good", `ann@example.com (${ann.id}) is its first administrator`]) expect(out.split("\nFailed:\n")[0]).toContain(part);
  expect(out.split("\nFailed:\n")[1]).toMatch(/^  Disable the workspace Sales \(tenant_2\)\n    Nobody can open its artifacts/);
});

it("a step that cannot be read was not sent, and nothing advises to repeat the command", async ({ dir, server }) => {
  const { cy } = fill(server), text = "settings: {createPolicy: login}\nworkspaces: [{slug: design, members: [{email: cy@example.com, role: admin}]}]";
  const html = () => new Response("<html>", { status: 503 });
  for (const [path, broken] of [["/tenants/tenant_1/members", html], ["/admin/users", html], ["/admin/users", () => Response.json({ users: [{ id: "usr_same" }], total: 2 })]] as const) {
    let saved = false;
    const { code, value, error } = await apply(server, dir, text, { intercept: (method, url) => { if (method === "PUT") saved = true; else if (saved && url.pathname.endsWith(path)) return broken(); } });
    expect({ code, value }, path).toMatchObject({ code: 5, value: { changed: true, done: [{ step: "settings" }], failed: { step: "member.add", saved: false, maybeSaved: false } } });
    for (const message of [value.failed.message, error.message]) {
      expect(message).toMatch(/This step was not sent.*listed under done.*admin diff/);
      expect(message).not.toMatch(/rerun|repeat|again|upload|nothing was changed/i);
    }
    server.state.settings = server.state.settings.map(row => ({ ...row, value: row.envValue, source: "environment", updatedAt: null }));
  }
  expect(role(server, cy.id)).toBeNull();
  const first = await apply(server, dir, "workspaces: [{slug: design, members: [{email: cy@example.com, role: admin}]}]", { intercept: (() => { let reads = 0; return (_: string, url: URL) => url.pathname.endsWith("/tenant_1/members") && ++reads > 1 ? html() : undefined; })() });
  expect(first).toMatchObject({ code: 1, value: { changed: false, revision: null, problems: null }, error: { message: expect.stringContaining("not sent") } });
}, 20_000);

it("a file that does not fit the server any more is not compared, and nothing is claimed about the rest", async ({ dir, server }) => {
  const { bo } = fill(server), text = `tagGroups: [{name: client, label: Client}]\nworkspaces: [{slug: design, members: [{id: ${bo.id}, email: bo@example.com, role: admin}]}]`;
  const moving = (): Options => ({ intercept: method => { if (method === "POST") bo.email = "new@example.com"; } }), problem = expect.stringMatching(/^workspaces\[0\]\.members\[0\]: .*do not belong together/);
  const applied = await apply(server, dir, text, moving());
  expect(applied).toMatchObject({ code: 4, value: { failed: null, problems: [problem], differences: null, onlyOnServer: null, revision: expect.any(String) }, error: { message: expect.stringContaining("could not be compared") } });
  // Not a member: the address check stops the step.
  bo.email = "bo@example.com"; server.state.leave(bo, "tenant_1"); server.state.groups.pop();
  expect(await apply(server, dir, text, moving())).toMatchObject({ code: 5, value: { failed: { step: "member.add" }, problems: [problem], differences: null, onlyOnServer: null } });
  bo.email = "bo@example.com"; server.state.groups.pop();
  const { out } = await administrator(server, moving())("apply", file(dir, text), "--yes");
  expect(out).toMatch(/could not be compared:\n  workspaces\[0\]\.members\[0\]/);
  expect(out).not.toContain("Not in the file");
  bo.email = "bo@example.com";
  expect(await apply(server, dir, text)).toMatchObject({ code: 0, value: { problems: [], differences: [] } });
});

it("a change that the server confirmed is a change, also when somebody reverses it at once", async ({ dir, server }) => {
  const { design } = fill(server), text = "workspaces: [{slug: design, disabled: true}, {slug: sales, name: Sold}]";
  const reversing = (): Options => { let saved = false; return { intercept: method => { if (method === "PATCH") saved = true; else if (saved) design.disabledAt = null; } }; };
  const { code, value, error } = await apply(server, dir, text, reversing());
  expect({ code, value }).toMatchObject({ code: 5, value: { changed: true, done: [], failed: { step: "workspace.disable", saved: true, message: expect.stringMatching(/was saved, but somebody else changed/) }, notDone: [{ step: "workspace.rename" }] } });
  expect(error.message).not.toContain("may have been saved");
  expect(sent(server)).toEqual(["PATCH tenants/tenant_1"]);
  expect((await administrator(server, reversing())("apply", file(dir, text), "--yes")).out).toMatch(/^Saved, but it is not as asked now/);
});

it("the one administrator who cannot be added by address creates the workspace", async ({ dir, server }) => {
  const { ann } = fill(server), silent = server.state.account("silent@example.com", { emailVerified: false });
  const { code, value } = await apply(server, dir, `workspaces: [{slug: legal, name: Legal, members: [{id: ${ann.id}, role: admin}, {id: ${silent.id}, role: admin}]}]`);
  expect({ code, value }).toMatchObject({ code: 0, value: { done: [{ step: "workspace.create", member: { id: silent.id } }, { step: "member.add", member: { id: ann.id } }], differences: [] } });
});

it("an old revision stops only a file that would change something", async ({ dir, server }) => {
  expect(await apply(server, dir, "revision: old")).toMatchObject({ code: 0, value: { changed: false } });
  expect((await administrator(server)("apply", "--help")).out).toMatch(/old revision is refused only if it would change something/);
});

it("speaks of a guest in the words of the command line, and names what it cannot check for every role", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), refusal = { intercept: (method: string) => method === "PUT" ? Response.json({ error: "Guest accounts cannot be added to a tenant or made administrators" }, { status: 403 }) : undefined };
  const { code, value, error } = await apply(server, dir, `workspaces: [{slug: design, members: [{id: ${cy.id}, role: member}]}]`, refusal);
  expect({ code, value, error }).toMatchObject({ code: 1, value: { failed: { code: "guest_account", maybeSaved: false } }, error: { code: "guest_account", message: expect.stringContaining("is a guest account") } });
  expect(error.message).not.toContain("tenant or");
  server.state.join(bo, "tenant_1", true);
  expect((await apply(server, dir, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: member}]}]`, undefined, "--dry-run")).value.notChecked).toMatch(/guest/);
});

it("a file name cannot break the lines of the output", async ({ dir, server }) => {
  const name = put(dir, "one\ntwo.yaml", "version: 1\ntagGroups: [{name: client, label: Client}]");
  for (const flags of [[], ["--json"]]) {
    let saved = false;
    const { code, err } = await administrator(server, { intercept: method => { if (method === "POST") saved = true; else if (saved) return Response.json({ error: "No" }, { status: 400 }); } })("apply", name, "--yes", ...flags);
    expect(code).toBe(0);
    expect(err).toMatch(/^The server confirmed every step.*one two\.yaml'?$/);
    server.state.groups.pop();
  }
});
