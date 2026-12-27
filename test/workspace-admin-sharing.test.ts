import { beforeEach, expect, it, vi } from "vitest";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { rbacQuery } from "@/lib/db";
import { INIT_TENANT } from "@/lib/rbac";
import { putTenantAdmin } from "@/lib/role-bindings";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { administers, brief, library, made, send, token, type Headers } from "./fixtures/scoped-tokens";

/** Runs once, right after the next entry in the server's log. */
const log = vi.hoisted(() => ({ then: undefined as (() => Promise<unknown>) | undefined }));
/** Runs once, after every check before the transaction and before the first one inside. */
const hook = vi.hoisted(() => ({ writing: undefined as (() => Promise<unknown>) | undefined }));
vi.mock("@/lib/db", async load => {
  const real = await load<typeof import("@/lib/db")>();
  return { ...real, rbacTransaction: (async work => {
    const run = hook.writing;
    hook.writing = undefined;
    await run?.();
    return real.rbacTransaction(work);
  }) as typeof real.rbacTransaction };
});
vi.mock("@/lib/db-admin", async load => {
  const real = await load<typeof import("@/lib/db-admin")>();
  return { ...real, insertAdminLog: (async entry => {
    await real.insertAdminLog(entry);
    const run = log.then;
    log.then = undefined;
    await run?.();
  }) as typeof real.insertAdminLog };
});
separateAccounts();
beforeEach(() => { log.then = hook.writing = undefined; });

const why = managementReasonHeaders("Ada left the company"), admin = (slug: string) => "/api/v1/admin/artifacts/" + slug;

/** Ada administers the workspace, not the server. Ben owns a private artifact in it, and one that is moved to another workspace. */
async function start() {
  const [ada, ben, eve] = [await member(), await member(), await member()], mine = await library(ben.headers), away = await library(ben.headers);
  await administers(ada);
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ('studio', 'Studio') ON CONFLICT DO NOTHING");
  await rbacQuery("UPDATE sites SET tenant_id='studio' WHERE slug=$1", [away.slug]);
  const { id, headers } = await token(ada, "artifacts"), sent: Headers = { ...headers, ...why };
  const entries = (slug: string) => rbacQuery("SELECT l.actor_user_id, l.token_id, l.action, l.reason FROM admin_log l JOIN sites s ON s.id=l.target_id WHERE s.slug=$1", [slug]);
  return { ada, ben, eve, mine, away, id, sent, entries, browser: { ...ada.headers, origin: home, ...why } as Headers };
}
const calls = [["GET", "/sharing"], ["GET", "/sharing?panel=1"], ["GET", "/main-sharing"], ["GET", "/shares"], ["GET", "/bindings"],
  ["PUT", "/sharing", { visibility: "team" }], ["POST", "/shares", { policy: "login" }], ["POST", "/bindings", { subject: { type: "everyone" }, roleId: "viewer" }]] as const;
/** Whatever these addresses could have changed. */
const state = () => Promise.all(["SELECT id, visibility FROM sites ORDER BY id", "SELECT id, role_id, revision FROM role_bindings WHERE resource_site_id IS NOT NULL ORDER BY id",
  "SELECT id, policy, mode, revoked_at FROM site_shares ORDER BY id"].map(sql => rbacQuery(sql)));

it("gives an administrator of the workspace what the browser gives them, with a record", async () => {
  const { ada, ben, mine, id, sent, entries, browser } = await start(), everyday = "/api/v1/artifacts/" + mine.slug;
  for (const path of ["/sharing", "/sharing?panel=1", "/main-sharing", "/shares"]) {
    const [web, power] = [await send("GET", everyday + path, browser), await send("GET", admin(mine.slug) + path, sent)];
    expect([path, power.status]).toEqual([path, 200]);
    expect(web.status, path).toBe(200);
    // The panel tells a browser that it has to send a reason, and only this address names the artifact.
    const { artifact, ...answer } = power.json;
    expect({ ...answer, requiresManagementReason: 0 }, path).toEqual({ ...web.json, requiresManagementReason: 0 });
    expect(artifact, path).toEqual(path === "/main-sharing" ? { title: expect.any(String), tenantId: INIT_TENANT, workspaceId: INIT_TENANT, ownerId: ben.id, takenDownAt: null } : undefined);
  }
  for (const [method, path, ...data] of calls) expect((await send(method, admin(mine.slug) + path, sent, ...data)).status, method + path).toBeLessThan(300);
  const saved = await entries(mine.slug);
  expect(saved).toHaveLength(12);
  for (const entry of saved) expect(entry).toMatchObject({ actor_user_id: ada.id, token_id: id, reason: "Ada left the company" });
});

it("answers for an artifact of another workspace as for one that does not exist", async () => {
  const { ada, away, sent, entries } = await start(), before = await state(), item = "UPDATE sites SET taken_down_at=$1, deleted_at=$2 WHERE slug=$3";
  const same = async (moment: string) => {
    for (const [method, path, ...data] of [...calls, ["PUT", "/sharing", "not JSON"], ["PUT", "/main-sharing", {}], ["PATCH", "/shares/nothing", {}], ["DELETE", "/bindings/nothing", {}]] as const) {
      const [other, none] = [await send(method, admin(away.slug) + path, sent, ...data), await send(method, admin("nothing") + path, sent, ...data)];
      expect([moment, method + path, other.status, other.text]).toEqual([moment, method + path, 404, none.text]);
    }
  };
  await same("open");
  // Belonging to that workspace, or owning the artifact, is not enough either.
  await rbacQuery("INSERT INTO tenant_members (user_id, tenant_id) VALUES ($1, 'studio')", [ada.id]);
  await same("as a member");
  for (const [moment, down, deleted] of [["taken down", 1, null], ["deleted", null, 1]] as const) {
    await rbacQuery(item, [down, deleted, away.slug]);
    await same(moment);
  }
  await rbacQuery(item, [null, null, away.slug]);
  const [{ owner_id: owner }] = await rbacQuery("SELECT owner_id FROM sites WHERE slug=$1", [away.slug]);
  await rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug=$2", [ada.id, away.slug]);
  await same("as the owner");
  await rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug=$2", [String(owner), away.slug]);
  expect(await state()).toEqual(before);
  expect(await entries(away.slug)).toEqual([]);
});

it("keeps the download for administrators of the server", async () => {
  const { mine, away, sent, entries } = await start();
  for (const slug of [mine.slug, away.slug, "nothing"]) expect(brief(await send("GET", admin(slug) + "/download", sent))).toEqual([403, "role_required"]);
  expect(await entries(mine.slug)).toEqual([]);
});

it("needs the power and the role, also when the role ends during the request", async () => {
  const { ada, eve, mine, sent } = await start(), item = admin(mine.slug);
  expect(brief(await send("GET", item + "/sharing", { ...(await token(ada, "sign-ins workspaces")).headers, ...why }))).toEqual([403, "insufficient_scope"]);
  expect(brief(await send("GET", item + "/sharing", { ...(await token(eve, "artifacts")).headers, ...why }))).toEqual([403, "role_required"]);
  const lose = () => putTenantAdmin(rbacQuery, INIT_TENANT, ada.id, false, null);
  for (const moment of ["log", "transaction"]) for (const [method, path, ...data] of calls.filter(([method]) => method !== "GET")) {
    await administers(ada);
    const before = await state();
    let lost = false;
    const run = async () => { await lose(); lost = true; };
    if (moment === "log") log.then = run; else hook.writing = run;
    expect([403, 404], moment + path).toContain((await send(method, item + path, sent, ...data)).status);
    expect(lost).toBe(true);
    expect(await state()).toEqual(before);
  }
  expect(brief(await send("GET", item + "/sharing", sent))).toEqual([403, "role_required"]);
});

it("stops when the artifact moves to another workspace, or the token loses the power, during the request", async () => {
  for (const change of ["UPDATE sites SET tenant_id='studio' WHERE slug=$1 AND $2<>''", "UPDATE publish_tokens SET scopes='workspaces' WHERE $1<>'' AND id=$2"])
    for (const moment of ["log", "transaction"]) for (const [method, path, ...data] of calls.filter(([method]) => method !== "GET")) {
      const { mine, id, sent } = await start(), before = await state();
      const run = () => rbacQuery(change, [mine.slug, id]);
      if (moment === "log") log.then = run; else hook.writing = run;
      expect([403, 404, 409], [change, moment, path].join()).toContain((await send(method, admin(mine.slug) + path, sent, ...data)).status);
      expect(await state(), [change, moment, path].join()).toEqual(before);
    }
});

it("gives an ordinary token and a browser nothing here, and a guest no more than the browser does", async () => {
  const { ada, mine, sent } = await start(), item = admin(mine.slug) + "/sharing";
  expect(brief(await send("GET", item, { ...(await token(ada)).headers, ...why }))).toEqual([403, "insufficient_scope"]);
  // A browser uses the everyday addresses.
  expect((await send("GET", item, { ...ada.headers, origin: home, ...why })).status).toBe(401);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "studio.example.net");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const [everyday, power] = [await send("GET", `/api/v1/artifacts/${mine.slug}/sharing`, { ...ada.headers, origin: home, ...why }), await send("GET", item, sent)];
  expect(power.status < 300, `${everyday.status} ${power.status}`).toBe(everyday.status < 300);
});

it("leaves the access alone while the artifact is taken down, as in the browser", async () => {
  const { mine, sent, browser } = await start(), change = [{ visibility: "team" }] as const;
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [mine.slug]);
  const [power, web] = [await send("PUT", admin(mine.slug) + "/sharing", sent, ...change), await send("PUT", `/api/v1/artifacts/${mine.slug}/sharing`, browser, ...change)];
  expect([power.status, power.text]).toEqual([403, web.text]);
  expect((await made("GET", admin(mine.slug) + "/main-sharing", sent)).artifact.takenDownAt).toBe(1);
});
