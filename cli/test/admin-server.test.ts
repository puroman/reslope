import { expect } from "vitest";
import { administrator, controls, nasty, writes } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = Parameters<typeof administrator>[1];
const gateway = () => new Response("<html>Gateway Timeout</html>", { status: 504, headers: { "content-type": "text/html" } });
const broken = [gateway, () => Response.json({ error: "internal error" }, { status: 500 }), () => { throw new TypeError("connection lost"); }, () => new Response(null, { status: 204 }), () => Response.json({ other: 1 })];
const asking = (server: FakeServer, during: () => void = () => {}, asked: string[] = []) => administrator(server, { ask: async question => { asked.push(question); during(); return "yes"; } });

it("tag-groups list shows the groups in the order of the server", async ({ server }) => {
  const admin = administrator(server);
  expect((await admin("tag-groups", "list", "--json")).value).toEqual({ tagGroups: [{ name: "project", label: "Project" }, { name: "type", label: "Type" }] });
  server.state.groups = [{ name: "project", label: nasty }];
  expect((await admin("tag-groups", "list")).out).toMatch(/^project\tEve \[2J/);
  expect((await admin("tag-groups", "list")).out).not.toMatch(controls);
  server.state.groups = [];
  expect((await admin("tag-groups", "list")).out).toBe("No tag groups.");
});

it("tag-groups add keeps the label of a group that exists, unless another one is given", async ({ server }) => {
  const { state } = server, admin = administrator(server);
  const preview = await admin("tag-groups", "add", " Big  Client ", "--dry-run", "--json");
  expect(preview.value).toMatchObject({ dryRun: true, changed: true, before: { label: null }, tagGroup: { name: "big-client", label: "Big-client" } });
  expect(writes(server)).toEqual([]);
  const { value } = await admin("tag-groups", "add", "Big Client", "--json");
  expect(value).toEqual({ tagGroup: { name: "big-client", label: "Big-client" }, changed: true, before: { name: "big-client", label: null }, effects: preview.value.effects });

  state.groups = [{ name: "client", label: "Our clients" }];
  for (const label of [[], ["--label", "Our clients"], ["--label", " Our clients "]])
    expect(await admin("tag-groups", "add", "client", ...label, "--json")).toMatchObject({ code: 0, value: { changed: false, tagGroup: { label: "Our clients" } } });
  expect(writes(server)).toHaveLength(1);
  const renamed = await admin("tag-groups", "add", "CLIENT", "--label", "Customers");
  expect(renamed.out).toMatch(/^Tag group renamed: client \(Customers\)\n.*"Customers" instead of "Our clients"/);
  expect(state.groups).toEqual([{ name: "client", label: "Customers" }]);
  for (const args of [["-x"], ["a:b"], ["x".repeat(25)], [" "], ["new", "--label", " "], ["new", "--label", "x".repeat(41)]]) expect((await admin("tag-groups", "add", ...args)).code, args.join(" ")).toBe(2);
  const other = administrator(server, { intercept: method => method === "POST" ? Response.json({ group: { name: "new", label: "Theirs" } }) : undefined });
  expect(await other("tag-groups", "add", "new", "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("Theirs") } });
});

it("tag-groups remove asks, says what happens to the tags, and repeats safely", async ({ server }) => {
  const { state } = server, admin = administrator(server), asked: string[] = [], groups = state.groups;
  for (const stopped of [await admin("tag-groups", "remove", "type"), await asking(server)("tag-groups", "remove", "type", "--json")]) expect(stopped).toMatchObject({ code: 2, out: "", err: expect.stringContaining("--yes") });
  expect(state.requests).toEqual([]);
  expect((await admin("tag-groups", "remove", "type", "--dry-run", "--json")).value).toMatchObject({ dryRun: true, before: { label: "Type" }, tagGroup: { name: "type", label: null } });
  expect(state.groups).toEqual(groups);
  expect(await asking(server, undefined, asked)("tag-groups", "remove", "type")).toMatchObject({ code: 0, out: expect.stringMatching(/^Tag group removed: type\n/) });
  expect(asked[0]).toMatch(/^Remove the tag group type \(Type\)\?\nNo artifact loses a tag: tags such as type:value stay as plain tags/);
  expect(await admin("tag-groups", "remove", "type", "--yes")).toMatchObject({ code: 0, out: "Nothing changed: type is not a tag group" });
  expect(writes(server)).toEqual(["DELETE tag-groups"]);

  // Changes during the question.
  state.groups = groups;
  expect(await asking(server, () => { state.groups = [{ name: "type", label: "Kind" }]; })("tag-groups", "remove", "type")).toMatchObject({ code: 4, out: "", err: expect.stringContaining("Kind") });
  state.groups = groups;
  expect(await asking(server, () => { state.groups = []; })("tag-groups", "remove", "type")).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  expect(writes(server)).toHaveLength(1);
  // Somebody was faster, or added it again.
  state.groups = groups;
  const faster = administrator(server, { intercept: method => { if (method === "DELETE") state.groups = []; } });
  expect(await faster("tag-groups", "remove", "type", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: false } });
  state.groups = groups;
  const again = administrator(server, { intercept: method => method === "DELETE" ? Response.json({ groups }) : undefined });
  expect(await again("tag-groups", "remove", "type", "--yes", "--json")).toMatchObject({ code: 4, value: undefined });
});

it("preview-key shows revision and time, and never anything else", async ({ server }) => {
  Object.assign(server.state.previewKey, { secret: "do-not-show" });
  const admin = administrator(server);
  expect((await admin("preview-key", "status", "--json")).value).toEqual({ previewKey: { revision: "pkey_1", updatedAt: 86_400_000 } });
  expect((await admin("preview-key", "status")).out).toBe("Preview key: revision pkey_1, made 1970-01-02T00:00:00.000Z");
  for (const args of [["--dry-run"], ["--yes"]]) {
    const { out, value } = await admin("preview-key", "rotate", ...args, "--json");
    expect(out).not.toContain("do-not-show");
    expect(value).toMatchObject({ changed: true, before: { revision: "pkey_1" }, effects: [expect.stringContaining("stops working at once"), expect.any(String), expect.any(String), expect.any(String)] });
  }
  expect(writes(server)).toEqual(["POST preview-key"]);
});

it("preview-key rotate sends the revision from before the question", async ({ server }) => {
  const { state } = server, admin = administrator(server), asked: string[] = [];
  expect(await admin("preview-key", "rotate")).toMatchObject({ code: 2, out: "" });
  expect(state.requests).toEqual([]);
  expect(await asking(server, undefined, asked)("preview-key", "rotate")).toMatchObject({ code: 0, out: expect.stringMatching(/^Preview key replaced: revision pkey_/) });
  expect(asked[0]).toMatch(/^Replace the preview key, revision pkey_1, made [^]*Artifacts, links, passcodes/);
  state.previewKey = { revision: "pkey_1", updatedAt: 1 };
  const conflict = await asking(server, () => { state.previewKey = { revision: "pkey_theirs", updatedAt: 2 }; })("preview-key", "rotate");
  expect(conflict).toMatchObject({ code: 4, out: "", err: expect.stringContaining("changed nothing") });
  expect(state.previewKey.revision).toBe("pkey_theirs");
  const late = administrator(server, { intercept: method => { if (method === "POST") state.previewKey = { revision: "pkey_later", updatedAt: 3 }; } });
  expect((await late("preview-key", "rotate", "--yes", "--json")).error).toMatchObject({ code: "conflict", next: `reslope --base=${server.url} admin preview-key status` });
});

it("preview-key rotate reads the status when no answer came, and never says to repeat a rotation", async ({ server }) => {
  const { state } = server;
  for (const answer of broken) for (const [saved, reads, text] of [[false, true, /was still pkey_1 when it was read, but the first request may still finish\. Look again with .*admin preview-key status before you decide/], [true, true, /changed from pkey_1 to pkey_2: the key was replaced.*Do not repeat/], [true, false, /nobody knows whether.*admin preview-key status: if the revision is not pkey_1/]] as const) {
    state.previewKey = { revision: "pkey_1", updatedAt: 1 };
    let sent = 0;
    const options: Options = { intercept: method => {
      if (method === "GET") return sent && !reads ? new Response(null, { status: 403 }) : undefined;
      sent++;
      if (saved) state.previewKey = { revision: "pkey_2", updatedAt: 2 };
      return answer();
    } };
    const { code, value, error } = await administrator(server, options)("preview-key", "rotate", "--yes", "--json");
    expect({ code, value, sent }).toEqual({ code: 1, value: undefined, sent: 1 });
    expect(error.message).toMatch(text);
    expect(error.message).not.toMatch(/what is already so stays|rerun|[Uu]pload|You can repeat/);
    if (answer === gateway) expect(error.message).toMatch(/answered with status 504 and gave no reason/);
  }
});

it("a lost answer has the reason of the server if there is one, and else no word about an upload", async ({ server }) => {
  const silent = /^The server or a gateway answered with status 504 and gave no reason\.\n/;
  for (const [body, text] of [["<html>Gateway Timeout</html>", silent], [{ error: { message: "Gateway timeout" } }, silent], [{ error: "" }, silent], [{ message: "Database is full", hint: "Free some space" }, /^error 504: Database is full\n/], [{ error: "Database is full" }, /^error 504: Database is full\n/]] as const) {
    const lost = administrator(server, { intercept: method => method === "GET" ? undefined : new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 504 }) });
    for (const args of [["preview-key", "rotate", "--yes"], ["tag-groups", "add", "new"]]) {
      const { code, error } = await lost(...args, "--json");
      expect({ code, message: error.message }, JSON.stringify(body)).toEqual({ code: 1, message: expect.stringMatching(text) });
      expect(error.message).not.toMatch(/rerun|[Uu]pload/);
    }
  }
});

const removing = ["purge-deleted", "expire-anonymous", "prune-audit", "sweep-uploads", "reconcile"];
it("maintenance asks for every task that removes something, and names what goes and which setting decides", async ({ server }) => {
  const { state } = server, admin = administrator(server), asked: string[] = [];
  for (const task of removing) for (const stopped of [await admin("maintenance", "run", task), await asking(server)("maintenance", "run", task, "--json")]) expect(stopped, task).toMatchObject({ code: 2, out: "", err: expect.stringContaining("--yes") });
  // Only what the command accepts is offered.
  for (const task of removing) expect((await admin("maintenance", "run", task, "--json")).error.message.includes("--dry-run"), task).toBe(task === "reconcile");
  for (const task of ["everything", ""]) expect((await admin("maintenance", "run", task, "--yes")).code).toBe(2);
  expect(state.requests).toEqual([]);
  for (const task of removing) expect(await asking(server, undefined, asked)("maintenance", "run", task), task).toMatchObject({ code: 0, err: "" });
  expect(asked).toEqual([/for good\?\n[^]*RESLOPE_DELETED_RETENTION_DAYS[^]*A removal that has begun is finished, whatever the setting says now/, /anonSiteTtlDays decides: 0 days\. It is 0, so nothing is deleted[^]*undelete/, /auditRetentionDays decides: 0 days\. It is 0, so nothing is removed/, /6 hours[^]*No setting decides/, /an hour old[^]*Pictures of comments[^]*not sent within 7 days\. The preview does not count them/].map(text => expect.stringMatching(text)));
  expect(await admin("maintenance", "run", "backfill-text")).toMatchObject({ code: 0, out: "0 artifacts were read for the search." });
  const { out } = await admin("maintenance", "run", "--help");
  for (const task of [...removing, "backfill-text"]) expect(out).toContain(task + ":");
  expect(out.replace(/\s+/g, " ")).toContain("at most about once an hour and in portions, so on a quiet server it can take longer");
});

it("maintenance says that an invalid number of days keeps the logs, but not old artifacts", async ({ server }) => {
  const { state } = server, asked: string[] = [];
  state.settings = state.settings.map(row => row.kind === "int" ? { ...row, value: 30, updatedAt: 5 } : row);
  for (const task of ["prune-audit", "expire-anonymous"]) await asking(server, undefined, asked)("maintenance", "run", task);
  expect(asked).toEqual([expect.stringMatching(/decides: not a valid number of days\. Until that is corrected, nothing is removed/), expect.stringMatching(/decides: 30 days\.\n/)]);
});

it("maintenance has a preview only for reconcile, and always says whether it is one", async ({ server }) => {
  const { state } = server, admin = administrator(server);
  for (const task of [...removing.slice(0, 4), "backfill-text"]) expect(await admin("maintenance", "run", task, "--dry-run", "--yes", "--json"), task).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("no preview for " + task) } });
  expect(state.requests).toEqual([]);
  const counts = { scannedVersions: 9, orphanVersions: 3, skippedByGrace: 1, deletedVersions: 0, errors: 0, orphanContentObjects: 4 };
  state.maintenance.reconcile = [{ dryRun: true, ...counts }, { dryRun: true, ...counts }, { dryRun: false, ...counts, deletedVersions: 2 }];
  expect((await admin("maintenance", "run", "reconcile", "--dry-run", "--json")).value).toMatchObject({ task: "reconcile", dryRun: true, result: { orphanVersions: 3 }, moreMayRemain: false });
  expect((await admin("maintenance", "run", "reconcile", "--dry-run")).out).toMatch(/^Nothing was removed\. This would happen:\nStored versions: 9\. Not used by anything: 3, of which 1 are not.*\nWould be removed for good: 2 versions\nWould be removed as well: 4 /);
  const real = await admin("maintenance", "run", "reconcile", "--yes", "--json");
  expect(real.value).toMatchObject({ result: { deletedVersions: 2 } });
  expect(real.value).not.toHaveProperty("dryRun");
  expect(state.asked).toEqual([{ task: "reconcile", dryRun: true }, { task: "reconcile", dryRun: true }, { task: "reconcile", dryRun: false }]);
  await admin("maintenance", "run", "sweep-uploads", "--yes");
  expect(state.asked.at(-1)).toEqual({ task: "sweep-uploads" });
});

it("maintenance says when more is left, and exits 5 when something failed", async ({ server }) => {
  const { state } = server, admin = administrator(server);
  const deleted = { admin_log: 1, audit_log: 2, rbac_audit: 3 };
  for (const [task, result, more, code, text] of [
    ["purge-deleted", { purged: 99, errors: 0 }, false, 0, /^99 artifacts were removed for good\.$/], ["purge-deleted", { purged: 100, errors: 0 }, true, 0, /There may be more/],
    ["purge-deleted", { purged: 98, errors: 2 }, true, 5, /^98 artifacts/], ["purge-deleted", { purged: 1, errors: 1 }, false, 5, /^1 artifact was/],
    ["expire-anonymous", { expired: 3 }, false, 0, /^3 artifacts were deleted\.$/], ["expire-anonymous", { expired: 500 }, true, 0, /There may be more/],
    ["prune-audit", { retentionDays: 9, deleted, batches: 1, budgetExhausted: false }, false, 0, /^Removed for good: 1 entries of the log of the administrators, 2 of the artifacts and 3 of/],
    ["prune-audit", { retentionDays: 9, deleted, batches: 1, budgetExhausted: true }, true, 0, /There may be more/],
    ["sweep-uploads", { swept: 1 }, false, 0, /^1 unfinished upload was/], ["reconcile", { dryRun: false, errors: 1 }, false, 5, /^Stored versions: 0/],
    ["backfill-text", { indexed: 0, skipped: 0, failed: 2, remaining: 1 }, true, 5, /Not readable: 2/],
  ] as const) {
    state.maintenance[task] = [result, result];
    const run = await admin("maintenance", "run", task, "--yes", "--json");
    expect(run, task).toMatchObject({ code, value: { task, result, moreMayRemain: more } });
    if (code) expect(run.error).toMatchObject({ code: "partly_done", message: expect.stringMatching(task === "backfill-text" ? /^2 items failed\. The log of the server may have the reason/ : /failed\. What failed may already be partly removed and impossible to recover\. The log of the server may have the reason/) });
    expect((await admin("maintenance", "run", task, "--yes")).out, task).toMatch(text);
  }
});

it("maintenance repeats backfill-text until nothing is left or nothing moves", async ({ server }) => {
  const { state } = server, pass = (indexed: number, remaining: number, failed = 0) => ({ indexed, skipped: 1, failed, remaining });
  const run = (options?: Options) => administrator(server, options)("maintenance", "run", "backfill-text", "--json");
  state.maintenance["backfill-text"] = [pass(20, 1), pass(20, 1), pass(3, 0), pass(9, 9)];
  expect(await run()).toMatchObject({ code: 0, value: { result: { indexed: 43, skipped: 3, failed: 0, remaining: 0 }, moreMayRemain: false } });
  state.maintenance["backfill-text"] = [pass(20, 1, 2), pass(0, 1, 2), pass(9, 9)];
  expect(await run()).toMatchObject({ code: 5, value: { result: { indexed: 20, failed: 2 }, moreMayRemain: true } });
  state.maintenance["backfill-text"] = Array.from({ length: 50 }, () => pass(1, 1));
  expect(await run()).toMatchObject({ code: 0, value: { result: { indexed: 40 }, moreMayRemain: true } });
  // What is done stays done when a later pass gets no answer.
  state.maintenance["backfill-text"] = [pass(20, 1)];
  let sent = 0;
  expect(await run({ intercept: method => method === "POST" && ++sent === 2 ? Response.json({ error: "busy" }, { status: 503 }) : undefined }))
    .toMatchObject({ code: 5, value: { result: { indexed: 20 }, moreMayRemain: true }, error: { code: "partly_done", message: expect.stringMatching(/did not confirm the end/) } });
  // Also when the reason is one that ends other commands differently, or says nothing.
  for (const [status, error] of [[401, "Sign in"], [401, ""], [400, ""], [400, "Bad task"], [409, "Busy"]] as const) {
    state.maintenance["backfill-text"] = [pass(20, 1)];
    sent = 0;
    const partly = await run({ intercept: method => method === "POST" && ++sent === 2 ? Response.json({ error }, { status }) : undefined });
    expect(partly, status + error).toMatchObject({ code: 5, value: { result: { indexed: 20 } }, error: { code: "partly_done", message: expect.stringMatching(/^The text was read only in part/) } });
    expect(partly.err.split("\n")).toHaveLength(1);
  }
});

it("maintenance sends nothing when the setting that decides changed during the question", async ({ server }) => {
  const { state } = server, change = (value: number) => { state.settings = state.settings.map(row => row.kind === "int" ? { ...row, value } : row); };
  for (const task of ["expire-anonymous", "prune-audit"]) {
    change(90);
    expect(await asking(server, () => change(1))("maintenance", "run", task), task).toMatchObject({ code: 4, out: "", err: expect.stringMatching(/not as you saw it any more: 1 days/) });
  }
  expect(state.asked).toEqual([]);
});

it("maintenance and tag groups say when no answer came, and do not send it twice", async ({ server }) => {
  for (const args of [["maintenance", "run", "purge-deleted", "--yes"], ["maintenance", "run", "backfill-text"], ["tag-groups", "add", "new"], ["tag-groups", "remove", "type", "--yes"]]) for (const answer of broken) {
    let sent = 0;
    const admin = administrator(server, { intercept: method => { if (method !== "GET") { sent++; return answer(); } } });
    expect(await admin(...args, "--json"), args.join(" ")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/did not confirm/) } });
    expect(sent).toBe(1);
  }
});

it("passes on the refusal and says who may", async ({ server }) => {
  const token = server.token("ann@example.com");
  for (const command of [["tag-groups", "list"], ["tag-groups", "add", "new"], ["tag-groups", "remove", "type", "--yes"], ["preview-key", "status"], ["preview-key", "rotate", "--yes"], ...[...removing, "backfill-text"].map(task => ["maintenance", "run", task, "--yes"])])
    expect(await administrator(server, { token })(...command, "--json"), command.join(" ")).toMatchObject({ code: 3, value: undefined, error: { code: "insufficient_scope", message: expect.stringContaining("the operator token") } });
  expect(server.state).toMatchObject({ asked: [], groups: [{}, {}], previewKey: { revision: "pkey_1" } });
});
