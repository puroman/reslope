import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountRoutes } from "../apps/api/src/http/account-routes";
import * as db from "@/lib/db";
import { insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { sha256hex } from "@/lib/crypto";
import { mintSession } from "@/lib/session";
import { putTenantAdmin } from "@/lib/role-bindings";

const app = accountRoutes();
const base = "https://account.example.test";
const operator = { authorization: "Bearer fixture" };
const path = "/api/v1/workspaces";
const slug = () => "team-" + randomUUID();
function call(route: string, headers: Record<string, string>, method = "GET", body?: object) {
  return app.request(base + route, { method, headers: { origin: base, ...headers }, body: JSON.stringify(body) });
}

async function account(verified = true) {
  const email = randomUUID() + "@example.test";
  const { id } = await upsertUser({ authProvider: "test", providerSubject: randomUUID(), email, emailVerified: verified });
  const { session, cookie } = await mintSession(new Request(base), id);
  return { id, email, session, headers: { cookie: cookie.split(";")[0] } };
}

async function create(adminUserId: string) {
  const created = await call(path, operator, "POST", { slug: slug(), name: "Team", adminUserId });
  expect(created.status).toBe(201);
  return path + "/" + (await created.json()).id;
}

beforeEach(() => { vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture"); });
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await db.closeDbForTests();
});

it("keeps member lists and audit details behind manager access, including for token holders", async () => {
  const manager = await account(), user = await account();
  const team = await create(manager.id);
  const members = team + "/members";
  const secret = "ahp_" + randomUUID();
  await insertPublishToken({ id: sha256hex(secret), userId: manager.id, name: "fixture", createdAt: Date.now() });
  const member = { userId: user.id, role: "member" };
  expect((await call(members, manager.headers, "PUT", { email: user.email, role: "member" })).status).toBe(200);
  const credentials: Record<string, string>[] = [user.headers, { authorization: "Bearer " + secret }];
  for (const headers of credentials) {
    for (const route of [team, members]) expect((await call(route, headers)).status).toBe(403);
    expect((await call(team, headers, "PATCH", { name: "Other" })).status).toBe(403);
    expect((await call(members, headers, "PUT", { ...member, role: "admin" })).status).toBe(403);
  }
  const list = await (await call(path, user.headers)).json();
  const item = list.tenants.find((row: { id: string }) => path + "/" + row.id === team);
  expect(item.role).toBe("member");
  expect(item).not.toHaveProperty("siteCount");
  expect(item).not.toHaveProperty("defaultUserCount");
  expect((await call(path, {})).status).toBe(401);
  expect((await call(team, manager.headers, "PATCH", { disabled: false })).status).toBe(401);
  expect((await call(team, manager.headers, "PATCH", { name: "  New team  " })).status).toBe(200);
  const history = await (await call(team, manager.headers)).json();
  expect(history.audit).toContainEqual(expect.objectContaining({ actor_id: manager.id, action: "tenant.update" }));
  const cross = { ...manager.headers, origin: "null" };
  expect((await call(members, cross, "PUT", member)).status).toBe(401);
  expect((await call(team, cross, "PATCH", { name: "Other" })).status).toBe(401);
});

it("never substitutes a user id for an unverified address and rejects invalid roles", async () => {
  const manager = await account(), user = await account(false);
  const input = { slug: slug(), name: "Team", adminUserId: manager.id, adminEmail: user.email };
  expect((await call(path, operator, "POST", input)).status).toBe(400);
  const members = await create(manager.id) + "/members";
  const body = { email: user.email, userId: user.id, role: "admin" };
  const missing = await call(members, manager.headers, "PUT", body);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ code: "user_not_found" });
  for (const role of ["owner", 0, undefined]) {
    expect((await call(members, manager.headers, "PUT", { userId: user.id, role })).status).toBe(400);
  }
  expect((await (await call(members, manager.headers)).json()).members).toHaveLength(1);
});

it.each(["session", "role"])("checks the manager's %s again after waiting for the transaction", async lost => {
  const manager = await account(), team = await create(manager.id);
  const id = team.slice(path.length + 1);
  const transaction = db.rbacTransaction;
  const spy = vi.spyOn(db, "rbacTransaction").mockImplementationOnce(async work => {
    if (lost === "session") await db.rbacQuery("UPDATE sessions SET revoked_at=1 WHERE id=$1", [manager.session.id]);
    else await putTenantAdmin(db.rbacQuery, id, manager.id, false, null);
    return transaction(work);
  });
  const result = await call(team, manager.headers, "PATCH", { name: "Other" });
  expect(spy).toHaveBeenCalledOnce();
  expect(result.status).toBe(lost === "session" ? 401 : 403);
  expect(await db.rbacQuery("SELECT name FROM tenants WHERE id=$1", [id])).toEqual([{ name: "Team" }]);
});

it("protects slug checks and rejects reserved, malformed and overlong identifiers", async () => {
  const check = "/api/v1/admin/workspaces/availability?slug=";
  expect((await call(check + "valid", (await account()).headers)).status).toBe(401);
  for (const value of ["INIT", "anonymous", "a", "3a", "a_b", "a".repeat(64)]) {
    expect((await call(check + value, operator)).status).toBe(400);
  }
  const value = "a".repeat(63);
  expect(await (await call(check + value.toUpperCase(), operator)).json()).toEqual({ slug: value, available: true });
});

it("checks the proposed administrator after acquiring the write lock", async () => {
  const user = await account(), name = slug();
  const transaction = db.rbacTransaction;
  vi.spyOn(db, "rbacTransaction").mockImplementationOnce(async work => {
    await db.rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [user.id]);
    return transaction(work);
  });
  const result = await call(path, operator, "POST", { name, slug: name, adminUserId: user.id });
  expect(result.status).toBe(400);
  expect(await db.rbacQuery("SELECT id FROM tenants WHERE slug=$1", [name])).toEqual([]);
});

it("keeps guests in the shared workspace even when an operator selects them", async () => {
  const team = await create((await account()).id);
  const tenantId = team.slice(path.length + 1);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "team.example.test");
  const guest = await account();
  const target = "/api/v1/admin/users/" + guest.id + "/workspace";
  const body = { name: "Team", slug: slug(), adminEmail: guest.email };
  expect((await call(path, operator, "POST", body)).status).toBe(400);
  expect((await call(target, operator, "PATCH", { tenantId })).status).toBe(400);
  expect((await call(target, operator, "PATCH", { tenantId: "init" })).status).toBe(200);
  expect(await db.rbacQuery("SELECT tenant_id FROM tenant_members WHERE user_id=$1", [guest.id])).toEqual([{ tenant_id: "init" }]);
});

it("preserves membership and the audit trail across disabling and restoring a workspace", async () => {
  const manager = await account(), team = await create(manager.id);
  for (const disabled of [true, false]) {
    expect((await call(team, operator, "PATCH", { disabled })).status).toBe(200);
    expect((await call(team, manager.headers)).status).toBe(disabled ? 403 : 200);
    const list = await (await call(path, operator)).json();
    const row = list.tenants.find((item: { id: string }) => path + "/" + item.id === team);
    expect(row).toMatchObject({ role: "platform-admin", siteCount: 0, defaultUserCount: 0 });
    expect(row.disabledAt !== null).toBe(disabled);
  }
  const history = await (await call(team, operator)).json();
  const changes = history.audit.filter((row: { action: string }) => row.action === "tenant.update");
  expect(changes).toHaveLength(2);
  expect(changes.map((row: { reason: string }) => JSON.parse(row.reason).after.disabled)).toEqual(expect.arrayContaining([true, false]));
});

async function membership() {
  const manager = await account(), person = await account(), route = await create(manager.id) + "/members";
  const put = (body: object) => call(route, manager.headers, "PUT", body);
  return {
    person, put,
    add: (role = "member") => put({ email: person.email, role }),
    change: (role: string | null) => put({ userId: person.id, role }),
    async role(id = person.id) {
      const { members } = await (await call(route, manager.headers)).json();
      return members.find((row: { user_id: string }) => row.user_id === id)?.role ?? null;
    },
    async audited() {
      const rows = await db.rbacQuery("SELECT reason FROM rbac_audit WHERE action='tenant.member.change' AND target_id=$1", [person.id]);
      return rows.map(row => row.reason).sort();
    },
  };
}

it("refuses to change the role of someone who was removed, and does not add them back", async () => {
  const { person, add, change, role, audited } = await membership();
  expect((await add()).status).toBe(200);
  expect((await change(null)).status).toBe(200);
  for (const wanted of ["member", "admin"]) {
    const stale = await change(wanted);
    expect(stale.status).toBe(404);
    expect(await stale.json()).toMatchObject({ error: "This account is no longer a member. Add it again first" });
  }
  expect(await role()).toBeNull();
  expect(await db.rbacQuery("SELECT id FROM role_bindings WHERE subject_user_id=$1", [person.id])).toEqual([]);
  expect(await audited()).toEqual(["member", "removed"]);
});

it("refuses to add someone who is a member already, and leaves their role alone", async () => {
  const { add, change, role, audited } = await membership();
  expect((await add("admin")).status).toBe(200);
  for (const wanted of ["member", "admin"]) {
    const again = await add(wanted);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "This account is already a member. Change its role in the member list" });
  }
  expect(await role()).toBe("admin");
  expect((await change("member")).status).toBe(200);
  expect(await role()).toBe("member");
  expect(await audited()).toEqual(["admin", "member"]);
});

it.each(["the removal", "the role change"])("ends without the member when a removal and a role change meet and %s is sent first", async first => {
  const { add, change, role } = await membership();
  expect((await add()).status).toBe(200);
  const removal = () => change(null), promotion = () => change("admin");
  const sent = first === "the removal" ? [removal(), promotion()] : [promotion(), removal()];
  const answers = await Promise.all(sent);
  const [removed, changed] = first === "the removal" ? answers : answers.reverse();
  expect(removed.status).toBe(200);
  expect([200, 404]).toContain(changed.status);
  expect(await role()).toBeNull();
});

it("accepts one of two additions of the same person at the same moment, with the role it asked for", async () => {
  const { add, role, audited } = await membership();
  const answers = await Promise.all([add("admin"), add("member")]);
  expect(answers.map(answer => answer.status).sort()).toEqual([200, 409]);
  const accepted = answers[0].status === 200 ? "admin" : "member";
  expect(await role()).toBe(accepted);
  expect(await audited()).toEqual([accepted]);
});

it("requires the member ID for removal and refuses a second removal", async () => {
  const { person, put, add, change, role, audited } = await membership();
  expect((await add()).status).toBe(200);
  expect((await put({ email: person.email, role: null })).status).toBe(400);
  expect(await role()).toBe("member");
  const removals = await Promise.all([change(null), change(null)]);
  expect(removals.map(reply => reply.status).sort()).toEqual([200, 404]);
  expect(await role()).toBeNull();
  expect(await audited()).toEqual(["member", "removed"]);
});

it("adds exactly the named account when several have verified the address, or when it has moved", async () => {
  const { person, put, role } = await membership();
  const twin = await upsertUser({ authProvider: "test", providerSubject: randomUUID(), email: person.email.toUpperCase(), emailVerified: true });
  const outsider = await account(), unverified = await account(false);
  for (const body of [
    { email: person.email, userId: outsider.id }, { email: person.email, userId: "usr_unknown" }, { email: person.email, userId: "" },
    { email: unverified.email, userId: unverified.id },
  ]) {
    const refused = await put({ ...body, role: "admin" });
    expect(refused.status).toBe(404);
    expect(await refused.json()).toMatchObject({ code: "user_not_found" });
  }
  for (const userId of [7, null]) expect((await put({ email: person.email, userId, role: "member" })).status).toBe(400);
  // A request that cannot succeed does not tell whether the two belong together.
  for (const userId of [person.id, outsider.id]) expect((await put({ email: person.email, userId, role: null })).status).toBe(400);
  const added = await put({ email: person.email, userId: twin.id, role: "member" });
  expect(added.status).toBe(200);
  expect(await added.json()).toEqual({ ok: true, userId: twin.id });
  expect(await role()).toBeNull();
  // The address leaves the account that the administrator looked up.
  await db.rbacQuery("UPDATE users SET email=NULL WHERE id=$1", [person.id]);
  expect((await put({ email: person.email, userId: person.id, role: "member" })).status).toBe(404);
  expect(await role()).toBeNull();
});

it("adds nobody by ID alone, and says whom an address alone added", async () => {
  const { person, put, add, role } = await membership();
  expect((await put({ userId: person.id, role: "member" })).status).toBe(404);
  expect(await role()).toBeNull();
  const added = await add();
  expect(await added.json()).toEqual({ ok: true, userId: person.id });
});

/** The address changes hands after the request has arrived, just before its transaction. */
function moveAddress(from: { id: string; email: string }, to: { id: string }) {
  const transaction = db.rbacTransaction;
  return vi.spyOn(db, "rbacTransaction").mockImplementationOnce(async work => {
    await db.rbacQuery("UPDATE users SET email=NULL WHERE id=$1", [from.id]);
    await db.rbacQuery("UPDATE users SET email=$2 WHERE id=$1", [to.id, from.email]);
    return transaction(work);
  });
}

it("adds who has the address at the moment of the change, and nobody if the named account has lost it", async () => {
  for (const named of [false, true]) {
    const { person, put, role } = await membership(), heir = await account();
    const moved = moveAddress(person, heir);
    const added = await put({ email: person.email, role: "admin", ...named && { userId: person.id } });
    expect(moved).toHaveBeenCalledOnce();
    moved.mockRestore();
    expect([added.status, await added.json()]).toMatchObject(named ? [404, { code: "user_not_found" }] : [200, { userId: heir.id }]);
    expect(await role()).toBeNull();
    expect(await role(heir.id)).toBe(named ? null : "admin");
  }
});

it("gives a new workspace to who has the address at the moment it is created", async () => {
  const person = await account(), heir = await account();
  const moved = moveAddress(person, heir);
  const created = await call(path, operator, "POST", { slug: slug(), name: "Team", adminEmail: person.email });
  expect(moved).toHaveBeenCalledOnce();
  moved.mockRestore();
  expect(created.status).toBe(201);
  const { members } = await (await call(path + "/" + (await created.json()).id + "/members", operator)).json();
  expect(members).toMatchObject([{ user_id: heir.id, role: "admin" }]);
});
