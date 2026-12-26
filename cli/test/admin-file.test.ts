import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { store } from "../src/admin-file.js";
import { address, parseFile, yaml } from "../src/server-file.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

/** While true, the disk is full after half of each file. */
let full = false;
/** What happens when a file gets its name: another program is first, or the file system has no links. */
let naming: ((file: string) => void) | undefined;
vi.mock("node:fs/promises", async original => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, link: async (from: string, to: string) => { naming?.(to); return fs.link(from, to); }, writeFile: async (file: string, text: string, options: object) => {
    if (!full || !text) return fs.writeFile(file, text, options);
    await fs.writeFile(file, text.slice(0, text.length / 2), options);
    throw new Error("ENOSPC: no space left on device");
  } };
});

it("a new file never replaces one that another program wrote in that moment, and needs no links", async ({ dir }) => {
  const file = join(dir, "new.yaml"), names = () => readdirSync(dir).filter(name => name.includes("new.yaml"));
  try {
    naming = to => writeFileSync(to, "theirs");
    await expect(store(file, "ours")).rejects.toMatchObject({ message: expect.stringContaining("exists already") });
    expect([readFileSync(file, "utf8"), names()]).toEqual(["theirs", ["new.yaml"]]);
    naming = () => { throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" }); };
    await expect(store(file, "ours")).rejects.toMatchObject({ message: expect.stringContaining("exists already") });
    await store(file + "2", "ours");
  } finally { naming = undefined; }
  await store(file + "3", "ours");
  for (const end of ["2", "3"]) expect([readFileSync(file + end, "utf8"), statSync(file + end).mode & 0o777, statSync(file + end).nlink]).toEqual(["ours", 0o600, 1]);
  expect(names().sort()).toEqual(["new.yaml", "new.yaml2", "new.yaml3"]);
});

/** Two workspaces, Ann as administrator and Bo as member of the first, and one saved setting of each kind. */
function fill({ state }: FakeServer) {
  state.workspaces.push({ id: "tenant_2", slug: "sales", name: "Sales", disabledAt: null }, { id: "tenant_1", slug: "design", name: "Design", disabledAt: null });
  const ann = state.join(state.account("ann@example.com"), "tenant_1", true), bo = state.join(state.account("bo@example.com"), "tenant_1");
  save(state, "createPolicy", "login"); save(state, "auditRetentionDays", 400); save(state, "signInDomains", "b.example,a.example"); save(state, "oauthClientHosts", "");
  return { ann, bo };
}
function save(state: FakeServer["state"], key: string, value: string | number) {
  state.settings = state.settings.map(row => row.key === key ? { ...row, value, source: "console", updatedAt: 5 } : row);
}
const sent = (server: FakeServer) => server.state.requests.filter(({ method }) => method !== "GET");
type Options = Parameters<typeof administrator>[1];
async function exported(server: FakeServer, dir: string, name = "server.yaml") {
  const file = join(dir, name), { code, err } = await administrator(server)("export", "--out", file, "--force");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  return file;
}
/** Compares a text with the server. */
const diff = (server: FakeServer, dir: string, text: string, options?: Options) => administrator(server, options)("diff", put(dir, "given.yaml", text), "--json");
/** The problems of a file, one in each line. */
async function problems(server: FakeServer, dir: string, text: string) {
  const { code, value, error } = await diff(server, dir, text);
  expect({ code, value, kind: error?.code }).toEqual({ code: 2, value: undefined, kind: "invalid_file" });
  return error.message.split("\n") as string[];
}

it("export writes everything as YAML and as the same JSON, and diff says that nothing differs", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { code, out, err } = await administrator(server)("export"), { value } = await administrator(server)("export", "--json");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(parseFile(out).problems).toEqual([]);
  expect(out).toMatch(/^version: 1\nserver: "http:[^\n]*\nrevision: \S+\nsettings:\n  createPolicy: login\n  defaultViewerAccess: null\n[^]*\n  oauthClientHosts: \[\]\n[^]*\n  signInDomains:\n    - a\.example\n    - b\.example\n[^]*\ntagGroups:\n  - name: project\n    label: Project\n/);
  expect(value).toEqual({
    version: 1, server: server.url, revision: expect.stringMatching(/^[0-9a-f]{64}$/), tagGroups: [{ name: "project", label: "Project" }, { name: "type", label: "Type" }],
    settings: { ...Object.fromEntries(server.state.settings.map(row => [row.key, null])), createPolicy: "login", auditRetentionDays: 400, signInDomains: ["a.example", "b.example"], oauthClientHosts: [] },
    workspaces: [
      { id: "init", slug: "init", name: "Shared", disabled: false, members: [ann, bo].map(({ id, email }) => ({ id, email, role: "member" })).sort((a, b) => a.id < b.id ? -1 : 1) },
      { id: "tenant_1", slug: "design", name: "Design", disabled: false, members: [{ id: ann.id, email: ann.email, role: "admin" }, { id: bo.id, email: bo.email, role: "member" }].sort((a, b) => a.id < b.id ? -1 : 1) },
      { id: "tenant_2", slug: "sales", name: "Sales", disabled: false, members: [] }],
  });
  expect(value.settings.defaultVisibility).toBeNull();
  for (const text of [out, JSON.stringify(value), "# mine\n" + out]) expect(await diff(server, dir, text)).toMatchObject({ code: 0, err: "", value: { same: true, serverChanged: false, differences: [], onlyOnServer: [], invalidSettings: [], revision: value.revision } });
  expect((await administrator(server)("diff", put(dir, "a.yaml", out))).out).toBe("No differences.\nThe server is as it was when this file was exported.");
  expect(sent(server)).toEqual([]);
});

it("export writes a private new file, and replaces one only with --force", async ({ dir, server }) => {
  fill(server);
  const file = join(dir, "out", "server.yaml");
  put(dir, "out/other", "");
  const { value } = await administrator(server)("export", "--out", file, "--json");
  expect(value).toEqual({ file, revision: expect.any(String), invalidSettings: [] });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, "utf8")).toContain(value.revision);
  put(dir, "out/server.yaml", "mine");
  expect(await administrator(server)("export", "--out", file, "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("--force") } });
  expect(readFileSync(file, "utf8")).toBe("mine");
  const open = put(dir, "out/open.yaml", "mine");
  expect((await administrator(server)("export", "--out", open, "--force")).code).toBe(0);
  expect(statSync(open).mode & 0o777).toBe(statSync(file).mode & 0o777);
  expect(readFileSync(open, "utf8")).toMatch(/^version: 1\n/);
  expect(readdirSync(join(dir, "out")).sort()).toEqual(["open.yaml", "other", "server.yaml"]);
  expect(await administrator(server)("export", "--force")).toMatchObject({ code: 2 });
});

it("diff finds a change of every kind on the server, at its place, with exit 6", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server, file = await exported(server, dir), cy = state.account("cy@example.com");
  const design = { id: "tenant_1", slug: "design" }, row = state.workspaces.find(row => row.id === "tenant_1")!, places = [ann, bo].map(({ id }) => id).sort();
  const at = (id: string) => `workspaces[1].members[${places.indexOf(id)}].role`;
  save(state, "createPolicy", "token"); save(state, "auditRetentionDays", 30); save(state, "signInDomains", "a.example"); save(state, "oauthDcr", "off");
  state.groups = [{ name: "project", label: "Projects" }, { name: "client", label: "Client" }];
  Object.assign(row, { name: nasty, disabledAt: 5 });
  state.leave(bo, "tenant_1"); state.join(cy, "tenant_1"); state.workspaceAdmins.delete("tenant_1 " + ann.id);
  state.workspaces.push({ id: "tenant_3", slug: "new", name: "New", disabledAt: null });
  const { code, value, err } = await administrator(server)("diff", file, "--json");
  expect({ code, err }).toEqual({ code: 6, err: "" });
  expect(value).toMatchObject({ same: false, serverChanged: true });
  const members = [{ kind: "member", place: at(ann.id), workspace: design, member: { id: ann.id, email: ann.email }, file: "admin", server: "member" }, { kind: "member", place: at(bo.id), workspace: design, member: { id: bo.id, email: bo.email }, file: "member", server: null }];
  expect(value.differences).toEqual([
    { kind: "setting", place: "settings.createPolicy", setting: "createPolicy", file: "login", server: "token" },
    { kind: "setting", place: "settings.auditRetentionDays", setting: "auditRetentionDays", file: 400, server: 30 },
    { kind: "setting", place: "settings.oauthDcr", setting: "oauthDcr", file: null, server: "off" },
    { kind: "setting", place: "settings.signInDomains", setting: "signInDomains", file: ["a.example", "b.example"], server: ["a.example"] },
    { kind: "tagGroup", place: "tagGroups[0]", tagGroup: "project", file: "Project", server: "Projects" },
    { kind: "tagGroup", place: "tagGroups[1]", tagGroup: "type", file: "Type", server: null },
    { kind: "workspace.name", place: "workspaces[1].name", workspace: design, file: "Design", server: nasty },
    { kind: "workspace.disabled", place: "workspaces[1].disabled", workspace: design, file: false, server: true },
    ...members.sort((a, b) => a.place < b.place ? -1 : 1),
  ]);
  expect(value.onlyOnServer).toEqual([
    { kind: "tagGroup", place: "tagGroups", tagGroup: "client", server: "Client" },
    { kind: "member", place: "workspaces[0].members", workspace: { id: "init", slug: "init" }, member: { id: cy.id, email: cy.email }, server: "member" },
    { kind: "member", place: "workspaces[1].members", workspace: design, member: { id: cy.id, email: cy.email }, server: "member" },
    { kind: "workspace", place: "workspaces", workspace: { id: "tenant_3", slug: "new" }, server: { id: "tenant_3", slug: "new", name: "New", disabled: false, members: [] } },
  ]);
  const text = await administrator(server)("diff", file);
  expect(text).toMatchObject({ code: 6, err: "" });
  expect(text.out).not.toMatch(controls);
  expect(text.out).toMatch(/^10 differences:\n  settings\.createPolicy\tfile: login\tserver: token\n/);
  for (const part of ["settings.oauthDcr\tfile: the environment decides\tserver: off", "tagGroups[1]\ttype\tfile: Type\tserver: no such group", `bo@example.com (${bo.id}) in design\tfile: member\tserver: not a member`,
    "Only on the server, not in the file: 4", "workspaces\tnew\tNew", "The server is not as it was"]) expect(text.out).toContain(part);
  expect(sent(server)).toEqual([]);
});

it("what the file does not mention is no difference, and a workspace or group only in the file is one", async ({ dir, server }) => {
  const { ann } = fill(server);
  const nothing = await diff(server, dir, "version: 1");
  expect(nothing).toMatchObject({ code: 0, value: { same: true, serverChanged: null, differences: [] } });
  expect(nothing.value.onlyOnServer.map((row: { kind: string }) => row.kind)).toEqual([...server.state.settings.map(() => "setting"), "tagGroup", "tagGroup", "workspace", "workspace", "workspace"]);
  const partial = await diff(server, dir, `version: 1\nsettings: {createPolicy: login}\nworkspaces:\n  - slug: design\n    members: [{email: Ann@Example.com, role: admin}]`);
  expect(partial).toMatchObject({ code: 0, value: { differences: [] } });
  expect(partial.value.onlyOnServer.filter((row: { place: string }) => row.place.startsWith("workspaces[0]")).map((row: { kind: string }) => row.kind)).toEqual(["workspace.name", "workspace.disabled", "member"]);
  const added = await diff(server, dir, `version: 1\ntagGroups: [{name: client, label: Client}]\nworkspaces: [{slug: legal, name: Legal, members: [{email: ann@example.com, role: admin}]}]`);
  expect(added).toMatchObject({ code: 6, value: { differences: [{ kind: "tagGroup", place: "tagGroups[0]", file: "Client", server: null },
    { kind: "workspace", place: "workspaces[0]", workspace: { id: null, slug: "legal" }, file: { name: "Legal", members: [{ id: ann.id, email: "ann@example.com", role: "admin" }] }, server: null }] } });
});

it("the ID of a person counts, and an address alone must fit exactly one account", async ({ dir, server }) => {
  const { ann, bo } = fill(server), { state } = server, twin = state.account("BO@example.com"), silent = state.join(state.account(null), "tenant_1");
  const with_ = (...members: string[]) => `version: 1\nworkspaces: [{id: tenant_1, members: [${members.join(", ")}]}]`;
  expect(await diff(server, dir, with_(`{id: ${bo.id}, role: member}`, `{id: ${ann.id}, email: ANN@example.com, role: admin}`, `{id: ${silent.id}, email: null, role: member}`))).toMatchObject({ code: 0, value: { differences: [] } });
  expect(await diff(server, dir, await administrator(server)("export").then(({ out }) => out))).toMatchObject({ code: 0, value: { onlyOnServer: [] } });
  expect(await problems(server, dir, with_("{email: bo@example.com, role: member}", "{email: who@example.com, role: member}", `{id: ${ann.id}, email: bo@example.com, role: member}`, "{id: usr_nobody, role: member}", `{id: ${ann.id}, role: admin}`, `{email: ann@example.com, role: admin}`))).toEqual([
    expect.stringMatching(new RegExp(`^workspaces\\[0\\]\\.members\\[0\\]\\.email: 2 accounts have .*(${bo.id}.*${twin.id}|${twin.id}.*${bo.id})`)),
    "workspaces[0].members[1].email: no account has the address who@example.com",
    expect.stringMatching(/^workspaces\[0\]\.members\[2\]: .*do not belong together: the account has ann@example\.com$/),
    "workspaces[0].members[3].id: no account has the ID usr_nobody",
    "workspaces[0].members[5]: is the same as workspaces[0].members[4]. Name it once",
  ]);
});

it("names every problem with its place in one go, and only reads", async ({ dir, server }) => {
  fill(server);
  const found = await problems(server, dir, `version: 2
extra: 1
settings: {createPolicy: closed, oauthDcr: true, auditRetentionDays: 9007199254740993, notificationRetentionDays: .nan, anonSiteTtlDays: "5", signInDomains: a.example, signInEmails: ["a,b"], nope: 1, __proto__: {x: 1}}
tagGroups: [{name: project, label: 5}, {name: type, label: Type}, {name: type, label: Kind}, text]
workspaces:
  - {id: tenant_1, slug: sales}
  - {id: tenant_9, slug: design}
  - {id: tenant_1, disabled: off, name: 2026, members: [{email: ann@example.com, role: owner}, {role: admin}, {id: 5, role: member, name: Bo}]}
  - {slug: design}
  - {name: Nameless}
  - {id: anonymous}
  - {slug: sales, members: }
`);
  expect(found.map(line => line.slice(0, line.indexOf(": "))).sort()).toEqual([
    "extra", "settings.__proto__", "settings.anonSiteTtlDays", "settings.auditRetentionDays", "settings.createPolicy", "settings.nope", "settings.notificationRetentionDays", "settings.oauthDcr", "settings.signInDomains", "settings.signInEmails[0]",
    "tagGroups[0].label", "tagGroups[2]", "tagGroups[3]", "version", "workspaces[0]", "workspaces[1]", "workspaces[2].disabled", "workspaces[2].members[0].role", "workspaces[2].members[1]", "workspaces[2].members[2].id", "workspaces[2].members[2].name", "workspaces[2].name",
    "workspaces[3]", "workspaces[4]", "workspaces[5]", "workspaces[6].members"].sort());
  expect(server.state.requests.length).toBeGreaterThan(0);
  expect(sent(server)).toEqual([]);
  const text = await administrator(server)("diff", put(dir, "bad.yaml", "version: 1\n\"a\\nb\\e[2J\": 1"));
  expect(text).toMatchObject({ code: 2, out: "" });
  expect(text.err).not.toMatch(controls);
  expect(text.err.split("\n")).toHaveLength(1);
});

it("refuses what is not one YAML map before it asks the server", async ({ dir, server }) => {
  for (const text of ["", "# nothing", "text", "- version: 1", "version: 1\n---\nversion: 1", "version: 1\n---\n", "version: [", "\tversion: 1"]) expect(await problems(server, dir, text), text).toHaveLength(1);
  expect(await administrator(server)("diff", join(dir, "nowhere.yaml"), "--json")).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("nowhere.yaml") } });
  expect(server.state.requests).toEqual([]);
  for (const text of ["settings: {}", "version: \"1\"", "version: 1.5"]) expect((await problems(server, dir, text))[0]).toMatch(/^version: /);
});

it("reads YAML as its reader does: off is text, and the last of two keys counts", async ({ dir, server }) => {
  fill(server);
  save(server.state, "oauthDcr", "off");
  expect(await diff(server, dir, "version: 1\nsettings:\n  oauthDcr: off\n  createPolicy: open\n  createPolicy: login\n  signInDomains: [b.example, a.example]")).toMatchObject({ code: 0, value: { differences: [] } });
  // An alias that contains itself ends too.
  expect(await problems(server, dir, "version: 1\nworkspaces: &all\n  - *all\n  - {slug: design, members: *all}")).toEqual(expect.arrayContaining(["workspaces[0]: must be a map"]));
});

it("a tag group is spelled as the server stores it", async ({ dir, server }) => {
  server.state.groups.push({ name: "Old Name", label: "Old" });
  expect(await problems(server, dir, `version: 1\ntagGroups: [{name: project, label: Project}, {name: " Project ", label: Other}, {name: Client Work, label: New}, {name: "a/b", label: New}, {name: Old Name, label: Old}, {name: type, label: Type}, {name: type, label: Kind}]`)).toEqual([
    expect.stringMatching(/^tagGroups\[1\]\.name: .*: project$/), expect.stringMatching(/^tagGroups\[2\]\.name: .*: client-work$/), expect.stringMatching(/^tagGroups\[3\]\.name: .*1 to 24/), expect.stringMatching(/^tagGroups\[6\]: is the same as tagGroups\[5\]/)]);
  expect(await diff(server, dir, (await administrator(server)("export")).out)).toMatchObject({ code: 0, value: { onlyOnServer: [] } });
});

it("a slug is spelled as the server stores it, also an old one", async ({ dir, server }) => {
  fill(server);
  server.state.workspaces.push({ id: "tenant_old", slug: "Old Team", name: "Old", disabledAt: null });
  expect(await diff(server, dir, (await administrator(server)("export")).out)).toMatchObject({ code: 0, value: { onlyOnServer: [] } });
  expect(await problems(server, dir, `version: 1\nworkspaces: [{slug: design}, {slug: " Design "}, {slug: ANONYMOUS}, {id: tenant_2, slug: SALES}, {id: tenant_1, slug: Sales}, {id: tenant_9, slug: Design}, {slug: old team}, {slug: Legal}, {slug: Old Team}]`)).toEqual([
    expect.stringMatching(/^workspaces\[1\]\.slug: .*: design$/), expect.stringMatching(/^workspaces\[2\]: .*without an owner/), expect.stringMatching(/^workspaces\[3\]\.slug: .*: sales$/), expect.stringMatching(/^workspaces\[4\]: .*do not belong together/),
    expect.stringMatching(/^workspaces\[5\]: .*do not belong together/), expect.stringMatching(/^workspaces\[6\]\.slug: .*: Old Team$/), expect.stringMatching(/^workspaces\[7\]\.slug: .*: legal$/)]);
});

it("an entry of a list is one value, spelled as the server stores it", async ({ dir, server }) => {
  expect(await problems(server, dir, `version: 1\nsettings: {signInDomains: ["a.example b.example", " c.example", D.example, e.example, e.example, 5, ""], signInEmails: ["a@x.example,b@x.example"]}`)).toEqual([
    ...[0, 1].map(i => expect.stringMatching(new RegExp(`^settings\\.signInDomains\\[${i}\\]: .*white space`))), expect.stringMatching(/^settings\.signInDomains\[2\]: .*: d\.example$/), expect.stringMatching(/^settings\.signInDomains\[4\]: is the same as settings\.signInDomains\[3\]/),
    ...[5, 6].map(i => expect.stringMatching(new RegExp(`^settings\\.signInDomains\\[${i}\\]: must be text`))), expect.stringMatching(/^settings\.signInEmails\[0\]: .*comma/)]);
});

it("a number counts as YAML reads it, and must be whole and safe", async ({ dir, server }) => {
  save(server.state, "auditRetentionDays", 10);
  for (const number of ["10", "010", "1e1", "0xA"]) expect(await diff(server, dir, `version: 1\nsettings: {auditRetentionDays: ${number}}`), number).toMatchObject({ code: 0, value: { differences: [] } });
  expect((await diff(server, dir, "version: 1\nsettings: {auditRetentionDays: 1e-400}")).value.differences).toEqual([expect.objectContaining({ file: 0, server: 10 })]);
  for (const number of ["-9", "9.5", ".nan", ".inf", "9007199254740993"]) expect(await problems(server, dir, `version: 1\nsettings: {auditRetentionDays: ${number}}`), number).toEqual([expect.stringMatching(/^settings\.auditRetentionDays: must be a whole number/)]);
});

it("an address that the server stores with white space or not at all passes export and diff", async ({ dir, server }) => {
  server.state.account(" ann@example.com"); server.state.account("ann@example.com"); server.state.account("");
  expect(await diff(server, dir, (await administrator(server)("export")).out)).toMatchObject({ code: 0, value: { onlyOnServer: [] } });
});

it("a failed export leaves nothing under the name, and never half a file", async ({ dir, server }) => {
  const seen: string[][] = [], file = join(dir, "new.yaml");
  // Somebody else creates the file while the server is read.
  const intercept = (_: string, url: URL) => { if (url.pathname.endsWith("/tag-groups")) { seen.push(readdirSync(dir)); put(dir, "new.yaml", "mine"); } };
  expect(await administrator(server, { intercept })("export", "--out", file)).toMatchObject({ code: 2 });
  expect(seen.flat()).not.toContain("new.yaml");
  expect(readFileSync(file, "utf8")).toBe("mine");
  full = true;
  try {
    for (const args of [["other.yaml"], ["new.yaml", "--force"]]) expect(await administrator(server)("export", "--out", join(dir, args[0]), ...args.slice(1))).toMatchObject({ code: 1, err: expect.stringContaining("ENOSPC") });
  } finally { full = false; }
  expect(readFileSync(file, "utf8")).toBe("mine");
  expect(readdirSync(dir).filter(name => name.includes(".yaml"))).toEqual(["new.yaml"]);
});

it("help says whose addresses are in the file, and output cannot turn the direction of the text", async ({ dir, server }) => {
  for (const command of ["export", "diff"]) expect((await administrator(server)(command, "--help")).out).toMatch(/signInDomains.*signInEmails.*without an account/);
  const { out } = await administrator(server)("diff", put(dir, "a.yaml", 'version: 1\nworkspaces: [{slug: init, name: "A\\u202eB\\u2066C\\u200fשלום"}]'));
  expect(out).toContain("file: A\\u202eB\\u2066C\u200fשלום\t");
});

it("refuses a file of another server and names both, without reading that much", async ({ dir, server }) => {
  const message = (await problems(server, dir, "version: 1\nserver: https://other.example/\nworkspaces: 5")).join("\n");
  expect(message).toMatch(/^workspaces: must be a list\nserver: .*https:\/\/other\.example,.*http:\/\/127/);
  expect(server.state.requests).toEqual([]);
  expect(await diff(server, dir, `version: 1\nserver: ${server.url.toUpperCase().replace("HTTP", "http")}/`)).toMatchObject({ code: 0 });
  expect((await problems(server, dir, "version: 1\nserver: nowhere"))[0]).toMatch(/^server: /);
  expect(address("https://ann:secret@Example.com/base/?key=secret")).toBe("https://example.com/base");
});

it("a saved value that the server cannot use is null in the file, with a warning, and diff shows it", async ({ dir, server }) => {
  server.state.settings = server.state.settings.map(row => row.key === "auditRetentionDays" ? { ...row, updatedAt: 5 } : row);
  const { code, out, err, value } = await administrator(server)("export", "--json");
  expect({ code, warned: err }).toEqual({ code: 0, warned: expect.stringMatching(/^auditRetentionDays: .*cannot use/) });
  expect(value.settings.auditRetentionDays).toBeNull();
  expect(await diff(server, dir, out)).toMatchObject({ code: 0, value: { same: true, invalidSettings: ["auditRetentionDays"] } });
  expect((await administrator(server)("diff", put(dir, "a.yaml", out))).out).toMatch(/^No differences\.\n[^]*\nauditRetentionDays: .*cannot use/);
});

it("reads once more when settings or workspaces move, then exits 4", async ({ server }) => {
  fill(server);
  const { state } = server;
  let times = 1, reads = 0;
  const intercept = (_: string, url: URL) => {
    if (!url.pathname.endsWith("/tenant_2/members")) return;
    reads++;
    if (times-- > 0) state.workspaces.find(row => row.id === "tenant_2")!.name += "!";
  };
  expect(await administrator(server, { intercept })("export", "--json")).toMatchObject({ code: 0, value: { workspaces: [{}, {}, { name: "Sales!" }] } });
  expect(reads).toBe(2);
  times = Infinity;
  expect(await administrator(server, { intercept })("export", "--json")).toMatchObject({ code: 4, value: undefined, error: { code: "conflict" } });
  expect(reads).toBe(4);
});

it("the revision follows the content only, and the file has no secret", async ({ server }) => {
  const { ann } = fill(server), { state } = server, revision = async () => (await administrator(server)("export", "--json")).value.revision;
  const before = await revision();
  state.settings.reverse(); state.accounts.reverse(); state.workspaces.reverse(); save(state, "signInDomains", "a.example,b.example"); state.artifact("Plan", ann, { tenantId: "tenant_1" });
  expect(await revision()).toBe(before);
  ann.email = "ann@new.example";
  expect(await revision()).not.toBe(before);
  const { out } = await administrator(server)("export");
  for (const secret of [state.operatorToken, state.previewKey.revision]) expect(out).not.toContain(secret);
});

it("needs the operator token, and says so without reading members", async ({ dir, server }) => {
  for (const args of [["export", "--out", join(dir, "a.yaml")], ["diff", put(dir, "b.yaml", "version: 1")]])
    expect(await administrator(server, { token: server.token("ann@example.com") })(...args, "--json")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope" } });
  expect(existsSync(join(dir, "a.yaml"))).toBe(false);
});

it("writes YAML that reads back the same and cannot reach the terminal", () => {
  const texts = ["", " a", "a ", "null", "Yes", "off", "n", "~", "010", "1e3", "0x1F", ".nan", "2026-01-01", "a: b", "a #b", "- a", "? a", "#x", "'", "\"", "\\x9b", "a\tb", nasty, "\x7f\u0085\u202e\ufeff", "Дизайн 😀", "<<", "=", "...", "---", "{a}", "[a]", "%a", "!a", "&a", "*a", "a\r\nb", "|", "a-b c.d", "ann@example.com"];
  const value = { texts, nested: texts.map(name => ({ name, list: [name], none: [], map: {} })), ["key: #"]: 1, off: false, zero: 0, nothing: null };
  const text = yaml(value).trimStart();
  expect(text).not.toMatch(controls);
  expect((globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML.parse(text)).toEqual(value);
});
