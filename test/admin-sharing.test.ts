import { beforeEach, expect, it, vi } from "vitest";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { rbacQuery } from "@/lib/db";
import { administering } from "@/lib/administered-site";
import { getSiteBySlug } from "@/lib/db-sites";
import { managementRole } from "@/lib/rbac-access";
import { resolveSession } from "@/lib/session";
import { bearer, home, member, separateAccounts } from "./fixtures/agent-account";
import { administers, brief, library, made, send, serverAdmins, token, type Headers } from "./fixtures/scoped-tokens";

/** Runs once, right after the next entry in the server's log, or fails instead of it. */
const log = vi.hoisted(() => ({ fails: false, then: undefined as (() => Promise<unknown>) | undefined }));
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
    if (log.fails) throw new Error("The log is full");
    await real.insertAdminLog(entry);
    const run = log.then;
    log.then = undefined;
    await run?.();
  }) as typeof real.insertAdminLog };
});
separateAccounts();
beforeEach(() => { log.fails = false; log.then = hook.writing = undefined; });

const why = managementReasonHeaders("Ada left the company");

/** Ada administers the server, and Ben owns a private artifact and a second one. Eve belongs to the workspace. */
async function start() {
  const [ada, ben, eve] = [await member(), await member(), await member()], mine = await library(ben.headers), other = await library(ben.headers);
  serverAdmins(ada);
  const { id, headers } = await token(ada, "artifacts"), sent: Headers = { ...headers, ...why }, address = `/api/v1/admin/artifacts/${mine.slug}`;
  const siteId = String((await rbacQuery("SELECT id FROM sites WHERE slug=$1", [mine.slug]))[0].id);
  const entries = () => rbacQuery("SELECT actor_user_id, token_id, action, reason FROM admin_log WHERE target_id=$1 ORDER BY created_at", [siteId]);
  return { ada, ben, eve, mine, other, id, headers, sent, address, siteId, entries };
}
const audience = async (slug: string) => (await rbacQuery("SELECT visibility FROM sites WHERE slug=$1", [slug]))[0].visibility;
/** Whatever these addresses could have changed. */
const state = () => Promise.all(["SELECT id, visibility, taken_down_at FROM sites ORDER BY id", "SELECT id, role_id, revision FROM role_bindings ORDER BY id",
  "SELECT id, policy, mode, revoked_at FROM site_shares ORDER BY id"].map(sql => rbacQuery(sql)));

it("shows and changes the main link, separate links and roles, as the browser can", async () => {
  const { ada, eve, mine, id, sent, address, siteId, entries } = await start();
  expect(await made("GET", address + "/sharing", sent)).toMatchObject({ visibility: "private" });
  expect(await made("GET", address + "/sharing?panel=1", sent)).toMatchObject({ siteId, canManageSharing: true, canManageMembers: true, canManageAdmins: true, requiresManagementReason: false });
  const main = await made("GET", address + "/main-sharing", sent);
  expect(main).toMatchObject({ policy: { audience: "private" }, canStop: true });
  await made("PUT", address + "/main-sharing", sent, { action: "custom", policy: { audience: "anyone", comments: false }, expectedRevision: main.revision });
  expect(await audience(mine.slug)).toBe("unlisted");
  await made("PUT", address + "/sharing", sent, { visibility: "private" });
  expect(await audience(mine.slug)).toBe("private");

  const { share } = await made("POST", address + "/shares", sent, { policy: "login" });
  await made("PATCH", `${address}/shares/${share.id}`, sent, { label: "Audit" });
  await made("POST", `${address}/shares/${share.id}/grants`, sent, { userId: eve.id });
  await made("DELETE", `${address}/shares/${share.id}/grants?userId=${eve.id}`, sent);
  await made("DELETE", `${address}/shares/${share.id}`, sent);
  expect((await made("GET", address + "/shares", sent)).shares).toContainEqual(expect.objectContaining({ id: share.id, label: "Audit", status: "revoked" }));

  const role = await made("POST", address + "/bindings", sent, { subject: { type: "user", id: eve.id }, roleId: "viewer" });
  expect((await send("GET", "/api/v1/artifacts/" + mine.slug, eve.headers)).status).toBe(200);
  const raised = await made("PATCH", `${address}/bindings/${role.id}`, sent, { roleId: "editor", expectedRevision: role.revision });
  expect((await made("GET", address + "/bindings", sent)).bindings).toMatchObject([{ id: role.id, roleId: "editor" }]);
  await made("DELETE", `${address}/bindings/${role.id}`, sent, { expectedRevision: raised.revision });
  expect((await send("GET", "/api/v1/artifacts/" + mine.slug, eve.headers)).status).toBe(404);

  const saved = await entries(), named = { actor_user_id: ada.id, token_id: id, reason: "Ada left the company" };
  expect(saved.length).toBe(15);
  for (const entry of saved) expect(entry).toMatchObject(named);
  expect(saved.filter(entry => entry.action === "site.access_change")).toHaveLength(10);
  expect(saved.filter(entry => entry.action === "site.access_view")).toHaveLength(5);
  // The workspace's own record names the token too.
  const record = await rbacQuery("SELECT DISTINCT action, actor_id, token_id FROM rbac_audit WHERE target_id=$1 AND action IN ('site.management','site.read')", [siteId]);
  expect(new Set(record.map(row => row.action))).toEqual(new Set(["site.management", "site.read"]));
  for (const row of record) expect(row).toMatchObject({ actor_id: ada.id, token_id: id });
});

it("reaches only the artifact in the address", async () => {
  const { ben, eve, mine, other, sent, address } = await start();
  const { share } = await made("POST", `/api/v1/artifacts/${other.slug}/shares`, ben.headers, { policy: "login" });
  const [{ id: otherId }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [other.slug]);
  const role = await made("POST", "/api/v1/authorization/bindings", ben.headers, { resource: { type: "site", id: otherId }, subject: { type: "user", id: eve.id }, roleId: "viewer" });
  const before = await state();
  for (const [method, path, data] of [
    ["PATCH", "/shares/" + share.id, { label: "Taken" }], ["DELETE", "/shares/" + share.id], ["POST", `/shares/${share.id}/grants`, { userId: eve.id }],
    ["PATCH", "/bindings/" + role.id, { roleId: "editor", expectedRevision: role.revision }], ["DELETE", "/bindings/" + role.id, { expectedRevision: role.revision }],
  ] as const) expect((await send(method, address + path, sent, data)).status, method + path).toBe(404);
  expect(await state()).toEqual(before);
  // A resource in the body does not count: the role is given on the artifact in the address.
  const given = await made("POST", address + "/bindings", sent, { resource: { type: "site", id: otherId }, subject: { type: "user", id: eve.id }, roleId: "viewer" });
  expect((await rbacQuery("SELECT s.slug FROM role_bindings b JOIN sites s ON s.id=b.resource_site_id WHERE b.id=$1", [given.id]))).toEqual([{ slug: mine.slug }]);
});

const calls = [["GET", "/sharing"], ["PUT", "/sharing", { visibility: "public" }], ["GET", "/main-sharing"], ["PUT", "/main-sharing", { action: "stop" }], ["GET", "/shares"],
  ["POST", "/shares", { policy: "login" }], ["GET", "/bindings"], ["POST", "/bindings", { subject: { type: "everyone" }, roleId: "viewer" }]] as const;

it("changes and shows nothing without a reason, the power, the role or a record", async () => {
  const { ada, ben, headers, sent, address, entries } = await start();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await administers(ben);
  const before = await state();
  const [older, person] = [(await token(ada, "sign-ins workspaces admin")).headers, (await token(ben, "sign-ins workspaces artifacts")).headers];
  for (const [method, path, data] of calls) {
    const ask = async (who: Headers) => brief(await send(method, address + path, who, data));
    expect(await ask(headers), method + path).toEqual([400, "reason_required"]);
    expect(await ask({ ...older, ...why }), method + path).toEqual([403, "insufficient_scope"]);
    expect(await ask({ ...person, ...why }), method + path).toEqual([403, "role_required"]);
    expect((await send(method, address + path, why, data)).status, method + path).toBe(401);
    log.fails = true;
    expect((await send(method, address + path, sent, data)).status, method + path).toBe(500);
    log.fails = false;
  }
  expect(await state()).toEqual(before);
  expect(await entries()).toEqual([]);
});

it.each(["role", "power", "token", "account"].flatMap(lost => [[lost, "before the checks"], [lost, "inside the transaction"]]))("stops a change that already runs when it loses the %s %s", async (lost, moment) => {
  for (const [method, path, data] of calls.filter(([method]) => method !== "GET")) {
    const { ada, id, sent, address } = await start(), before = await state();
    let happened = false;
    const lose = async () => {
      happened = true;
      if (lost === "role") serverAdmins();
      else if (lost === "power") await rbacQuery("UPDATE publish_tokens SET scopes='admin' WHERE id=$1", [id]);
      else if (lost === "token") await rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]);
      else await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [ada.id]);
    };
    if (moment === "inside the transaction") hook.writing = lose;
    else log.then = lose;
    expect([401, 403, 404], method + path).toContain((await send(method, address + path, sent, data)).status);
    expect(happened).toBe(true);
    expect(await state()).toEqual(before);
  }
});

it("gives the right to one request, for one artifact, until it is answered", async () => {
  const { ada, mine, other, headers, sent } = await start();
  const [site, second] = await Promise.all([mine, other].map(async ({ slug }) => (await getSiteBySlug(slug))!));
  const ask = () => new Request(home, { headers: sent }), request = ask(), session = await resolveSession(request);
  expect(session?.userId).toBe(ada.id);
  const role = (asked: Request, of = site) => managementRole(asked, of, session);
  let later: Promise<unknown> | undefined;
  let answer = () => {};
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await administering(request, site.id, async () => {
    expect([await role(request), await role(request, second), await role(ask())]).toEqual(["platform-admin", null, null]);
    expect(await role(new Request(home, { headers }))).toBeNull();
    later = answered.then(() => role(request));
  });
  answer();
  expect(await later).toBeNull();
  await expect(administering(request, site.id, async () => { throw new Error("Stopped"); })).rejects.toThrow("Stopped");
  expect(await role(request)).toBeNull();
});

it("gives nothing at the everyday addresses, also right after a use here", async () => {
  const { mine, siteId, sent, address } = await start(), before = await state(), item = "/api/v1/artifacts/" + mine.slug;
  await made("GET", address + "/sharing", sent);
  for (const [method, path, data] of calls.filter(([, path]) => path !== "/bindings")) {
    expect([403, 404], method + path).toContain((await send(method, item + path, sent, data)).status);
  }
  for (const [method, path, data] of [["GET", `/bindings?resourceType=site&resourceId=${siteId}`], ["POST", "/bindings", { resource: { type: "site", id: siteId }, subject: { type: "everyone" }, roleId: "viewer" }]] as const) {
    expect([403, 404], method + path).toContain((await send(method, "/api/v1/authorization" + path, sent, data)).status);
  }
  expect(await state()).toEqual(before);
});

it("leaves the access of an artifact alone while it is taken down", async () => {
  const { ada, mine, sent, address } = await start();
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [mine.slug]);
  const before = await state(), change = [{ visibility: "public" }] as const;
  const [token, browser] = [await send("PUT", address + "/sharing", sent, ...change), await send("PUT", `/api/v1/artifacts/${mine.slug}/sharing`, { ...ada.headers, ...why }, ...change)];
  expect([token.status, token.text]).toEqual([browser.status, browser.text]);
  expect(token.status).toBe(403);
  expect(await state()).toEqual(before);
});

it("needs the server's own page for a change from a browser", async () => {
  const { ada, mine, address } = await start(), { cookie } = ada.headers;
  const change = (headers: Headers) => send("PUT", address + "/sharing", { ...headers, ...why }, { visibility: "team" });
  for (const headers of [{ cookie }, { cookie, origin: "https://other.example" }] as Headers[]) expect((await change(headers)).status).toBe(401);
  expect(await audience(mine.slug)).toBe("private");
  expect((await change({ cookie, origin: home })).status).toBe(200);
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
  expect((await change(bearer("operator"))).status).toBe(200);
});
