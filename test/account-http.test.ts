import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { accountRoutes } from "../apps/api/src/http/account-routes";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { listAdminLog } from "@/lib/db-admin";
import { mintSession } from "@/lib/session";

const accounts = accountRoutes();
const origin = "https://accounts.example.org";
const operator = { authorization: "Bearer fixture" };
beforeAll(() => { vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture"); });
afterAll(async () => { vi.unstubAllEnvs(); await closeDbForTests(); });

async function call(method: string, path: string, headers: Record<string, string> = {}, body?: object | null) {
  const response = await accounts.request(origin + "/api/v1" + path, { method, headers, body: JSON.stringify(body) });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return [response.status, await response.json()];
}

it("checks access before parsing inputs", async () => {
  for (const [method, route] of [
    ["GET", "/admin/users?limit=0"], ["PATCH", "/admin/users/unknown"], ["POST", "/admin/maintenance"],
    ["GET", "/admin/preview-key"], ["POST", "/admin/preview-key"],
  ]) expect(await call(method, route)).toEqual([401, { error: "Administrator access required" }]);
  for (const route of ["/me/folders/missing", "/authorization/bindings/missing"]) {
    for (const method of ["PATCH", "DELETE"]) {
      expect(await call(method, route, { origin: "https://other.example.org" }, {})).toEqual([401, { error: "Cross-site request rejected" }]);
    }
  }
  for (const revision of ["", 1, "x".repeat(101)]) {
    expect(await call("POST", "/admin/preview-key", operator, { revision })).toEqual([400, { error: "Current key revision is required" }]);
  }
});

it("records an omitted reconcile flag but skips the audit for an explicit dry run", async () => {
  const logs = () => listAdminLog({ targetId: "reconcile" });
  const before = (await logs()).length;
  for (const [dryRun, added] of [[true, 0], [undefined, 1], [false, 2]] as const) {
    const reply = await call("POST", "/admin/maintenance", operator, { task: "reconcile", dryRun });
    expect(reply).toMatchObject([200, { task: "reconcile", result: { dryRun: dryRun ?? true } }]);
    expect(await logs()).toHaveLength(before + added);
  }
  expect((await logs())[0]).toMatchObject({ actorKind: "token", action: "maintenance.reconcile", targetKind: "system" });
});

it("refuses an unclear dry run and records only a real cleanup", async () => {
  const logs = () => listAdminLog({ targetId: "reconcile" });
  const before = (await logs()).length;
  for (const query of ["?dryRun=true", "?dryRun=0", "?dryRun=", "?dryRun=1%20"]) {
    expect(await call("POST", "/admin/reconcile" + query, operator)).toMatchObject([400, {
      issues: [{ message: "Use dryRun=1, or leave it out to delete" }],
    }]);
  }
  for (const query of ["?dryrun=1", "?dry_run=1", "?dryRun=1&dryRun=0"]) {
    expect(await call("POST", "/admin/reconcile" + query, operator)).toMatchObject([400, { error: "invalid request body" }]);
  }
  expect(await call("POST", "/admin/reconcile")).toEqual([401, { error: "Administrator access required" }]);
  expect(await call("POST", "/admin/reconcile?dryRun=1", operator)).toMatchObject([200, { dryRun: true }]);
  expect(await logs()).toHaveLength(before);
  expect(await call("POST", "/admin/reconcile", operator)).toMatchObject([200, { dryRun: false }]);
  expect(await logs()).toHaveLength(before + 1);
  expect((await logs())[0]).toMatchObject({ actorKind: "token", action: "maintenance.reconcile", targetKind: "system" });
});

it("treats a JSON null like an empty body", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: crypto.randomUUID() });
  const signIn = new Request(origin, { headers: { "x-forwarded-proto": "https" } });
  const { cookie } = await mintSession(signIn, user.id);
  const reader = { origin, cookie: cookie.split(";")[0] };
  for (const [method, route, headers] of [
    ["POST", "/me/folders", reader], ["PATCH", "/me/folders/missing", reader], ["PUT", "/me/folders/assignments", reader],
    ["POST", "/me/pins", reader], ["PUT", "/workspaces/init/members", { ...operator, origin }],
  ] as const) {
    const empty = await call(method, route, headers, {});
    expect(empty[0]).toBe(route === "/me/pins" ? 200 : 400);
    expect(await call(method, route, headers, null)).toEqual(empty);
  }
});
