import { expect, it, vi } from "vitest";
import { ReslopeClient } from "../cli/src/client";
import { run } from "../cli/src/cli";
import { routes } from "../apps/api/src/http/listener";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { activity } from "@/lib/template-library/starters/activity";
import { validateCapabilityDeclaration } from "@reslope/contracts/capabilities";
import { POST as issue } from "@/lib/application/identity/tokens";
import { bearer, directory, member, open, origin, post, rpc, streamHeaders, tokenUrl } from "./remote-mcp/session";

isolatePostgres();
const app = routes("", new AbortController().signal);
const collection = "data/users/{self}/journal/workouts";
const path = collection + "/{id}";
const id = { type: "string" };
const actions = {
  logWorkout: { operation: "create", path, input: {
    id, day: { type: "string", format: "date" }, minutes: { type: "integer", min: 1, max: 240 },
    kind: { type: "string", enum: ["run", "walk"] },
    note: { type: "string", optional: true, maxLength: 10 },
  } },
  getWorkout: { operation: "get", path, input: { id } },
  getProgress: { operation: "list", path: collection },
};
const capabilities = { db: { actions } };
const input = { id: "monday", day: "2026-12-28", minutes: 23, kind: "run" };
const log = { name: "logWorkout", input, operation_key: "workout-1" };

it("validates named actions at publication", () => {
  expect(validateCapabilityDeclaration(capabilities)).toEqual({ declaration: capabilities, warnings: [] });
  for (const change of [
    { operation: "eval" }, { script: "any" }, { path: "../workouts/{id}" },
    { path: "data/users/other/journal/workouts/{id}" }, { path: collection + "/{key}" },
    { input: { id: { type: "number" } } }, { input: { id, value: { type: "object" } } },
    { input: { id, value: { type: "number", min: 3, max: 1 } } },
  ]) {
    expect(() => validateCapabilityDeclaration({ db: { actions: { bad: { ...actions.logWorkout, ...change } } } })).toThrow();
  }
});

it("discovers named actions, validates inputs and replays only the same personal creation", async () => {
  const { ok, refused } = await member();
  const { slug } = await ok("publish", { html: "<p>Log</p>", capabilities });
  expect(await ok("actions_list", { slug })).toMatchObject({ actions, dataTrust: "untrusted" });
  const invoke = (args: object) => ok("action_run", { slug, ...args });
  for (const invalid of [{ day: "2026-02-29" }, { minutes: "23" }, { minutes: 1.5 }, { minutes: 0 }, { minutes: 241 }, { kind: "bike" },
    { note: "x".repeat(11) }, { userId: "someone" }, { id: ".." }, { id: "one/two/three" }, { id: "" }]) {
    expect(await refused("action_run", { slug, ...log, input: { ...input, ...invalid } })).toMatchObject({ code: "invalid_argument" });
  }
  expect(await refused("action_run", { slug, name: log.name, input })).toMatchObject({ code: "invalid_argument" });
  expect(await refused("action_run", { slug, ...log, input: { id: "only-id" } })).toMatchObject({ code: "invalid_argument" });
  expect(await refused("action_run", { slug, ...log, limit: 1 })).toMatchObject({ code: "invalid_argument" });
  const saved = await invoke(log);
  expect(saved).toMatchObject({ generation: 1, writes: [{ path: expect.stringMatching(/^data\/users\/u_[\w-]+\/journal\/workouts\/monday$/) }] });
  expect(await invoke(log)).toEqual(saved);
  expect(await refused("action_run", { slug, ...log, input: { ...input, minutes: 30 } })).toMatchObject({ code: "invalid_argument" });
  expect(await refused("action_run", { slug, ...log, operation_key: "again" })).toMatchObject({ code: "invalid_argument" });
  expect(await invoke({ name: "getWorkout", input: { id: input.id } })).toMatchObject({ document: { data: input }, dataTrust: "untrusted" });
  expect(await invoke({ name: "getProgress" })).toMatchObject({ documents: [{ data: input }], cursor: null });
  const next = { ...input, id: "tuesday", day: "2026-12-29", note: "indoors" };
  await invoke({ ...log, operation_key: "workout-2", input: next });
  const page = await invoke({ name: "getProgress", limit: 1 });
  expect(page).toMatchObject({ documents: [{ data: input }], cursor: expect.any(String) });
  expect(await invoke({ name: "getProgress", limit: 1, cursor: page.cursor })).toMatchObject({ documents: [{ data: next }], cursor: null });
});

it("separates callers on HTTP and applies live rules and action removal to old versions", async () => {
  const alice = await member("alice"), bob = await member("bob");
  const { slug, versionId } = await alice.ok("publish", { html: "<p>Log</p>", visibility: "team", official: true, capabilities });
  const url = origin + "/api/v1/artifacts/" + slug + "/actions";
  const request = (body?: unknown, headers = bob.headers) => app.request(url + (body ? "/run" : "") + "?version_id=" + versionId, {
    method: body ? "POST" : "GET", headers: { ...headers, "Idempotency-Key": "workout-1" }, body: JSON.stringify(body),
  });
  await alice.ok("action_run", { slug, ...log });
  expect(await (await request()).json()).toMatchObject({ actions });
  expect(await (await request({ name: "getProgress" })).json()).toMatchObject({ documents: [] });
  const body = { name: log.name, input: { ...input, minutes: 30 } };
  expect((await request({ ...body, path: "another/record" })).status).toBe(400);
  expect((await request({ ...body, viewerId: alice.userId })).status).toBe(400);
  expect((await request(body, { ...bob.headers, origin: "https://elsewhere.test" })).status).toBe(403);
  expect((await request(body)).status).toBe(200);
  expect((await request(body)).status).toBe(200);
  expect(await alice.ok("action_run", { slug, name: "getProgress" })).toMatchObject({ documents: [{ data: input }] });
  const update = (db: object, expected_version: string) => alice.ok("update", { slug, html: "new", capabilities: { db }, expected_version });
  const second = await update({ actions, rules: [{ path: "data", write: "owner", read: "owner" }] }, versionId);
  expect((await request(body)).status).toBe(403);
  expect(await (await request({ name: "getProgress" })).json()).toMatchObject({ documents: [] });
  await update({}, second.versionId);
  expect(await (await request()).json()).toMatchObject({ actions: {} });
  expect((await request(body)).status).toBe(404);
});

it("lets read-only MCP clients run reads but rejects creates with and without a key", async () => {
  const { headers, ok } = await member();
  const { slug } = await ok("publish", { html: "<p>Log</p>", capabilities });
  await ok("action_run", { slug, ...log });
  const { token } = await (await issue(new Request(tokenUrl, {
    method: "POST", headers, body: JSON.stringify({ name: "Reader", access: "read" }),
  }))).json();
  const reader = await open(token);
  expect(await reader.ok("actions_list", { slug })).toMatchObject({ actions });
  expect(await reader.ok("action_run", { slug, name: "getProgress" })).toMatchObject({ documents: [{ data: input }] });
  expect(await reader.refused("action_run", { slug, name: log.name, input })).toMatchObject({ code: "invalid_argument" });
  const result = await post({ ...bearer(token), ...streamHeaders }, rpc("action_run", { slug, ...log }));
  expect(result.status).toBe(403);
});

it("reads a CLI workout in the activity starter and recovers the receipt over MCP", async () => {
  const owner = await member("owner"), { token, ok, headers, userId, refused } = await member("runner");
  const { slug } = await owner.ok("publish", { html: activity.files["index.html"], capabilities: activity.capabilities, visibility: "private" });
  const access = origin + "/api/v1/artifacts/" + slug + "/app-access";
  const invite = await app.request(access, { method: "POST", headers: owner.headers, body: JSON.stringify({ email: "runner@example.test" }) });
  expect(invite.status).toBe(201);
  const { token: invitation, id: inviteId } = await invite.json();
  expect(await refused("actions_list", { slug })).toMatchObject({ error: "site not found" });
  const join = await app.request(origin + "/api/v1/shares/" + invitation + "/join", {
    method: "POST", headers, body: JSON.stringify({ accountId: userId }),
  });
  expect(join.status).toBe(200);
  vi.stubEnv("RESLOPE_CONFIG_DIR", directory);
  vi.stubEnv("RESLOPE_TOKEN", token);
  vi.stubEnv("RESLOPE_TENANT", "");
  vi.stubEnv("RESLOPE_SHARE_TOKEN", "");
  const workout = { id: "run-42", sport: "Run", day: "2026-12-28", minutes: 23 };
  const out: string[] = [], err: string[] = [];
  const code = await run(["--base", origin, "--json", "actions", "run", slug, "logWorkout", "--operation-key", "run-42", "--input", "-"], {
    out: line => out.push(line), err: line => err.push(line), stdin: async () => JSON.stringify(workout),
  }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: async (input, init) => app.request(new Request(input, init)) }));
  expect(code, err.join("\n")).toBe(0);
  const receipt = JSON.parse(out.join("\n"));
  expect(receipt.writes[0].path).toMatch(/^data\/users\/u_[\w-]+\/private\/activities\/run-42$/);
  const retry = { slug, name: "logWorkout", input: workout, operation_key: "run-42" };
  expect(await ok("action_run", retry)).toMatchObject(receipt);
  expect(await ok("action_run", { slug, name: "getProgress" })).toMatchObject({ documents: [{ data: workout }] });
  expect(await ok("data_read", { slug, action: "describe" })).toMatchObject({ generation: 1, collections: [{ count: 1 }] });
  expect(await owner.ok("action_run", { slug, name: "getProgress" })).toMatchObject({ documents: [] });
  expect((await app.request(access, { method: "DELETE", headers: owner.headers, body: JSON.stringify({ inviteId }) })).ok).toBe(true);
  expect(await refused("action_run", retry)).toMatchObject({ error: "site not found" });
});
