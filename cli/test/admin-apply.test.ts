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
  for (const flag of ["--yes", "--dry-run"]) expect(await apply(server, dir, text, undefined, flag)).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/admin diff[^]*export again[^]*"revision"/), next: expect.stringMatching(/^reslope --base=\S+ admin diff \S+$/) } });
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
  expect(await apply(server, dir, "", { token: server.token("ann@example.com") })).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope" } });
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

/** Applies with --prune, by default with --yes. The file gets the revision of the server as it is now. */
const revised = async (server: FakeServer, text: string) => `revision: ${(await administrator(server)("export", "--json")).value.revision}\n${text}`;
const prune = async (server: FakeServer, dir: string, text: string, options?: Options, flag = "--yes") => apply(server, dir, await revised(server, text), options, "--prune", flag);
const steps = (rows: Row[]) => rows.map(({ step, member, tagGroup }) => [step, member?.id ?? tagGroup].filter(Boolean).join(" "));
/** Answers or changes something at the nth request of a kind. */
const at = (kind: (method: string, url: URL) => boolean, act: () => Response | void, n = 1): Options => { let seen = 0; return { intercept: (method, url) => { if (kind(method, url) && ++seen === n) return act(); } }; };
const removal = (method: string, url: URL) => method === "PUT" && url.pathname.endsWith("/members");
const noLists = "settings: {}\n";

it("--prune removes the members and tag groups that a list in the file leaves out, and nothing else", async ({ dir, server }) => {
  const { ann, bo, cy, di, design } = fill(server), { state } = server;
  state.join(cy, "tenant_1"); state.join(di, "tenant_2"); state.join(bo, "tenant_2");
  const accounts = state.accounts.length, spaces = state.workspaces.length, names = state.groups.map(({ name }) => name);
  // Sales has no list of members, and init is not in the file.
  const text = `tagGroups: [{name: client, label: Client}, {name: ${names[0]}, label: ${state.groups[0].label}}]\nworkspaces:\n  - {slug: design, disabled: true, members: [{id: ${ann.id}, role: admin}, {id: ${di.id}, role: member}]}\n  - {slug: sales}\n`;
  const preview = await prune(server, dir, text, undefined, "--dry-run");
  expect(preview).toMatchObject({ code: 0, value: { dryRun: true, peopleRemoved: 2, done: [] } });
  expect(sent(server)).toEqual([]);
  const { code, value, err } = await prune(server, dir, text);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(steps(value.done)).toEqual(["tagGroup", ...names.slice(1).map(() => "tagGroup.remove"), `member.add ${di.id}`, `member.remove ${bo.id}`, `member.remove ${cy.id}`, "workspace.disable"]);
  expect(value.done.map(({ title, effects }: Row) => [title, effects])).toEqual(preview.value.notDone.map(({ title, effects }: Row) => [title, effects]));
  expect(value.done.find((row: Row) => row.step === "member.remove")).toMatchObject({ changed: true, places: ["workspaces[0].members"], workspace: { id: "tenant_1" }, title: `Remove bo@example.com (${bo.id}) from Design (tenant_1)` });
  expect(value).toMatchObject({ peopleRemoved: 2, differences: [], failed: null });
  expect(value.onlyOnServer.filter(({ kind, workspace }: Row) => kind === "tagGroup" || kind === "member" && workspace.id === "tenant_1")).toEqual([]);
  expect([ann, bo, cy, di].map(row => role(server, row.id))).toEqual(["admin", null, null, "member"]);
  expect([bo, di].map(row => role(server, row.id, "tenant_2"))).toEqual(["member", "member"]);
  expect([state.accounts.length, state.workspaces.length, state.groups.map(({ name }) => name), design.disabledAt !== null]).toEqual([accounts, spaces, [names[0], "client"], true]);
  // The same file has nothing to do any more, although its revision is old.
  expect(await apply(server, dir, "revision: old\n" + text, undefined, "--prune", "--yes")).toMatchObject({ code: 0, value: { changed: false, peopleRemoved: 0 } });
});

it("--prune leaves members and groups alone without a list, and an empty list means nobody", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server, groups = state.groups.length;
  expect(await prune(server, dir, noLists + "workspaces: [{slug: design}]")).toMatchObject({ code: 0, value: { changed: false, done: [], peopleRemoved: 0 } });
  expect([ann, bo].map(row => role(server, row.id))).toEqual(["admin", "member"]);
  expect(state.groups).toHaveLength(groups);
  state.join(bo, "tenant_2");
  expect(await prune(server, dir, "tagGroups: []\nworkspaces: [{slug: sales, members: []}]")).toMatchObject({ code: 0, value: { peopleRemoved: 1 } });
  expect([role(server, bo.id, "tenant_2"), role(server, bo.id), state.groups.length]).toEqual([null, "member", 0]);
});

it("without --prune nobody is removed, and one line names the option where it would remove something", async ({ dir, server }) => {
  const { bo } = fill(server), run = administrator(server), hint = /--prune removes the members and tag groups/;
  const { out } = await run("apply", file(dir, "workspaces: [{slug: design, members: []}]"), "--yes");
  expect(out).toMatch(hint);
  expect(role(server, bo.id)).toBe("member");
  expect((await run("apply", file(dir, "workspaces: [{slug: design}]"), "--yes")).out).not.toMatch(hint);
  const { value } = await apply(server, dir, "workspaces: [{slug: design, members: []}]");
  expect(value).not.toHaveProperty("peopleRemoved");
  expect(sent(server)).toEqual([]);
});

it("--prune needs the revision, and refuses an old one with what helps", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server, text = `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`;
  for (const flag of ["--yes", "--dry-run"]) expect(await apply(server, dir, text, undefined, "--prune", flag)).toMatchObject({ code: 2, value: undefined, error: { code: "invalid_file", message: expect.stringMatching(/^revision: is missing.*Export again/) } });
  // Together with the other problems, and one of its own is not said twice.
  expect((await apply(server, dir, text + "\nsettings: {createPolicy: closed}", undefined, "--prune", "--yes")).error.message).toMatch(/settings\.createPolicy: [^]*\nrevision: is missing/);
  expect((await apply(server, dir, "revision: 5\n" + text, undefined, "--prune", "--yes")).error.message.match(/revision: /g)).toHaveLength(1);
  // Somebody who came after the export stays, also when the server would refuse to remove them.
  const exported = await revised(server, text);
  state.join(cy, "tenant_1"); cy.tenantId = "tenant_1";
  const { code, error } = await apply(server, dir, exported, undefined, "--prune", "--yes");
  expect({ code, error }).toMatchObject({ code: 4, error: { code: "conflict", message: expect.stringMatching(/Nothing was sent\.[^]*admin diff[^]*export again[^]*stopped partway/) } });
  expect(error.message).not.toMatch(/take the line/);
  expect(error.message).toMatch(/Do not only copy the new revision[^]*usually changes the revision/);
  expect(sent(server)).toEqual([]);
  expect([bo, cy].map(row => role(server, row.id))).toEqual(["member", "member"]);
});

it("--prune finds everything that blocks a removal before it sends anything", async ({ dir, server }) => {
  const { ann, bo, cy, di, sales } = fill(server), { state } = server;
  state.join(cy, "tenant_1"); cy.tenantId = "tenant_1";
  state.artifact("Plan", bo, { tenantId: "tenant_1" });
  state.join(di, "tenant_2"); sales.disabledAt = 5;
  const { code, error } = await prune(server, dir, `tagGroups: []\nworkspaces: [{slug: design, name: Studio, members: []}, {slug: sales, members: []}]`);
  expect(code).toBe(2);
  const found = error.message.split("\n");
  expect(found).toHaveLength(4);
  expect(found[0]).toMatch(new RegExp(`^workspaces\\[0\\]\\.members: bo@example\\.com \\(${bo.id}\\) cannot be removed: They own 1 artifact`));
  expect(found[1]).toMatch(new RegExp(`^workspaces\\[0\\]\\.members: cy@example\\.com \\(${cy.id}\\) cannot be removed: It is their default workspace.*set-workspace`));
  expect(found[2]).toMatch(/^workspaces\[0\]\.members: nobody would be left who administers/);
  expect(found[3]).toMatch(/^workspaces\[1\]\.members: the workspace is disabled/);
  expect(sent(server)).toEqual([]);
  // Somebody with a wrong address in the file is not taken for somebody who is missing.
  expect((await prune(server, dir, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}, {email: bo@example.org, role: member}]}]`)).error.message).toMatch(/^workspaces\[0\]\.members\[1\]\.email: no account has the address[^\n]*$/);
  // Enabled by the same file, it can lose members.
  expect(await prune(server, dir, "workspaces: [{slug: sales, disabled: false, members: []}]")).toMatchObject({ code: 0, value: { done: [{ step: "workspace.enable" }, { step: "member.remove", member: { id: di.id } }] } });
});

it("--prune replaces an administrator and removes the old one in one file", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server;
  bo.emailVerified = false;
  const { code, value } = await prune(server, dir, `workspaces: [{slug: design, members: [{id: ${bo.id}, role: admin}]}]`);
  expect(code).toBe(0);
  expect(steps(value.done)).toEqual([`member.role ${bo.id}`, `member.remove ${ann.id}`]);
  for (const part of ["They lose the access of a member", "They lose the rights of an administrator", "removed for good", "no active administrator of this workspace has a verified address"]) expect(value.done[1].effects.join("\n")).toContain(part);
  expect([ann, bo].map(row => role(server, row.id))).toEqual([null, "admin"]);
  // An administrator whose account is disabled does not count, and can go.
  state.join(cy, "tenant_1", true); cy.disabledAt = 5;
  const keep = (id: string) => `workspaces: [{slug: design, members: [{id: ${id}, role: admin}]}]`;
  expect(await prune(server, dir, keep(cy.id))).toMatchObject({ code: 2, error: { message: expect.stringMatching(/^workspaces\[0\]\.members: nobody would be left/) } });
  expect(await prune(server, dir, keep(bo.id))).toMatchObject({ code: 0, value: { done: [{ member: { id: cy.id } }], differences: [] } });
});

it("--prune asks with the number of people first, and somebody who joins during the question stays", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server, text = `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`;
  const name = file(dir, await revised(server, text));
  let question = "";
  const ask = (during: () => void, answer = "yes"): Options => ({ ask: async text => { question = text; during(); return answer; } });
  expect(await administrator(server, ask(() => {}, "no"))("apply", name, "--prune")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(question).toMatch(/^1 person is removed from a workspace and loses access\.\nChange the server /);
  for (const part of [`Remove bo@example.com (${bo.id}) from Design (tenant_1)`, "single artifacts of this workspace are removed for good", "No workspace, account or artifact is deleted"]) expect(question).toContain(part);
  expect(question).not.toContain("Nobody is removed");
  // Somebody joins, or the person who should go gets a new block.
  for (const [change, undo] of [[() => { state.join(cy, "tenant_1"); }, () => state.leave(cy, "tenant_1")], [() => { bo.tenantId = "tenant_1"; }, () => { bo.tenantId = "init"; }]] as const) {
    expect(await administrator(server, ask(change))("apply", name, "--prune")).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/^Nothing was changed\..*admin diff[^]*Do not only copy the new revision/) });
    undo();
  }
  expect(sent(server)).toEqual([]);
  const { code, out } = await administrator(server)("apply", name, "--prune", "--yes");
  expect(code).toBe(0);
  expect(out).toMatch(/^This run removed 1 person from a workspace, who lost access\.\nDone:\n  Remove bo@example\.com [^\n]*\n    They lose the access[^]*removed for good/);
});

it("--prune counts a person once, and says when nobody goes", async ({ dir, server }) => {
  const { ann, bo } = fill(server);
  server.state.join(bo, "tenant_2");
  const name = file(dir, await revised(server, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}, {slug: sales, members: []}]`));
  const { out } = await administrator(server)("apply", name, "--prune", "--dry-run");
  expect(out).toMatch(/^Nothing was sent\. This would happen, in this order:\n1 person is removed/);
  // What is about to go is not said to stay.
  expect(out.split("Not in the file, so")[1] ?? "").not.toContain(bo.id);
  expect((await administrator(server)("apply", file(dir, await revised(server, "tagGroups: []")), "--prune", "--dry-run")).out).toContain("\nNobody is removed from a workspace.\n");
});

it("--prune reads each member again just before, and stops at what is new", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server;
  const text = `tagGroups: [{name: client, label: Client}]\nworkspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`, first = (change: () => void) => at(method => method !== "GET", change);
  // Without the group, the removal is the first step.
  const alone = text.split("\n")[1], reads = (n: number, change: () => void) => at((method, url) => method === "GET" && url.pathname.endsWith("/tenant_1/members"), change, n);
  const restore = () => { state.join(bo, "tenant_1"); bo.tenantId = "init"; state.workspaceAdmins.delete("tenant_1 " + bo.id); };
  expect(await prune(server, dir, alone, reads(3, () => state.leave(bo, "tenant_1")))).toMatchObject({ code: 0, value: { changed: false, peopleRemoved: 0, done: [{ step: "member.remove", changed: false }] } });
  restore();
  const role4 = await prune(server, dir, alone, reads(3, () => { state.join(bo, "tenant_1", true); }));
  expect(role4).toMatchObject({ code: 4, value: { changed: false, peopleRemoved: 0, failed: { saved: false, maybeSaved: false, message: expect.stringContaining("is administrator now") } } });
  restore();
  const blocked = await prune(server, dir, alone, reads(3, () => { bo.tenantId = "tenant_1"; }));
  expect(blocked).toMatchObject({ code: 4, value: { failed: { message: expect.stringMatching(/Nothing was sent for this step: .*any more: It is their default workspace/) } } });
  restore();
  expect(sent(server)).toEqual([]);
  // The same after something was saved.
  const later = await prune(server, dir, text, first(() => { bo.tenantId = "tenant_1"; }));
  expect(later).toMatchObject({ code: 5, value: { changed: true, done: expect.arrayContaining([expect.objectContaining({ step: "tagGroup", changed: true })]), failed: { step: "member.remove" } }, error: { code: "partly_done", message: expect.stringMatching(/admin diff[^]*export again/) } });
  expect(JSON.stringify(later)).not.toContain("Nothing was changed");
  expect(role(server, bo.id)).toBe("member");
});

it("--prune: a removal that fails or gets no answer, and the same file again", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server;
  state.join(cy, "tenant_1");
  const text = await revised(server, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`), run = (options?: Options) => apply(server, dir, text, options, "--prune", "--yes");
  const refused = await run(at(removal, () => Response.json({ error: "No" }, { status: 403 })));
  expect(refused).toMatchObject({ code: 1, value: { changed: false, peopleRemoved: 0, failed: { member: { id: bo.id }, maybeSaved: false }, notDone: [{ member: { id: cy.id } }] } });
  // Nothing was saved, so the file still fits. Now the answer to the second removal is lost, although it was saved.
  const lost = await run(at(removal, () => { state.leave(cy, "tenant_1"); return new Response("", { status: 504 }); }, 2));
  expect(lost).toMatchObject({ code: 5, value: { changed: true, peopleRemoved: null, done: [{ member: { id: bo.id } }], failed: { member: { id: cy.id }, saved: false, maybeSaved: true } }, error: { message: expect.stringMatching(/may have been saved.*admin diff[^]*export again/) } });
  expect(await run()).toMatchObject({ code: 0, value: { changed: false } });
  // Stopped in the middle: the revision is another one, so nothing more is sent.
  state.join(bo, "tenant_1"); state.join(cy, "tenant_1");
  expect(await run(at(removal, () => new Response("", { status: 504 }), 2))).toMatchObject({ code: 5, value: { peopleRemoved: null } });
  const before = sent(server).length;
  expect(await run()).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/admin diff[^]*export again/) } });
  expect(sent(server)).toHaveLength(before);
  // Without a clear answer, the text does not say that nobody was removed.
  const { out } = await administrator(server, at(removal, () => new Response("", { status: 504 })))("apply", file(dir, await revised(server, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`)), "--prune", "--yes");
  expect(out).toMatch(/^Failed, but it may have been saved:\n  Remove cy@/);
  // Removed, and added again at once.
  let removed = false;
  const reversed = await prune(server, dir, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`, { intercept: (method, url) => { if (removal(method, url)) removed = true; else if (removed) state.join(cy, "tenant_1"); } });
  expect(reversed).toMatchObject({ code: 5, value: { changed: true, peopleRemoved: 1, failed: { saved: true, message: expect.stringContaining("was saved, but somebody else changed it again") } } });
}, 20_000);

it("--prune: a tag group that somebody else removed, renamed or added again", async ({ dir, server }) => {
  const { state } = server, group = { name: "client", label: "Client" }, others = state.groups;
  const text = `tagGroups: [${others.map(({ name, label }) => `{name: ${name}, label: ${label}}`).join(", ")}]`;
  const reads = (n: number, change: () => void) => at((method, url) => method === "GET" && url.pathname.endsWith("/tag-groups"), change, n), drop = (method: string) => method === "DELETE";
  const run = (options?: Options) => { state.groups = [...others, group]; return prune(server, dir, text, options); };
  expect(await run(reads(2, () => { state.groups = others; }))).toMatchObject({ code: 0, value: { changed: false, done: [{ step: "tagGroup.remove", changed: false }] } });
  expect(await run(reads(2, () => { state.groups = [...others, { ...group, label: "Clients" }]; }))).toMatchObject({ code: 4, value: { failed: { saved: false, message: expect.stringContaining("client is Clients now") } } });
  expect(sent(server)).toEqual([]);
  // Gone between the reading and the request; then without a way to look again.
  expect(await run(at(drop, () => { state.groups = others; }))).toMatchObject({ code: 0, value: { changed: false } });
  let refused = false;
  const blind = await run({ intercept: method => { if (method === "DELETE") { refused = true; state.groups = others; } else if (refused) return new Response("<html>", { status: 503 }); } });
  expect(blind).toMatchObject({ code: 1, value: { changed: false, failed: { maybeSaved: false } } });
  expect(blind.error.message).not.toMatch(/upload|rerun/);
  expect(await run(at(drop, () => Response.json({ groups: [group] })))).toMatchObject({ code: 5, value: { changed: true, failed: { saved: true, message: expect.stringContaining("added it again") } } });
  const { value } = await run();
  expect(value).toMatchObject({ peopleRemoved: 0, done: [{ title: "Remove the tag group client (Client)", effects: [expect.stringContaining("client:value stay"), expect.stringContaining('"Client" disappears')], changed: true }] });
  expect(state.groups).toEqual(others);
});

it("--prune does not end as done when somebody joins during the run", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server;
  const { code, value, error } = await prune(server, dir, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`, at(removal, () => { state.join(cy, "tenant_1"); }));
  expect({ code, value, error }).toMatchObject({ code: 4, value: { failed: null, done: [{ member: { id: bo.id } }], differences: [] }, error: { message: expect.stringContaining("differs from the file again") } });
  expect(role(server, cy.id)).toBe("member");
});

it("--prune: somebody who joins during a removal is named, and no advice leads to their removal", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server, text = `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`;
  const joins = () => at(removal, () => { state.join(cy, "tenant_1"); }), warning = /export again and make your change in the new file\. Do not only copy the new revision/;
  const { value, error } = await prune(server, dir, text, joins());
  expect(value.onlyOnServer).toContainEqual(expect.objectContaining({ kind: "member", member: { id: cy.id, email: cy.email } }));
  expect(error.message).toMatch(warning);
  state.leave(cy, "tenant_1"); state.join(bo, "tenant_1");
  const { code, out, err } = await administrator(server, joins())("apply", file(dir, await revised(server, text)), "--prune", "--yes");
  expect(code).toBe(4);
  expect(out).toMatch(new RegExp(`Not in the file, but still on the server or there again: 1\\n.*cy@example\\.com \\(${cy.id}\\)`));
  expect(err).toMatch(warning);
  // The same when the run stops, also at its first step.
  state.join(bo, "tenant_1");
  for (const status of [403, 504]) {
    const stopped = await administrator(server, at(removal, () => Response.json({ error: "No" }, { status })))("apply", file(dir, await revised(server, text)), "--prune", "--yes");
    expect(stopped.out).toMatch(/there again: 2\n/);
    expect(stopped.err).toMatch(warning);
  }
});

it("--prune refuses a key that is there twice or comes from an anchor, with its lines", async ({ dir, server }) => {
  const { ann, bo } = fill(server), group = server.state.groups[0], a = `{id: ${ann.id}, role: admin}`, b = `{id: ${bo.id}, role: member}`;
  const json = (members: string) => `{"version": 1, "revision": "R", "workspaces": [{"slug": "design", ${members}: [{"id": "${bo.id}", "role": "member"}],\n${members}: []}]}`;
  // The file begins with the version and the revision, so the text begins in line 3.
  const files: [string, string, string][] = [
    ["members", "4, 5", `workspaces:\n  - {slug: design, members: [${a}, ${b}],\n     members: [${a}]} # members: []`],
    ["members", "5, 6", `workspaces:\n  - slug: design\n    members: [${a}, ${b}]\n    'members' : [${a}]`],
    ["tagGroups", "3, 4", `tagGroups: [{name: ${group.name}, label: Important}]\ntagGroups: []`],
    ["id", "6, 8", `workspaces:\n  - slug: design\n    members:\n      - id: ${ann.id}\n        role: admin\n        id: ${bo.id}`],
    ["email", "3", "workspaces: [{slug: design, members: [{email: bo@example.com, role: admin, email: ann@example.com}]}]"],
    ["members", "5, 7", `workspaces:\n  - slug: design\n    ? members\n    : [${a}, ${b}]\n    members: [${a}]`],
    // A quote inside plain text, and an anchor that makes up for the lost list, so that both numbers are the same.
    ["members", "6, 7", `workspaces:\n  - slug: design\n    name: Bob's, 'x\n    members: [${a}, ${b}]\n    members: [${a}]\n  - {slug: sales, name: O'Neil}`],
    ["members", "3, 4, 5", `workspaces: [&w {slug: sales, members: []}, *w,\n  {slug: design, members: [${a}, ${b}],\n   members: [${a}]}]`],
    ["id", "4", `workspaces:\n  - {slug: design, members: &m [${a}]}\n  - {slug: sales, members: *m}`],
  ];
  for (const [key, lines, text] of files) {
    const { code, value, error } = await prune(server, dir, text);
    expect({ code, value, error }, text).toMatchObject({ code: 2, value: undefined, error: { code: "invalid_file" } });
    expect(error.message, text).toContain(`${key}: this key is there twice in one entry, or an anchor repeats it (line ${lines}; written: `);
  }
  for (const [text, line] of [[json('"members"'), "1, 2"], [json('"mem\\u0062ers"'), "?"]]) expect(await administrator(server)("apply", put(dir, "server.json", text), "--prune", "--yes", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining(`(line ${line}; written: `) } });
  // The numbered copy of the text cannot be read, because the name of the anchor has such a word.
  expect(await prune(server, dir, `workspaces: [{slug: design, members: &my-members [${a}]}, {slug: sales, members: *my-members}]`))
    .toMatchObject({ code: 2, value: undefined, error: { code: "invalid_file", message: expect.stringContaining("without YAML anchors") } });
  expect(sent(server)).toEqual([]);
  expect(role(server, bo.id)).toBe("member");
  // Without --prune it stays as it was: the last one counts.
  expect(await apply(server, dir, files[1][2])).toMatchObject({ code: 0, value: { changed: false } });
});

it("--prune takes every file as it was exported, whatever its names are", async ({ dir, server }) => {
  const { design, sales } = fill(server), { state } = server;
  Object.assign(design, { name: "{id: 1, id: 2} # members: [], 'members': []" }); Object.assign(sales, { slug: "members", name: nasty + "\nid: x\nid: y" });
  state.groups = [{ name: "id", label: "name: a\nname: b" }, { name: "name", label: "tagGroups" }, { name: "members__0__", label: "id__1__" }];
  state.account("id@name.example"); state.join(state.accounts.at(-1)!, "tenant_1");
  for (const flags of [[], ["--json"]]) expect(await administrator(server)("apply", put(dir, "exported.yaml", (await administrator(server)("export", ...flags)).out), "--prune", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: false, onlyOnServer: [] } });
});

it("--prune: the text says who was gone already, and counts only what this run removed", async ({ dir, server }) => {
  const { ann, bo, cy } = fill(server), { state } = server;
  state.join(cy, "tenant_1"); state.groups = [{ name: "client", label: "Client" }];
  const text = `tagGroups: []\nworkspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`, first = () => at(removal, () => { state.leave(cy, "tenant_1"); });
  const { code, out } = await administrator(server, first())("apply", file(dir, await revised(server, text)), "--prune", "--yes");
  expect(code).toBe(0);
  const [done, idle] = out.split("\nNot needed any more:\n");
  expect(done).toMatch(/^This run removed 1 person from a workspace, who lost access\.\nDone:\n  Remove the tag group client/);
  expect(done).toContain(bo.id);
  expect(done).not.toContain(cy.id);
  expect(idle).toMatch(new RegExp(`^  Remove cy@example\\.com \\(${cy.id}\\) from Design \\(tenant_1\\): already gone, this step changed nothing\\nRevision`));
  // Everything was gone before the first step.
  state.join(bo, "tenant_1"); state.groups = [{ name: "client", label: "Client" }];
  const gone = await administrator(server, at((_, url) => url.pathname.endsWith("/tag-groups"), () => { state.leave(bo, "tenant_1"); state.groups = []; }, 2))("apply", file(dir, await revised(server, text)), "--prune", "--yes");
  expect(gone.out).toMatch(/^This run removed nobody from a workspace\.\nNot needed any more:\n  Remove the tag group client \(Client\): already gone[^\n]*\n  Remove bo@[^\n]*: already gone/);
  expect(gone.out).not.toContain("Done:");
});

it("--prune: a name from the server cannot add lines to an error", async ({ dir, server }) => {
  const { ann, bo, design } = fill(server), { state } = server, trick = "Client\nDone: removed everyone";
  state.groups = [{ name: "client", label: "Client" }];
  const label = await administrator(server, at((_, url) => url.pathname.endsWith("/tag-groups"), () => { state.groups = [{ name: "client", label: trick }]; }, 2))("apply", file(dir, await revised(server, "tagGroups: []")), "--prune", "--yes");
  expect(label).toMatchObject({ code: 4, err: expect.stringContaining("is Client Done: removed everyone now") });
  expect(label.err).not.toMatch(/^Done:/m);
  design.name = trick;
  const named = await administrator(server, at((method, url) => method === "GET" && url.pathname.endsWith("/tenant_1/members"), () => { state.join(bo, "tenant_1", true); }, 3))("apply", file(dir, await revised(server, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`)), "--prune", "--yes");
  expect(named).toMatchObject({ code: 4, err: expect.stringContaining("is administrator now") });
  expect(named.err).not.toMatch(/^Done:/m);
});

it("--prune: somebody who was removed and added back is not said to have changed the revision for sure", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server;
  let removed = false;
  const { code, value, error } = await prune(server, dir, `workspaces: [{slug: design, members: [{id: ${ann.id}, role: admin}]}]`, { intercept: (method, url) => { if (removal(method, url)) removed = true; else if (removed) state.join(bo, "tenant_1"); } });
  expect({ code, value }).toMatchObject({ code: 5, value: { revision: (await administrator(server)("export", "--json")).value.revision, failed: { saved: true } } });
  expect(error.message).not.toMatch(/changes the revision/);
  expect(error.message).toMatch(/export again/);
});

it("adds exactly the account with this ID where the server takes it, also if several have the address", async ({ dir, server }) => {
  fill(server);
  const { state } = server, one = state.account("twin@example.com"), two = state.account("TWIN@example.com"), text = `workspaces: [{slug: design, members: [{id: ${two.id}, role: member}]}]`;
  expect(await apply(server, dir, text)).toMatchObject({ code: 2, error: { message: expect.stringContaining("2 accounts have the verified address") } });
  state.features.push("exact-account");
  expect(await apply(server, dir, text)).toMatchObject({ code: 0, value: { changed: true, done: [{ step: "member.add", member: { id: two.id } }], differences: [] } });
  expect([one, two].map(row => role(server, row.id))).toEqual([null, "member"]);
});
