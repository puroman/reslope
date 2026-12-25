import { expect, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { administrator, controls, nasty, writes } from "./administrator.js";
import { it } from "./workspace.js";

const fields = ["id", "email", "emailVerified", "displayName", "isAdmin", "defaultWorkspaceId", "workspaces", "artifactCount", "storageBytes", "lastLoginAt", "disabledAt", "disabledReason"];

it("status shows the counts, the setup and the last actions, and a warning does not change the exit code", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  state.account("ann@example.com");
  state.account("bo@example.com", { disabledAt: 1 });
  expect((await admin("status")).out).toMatch(/^Accounts: 2, 1 of them disabled\nArtifacts: 0, .*\nStorage: 2\.0KB, .*\nNo warnings or errors in the setup\.\nSetup:\n  files: local disk\nNo administrative actions yet\.$/);
  state.runtime.warnings.push("The create policy is open");
  state.runtime.errors.push("Storage is missing");
  state.record("site.take_down", "site_1", nasty);
  const plain = await admin("status");
  expect(plain).toMatchObject({ code: 0, err: "" });
  expect(plain.out).toContain("Error: Storage is missing\nWarning: The create policy is open");
  expect(plain.out).toMatch(/Last administrative actions:\n  \S+\tartifact\.take_down\tartifact site_1\tby operator token\tEve \[2J 31m root$/);
  const { code, value } = await admin("status", "--json");
  expect({ code, value }).toEqual({ code: 0, value: {
    accounts: { total: 2, disabled: 1 }, artifacts: { total: 0, withoutOwner: 0, takenDown: 0, deleted: 0 }, storageBytes: 2048,
    runtime: { errors: ["Storage is missing"], warnings: ["The create policy is open"], lines: ["files: local disk"] },
    recent: [expect.objectContaining({ action: "artifact.take_down", targetKind: "artifact", targetId: "site_1" })],
  } });
  expect((await admin("status", "--help")).out).toMatch(/do not\s+change\s+the\s+exit\s+code/);
});

it("log shows entries newest first, of one target, and says when older ones may exist", async ({ server }) => {
  const admin = administrator(server), { state } = server, ann = state.account("Ann@Example.com");
  expect(await admin("log")).toMatchObject({ code: 0, out: "No entries.", err: "" });
  state.record("user.disable", ann.id, "Left");
  state.record("maintenance.reconcile", "reconcile", null, { targetKind: "system", actorKind: "system" });
  state.record("site.delete", "site_1", "Spam", { actorKind: "user", actorUserId: "usr_boss" });
  const { value, err } = await admin("log", "--json");
  expect(value).toMatchObject({ target: null, olderMayExist: false, entries: [{ action: "artifact.delete", actorUserId: "usr_boss" }, { action: "maintenance.reconcile" }, { action: "user.disable" }] });
  expect(err).toBe("");
  expect((await admin("log")).out.split("\n").map(line => line.split("\t").slice(1).join("|"))).toEqual(
    ["artifact.delete|artifact site_1|by usr_boss|Spam", "maintenance.reconcile|system reconcile|by the server itself", `user.disable|user ${ann.id}|by operator token|Left`]);

  // The commands say artifact and workspace; the server says site and tenant. Any other word stays.
  state.record("tenant.member.change", ann.id, null, { targetKind: "user" });
  state.record("tenant.create", "tenant_1", null);
  state.record("authorization.grant", "tenant_1", null, { targetKind: "tenant" });
  expect((await admin("log", "--target", "tenant_1", "--json")).value.entries).toMatchObject([{ action: "authorization.grant", targetKind: "workspace" }, { action: "workspace.create", targetKind: "workspace" }]);
  expect((await admin("log", "--limit", "3")).out.split("\n").map(line => line.split("\t").slice(1, 3).join("|"))).toEqual(
    ["authorization.grant|workspace tenant_1", "workspace.create|workspace tenant_1", `workspace.member.change|user ${ann.id}`]);
  state.adminLog.splice(0, 3);

  // By ID as the server stores it, or by the address of an account.
  for (const target of [ann.id, "ann@example.com"]) expect((await admin("log", "--target", target, "--json")).value).toMatchObject({ target: ann.id, entries: [{ action: "user.disable" }] });
  // The log knows an artifact by its ID. A word without entries can be a slug, but also a task, the settings or the tags.
  for (const word of ["q3-report", " q3-report ", "sweep-uploads", "tags"])
    expect(await admin("log", "--target", word, "--json")).toMatchObject({ code: 0, value: { entries: [] }, err: `If ${word.trim()} is the slug of an artifact, name its ID instead. To find it: reslope --base=${server.url} admin artifacts list --query=${word.trim()} --json` });
  for (const id of ["site_none", " site_none ", "usr_none"]) expect((await admin("log", "--target", id, "--json")).err).toBe("");
  expect(await admin("log", "--target", "nobody@example.com", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });

  const full = await admin("log", "--target", "ann@example.com", "--limit", "1", "--json");
  expect(full).toMatchObject({ code: 0, value: { olderMayExist: true }, err: `There may be older entries: reslope --base=${server.url} admin log --limit 500 --target=${ann.id} --json` });
  for (let i = 0; i < 500; i++) state.record("settings.update", "global");
  expect((await admin("log", "--limit", "500")).err).toMatch(/at most 500/);
  for (const limit of ["0", "501", "x"]) expect((await admin("log", "--limit", limit)).code).toBe(2);
});

it("users list pages, sorts and filters, with a fixed list of fields", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  state.account("ann@example.com", { siteCount: 1, byteTotal: 3_000_000, lastLoginAt: 3 });
  state.account("bo@example.com", { siteCount: 5, byteTotal: 10, lastLoginAt: 2, emailVerified: false, displayName: nasty, tenantId: "design", memberships: [{ id: "design", name: "Des\u001big\nn" }] });
  state.account(null, { displayName: "Cy", disabledAt: 86_400_000, disabledReason: "Le\u001bft" });
  const emails = async (...args: string[]) => (await admin("users", "list", "--json", ...args)).value.accounts.map((row: { email: string }) => row.email);
  expect(await emails()).toEqual(["ann@example.com", "bo@example.com", null]);
  expect(await emails("--sort", "artifacts")).toEqual(["bo@example.com", "ann@example.com", null]);
  expect(await emails("--sort", "storage")).toEqual(["ann@example.com", "bo@example.com", null]);
  expect(await emails("--disabled")).toEqual([null]);
  expect(await emails("--query", "BO@")).toEqual(["bo@example.com"]);

  const { value, out } = await admin("users", "list", "--json");
  expect(value).toMatchObject({ total: 3, nextCursor: null, accounts: [{ artifactCount: 1, storageBytes: 3_000_000, defaultWorkspaceId: "init", workspaces: [{ id: "init", name: "Shared" }] }, {}, {}] });
  for (const row of value.accounts) expect(Object.keys(row)).toEqual(fields);
  expect(out).not.toMatch(/site|tenant|avatar|oidc/i);

  const lines = (await admin("users", "list")).out;
  expect(lines).not.toMatch(controls);
  expect(lines.split("\n")).toHaveLength(4);
  expect(lines).toMatch(/^Accounts 1 to 3 of 3:\nusr_\S+\tann@example\.com\t\(no name\)\tworkspace Shared\t1 artifact\t2\.9MB\tlast sign-in 1970-/);
  expect(lines).toContain("\tbo@example.com (unverified)\tEve [2J 31m root \tworkspace Des ig n\t5 artifacts\t10B\t");
  expect(lines).toMatch(/\(no address\)\tCy\t.*\tnever signed in\tdisabled 1970-01-02T00:00:00\.000Z: Le ft$/);

  const first = await admin("users", "list", "--limit", "2", "--sort", "storage", "--query", "example com", "--json");
  expect(first.value).toMatchObject({ total: 0, nextCursor: null });
  const page = await admin("users", "list", "--limit", "1", "--sort", "storage", "--query", "example", "--json");
  expect(page.value).toMatchObject({ total: 2, nextCursor: "1" });
  expect(page.err).toBe(`Next page: reslope --base=${server.url} admin users list --query=example --sort storage --limit 1 --cursor 1 --json`);
  const last = await admin(...page.err.split(" ").slice(5));
  expect(last).toMatchObject({ code: 0, err: "", value: { nextCursor: null, accounts: [{ email: "bo@example.com" }] } });
  expect((await admin("users", "list", "--cursor", "9", "--json")).value).toEqual({ accounts: [], total: null, nextCursor: null });
  for (const args of [["--cursor", "abc"], ["--limit", "201"], ["--sort", "sites"]]) expect((await admin("users", "list", ...args)).code).toBe(2);
});

it("disable names the account by address or ID, says what happens, and keeps the reason", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  const ann = state.account("Ann@Example.com"), bo = state.account(null, { displayName: "Bo" });
  // Addresses and names that only contain what was asked for.
  state.account("joann@example.com");
  state.account("cy@example.com", { displayName: "ann@example.com" });
  const { code, value, err } = await admin("users", "disable", " aNN@example.com ", "--reason", " Left the company ", "--yes", "--json");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(value).toMatchObject({ changed: true, before: { id: ann.id, disabledAt: null }, account: { id: ann.id, disabledAt: expect.any(Number), disabledReason: "Left the company" } });
  expect(Object.keys(value.account)).toEqual(fields);
  expect(value).not.toHaveProperty("dryRun");
  expect(value.effects.join("\n")).toMatch(/Every sign-in, personal token and connected app[^]*they see the reason: Left the company[^]*artifacts stay[^]*does not bring/);
  expect(writes(server)).toEqual(["PATCH users/" + ann.id]);

  const plain = await admin("users", "disable", bo.id, "--reason", "Spam", "--yes");
  expect(plain).toMatchObject({ code: 0, err: "", out: expect.stringMatching(`^Disabled: Bo \\(${bo.id}\\)\\n  Every sign-in`) });
  expect(state.accounts.filter(row => row.disabledAt)).toEqual([ann, bo]);
});

it("reads every page to find the one account, also when the pages move meanwhile", async ({ server }) => {
  const { state } = server;
  for (let i = 0; i < 450; i++) state.account(`p${i}-ann@example.com`, { lastLoginAt: 1000 - i });
  const twin = state.account("ann@example.com", { lastLoginAt: 1 }), other = state.account("ANN@example.com");
  const many = await administrator(server)("users", "disable", "ann@example.com", "--reason", "Left", "--yes", "--json");
  expect(many).toMatchObject({ code: 2, value: undefined, error: { code: "several_accounts", message: expect.stringMatching(new RegExp(`2 accounts[^]*${twin.id}[^]*${other.id}`)) } });
  expect(many.error).not.toHaveProperty("next");

  // The first twin signs in after the first page was read, so no later page has it.
  let reads = 0;
  const moving = administrator(server, { intercept: (_, url) => { if (url.pathname.endsWith("/users") && ++reads === 2) twin.lastLoginAt = 5000; } });
  expect(await moving("users", "disable", "ann@example.com", "--reason", "Left", "--yes", "--json")).toMatchObject({ code: 2, error: { code: "several_accounts" } });
  expect(reads).toBeGreaterThan(3);
  const restless = administrator(server, { intercept: (_, url) => { if (url.searchParams.get("offset") === "200") state.accounts[reads++ % 9 + 300].lastLoginAt = 6000 + reads; } });
  expect(await restless("users", "enable", "ann@example.com", "--json")).toMatchObject({ code: 4, value: undefined });

  expect(await administrator(server)("users", "disable", "nn@example.com", "--reason", "Left", "--yes", "--json"))
    .toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: `reslope --base=${server.url} admin users list --query=nn` } });
  expect(await administrator(server)("users", "enable", "usr_nobody", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(await administrator(server)("users", "enable", " ")).toMatchObject({ code: 2 });
  expect(writes(server)).toEqual([]);
  expect((await administrator(server)("users", "disable", twin.id, "--reason", "Left", "--yes", "--json")).value.account.id).toBe(twin.id);
});

it("disable asks in a terminal, and stops elsewhere before it reads anything", async ({ server }) => {
  const ann = server.state.account("ann@example.com", { displayName: nasty }), disable = ["users", "disable", "ann@example.com", "--reason", "Left"];
  const asked: string[] = [], answering = (answer: string) => administrator(server, { ask: async question => { asked.push(question); return answer; } });
  for (const stopped of [await administrator(server)(...disable), await answering("yes")(...disable, "--json")]) {
    expect(stopped).toMatchObject({ code: 2, out: "" });
    expect(stopped.err).toContain("--yes");
  }
  expect(server.state.requests).toEqual([]);
  for (const answer of ["", "n", "yesterday"]) expect(await answering(answer)(...disable)).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  expect(ann.disabledAt).toBeNull();
  expect(asked[0]).toMatch(new RegExp(`^Disable ann@example\\.com \\(${ann.id}\\)\\?\\nEvery sign-in[^]*Type yes to go on: $`));
  expect(asked[0]).not.toMatch(controls);
  expect((await answering("Yes")(...disable)).code).toBe(0);
  expect(ann.disabledAt).not.toBeNull();
  expect((await administrator(server)("users", "disable", "ann@example.com", "--yes")).code).toBe(2);
  for (const reason of ["  ", "x".repeat(501)]) expect((await administrator(server)("users", "disable", "ann@example.com", "--yes", "--reason", reason)).code).toBe(2);
});

it("a forgotten reason does not swallow --dry-run or --yes", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  state.account("ann@example.com");
  state.account("bo@example.com", { disabledAt: 5 });
  for (const args of [["disable", "ann@example.com", "--yes", "--reason", "--dry-run"], ["disable", "ann@example.com", "--reason", "--yes"], ["enable", "bo@example.com", "--reason", "--dry-run"],
    ["enable", "bo@example.com", "--reason", "--json", "--dry-run"]])
    expect(await admin("users", ...args, ...args.includes("--json") ? [] : ["--json"]), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("--reason needs a value") } });
  expect(state.requests).toEqual([]);
  // Joined to its option, any text is a value.
  expect((await admin("users", "enable", "bo@example.com", "--reason=--dry-run")).code).toBe(0);
  expect(state.adminLog[0]).toMatchObject({ reason: "--dry-run" });
});

it("disables nobody when the address belongs to another account after the question", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), other = state.account("new@example.com");
  const during = (change: () => void) => administrator(server, { ask: async () => { change(); return "yes"; } })("users", "disable", "ann@example.com", "--reason", "Left");
  expect(await during(() => { ann.email = "moved@example.com"; other.email = "ann@example.com"; })).toMatchObject({ code: 4, out: "", err: expect.stringContaining(other.id) });
  expect(await during(() => { ann.email = "ann@example.com"; })).toMatchObject({ code: 2, out: "", err: expect.stringContaining("2 accounts have the address") });
  expect(writes(server)).toEqual([]);
});

it("shows what would happen without sending it", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  state.workspaces.push({ id: "design", name: "Design", disabledAt: null });
  const ann = state.account("ann@example.com"), bo = state.account("bo@example.com", { disabledAt: 5, disabledReason: "Spam" });
  state.account("boss@example.com", { isAdmin: true });
  const before = structuredClone(state.accounts);
  expect((await admin("users", "disable", "ann@example.com", "--reason", "Left", "--dry-run", "--json")).value).toMatchObject({
    dryRun: true, changed: true, before: { disabledAt: null }, account: { id: ann.id, disabledReason: "Left" }, notChecked: expect.stringContaining("only active administrator") });
  expect((await admin("users", "enable", "bo@example.com", "--dry-run")).out).toMatch(new RegExp(`^Nothing was sent\\. This would happen:\\nEnabled: bo@example\\.com \\(${bo.id}\\)\\n  They can sign in again`));
  expect((await admin("users", "set-workspace", "bo@example.com", "design", "--dry-run", "--json")).value).toMatchObject({
    dryRun: true, before: { defaultWorkspaceId: "init" }, account: { defaultWorkspaceId: "design", workspaces: [{ id: "init" }, { id: "design", name: "Design" }] },
    effects: [expect.stringContaining("Design"), expect.stringContaining("joins Design as a member"), expect.any(String), "The account stays disabled."], notChecked: expect.stringContaining("guest") });
  expect(await admin("users", "disable", "boss@example.com", "--reason", "Left", "--dry-run", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "is_administrator" } });
  expect(state.accounts).toEqual(before);
  expect(writes(server)).toEqual([]);
  // Without the preview the server decides.
  expect(await admin("users", "disable", "boss@example.com", "--reason", "Left", "--yes", "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("RESLOPE_ADMIN_EMAILS") } });
});

it("what is already so is a success and sends nothing", async ({ server }) => {
  const admin = administrator(server), { state } = server;
  state.account("ann@example.com");
  state.account("bo@example.com", { disabledAt: 5, disabledReason: "Spam" });
  const again = await admin("users", "disable", "bo@example.com", "--reason", "Left", "--yes");
  expect(again).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed: .*: Spam\nThe new reason was not saved/) });
  expect((await admin("users", "disable", "bo@example.com", "--reason", "Spam", "--yes")).out).not.toContain("new reason");
  for (const args of [["disable", "bo@example.com", "--reason", "Left", "--yes"], ["enable", "ann@example.com"], ["enable", "ann@example.com", "--dry-run"], ["set-workspace", "ann@example.com", "init"]]) {
    const { code, value } = await admin("users", ...args, "--json");
    expect({ code, value }).toEqual({ code: 0, value: { account: expect.objectContaining({ email: args[1] }), changed: false } });
  }
  expect(writes(server)).toEqual([]);
});

it("counts it as done when somebody else was faster", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), bo = state.account(null, { displayName: "Bo", disabledAt: 5 });
  const meanwhile = administrator(server, { intercept: method => {
    if (method === "PATCH") { Object.assign(ann, { disabledAt: 7, disabledReason: "Theirs" }); bo.disabledAt = null; }
  } });
  expect(await meanwhile("users", "disable", "ann@example.com", "--reason", "Mine", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: false, account: { disabledAt: 7, disabledReason: "Theirs" } } });
  expect(await meanwhile("users", "enable", bo.id, "--json")).toMatchObject({ code: 0, value: { changed: false, account: { disabledAt: null } } });
  // The same answer for another reason stays a failure.
  ann.disabledAt = null;
  const refuse = administrator(server, { intercept: method => method === "PATCH" ? Response.json({ error: "Assign another\u001b[2J active administrator" }, { status: 400 }) : undefined });
  const refused = await refuse("users", "disable", "ann@example.com", "--reason", "Mine", "--yes");
  expect(refused).toMatchObject({ code: 1, out: "", err: "error 400: Assign another [2J active administrator" });
});

it("exits 4 when somebody else reversed the change before the server answered", async ({ server }) => {
  const { state } = server;
  state.account("ann@example.com");
  state.account("bo@example.com", { disabledAt: 5 });
  const answering = (user: object) => administrator(server, { intercept: method => method === "PATCH" ? Response.json({ user }) : undefined });
  expect(await answering({ disabledAt: null, disabledReason: null })("users", "disable", "ann@example.com", "--reason", "Left", "--yes", "--json"))
    .toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/enabled it again.*stay ended/) } });
  expect(await answering({ disabledAt: 9, disabledReason: "Theirs" })("users", "enable", "bo@example.com", "--json"))
    .toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/disabled it again: Theirs/) } });
});

it("says when nobody knows whether a change was saved, and does not send it twice", async ({ server }) => {
  server.state.workspaces.push({ id: "design", name: "Design", disabledAt: null });
  server.state.account("ann@example.com");
  for (const args of [["disable", "ann@example.com", "--reason", "Left", "--yes"], ["set-workspace", "ann@example.com", "design"]])
    for (const broken of [() => Response.json({ error: "internal error" }, { status: 500 }), () => { throw new TypeError("connection lost"); }, () => new Response(null, { status: 204 }), () => new Response("", { status: 200 })]) {
      let sent = 0;
      const admin = administrator(server, { intercept: method => { if (method === "PATCH") { sent++; return broken(); } } });
      expect(await admin("users", ...args, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/may have been saved/) } });
      expect(sent).toBe(1);
    }
});

it("enable lets a person sign in again and says what does not come back", async ({ server }) => {
  const admin = administrator(server), { state } = server, ann = state.account("ann@example.com", { disabledAt: 5, disabledReason: "Spam" });
  const { value } = await admin("users", "enable", ann.id, "--reason", "A mistake", "--json");
  expect(value).toMatchObject({ changed: true, before: { disabledReason: "Spam" }, account: { disabledAt: null, disabledReason: null }, effects: [expect.stringContaining("sign in again"), expect.stringContaining("stay ended")] });
  expect(state.adminLog[0]).toMatchObject({ action: "user.enable", reason: "A mistake" });
});

it("set-workspace takes a slug or an ID, changes the default, and names the way to the others when the word is wrong", async ({ server }) => {
  const admin = administrator(server), { state } = server, ann = state.account("ann@example.com");
  state.workspaces.push({ id: "design", name: "Des\u001big\nn", disabledAt: null }, { id: "old", name: "Old", disabledAt: 5 });
  const changed = await admin("users", "set-workspace", "ann@example.com", "design");
  expect(changed).toMatchObject({ code: 0, err: "", out: expect.stringMatching(/^Default workspace Des ig n \(design\): ann@example\.com .*\n  New artifacts.*\n  The person joins Des ig n as a member/) });
  expect(changed.out).not.toMatch(controls);
  expect(ann).toMatchObject({ tenantId: "design", memberships: [{ id: "init" }, { id: "design" }] });
  // Back to a workspace they are in: nobody joins.
  const back = await admin("users", "set-workspace", ann.id, "init", "--json");
  expect(back.value).toMatchObject({ changed: true, account: { defaultWorkspaceId: "init", workspaces: [{ id: "init" }, { id: "design" }] } });
  expect(back.value.effects.join()).not.toContain("joins");
  for (const id of ["old", "anonymous"]) {
    const { error, ...rest } = await admin("users", "set-workspace", ann.id, id, "--json");
    expect({ ...rest, error }).toMatchObject({ code: 1, value: undefined, error: { code: "workspace_unavailable", message: expect.stringMatching(/: init \(Shared\), design \(Des ig n\)$/) } });
  }
  const list = `reslope --base=${server.url} workspace list`;
  expect((await admin("users", "set-workspace", ann.id, "Design", "--json")).error).toEqual({ code: "not_found", next: list, message: `You see no workspace with the ID or slug Design. The ones you see: ${list}` });
  expect(writes(server)).toHaveLength(2);

  // With a slug, the ID goes out, and a repeat changes nothing. The ID needs no more requests than before.
  state.workspaces.push({ id: "tenant_1", slug: "sales", name: "Sales", disabledAt: null }, { id: "sales", slug: "sales-2", name: "Older", disabledAt: null });
  const set = async (word: string) => (await admin("users", "set-workspace", ann.id, word, "--json")).value;
  expect(await set("sales-2")).toMatchObject({ changed: true, account: { defaultWorkspaceId: "sales" } });
  expect(await set("sales-2")).toMatchObject({ changed: false });
  expect(await set("tenant_1")).toMatchObject({ changed: true, account: { defaultWorkspaceId: "tenant_1" } });
  // The older ID was valid before somebody chose it as a slug.
  expect(await set("sales")).toMatchObject({ changed: true, account: { defaultWorkspaceId: "sales" } });
  state.requests.length = 0;
  expect(await set("sales")).toMatchObject({ changed: false });
  expect(state.requests.filter(({ path }) => path === "/api/v1/tenants")).toEqual([]);
});

it("tells a missing power, which a sign-in can add, from a missing role, which it cannot", async ({ server }) => {
  const refused = (code: string, scope: string) => administrator(server, { intercept: () => Response.json({ error: "Not with this token", code, scope }, { status: 403 }) })("status", "--json");
  const power = await refused("insufficient_scope", "admin");
  // RESLOPE_TOKEN is set, so a new sign-in would not be used.
  expect(power).toMatchObject({ code: 3, error: { message: expect.stringMatching(/^This token was not given the power admin\.\nAn administrator of the server can use reslope .*login --allow admin: a person approves[^]*operator token[^]*unset/) } });
  expect(power.error).toEqual({ code: "insufficient_scope", message: expect.any(String) });
  const role = await refused("role_required", "admin");
  expect(role).toMatchObject({ code: 1, error: { message: expect.stringMatching(/^error 403: Not with this token\n.*RESLOPE_ADMIN_EMAILS/) } });
  expect(role.error).toEqual({ code: "role_required", message: expect.not.stringContaining("login") });
  expect((await refused("role_required", "workspaces")).error.message).toMatch(/administrator of the workspace or of the server can give/);
  const other = administrator(server, { intercept: () => Response.json({ error: "Not from here" }, { status: 403 }) });
  expect(await other("status", "--json")).toMatchObject({ code: 1, error: { code: "forbidden" } });
});

it("passes on the refusal and says who may", async ({ server }) => {
  const ann = server.state.account("ann@example.com"), personal = server.token("ann@example.com");
  const commands = [["status"], ["log"], ["users", "list"], ["users", "disable", ann.id, "--reason", "Left", "--yes"], ["users", "enable", ann.id], ["users", "set-workspace", ann.id, "init"]];
  for (const command of commands) {
    const { error, ...rest } = await administrator(server, { token: personal })(...command, "--json");
    expect({ ...rest, error }, command.join(" ")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringMatching(/^This token was not given the power admin\.\nAn administrator of the server can use .* login --allow admin[^]*the operator token/) } });
    expect(error).not.toHaveProperty("next");
    expect(rest.err).not.toContain(personal);
  }
  const unknown = await administrator(server, { token: "ahp_unknown" })("status", "--json");
  expect(unknown).toMatchObject({ code: 3, error: { code: "token_unknown", message: expect.stringContaining("does not accept this token") } });
  expect(unknown.err).not.toContain("ahp_unknown");
  expect(unknown.error).not.toHaveProperty("next");
  // A server from before the powers says only 401.
  server.state.features = [];
  const old = await administrator(server, { token: personal })("status", "--json");
  expect(old).toMatchObject({ code: 1, error: { code: "administrator_required", message: expect.stringMatching(/^error 401: Administrator access required\n/) } });
  expect(old.error).not.toHaveProperty("next");
  // Without RESLOPE_TOKEN nothing is sent: neither with an everyday sign-in, nor with none at all.
  server.state.requests = [];
  vi.stubEnv("RESLOPE_TOKEN", undefined);
  const signedOut = await administrator(server, { token: null })("status", "--json");
  expect(signedOut).toMatchObject({ code: 3, error: { code: "sign_in_required", message: expect.stringContaining("operator token"), next: "reslope login --base " + server.url } });
  await signedIn(server.url, personal, { email: "ann@example.com" });
  expect(await administrator(server, { token: null })("status", "--json")).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: "reslope --account=ann@127.0.0.1 login --allow admin" } });
  expect(server.state.requests).toEqual([]);
  expect(ann.disabledAt).toBeNull();
});
