import { expect } from "vitest";
import { administrator, controls, nasty, writes } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

const fields = ["id", "slug", "title", "kind", "state", "visibility", "workspaceId", "ownerId", "ownerEmail", "ownerName", "versionCount", "storageBytes", "updatedAt", "takenDownAt", "takenDownReason", "deletedAt"];
/** Each change, with the state it needs and the state it leaves. */
const changes = [
  { command: "take-down", args: ["--reason", "Client data", "--yes"], from: {}, to: "taken-down", write: "PATCH", action: "site.take_down" },
  { command: "restore", args: ["--reason", "Client data"], from: { takenDownAt: 5, takenDownReason: "Spam" }, to: "live", write: "PATCH", action: "site.restore" },
  { command: "delete", args: ["--reason", "Client data", "--yes"], from: {}, to: "deleted", write: "DELETE", action: "site.delete" },
  { command: "undelete", args: ["--reason", "Client data"], from: { deletedAt: 5 }, to: "live", write: "PATCH", action: "site.undelete" },
];
const states = { live: {}, "taken-down": { takenDownAt: 5, takenDownReason: "Spam" }, deleted: { deletedAt: 5 } };
/** Runs `reslope admin artifacts …` as the operator. */
const artifacts = (server: FakeServer, options?: Parameters<typeof administrator>[1]) => {
  const admin = administrator(server, options);
  return (...args: string[]) => admin("artifacts", ...args);
};

it("list shows state and owner of each artifact, filters and pages, with a fixed list of fields", async ({ server }) => {
  const { state } = server, admin = artifacts(server), ann = state.account("ann@example.com", { displayName: "Ann" }), bo = state.account(null, { displayName: nasty });
  state.artifact("Plan", ann, { slug: "plan", updatedAt: 9, byteTotal: 3_000_000, versionCount: 2, visibility: "private" });
  state.artifact(nasty, bo, { slug: "odd", updatedAt: 8, takenDownAt: 86_400_000, takenDownReason: nasty });
  state.artifact("Found", null, { slug: "found", updatedAt: 7 });
  state.artifact("Gone", ann, { slug: "gone", deletedAt: 86_400_000, takenDownAt: 1, takenDownReason: "Spam" });
  const slugs = async (...args: string[]) => (await admin("list", "--json", ...args)).value.artifacts.map((row: { slug: string; state: string }) => row.slug + " " + row.state);
  expect(await slugs()).toEqual(["plan live", "odd taken-down", "found live"]);
  expect(await slugs("--state", "live")).toEqual(["plan live", "odd taken-down", "found live"]);
  expect(await slugs("--state", "taken-down")).toEqual(["odd taken-down"]);
  expect(await slugs("--state", "deleted")).toEqual(["gone deleted"]);
  expect(await slugs("--without-owner")).toEqual(["found live"]);
  for (const owner of ["ANN@example.com", ann.id]) expect(await slugs("--owner", owner)).toEqual(["plan live"]);
  expect(await slugs("--query", "PLA")).toEqual(["plan live"]);

  const { value, out } = await admin("list", "--json");
  expect(value).toMatchObject({ total: 3, nextCursor: null, artifacts: [{ id: "site_plan", title: "Plan", workspaceId: "init", ownerId: ann.id, ownerEmail: "ann@example.com", ownerName: "Ann", versionCount: 2, storageBytes: 3_000_000 }, {}, { ownerId: null, workspaceId: "anonymous" }] });
  for (const row of value.artifacts) expect(Object.keys(row)).toEqual(fields);
  expect(out).not.toMatch(/tenant|token|anonymousOwner|"site"/i);

  const lines = (await admin("list")).out;
  expect(lines).not.toMatch(controls);
  expect(lines.split("\n")).toEqual(["Artifacts 1 to 3 of 3:", `plan\tPlan\towned by ann@example.com (${ann.id})\t2 versions\t2.9MB\tchanged 1970-01-01T00:00:00.009Z\tlive`,
    expect.stringMatching(/^odd\tEve \[2J 31m root \t.*\ttaken down 1970-01-02T00:00:00\.000Z: Eve \[2J 31m root $/), expect.stringMatching(/^found\tFound\twithout an owner\t1 version\t0B\t.*\tlive$/)]);
  expect((await admin("list", "--state", "deleted")).out).toMatch(/\tdeleted 1970-01-02T\S+, taken down 1970-01-01T\S+: Spam$/);
  expect((await admin("list", "--query", "nothing")).out).toBe("No artifacts match.");

  const page = await admin("list", "--limit", "1", "--owner", "ann@example.com", "--state", "deleted", "--json");
  expect(page).toMatchObject({ err: "", value: { total: 1, nextCursor: null } });
  const first = await admin("list", "--limit", "2", "--query", "d", "--state", "live", "--json");
  expect(first).toMatchObject({ value: { total: 2, nextCursor: null } });
  const next = await admin("list", "--limit", "1", "--query", "d", "--state", "live", "--json");
  expect(next.err).toBe(`Next page: reslope --base=${server.url} admin artifacts list --query=d --state live --limit 1 --cursor 1 --json`);
  expect(await artifacts(server)(...next.err.split(" ").slice(6))).toMatchObject({ code: 0, err: "", value: { nextCursor: null, artifacts: [{ slug: "found" }] } });
  expect((await admin("list", "--cursor", "9", "--json")).value).toEqual({ artifacts: [], total: null, nextCursor: null });
  for (const args of [["--state", "taken_down"], ["--limit", "201"], ["--cursor", "x"], ["--owner", " "], ["--owner", ann.id, "--without-owner"]]) expect((await admin("list", ...args)).code, args.join(" ")).toBe(2);
  expect(await admin("list", "--owner", "nobody@example.com", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect((await admin("list", "--help")).out).toMatch(/titles\s+of\s+private\s+artifacts/i);
});

for (const { command, args, from, to, write, action } of changes) {
  it(`${command} changes the one artifact with this slug, and says so only once`, async ({ server }) => {
    const { state } = server, admin = artifacts(server), ann = state.account("ann@example.com");
    // Slugs, titles and addresses that only contain what was asked for.
    const others = [state.artifact("Plan", ann, { slug: "my-plan", ...from }), state.artifact("plan", ann, { slug: "Plan", ...from }), state.artifact("plan", state.account("plan@example.com"), { slug: "x", ...from })];
    const row = state.artifact("Tide", ann, { slug: "plan", ...from }), before = others.map(other => other());
    const { code, value, err } = await admin(command, " plan ", ...args, "--json");
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(value).toMatchObject({ changed: true, before: { state: expect.not.stringMatching(new RegExp(`^${to}$`)) }, artifact: { id: "site_plan", state: to, ownerEmail: "ann@example.com" }, effects: expect.any(Array) });
    expect(Object.keys(value.artifact)).toEqual(fields);
    expect(value).not.toHaveProperty("dryRun");
    expect(row()).toMatchObject({ deletedAt: to === "deleted" ? expect.any(Number) : null, takenDownReason: to === "taken-down" ? "Client data" : null });
    expect(others.map(other => other())).toEqual(before);
    expect(writes(server)).toEqual([write + " artifacts/plan"]);
    expect(state.adminLog).toMatchObject([{ action, targetId: "site_plan", reason: "Client data" }]);

    const again = await admin(command, "plan", ...args, "--json");
    expect(again).toMatchObject({ code: 0, value: { changed: false, artifact: { state: to } } });
    expect(again.value).not.toHaveProperty("effects");
    expect(await admin(command, "plan", "--dry-run", ...args, "--json")).toMatchObject({ code: 0, value: { changed: false } });
    expect(writes(server)).toHaveLength(1);
  });

  it(`${command} --dry-run sends nothing and says the same`, async ({ server }) => {
    const { state } = server, admin = artifacts(server), row = state.artifact("Tide", state.account("ann@example.com"), { slug: "plan", ...from }), before = row();
    const preview = await admin(command, "plan", ...args.filter(arg => arg !== "--yes"), "--dry-run", "--json");
    expect(preview).toMatchObject({ code: 0, value: { dryRun: true, changed: true, artifact: { state: to } } });
    expect(row()).toEqual(before);
    expect(writes(server)).toEqual([]);
    expect((await admin(command, "plan", ...args, "--dry-run")).out).toMatch(/^Nothing was sent\. This would happen:\n[A-Z][a-z ]+: "Tide" \(plan\), owned by ann@example\.com \(usr_\w+\)\n  /);
    expect((await admin(command, "plan", ...args, "--json")).value.effects).toEqual(preview.value.effects);
  });

  it(`${command} counts it as done when somebody else was faster, and exits 4 when somebody reversed it`, async ({ server }) => {
    const { state } = server;
    state.artifact("Tide", null, { slug: "plan", ...from });
    const target = Object.entries(states).find(([name]) => name === to)![1], page = state.sites.get("plan")!;
    const put = (fields: object) => { page.admin = { slug: "plan", takenDownAt: null, takenDownReason: null, deletedAt: null, ...fields }; page.deleted = !!page.admin.deletedAt; };
    const faster = artifacts(server, { intercept: method => { if (method !== "GET") put(target); } });
    expect(await faster(command, "plan", ...args, "--json")).toMatchObject({ code: 0, value: { changed: false, artifact: { state: to } } });
    expect(state.adminLog).toEqual([]);

    put(from);
    const site = { deletedAt: null, takenDownAt: null, takenDownReason: null, updatedAt: 9, ...from };
    const reversed = artifacts(server, { intercept: method => method === "GET" ? undefined : Response.json({ site }) });
    expect(await reversed(command, "plan", ...args, "--json")).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/was saved, but somebody else changed/) } });
    // Another refusal stays a failure.
    const refuse = artifacts(server, { intercept: method => method === "GET" ? undefined : Response.json({ error: "Not\u001b[2J now" }, { status: 400 }) });
    expect(await refuse(command, "plan", ...args)).toMatchObject({ code: 1, out: "", err: "error 400: Not [2J now" });
  });
}

it("take-down, restore and set-owner stop at a deleted artifact and name the way back", async ({ server }) => {
  const { state } = server, admin = artifacts(server), ann = state.account("ann@example.com");
  state.artifact("Tide", null, { slug: "plan", deletedAt: 5, takenDownAt: 4, takenDownReason: "Spam" });
  for (const args of [["take-down", "plan", "--reason", "Spam", "--yes"], ["restore", "plan"], ["restore", "plan", "--dry-run"], ["set-owner", "plan", ann.email!, "--yes"]]) {
    const { error, ...rest } = await admin(...args, "--json");
    expect({ ...rest, error }, args.join(" ")).toMatchObject({ code: 1, value: undefined, error: { code: "artifact_deleted", message: expect.stringContaining("admin artifacts undelete plan (with the same RESLOPE_TOKEN)") } });
    expect(error).not.toHaveProperty("next");
  }
  expect(writes(server)).toEqual([]);
  // It comes back as it was: still taken down.
  const { value } = await admin("undelete", "plan", "--json");
  expect(value).toMatchObject({ changed: true, artifact: { state: "taken-down", takenDownReason: "Spam", deletedAt: null }, effects: [expect.any(String), expect.stringContaining("still taken down")] });
  expect(await admin("undelete", "plan", "--json")).toMatchObject({ value: { changed: false, artifact: { state: "taken-down" } } });
});

it("reads every page of both lists to find the slug, and says when there is none", async ({ server }) => {
  const { state } = server, admin = artifacts(server);
  for (let i = 0; i < 250; i++) for (const deletedAt of [null, 5]) state.artifact("plan", null, { slug: `plan-${i}-${deletedAt}`, deletedAt, updatedAt: 1000 - i });
  const row = state.artifact("Tide", null, { slug: "plan", deletedAt: 5, updatedAt: 1 });
  expect((await admin("undelete", "plan", "--json")).value).toMatchObject({ changed: true, artifact: { id: "site_plan" } });
  expect(row().deletedAt).toBeNull();
  state.sites.get("plan")!.purged = true;
  for (const [slug, next] of [["plan", "--query=plan"], ["pla n", "--query='pla n'"], ["-bcdefghijk", "--query=-bcdefghijk"]]) for (const args of [["take-down", "--reason", "Spam", "--yes"], ["undelete"], ["delete", "--reason", "Spam", "--dry-run"]])
    expect(await admin(...args, "--json", "--", slug), slug).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: expect.stringMatching(/No artifact has the slug .*cannot come back/), next: `reslope --base=${server.url} admin artifacts list ${next}` } });
  expect((await admin("restore", " ")).code).toBe(2);
  expect(writes(server)).toHaveLength(1);
});

it("asks in a terminal with title, slug and owner, and stops elsewhere before it reads anything", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), asked: string[] = [];
  const answering = (answer: string) => artifacts(server, { ask: async question => { asked.push(question); return answer; } });
  const commands = [["take-down", "plan", "--reason", nasty], ["delete", "plan", "--reason", nasty], ["set-owner", "free", "ann@example.com"]];
  for (const command of commands) for (const stopped of [await artifacts(server)(...command), await answering("yes")(...command, "--json")]) {
    expect(stopped).toMatchObject({ code: 2, out: "" });
    expect(stopped.err).toContain("--yes");
  }
  for (const reason of [[], ["--reason", " "], ["--reason", "x".repeat(501)], ["--reason", "--dry-run"]]) for (const command of ["take-down", "delete"])
    expect((await artifacts(server)(command, "plan", "--yes", ...reason)).code).toBe(2);
  expect(state.requests).toEqual([]);
  // It could be a user ID, so only the server can say whether it takes one.
  expect((await artifacts(server)("set-owner", "free", "ann", "--yes")).code).toBe(2);
  expect(state.requests.map(({ path }) => path)).toEqual(["/api/v1/instance"]);

  const plan = state.artifact("Ti\u001b[2Jde", ann, { slug: "plan" }), free = state.artifact("Free", null, { slug: "free" });
  for (const answer of ["", "n", "yesterday"]) for (const command of commands) expect(await answering(answer)(...command)).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  expect(writes(server)).toEqual([]);
  expect(asked[0]).toMatch(new RegExp(`^Take down "Ti \\[2Jde" \\(plan\\), owned by ann@example\\.com \\(${ann.id}\\)\\?\\nOnly its owner[^]*not the reason[^]*Type yes to go on: $`));
  expect(asked[1]).toMatch(/^Delete "Ti \[2Jde" \(plan\), owned by [^]*not even its owner[^]*for a time that the server sets[^]*until the server starts to remove its files[^]*nobody can recover it, although it may still be listed/);
  expect(asked[2]).toMatch(/^Give "Free" \(free\), without an owner to ann@example\.com \(usr_\w+\)\?\n[^]*cannot be undone from here/);
  for (const question of asked) expect(question).not.toMatch(controls);

  for (const command of commands) {
    const done = await answering("yes")(...command);
    expect(done).toMatchObject({ code: 0, err: "" });
    expect(done.out).not.toMatch(controls);
  }
  expect([plan(), free()]).toMatchObject([{ takenDownReason: nasty.trim(), deletedAt: expect.any(Number) }, { ownerId: ann.id }]);
});

it("sends nothing when the artifact changed during the question", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), bo = state.account("bo@example.com");
  const during = (change: () => void, ...args: string[]) => artifacts(server, { ask: async () => { change(); return "yes"; } })(...args);
  const commands = [["take-down", "plan", "--reason", "Spam"], ["delete", "plan", "--reason", "Spam"], ["set-owner", "plan", "ann@example.com"]];
  const page = () => state.sites.get("plan")!;
  for (const command of commands) {
    state.artifact("Tide", null, { slug: "plan" });
    expect(await during(() => { page().owner = bo.id; }, ...command), command[0]).toMatchObject({ code: 4, out: "", err: expect.stringContaining("bo@example.com") });
    state.artifact("Tide", null, { slug: "plan" });
    expect(await during(() => { page().admin = { slug: "plan", id: "site_other" }; }, ...command), command[0]).toMatchObject({ code: 4, out: "" });
    state.artifact("Tide", null, { slug: "plan" });
    expect(await during(() => { page().purged = true; }, ...command), command[0]).toMatchObject({ code: 4, out: "", err: expect.stringContaining("does not list it") });
  }
  const gone = () => { page().deleted = true; };
  for (const command of [commands[0], commands[2]]) {
    state.artifact("Tide", null, { slug: "plan" });
    expect(await during(gone, ...command), command[0]).toMatchObject({ code: 4, out: "", err: expect.stringContaining("is deleted") });
  }
  // Somebody else did the same meanwhile.
  state.artifact("Tide", null, { slug: "plan" });
  expect(await during(gone, ...commands[1])).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed: plan\t[^]*Your reason was not saved/) });
  // The address of the new owner moved to another account.
  state.artifact("Tide", null, { slug: "plan" });
  expect(await during(() => { ann.email = "old@example.com"; bo.email = "ann@example.com"; }, ...commands[2])).toMatchObject({ code: 4, out: "", err: expect.stringContaining(bo.id) });
  expect(writes(server)).toEqual([]);
});

it("says what a change does to an artifact with and without an owner", async ({ server }) => {
  const { state } = server, admin = artifacts(server), ann = state.account("ann@example.com");
  state.artifact("Tide", ann, { slug: "owned" });
  state.artifact("Tide", null, { slug: "free" });
  const effects = async (...args: string[]) => (await admin(...args, "--dry-run", "--json")).value.effects.join("\n");
  expect(await effects("take-down", "owned", "--reason", "Spam")).toMatch(/^Only its owner, people with a role[^]*separate links stop[^]*Nothing is removed[^]*only administrators see that/);
  expect(await effects("take-down", "free", "--reason", "Spam")).toMatch(/^Only its anonymous author/);
  expect(await effects("delete", "owned", "--reason", "Spam")).toMatch(/not even its owner[^]*reslope admin status[^]*nobody can recover it/);
  const again = await admin("take-down", "owned", "--reason", "Spam", "--yes") && await admin("take-down", "owned", "--reason", "Other", "--yes");
  expect(again.out).toMatch(/^Nothing changed: owned\t.*: Spam\nYour reason was not saved/);
  expect((await admin("take-down", "owned", "--reason", "Spam", "--yes")).out).not.toContain("Your reason");
});

it("set-owner gives an artifact without an owner to the account with this verified address", async ({ server }) => {
  const { state } = server, admin = artifacts(server), ann = state.account("Ann@Example.com", { displayName: "Ann" });
  state.account("ann@example.com", { emailVerified: false });
  state.account("joann@example.com");
  const row = state.artifact("Tide", null, { slug: "plan", takenDownAt: 5, takenDownReason: "Spam" });
  const preview = await admin("set-owner", "plan", "ann@example.com", "--dry-run", "--json");
  expect(preview).toMatchObject({ code: 0, value: { dryRun: true, notChecked: expect.stringContaining("workspace is disabled"), artifact: { ownerId: ann.id } } });
  expect(row().ownerId).toBeNull();
  const { code, value } = await admin("set-owner", "plan", " ANN@example.com ", "--yes", "--json");
  expect({ code, value }).toMatchObject({ code: 0, value: { changed: true, before: { ownerId: null, workspaceId: "anonymous" }, artifact: { ownerId: ann.id, ownerEmail: "Ann@Example.com", ownerName: "Ann", workspaceId: "init", state: "taken-down" } } });
  expect(value.effects).toEqual(preview.value.effects);
  expect(value.effects.join("\n")).toMatch(/becomes the owner[^]*moves to the workspace Shared \(init\)[^]*edit token ends, and so do the special rights of the browser[^]*Once it is restored, signed-in people, except guests,[^]*can also edit it[^]*cannot be undone/);
  expect(value.effects[0]).toMatch(/still taken down: they can open it now, but edit, share and delete it only after it is restored/);
  expect(row()).toMatchObject({ ownerId: ann.id, tenantId: "init" });

  expect(await admin("set-owner", "plan", "ann@example.com", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: false } });
  state.account("bo@example.com");
  expect(await admin("set-owner", "plan", "bo@example.com", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "already_owned", message: expect.stringContaining("Ann@Example.com") } });
  expect(writes(server)).toEqual(["POST artifacts/plan/owner"]);

  // In a workspace nothing moves and no edit token ends. The server stores a link for the team as private, so the warning is always there.
  state.workspaces.push({ id: "design", name: "Design", disabledAt: null });
  state.account("cy@example.com", { memberships: [{ id: "design", name: "Design" }] });
  state.artifact("Bay", null, { slug: "bay", tenantId: "design", visibility: "private" });
  const effects = (await admin("set-owner", "bay", "cy@example.com", "--yes", "--json")).value.effects.join("\n");
  expect(effects).not.toMatch(/moves|edit token|taken down|stays as it is/);
  expect(effects).toMatch(/full control: they can edit, share and delete it[^]*From now on, signed-in people, except guests, who can open it through its main link can also edit it, unless the artifact, its workspace or the server/);
});

it("set-owner refuses an account that the server would refuse or that is not certain", async ({ server }) => {
  const { state } = server, admin = artifacts(server);
  state.artifact("Tide", null, { slug: "plan" });
  state.account("new@example.com", { emailVerified: false });
  state.account("left@example.com", { disabledAt: 5 });
  state.account("far@example.com", { memberships: [{ id: "design", name: "Design" }] });
  state.account("two@example.com");
  state.account("TWO@example.com");
  const { error } = await admin("set-owner", "plan", "two@example.com", "--yes", "--json");
  for (const { id } of state.accounts.slice(-2)) expect(error.message).toContain(id);
  for (const [email, code] of [["nobody@example.com", "user_not_found"], ["new@example.com", "user_not_found"], ["left@example.com", "account_disabled"], ["far@example.com", "not_a_member"], ["two@example.com", "several_accounts"]])
    for (const how of ["--yes", "--dry-run"]) expect(await admin("set-owner", "plan", email, how, "--json"), email).toMatchObject({ code: 1, value: undefined, error: { code } });
  expect(writes(server)).toEqual([]);
});

it("set-owner tells who got the artifact when somebody else was faster", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), bo = state.account("bo@example.com"), page = () => state.sites.get("plan")!;
  const giving = (answer: () => Response | void) => artifacts(server, { intercept: method => method === "POST" ? answer() : undefined })("set-owner", "plan", "ann@example.com", "--yes", "--json");
  state.artifact("Tide", null, { slug: "plan" });
  expect(await giving(() => { page().owner = ann.id; })).toMatchObject({ code: 0, value: { changed: false, artifact: { ownerId: ann.id } } });
  page().owner = null;
  expect(await giving(() => { page().owner = bo.id; })).toMatchObject({ code: 4, value: undefined, error: { code: "already_owned", message: expect.stringContaining("bo@example.com") } });
  page().owner = null;
  expect(await giving(() => Response.json({ error: "The site was assigned or deleted concurrently", code: "already_owned" }, { status: 409 }))).toMatchObject({ code: 4, error: { code: "already_owned" } });
  expect(await giving(() => Response.json({ ok: true, ownerId: bo.id }))).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining(bo.id) } });
});

it("says when nobody knows whether a change was saved, and does not send it twice", async ({ server }) => {
  const { state } = server;
  state.account("ann@example.com");
  for (const { command, args, from } of [...changes, { command: "set-owner", args: ["ann@example.com", "--yes"], from: {} }])
    for (const broken of [() => Response.json({ error: "internal error" }, { status: 500 }), () => { throw new TypeError("connection lost"); }, () => new Response(null, { status: 204 }), () => Response.json({})]) {
      state.artifact("Tide", null, { slug: "plan", ...from });
      let sent = 0;
      const admin = artifacts(server, { intercept: method => { if (method !== "GET") { sent++; return broken(); } } });
      expect(await admin(command, "plan", ...args, "--json"), command).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/may have been saved/) } });
      expect(sent).toBe(1);
    }
});

it("passes on the refusal and says who may", async ({ server }) => {
  const row = server.state.artifact("Tide", null, { slug: "plan" }), before = row(), personal = server.token("ann@example.com");
  for (const command of [["list"], ...changes.map(({ command, args }) => [command, "plan", ...args]), ["set-owner", "plan", "ann@example.com", "--yes"]]) {
    const { error, ...rest } = await artifacts(server, { token: personal })(...command, "--json");
    expect({ ...rest, error }, command.join(" ")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringContaining("The other way is the operator token") } });
    expect(error).not.toHaveProperty("next");
    expect(rest.err).not.toContain(personal);
  }
  expect(row()).toEqual(before);
});

it("sends nothing when state, visibility or workspace changed during the question", async ({ server }) => {
  const { state } = server, page = () => state.sites.get("plan")!;
  state.account("ann@example.com", { memberships: [{ id: "init", name: "Shared" }, { id: "design", name: "Design" }] });
  const down = { takenDownAt: 5, takenDownReason: "Spam" };
  const during = (fields: object, change: object, ...args: string[]) => {
    state.artifact("Tide", null, { slug: "plan", ...fields });
    return artifacts(server, { ask: async () => { Object.assign(page().admin!, change); return "yes"; } })(...args);
  };
  for (const command of [["take-down", "plan", "--reason", "Spam"], ["delete", "plan", "--reason", "Spam"], ["set-owner", "plan", "ann@example.com"]]) for (const change of [{ visibility: "unlisted" }, { tenantId: "design" }])
    expect(await during({}, change, ...command), command[0]).toMatchObject({ code: 4, out: "", err: expect.stringContaining("not as you saw it any more") });
  for (const command of [["delete", "plan", "--reason", "Spam"], ["set-owner", "plan", "ann@example.com"]]) for (const [from, to] of [[down, { takenDownAt: null, takenDownReason: null }], [{}, down]])
    expect(await during(from, to, ...command), command[0]).toMatchObject({ code: 4, out: "", err: expect.stringContaining("not as you saw it any more") });
  // Somebody else did the same meanwhile.
  expect(await during({}, down, "take-down", "plan", "--reason", "Spam")).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  expect(await during({}, { ownerId: state.accounts[0].id, tenantId: "init" }, "set-owner", "plan", "ann@example.com")).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  expect(writes(server)).toEqual([]);
});

it("set-owner counts it as theirs only for the one account with the verified address", async ({ server }) => {
  const { state } = server, old = state.account("ann@example.com", { emailVerified: false }), ann = state.account("ann@example.com"), page = () => state.sites.get("plan")!;
  state.artifact("Tide", old, { slug: "plan" });
  const set = (options?: Parameters<typeof artifacts>[1]) => artifacts(server, options)("set-owner", "plan", "ann@example.com", ...options?.ask ? [] : ["--yes", "--json"]);
  expect(await set()).toMatchObject({ code: 1, value: undefined, error: { code: "already_owned", message: expect.stringContaining(old.id) } });
  page().owner = null;
  expect(await set({ intercept: method => { if (method === "POST") page().owner = old.id; } })).toMatchObject({ code: 4, value: undefined, error: { code: "already_owned", message: expect.stringContaining(old.id) } });
  page().owner = null;
  expect(await set({ ask: async () => { page().owner = old.id; return "yes"; } })).toMatchObject({ code: 4, out: "", err: expect.stringContaining(old.id) });
  // The address moved while the server refused: the confirmed account counts, not the address.
  page().owner = null;
  expect(await set({ intercept: method => { if (method === "POST") { page().owner = ann.id; ann.email = "moved@example.com"; } } })).toMatchObject({ code: 0, value: { changed: false, artifact: { ownerId: ann.id } } });
  // After the question another account has verified the address too.
  ann.email = "ann@example.com";
  page().owner = null;
  expect(await set({ ask: async () => { old.emailVerified = true; return "yes"; } })).toMatchObject({ code: 4, out: "", err: expect.stringContaining("2 accounts") });
  page().owner = ann.id;
  expect(await set()).toMatchObject({ code: 1, error: { code: "already_owned" } });
});

it("set-owner reports what the server has afterwards, and succeeds when that cannot be read", async ({ server }) => {
  const { state } = server, ann = state.account("ann@example.com"), page = () => state.sites.get("plan")!;
  const set = (after: () => Response | void) => {
    state.artifact("Tide", null, { slug: "plan", updatedAt: 7 });
    const start = writes(server).length;
    return artifacts(server, { intercept: method => method === "GET" && writes(server).length > start ? after() : undefined })("set-owner", "plan", "ann@example.com", "--yes", "--json");
  };
  const { value } = await set(() => {});
  expect(value).toMatchObject({ before: { updatedAt: 7 }, artifact: { ownerId: ann.id, updatedAt: page().admin!.updatedAt } });
  expect(value.artifact.updatedAt).toBeGreaterThan(7);
  for (const broken of [() => Response.json({ error: "internal error" }, { status: 500 }), () => { throw new TypeError("connection lost"); }, () => Response.json({ sites: [], total: 0 })])
    expect(await set(broken)).toMatchObject({ code: 0, value: { changed: true, before: { updatedAt: 7 }, artifact: { ownerId: ann.id, workspaceId: "init", updatedAt: null } } });
  expect(await set(() => { page().deleted = true; })).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("was saved, but somebody else") } });
});

it("says that a deleted artifact may be listed when it cannot be recovered any more", async ({ server }) => {
  const admin = artifacts(server, { intercept: method => method === "PATCH" ? Response.json({ error: "The site could not be restored" }, { status: 400 }) : undefined });
  server.state.artifact("Tide", null, { slug: "plan", deletedAt: 5 });
  expect(await admin("undelete", "plan", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: "error 400: The site could not be restored" } });
  for (const command of ["list", "delete", "undelete"]) expect((await admin(command, "--help")).out.replace(/\s+/g, " "), command).toMatch(/start(s|ed) to remove its files.*may still be listed/);
});

it("finds an artifact that somebody recovers between the two lists", async ({ server }) => {
  const { state } = server;
  state.artifact("Tide", null, { slug: "plan", deletedAt: 5 });
  const admin = artifacts(server, { intercept: (_, url) => {
    if (url.searchParams.get("state") === "deleted") Object.assign(state.sites.get("plan")!, { deleted: false, admin: { slug: "plan" } });
  } });
  expect(await admin("undelete", "plan", "--json")).toMatchObject({ code: 0, value: { changed: false, artifact: { state: "live" } } });
  expect(writes(server)).toEqual([]);
});

it("suggests a search that the server accepts for a long slug", async ({ server }) => {
  expect((await artifacts(server)("restore", "0".repeat(201), "--json")).error).toMatchObject({ code: "not_found", next: `reslope --base=${server.url} admin artifacts list --query=${"0".repeat(200)}` });
});

it("set-owner names exactly one account where the server takes its ID", async ({ server }) => {
  const { state } = server, row = state.artifact("Tide", null, { slug: "plan" }), set = (person: string, options?: Parameters<typeof artifacts>[1]) => artifacts(server, options)("set-owner", "plan", person, "--yes", "--json");
  const one = state.account("two@example.com"), two = state.account("TWO@example.com"), silent = state.account("silent@example.com", { emailVerified: false }), other = state.account("other@example.com");
  expect(await set(two.id)).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringContaining("takes no user ID") } });
  state.features.push("exact-account");
  expect(await set("two@example.com")).toMatchObject({ code: 1, error: { code: "several_accounts", message: expect.stringMatching(new RegExp(`${one.id}, ${two.id}.*by its user ID`)) } });
  expect(await set(silent.id)).toMatchObject({ code: 1, error: { code: "address_not_verified" } });
  // The address moves to somebody else just before it is sent.
  const moved = await set(two.id, { intercept: method => { if (method === "POST") { two.email = "moved@example.com"; other.email = "TWO@example.com"; } } });
  expect(moved).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringContaining(two.id) } });
  expect(row().ownerId).toBeNull();
  Object.assign(other, { email: "other@example.com" });
  two.email = "TWO@example.com";
  expect(await set(two.id)).toMatchObject({ code: 0, value: { changed: true, artifact: { ownerId: two.id } } });
});
