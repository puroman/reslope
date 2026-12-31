import { beforeEach, expect, it, vi } from "vitest";
import { previewSecret } from "@/lib/preview-secret";
import { getCleanup } from "@/lib/storage";
import { routes } from "../apps/api/src/http/listener";
import { configureLogin, operator, personalToken, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { expectFields } from "./fixtures/api-contract";

workspace("console");
beforeEach(() => {
  configureLogin();
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "desk@example.org");
});

const app = routes("", new AbortController().signal);
async function call(who: Credentials, method: string, path: string, data?: unknown, status = 200) {
  const response = await app.request(request("/api/v1/" + path, who, method, data));
  expect(response.status, method + " " + path).toBe(status);
  const answer = await response.json();
  if (status >= 400) expect(answer.error).toBeTypeOf("string");
  return answer;
}

const key = "admin/preview-key", settings = "admin/settings", tags = "admin/tag-groups";
const maintenance = "admin/maintenance", availability = "admin/tenants/availability?slug=Maps";
const defaults = "tenants/init/sharing-defaults", policy = { audience: "tenant", comments: false };

it("requires the server role and admin scope for every server operation", async () => {
  const desk = await signIn("desk"), other = await signIn();
  const limited = await personalToken(desk.id, "workspaces"), member = await personalToken(other.id, "admin");
  for (const [method, path, data] of [
    ["GET", key], ["POST", key, { revision: "old" }], ["GET", settings], ["PUT", settings, { values: {} }],
    ["GET", tags], ["POST", tags, { name: "maps" }], ["DELETE", tags + "?name=maps"],
    ["GET", availability], ["POST", maintenance, { task: "backfill-text" }],
  ] as const) {
    await call({}, method, path, data, 401);
    expect(await call(limited, method, path, data, 403)).toMatchObject({ code: "insufficient_scope", scope: "admin" });
    expect(await call(member, method, path, data, 403)).toMatchObject({ code: "role_required", scope: "admin" });
    if (method !== "GET") await call({ cookie: desk.headers.cookie }, method, path, data, 401);
  }
});

it("rotates once per revision without returning either signing secret", async () => {
  const admin = await personalToken((await signIn("desk")).id, "admin");
  const before = await call(operator, "GET", key), old = await previewSecret();
  const change = { revision: before.revision };
  const after = await call(admin, "POST", key, change), current = await previewSecret();
  const conflict = await call(admin, "POST", key, change, 409);
  const read = await call(admin, "GET", key);
  const answers = [before, after, read];
  const encoded = JSON.stringify([...answers, conflict]);
  expect(encoded.includes(old.secret) || encoded.includes(current.secret)).toBe(false);
  expect(old.secret === current.secret).toBe(false);
  expectFields("Rotate the preview key", answers);
  expect(before.revision !== after.revision && read.revision === after.revision).toBe(true);
  await call(operator, "POST", key, {}, 400);
});

it("lets an installation admin hide and restore built-in templates for members", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
  const { headers } = await signIn("desk"), member = (await signIn()).headers;
  const set = (builtinTemplates: string) => call(headers, "PUT", settings, { values: { builtinTemplates } });
  const list = () => call(member, "GET", "templates?scope=builtin");
  const before = await list();
  expect(before.total).toBeGreaterThan(0);
  const path = "templates/" + before.templates[0].id;
  await set("off");
  expect(await list()).toMatchObject({ builtinTemplates: false, total: 0, templates: [] });
  await call(member, "GET", path, undefined, 404);
  await call(member, "POST", path + "/use", { requestId: "hidden-example" }, 404);
  await set("on");
  expect((await list()).total).toBe(before.total);
  await call(member, "GET", path);
});

it("saves settings together, reports changes once and restores the environment", async () => {
  const { headers } = await signIn("desk");
  const write = (values: object, status = 200) => call(headers, "PUT", settings, { values }, status);
  const before = await call(headers, "GET", settings);
  const values = { defaultComments: "off", quotaSitesPerUser: 52 };
  const saved = await write(values), repeated = await write(values);
  await write({ quotaSitesPerUser: 20, unknown: "on" }, 400);
  const read = await call(operator, "GET", settings);
  expect(read.settings).toContainEqual(expect.objectContaining({ key: "quotaSitesPerUser", value: 52, source: "console" }));
  const reset = await write({ quotaSitesPerUser: null });
  expect(reset.settings).toContainEqual(expect.objectContaining({ key: "quotaSitesPerUser", source: "environment" }));
  expect(saved.changed.sort()).toEqual(Object.keys(values).sort());
  expect(repeated.changed).toEqual([]);
  const all = [before, saved, repeated, read, reset];
  expectFields("Read live settings", all);
  expectFields("Change live settings", [saved, repeated, reset]);
});

it("replaces a group label and removes the group only once", async () => {
  const add = (label: string) => call(operator, "POST", tags, { name: "Field Maps", label });
  const first = await add("Maps"), again = await add("Charts");
  expectFields("Save a tag group", [first, again]);
  const read = await call(operator, "GET", tags);
  const group = { name: "field-maps", label: "Charts" };
  expect(read.groups.filter(({ name }: { name: string }) => name === group.name)).toMatchObject([group]);
  const path = tags + "?name=" + group.name;
  const removed = await call(operator, "DELETE", path);
  expectFields("List or remove tag groups", [read, removed]);
  expect(removed.groups).not.toContainEqual(expect.objectContaining(group));
  await call(operator, "DELETE", path, undefined, 404);
  await call(operator, "POST", tags, { name: "!" }, 400);
});

it("checks a workspace slug without reserving it", async () => {
  const { id } = await signIn("desk"), admin = await personalToken(id, "admin");
  const check = () => call(admin, "GET", availability);
  const first = await check(), again = await check();
  await call(admin, "POST", "tenants", { slug: "maps", name: "Maps", adminUserId: id }, 201);
  const taken = await check();
  expectFields("Check a workspace slug", [first, again, taken]);
  expect([first.available, again.available, taken.available]).toEqual([true, true, false]);
  expect(first.slug).toBe("maps");
  const checkFields = (answer: object) => expectFields("Check a workspace slug", [answer]);
  checkFields({ ...first, extra: 1 });
  for (const broken of [{ slug: first.slug }, { slug: first.slug, free: true }, { ...first, available: 1 }]) {
    expect(() => checkFields(broken)).toThrow("available");
  }
  await call(admin, "GET", "admin/tenants/availability?slug=init", undefined, 400);
});

it("lets workspace and server administrators set the default for new artifacts", async () => {
  const member = await signIn(), manager = await signIn(), desk = await signIn("desk");
  await call(operator, "PUT", "tenants/init/members", { userId: manager.id, role: "admin" });
  const token = await personalToken(manager.id, "workspaces"), admin = await personalToken(desk.id, "admin");
  const before = await call(token, "GET", defaults);
  const saved = await call(token, "PUT", defaults, policy), again = await call(admin, "PUT", defaults, policy);
  const read = await call(manager.headers, "GET", defaults);
  const answers = [before, saved, again, read];
  expectFields("Set workspace sharing defaults", answers);
  expectFields("Sharing policy", answers.map(answer => answer.policy));
  expect(before.inherited).toBe(true);
  for (const answer of [saved, again, read]) expect(answer).toMatchObject({ policy, inherited: false });
  await call(token, "PUT", defaults, { ...policy, audience: "passcode" }, 400);
  await call(token, "PUT", defaults, null, 400);
  await call({ cookie: manager.headers.cookie }, "PUT", defaults, policy, 403);
  await call(admin, "GET", "tenants/missing/sharing-defaults", undefined, 404);
  for (const method of ["GET", "PUT"]) {
    const data = method === "PUT" ? policy : undefined;
    await call({}, method, defaults, data, 401);
    expect(await call(await personalToken(manager.id), method, defaults, data, 403)).toMatchObject({ code: "insufficient_scope", scope: "workspaces" });
    expect(await call(await personalToken(member.id, "workspaces"), method, defaults, data, 403)).toMatchObject({ code: "role_required" });
  }
});

it("returns the counts for each maintenance task and previews only reconciliation", async () => {
  const run = (task: string, dryRun?: boolean, status = 200) => call(operator, "POST", maintenance, { task, dryRun }, status);
  for (const task of ["purge-deleted", "expire-anonymous", "sweep-uploads", "prune-audit", "backfill-text"]) {
    const answer = await run(task);
    expectFields("Run maintenance", [answer]);
    expectFields(task, [answer.result]);
    await run(task, true, 400);
  }
  await run("unknown", false, 400);
  const preview = await run("reconcile", true);
  // Only stores with shared content report this count.
  getCleanup().reconcileContent = async () => 0;
  const done = await run("reconcile", false);
  const direct = await call(operator, "POST", "admin/reconcile?dryRun=1");
  expectFields("Run maintenance", [preview, done]);
  expectFields("reconcile", [preview.result, done.result, direct]);
  expect([preview.result.dryRun, done.result.dryRun]).toEqual([true, false]);
});
