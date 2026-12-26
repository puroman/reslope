import { zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { disableUser } from "@/lib/admin";
import * as teams from "@/lib/application/account/organisations";
import { rbacQuery } from "@/lib/db";
import { getUser } from "@/lib/db-accounts";
import * as logs from "@/lib/db-admin";
import { createId } from "@/lib/metadata-model";
import * as access from "@/lib/rbac-access";
import { putTenantAdmin } from "@/lib/role-bindings";
import { resolveSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { routes } from "../apps/api/src/http/listener";
import { operator, origin, personalToken, publication, request, route, signIn, workspace, type Credentials } from "./fixtures/administration";

workspace("console");

const platform = { ...operator, origin, cookie: "" };
const tenants = origin + "/api/v1/tenants";
const consoleRequest = () => new Request(tenants, { headers: platform });

// Some clients send a string body and let fetch choose the media type.
function submit(body: object, headers: Credentials = platform) {
  return new Request(tenants, { method: "POST", headers, body: JSON.stringify(body) });
}
const register = (adminUserId: string, slug: string, name = "Field office") =>
  teams.create(submit({ slug, name, adminUserId }));

async function openOffice(manager: string, slug = "office-" + createId("id").slice(-8).toLowerCase()) {
  const response = await register(manager, slug);
  expect(response.status).toBe(201);
  return (await response.json()).id as string;
}

function choose(id: string, tenantId: string, credentials: Credentials = platform) {
  return teams.assign(submit({ tenantId }, credentials), route({ id }));
}

function patchDefault(id: string, tenantId: string, headers: Credentials) {
  const req = new Request(origin + "/api/v1/admin/users/" + id + "/tenant", {
    method: "PATCH", headers, body: JSON.stringify({ tenantId }),
  });
  return teams.assign(req, route({ id }));
}

const roles = (user: string, team: string) =>
  rbacQuery("SELECT role FROM authorization_tenant_members WHERE user_id=$1 AND tenant_id=$2", [user, team]);
const membership = (user: string, team: string) =>
  rbacQuery("SELECT user_id FROM tenant_members WHERE user_id=$1 AND tenant_id=$2", [user, team]);

it.each([
  ["a bearer token", operator, platform],
  ["a bearer token and Origin", { ...operator, origin }, { ...operator, origin }],
])("also accepts JSON registration and the default workspace PATCH route with %s", async (_, creating, assigning) => {
  const { id } = await signIn();
  const input = { slug: "json-" + createId("id").slice(-8).toLowerCase(), name: "Field office", adminUserId: id };
  const created = await teams.create(request("/api/v1/tenants", creating, "POST", input));
  expect(created.status).toBe(201);
  const { id: tenantId } = await created.json();
  const patch = request("/api/v1/admin/users/" + id + "/tenant", assigning, "PATCH", { tenantId });
  expect((await teams.assign(patch, route({ id }))).status).toBe(200);
  expect((await getUser(id))?.tenantId).toBe(tenantId);
});

it("the directory and availability check agree on a mixed-case registration", async () => {
  const manager = await signIn();
  const id = await openOffice(manager.id, "North-Desk");
  expect(id).toMatch(/^tenant_/);
  expect(id).not.toBe("north-desk");
  expect(await rbacQuery("SELECT slug FROM tenants WHERE id=$1", [id])).toEqual([{ slug: "north-desk" }]);
  expect((await getUser(manager.id))?.tenantId).toBe("init");
  expect((await register(manager.id, "north-desk")).status).toBe(409);
  expect((await register(manager.id, "anonymous")).status).toBe(400);
  const response = await teams.list(consoleRequest());
  expect((await response.json()).tenants).toContainEqual(expect.objectContaining({ id, slug: "north-desk" }));
  const lookup = await teams.availability(new Request(origin + "/api/v1/admin/tenants/availability?slug=NORTH-DESK", { headers: operator }));
  expect(await lookup.json()).toMatchObject({ available: false });
  await expect(rbacQuery("INSERT INTO tenants(id, name, slug) VALUES('collision','Copy','NORTH-DESK')")).rejects.toThrow();
});

it("rejects a second registration with different casing", async () => {
  const { id } = await signIn();
  await openOffice(id, "East-Desk");
  expect((await register(id, "east-desk")).status).toBe(409);
});

it("the database also refuses an uppercase duplicate", async () => {
  await openOffice((await signIn()).id, "West-Desk");
  await expect(rbacQuery("INSERT INTO tenants(id, name, slug) VALUES('duplicate','Copy','WEST-DESK')")).rejects.toThrow();
});

it("the anonymous slug is reserved", async () => {
  expect((await register((await signIn()).id, "anonymous")).status).toBe(400);
});

async function competingRegistrations() {
  const { id } = await signIn();
  const responses = await Promise.all(["First", "Second"].map(name => register(id, "harbour", name)));
  expect(responses.map(row => row.status).sort()).toEqual([201, 409]);
  const winner = responses.find(response => response.status === 201)!;
  const team: string = (await winner.json()).id;
  expect(await rbacQuery("SELECT id FROM tenants WHERE slug='harbour'")).toEqual([{ id: team }]);
  return team;
}

async function moveAuthor() {
  const author = await signIn();
  const publish = async (tenantId?: string) => (await createSite(
    { mode: "paste", html: "<h1>Observations</h1>" }, { ownerId: author.id, tenantId },
  )).site;
  await putTenantAdmin(rbacQuery, "init", author.id, true, null);
  const previous = await publish();
  const team = await openOffice((await signIn()).id);
  expect((await choose(author.id, team)).status).toBe(200);
  return { author, team, publish, previous };
}

it("a new default affects future uploads and keeps prior ownership and explicit destinations", async () => {
  const { author, team, publish, previous } = await moveAuthor();
  expect(await access.creationTenant(author.id)).toBe(team);
  expect(await access.creationTenant(author.id, "init")).toBe("init");
  expect(await access.accountSiteRole(previous, author.session)).toBe("owner");
  const early = await publish();
  expect(early.tenantId).toBe(team);
  expect(await access.accountSiteRole(early, author.session)).toBe("owner");
  expect((await publish("init")).tenantId).toBe("init");
  await promoteAndRepeat(author.id, team);

  const next = await publish();
  expect(next.tenantId).toBe(team);
  expect((await publish("init")).tenantId).toBe("init");
  expect(await rbacQuery("SELECT tenant_id FROM sites WHERE id=$1", [previous.id])).toEqual([{ tenant_id: "init" }]);
  expect(await access.accountSiteRole(next, author.session)).toBe("owner");
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [author.id]);
  expect(await access.accountSiteRole(next, author.session)).toBeNull();
  await rbacQuery("UPDATE users SET disabled_at=NULL WHERE id=$1", [author.id]);
  await expect(access.changeTenantMember(consoleRequest(), team, author.id, null)).rejects.toThrow(/default publishing workspace/);
});

async function promoteAndRepeat(id: string, team: string) {
  expect(await roles(id, "init")).toEqual([{ role: "admin" }]);
  expect(await roles(id, team)).toEqual([{ role: "member" }]);
  await putTenantAdmin(rbacQuery, team, id, true, null);
  expect((await choose(id, team)).status).toBe(200);
  expect(await roles(id, team)).toEqual([{ role: "admin" }]);
  expect(await rbacQuery("SELECT id FROM rbac_audit WHERE target_id=$1 AND action='user.default_tenant.change'", [id])).toHaveLength(1);
}

it("a disabled publisher loses the owner role on the new upload", async () => {
  const { author, publish } = await moveAuthor();
  const site = await publish();
  expect(await access.accountSiteRole(site, author.session)).toBe("owner");
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [author.id]);
  expect(await access.accountSiteRole(site, author.session)).toBeNull();
  await rbacQuery("UPDATE users SET disabled_at=NULL WHERE id=$1", [author.id]);
  expect(await access.accountSiteRole(site, author.session)).toBe("owner");
});

it("even a promoted administrator cannot be removed from their default workspace", async () => {
  const { team, author } = await moveAuthor();
  await putTenantAdmin(rbacQuery, team, author.id, true, null);
  await expect(access.changeTenantMember(consoleRequest(), team, author.id, null)).rejects.toThrow(/default publishing workspace/);
});

it.each(["tenant manager", "platform administrator on another origin"])("%s cannot set their own default", async actor => {
  const { id, headers, email } = await signIn();
  const team = await openOffice(id);
  if (actor !== "tenant manager") {
    vi.stubEnv("RESLOPE_ADMIN_EMAILS", email);
    headers.origin = "https://elsewhere.example";
  }
  const response = actor === "tenant manager" ? await choose(id, team, headers) : await patchDefault(id, team, headers);
  expect(response.status).toBe(401);
  expect((await getUser(id))?.tenantId).toBe("init");
});

it.each(["disabled", "anonymous"])("the %s workspace cannot become a default", async state => {
  const { id } = await signIn();
  const tenant = state === "disabled" ? await openOffice(id) : "anonymous";
  if (state === "disabled") await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [tenant]);
  expect((await choose(id, tenant)).status).toBe(400);
  expect((await getUser(id))?.tenantId).toBe("init");
});

it.each([
  ["disable the built-in workspace", { disabled: true }],
  ["rename a disabled workspace slug", { slug: "new-desk" }],
] as const)("cannot %s", async (_, change) => {
  const tenantId = "disabled" in change ? "init" : await openOffice((await signIn()).id);
  if (tenantId !== "init") await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [tenantId]);
  const patch = submit(change);
  expect((await teams.edit(patch, route({ workspaceId: tenantId }))).status).toBe(400);
});

it("failed default changes leave the same account and both workspaces protected", async () => {
  const { id, email, headers } = await signIn();
  const team = await openOffice(id);
  expect((await choose(id, team, headers)).status).toBe(401);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", email);
  expect((await patchDefault(id, team, { ...headers, origin: "https://foreign.example" })).status).toBe(401);
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [team]);
  expect((await choose(id, team)).status).toBe(400);
  expect((await getUser(id))?.tenantId).toBe("init");
  expect((await choose(id, "anonymous")).status).toBe(400);
  expect((await teams.edit(submit({ disabled: true }), route({ workspaceId: "init" }))).status).toBe(400);
  expect((await teams.edit(submit({ slug: "changed" }), route({ workspaceId: team }))).status).toBe(400);
});

it("the winning registration keeps a member who selects it during removal", async () => {
  const team = await competingRegistrations();
  const { id } = await signIn();
  await access.changeTenantMember(consoleRequest(), team, id, "member", "add");
  const [result] = await Promise.allSettled([choose(id, team), access.changeTenantMember(consoleRequest(), team, id, null)]);
  expect(result).toMatchObject({ status: "fulfilled", value: { status: 200 } });
  expect((await getUser(id))?.tenantId).toBe(team);
  expect(await membership(id, team)).toEqual([{ user_id: id }]);
});

it("a failed audit leaves the original default and no extra membership", async () => {
  const { id } = await signIn();
  const team = await openOffice((await signIn()).id);
  vi.spyOn(access, "recordRbacAudit").mockRejectedValueOnce(new Error("Log offline"));
  await expect(teams.changeDefaultTenant(consoleRequest(), id, team)).rejects.toThrow("Log offline");
  expect((await getUser(id))?.tenantId).toBe("init");
  expect(await membership(id, team)).toEqual([]);
});

it("the server's log says who changed whose default workspace, from which to which", async () => {
  const desk = await signIn(), { id } = await signIn();
  const team = await openOffice((await signIn()).id);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", desk.email);
  const move = async (tenantId: string, who: Credentials) => expect((await patchDefault(id, tenantId, who)).status).toBe(200);
  await move(team, { ...desk.headers, "x-real-ip": "192.0.2.7" });
  await move(team, desk.headers);
  const entry = { action: "user.default_tenant.change", targetKind: "user", targetId: id };
  expect(await logs.listAdminLog({ targetId: id })).toMatchObject([
    { ...entry, actorKind: "user", actorUserId: desk.id, reason: `init to ${team}, joined as a member`, ip: "192.0.2.7" },
  ]);
  await move("init", operator);
  expect(await logs.listAdminLog({ targetId: id })).toHaveLength(2);
  expect(await logs.listAdminLog({ targetId: id })).toContainEqual(expect.objectContaining({ ...entry, actorKind: "token", actorUserId: null, reason: `${team} to init` }));
  const kept = await rbacQuery("SELECT tenant_id, actor_id, reason FROM rbac_audit WHERE target_id=$1 AND action=$2 AND tenant_id=$3", [id, entry.action, team]);
  expect(kept).toEqual([{ tenant_id: team, actor_id: desk.id, reason: JSON.stringify({ previousTenantId: "init", tenantId: team, membershipAdded: true }) }]);
});

it("a default workspace stays as it was when the server's log cannot be written", async () => {
  const { id } = await signIn();
  const team = await openOffice((await signIn()).id);
  vi.spyOn(logs, "insertAdminLog").mockRejectedValueOnce(new Error("Log offline"));
  await expect(teams.changeDefaultTenant(consoleRequest(), id, team)).rejects.toThrow("Log offline");
  expect((await getUser(id))?.tenantId).toBe("init");
  expect(await membership(id, team)).toEqual([]);
  expect(await rbacQuery("SELECT id FROM rbac_audit WHERE target_id=$1", [id])).toEqual([]);
});

it("moving a disabled account preserves both revocations and allows cleanup of its old membership", async () => {
  const { id, headers } = await signIn();
  const team = await openOffice((await signIn()).id);
  const token = await personalToken(id);
  await disableUser(consoleRequest(), { kind: "token", userId: null }, id, "Departure");
  const disabled = await getUser(id);
  const credentials = () => Promise.all(["sessions", "publish_tokens"].map(table =>
    rbacQuery("SELECT id, revoked_at FROM " + table + " WHERE user_id=$1", [id])));
  const initial = await credentials();
  for (const rows of initial) {
    expect(rows).toHaveLength(1);
    expect(rows[0].revoked_at).not.toBeNull();
  }
  expect((await choose(id, team)).status).toBe(200);
  await expect(access.changeTenantMember(consoleRequest(), "init", id, null)).resolves.toBe(id);
  expect(disabled?.disabledAt).toBeGreaterThan(0);
  expect(await getUser(id)).toMatchObject({ disabledAt: disabled!.disabledAt, disabledReason: "Departure", tenantId: team });
  expect(await membership(id, "init")).toEqual([]);
  expect(await credentials()).toEqual(initial);
  expect(await resolveSession(request("/api/v1/tenants", headers))).toBeNull();
  expect(await resolveSession(request("/api/v1/tenants", token))).toBeNull();
});

it.each(["workspace manager", "administrator on another origin"])("JSON assignment returns 401 for %s", async caller => {
  const { id, email, headers } = await signIn();
  const tenantId = await openOffice(id);
  if (caller === "administrator on another origin") {
    vi.stubEnv("RESLOPE_ADMIN_EMAILS", email);
    headers.origin = "https://elsewhere.example";
  }
  const patch = request("/api/v1/admin/users/" + id + "/tenant", headers, "PATCH", { tenantId });
  expect((await teams.assign(patch, route({ id }))).status).toBe(401);
  expect((await getUser(id))?.tenantId).toBe("init");
});

async function jsonAdministrator(caller: string) {
  if (caller === "operator") return { ...operator, origin };
  const admin = await signIn();
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
  return admin.headers;
}

async function disabledOffice(manager: string) {
  const id = await openOffice(manager);
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [id]);
  return id;
}

for (const caller of ["browser", "operator"]) {
  it.each(["disabled", "anonymous"])("JSON assignment by " + caller + " refuses %s defaults", async state => {
    const headers = await jsonAdministrator(caller);
    const { id } = await signIn();
    const tenantId = state === "anonymous" ? "anonymous" : await disabledOffice(id);
    const patch = request("/api/v1/admin/users/" + id + "/tenant", headers, "PATCH", { tenantId });
    expect((await teams.assign(patch, route({ id }))).status).toBe(400);
    expect((await getUser(id))?.tenantId).toBe("init");
  });

  it.each([
    ["disable init", { disabled: true }],
    ["rename a disabled workspace", { slug: "new-desk" }],
  ] as const)("JSON edits by " + caller + " cannot %s", async (_, values) => {
    const headers = await jsonAdministrator(caller);
    const tenantId = "disabled" in values ? "init" : await disabledOffice((await signIn()).id);
    const patch = request("/api/v1/tenants/" + tenantId, headers, "PATCH", values);
    expect((await teams.edit(patch, route({ workspaceId: tenantId }))).status).toBe(400);
  });
}

const app = routes("", new AbortController().signal);
const send = (who: Credentials, method: string, path: string, data?: unknown) => app.request(request("/api/v1/" + path, who, method, data));
async function done(who: Credentials, method: string, path: string, data?: unknown) {
  const response = await send(who, method, path, data);
  expect(response.status, method + " " + path).toBeLessThan(300);
  return response.json();
}

/** Every change of a workspace that its administrator and one of the server can both make. */
async function changeEverything(who: Credentials, team: string) {
  const path = "tenants/" + team, { id, email } = await signIn();
  await done(who, "PATCH", path, { name: "Studio" });
  await done(who, "PUT", path + "/members", { email, role: "member" });
  await done(who, "PUT", path + "/members", { userId: id, role: "admin" });
  await done(who, "PUT", path + "/members", { userId: id, role: null });
  await done(who, "PUT", path + "/sharing-defaults", { audience: "tenant", comments: true });
  await done(who, "PUT", path + "/viewer-access", { viewerAccess: "view" });
  const grantee = await signIn(), grant = { resource: { type: "tenant", id: team }, subject: { type: "user", id: grantee.id }, roleId: "tenant-admin" };
  await done(who, "PUT", path + "/members", { email: grantee.email, role: "member" });
  const given = await done(who, "POST", "authorization/bindings", grant);
  await done(who, "DELETE", "authorization/bindings/" + given.id, { expectedRevision: given.revision });
  return { id, granted: grantee.id };
}
const entries = async (targetId: string) => (await logs.listAdminLog({ targetId })).map(({ action, targetKind, reason, actorUserId }) => ({ action, targetKind, reason, actorUserId }));

it("the server's log has what its administrator changed in a workspace", async () => {
  const desk = await signIn(), manager = await signIn(), team = await openOffice(manager.id);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", desk.email);
  const { id, granted } = await changeEverything(desk.headers, team);
  await done(desk.headers, "PATCH", "tenants/" + team, { name: "Studio" });
  await done(desk.headers, "PATCH", "tenants/" + team, { name: "Atelier", disabled: true });
  await done(operator, "PATCH", "tenants/" + team, { disabled: false });
  await done(await personalToken(desk.id, "admin"), "PATCH", "tenants/" + team, { name: "Loft" });
  const entry = (action: string, reason: string, actorUserId: string | null = desk.id) => ({ action, targetKind: "tenant", reason, actorUserId });
  const workspaceLog = await entries(team);
  expect(workspaceLog).toHaveLength(9);
  expect(workspaceLog).toEqual(expect.arrayContaining([
    entry("tenant.create", expect.stringMatching(new RegExp(`^Field office \\(office-[^)]+\\), administered by ${manager.id}$`)), null),
    entry("tenant.update", "renamed from Field office to Studio"),
    entry("sharing.defaults", "tenant, comments on"),
    entry("sharing.viewer-access", "view"),
    entry("authorization.grant", "tenant-admin for " + granted),
    entry("authorization.revoke", "tenant-admin for " + granted),
    entry("tenant.update", "renamed from Studio to Atelier, disabled"),
    entry("tenant.update", "enabled", null),
    entry("tenant.update", "renamed from Atelier to Loft"),
  ]));
  expect((await logs.listAdminLog({ targetId: team })).filter(({ token }) => token)).toMatchObject([{ reason: "renamed from Atelier to Loft", token: { name: "Publisher" } }]);
  const member = (reason: string) => ({ ...entry("tenant.member.change", reason), targetKind: "user" });
  expect(await entries(id)).toHaveLength(3);
  expect(await entries(id)).toEqual(expect.arrayContaining(["member", "admin", "removed"].map(role => member(`${role} in ${team}`))));
});

it("the server's log leaves an administrator's own workspace to its record", async () => {
  const manager = await signIn(), team = await openOffice(manager.id), both = await signIn(), other = await openOffice(both.id);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", both.email);
  for (const [who, workspaceId] of [[manager, team], [both, other]] as const) {
    const { id } = await changeEverything(who.headers, workspaceId);
    expect(await entries(workspaceId)).toMatchObject([{ action: "tenant.create" }]);
    expect(await entries(id)).toEqual([]);
  }
  await done(await personalToken(both.id, "workspaces"), "PATCH", "tenants/" + other, { name: "Loft" });
  expect(await entries(other)).toHaveLength(1);
  // These use the power over the server, whoever holds them.
  await done(await personalToken(both.id, "admin"), "PATCH", "tenants/" + other, { name: "Barn" });
  await done({ ...both.headers, ...operator }, "PATCH", "tenants/" + other, { name: "Shed" });
  expect(await entries(other)).toEqual(expect.arrayContaining([
    { action: "tenant.update", targetKind: "tenant", reason: "renamed from Loft to Barn", actorUserId: both.id },
    { action: "tenant.update", targetKind: "tenant", reason: "renamed from Barn to Shed", actorUserId: null },
  ]));
  // Only an administrator of the server may do this.
  await done(both.headers, "PATCH", "tenants/" + other, { disabled: true });
  expect(await entries(other)).toContainEqual({ action: "tenant.update", targetKind: "tenant", reason: "disabled", actorUserId: both.id });
});

it("nothing changes when the server's log cannot be written", async () => {
  const team = await openOffice((await signIn()).id), { id, email } = await signIn(), { slug } = await publication();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const state = () => Promise.all([
    rbacQuery("SELECT name, disabled_at FROM tenants WHERE id=$1 OR name='Never'", [team]), rbacQuery("SELECT user_id FROM tenant_members WHERE tenant_id=$1", [team]),
    rbacQuery("SELECT disabled_at FROM users WHERE id=$1", [id]), rbacQuery("SELECT deleted_at, taken_down_at FROM sites WHERE slug=$1", [slug]),
    rbacQuery("SELECT id FROM rbac_audit WHERE tenant_id=$1 ORDER BY id", [team]),
  ]);
  const before = await state();
  for (const [method, path, data] of [
    ["POST", "tenants", { slug: "never", name: "Never", adminUserId: id }],
    ["PATCH", "tenants/" + team, { name: "Never" }], ["PATCH", "tenants/" + team, { disabled: true }],
    ["PUT", `tenants/${team}/members`, { email, role: "member" }],
    ["PATCH", "admin/users/" + id, { disabled: true, reason: "Left" }],
    ["PATCH", "admin/artifacts/" + slug, { takenDown: true, reason: "Private" }], ["DELETE", "admin/artifacts/" + slug, { reason: "Private" }],
  ] as const) {
    vi.spyOn(logs, "insertAdminLog").mockRejectedValueOnce(new Error("Log offline"));
    expect((await send({ ...operator, origin }, method, path, data)).status, method + " " + path).toBe(500);
    expect(await state(), method + " " + path).toEqual(before);
  }
});

it.each(["the operator token", "nobody signed in"])("refuses a workspace that is chosen with %s, and publishes nothing", async who => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  const page = { mode: "paste", title: "Report " + createId("t"), html: "<p>1</p>" };
  const send = (path: string, data: unknown, tenant?: string) => app.request(origin + "/api/v1/artifacts" + path, {
    method: "POST", body: JSON.stringify(data),
    headers: { "content-type": "application/json", ...(who === "the operator token" ? operator : { origin }), ...(tenant && { "x-artifact-tenant": tenant }) },
  });
  const { slug } = await (await send("", page)).json();
  await rbacQuery("UPDATE sites SET visibility='unlisted' WHERE slug=$1", [slug]);
  const count = async () => (await rbacQuery("SELECT id FROM sites WHERE title LIKE $1", [page.title + "%"])).length;
  expect(await count()).toBe(1);
  for (const [path, data] of [["", page], [`/${slug}/fork`, {}]] as const) {
    const before = await count(), refused = await send(path, data, "init");
    expect(refused.status, path).toBe(403);
    expect((await refused.json()).error).toContain("Leave the workspace out");
    expect(await count()).toBe(before);
    expect((await send(path, data, "anonymous")).status, path + " in no workspace").toBeLessThan(300);
    expect(await count()).toBe(before + 1);
  }
});

it.each([
  ["files", "index.html", false], ["a ZIP that is unpacked at once", "site.zip", true], ["files, by one publish request", "index.html", true],
])("finishes an upload only in the workspace it was started for: %s", async (_, file, once) => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  const { author, team } = await moveAuthor(), token = await personalToken(author.id);
  const send = (method: string, path: string, body: BodyInit, tenant?: string) => app.request(origin + "/api/v1/" + path, {
    method, body, headers: { ...token, "content-type": method === "PUT" ? "application/octet-stream" : "application/json", ...(tenant && { "x-artifact-tenant": tenant }) },
  });
  const page = Buffer.from("<h1>Observations</h1>"), bytes = Buffer.from(file.endsWith(".zip") ? zipSync({ "index.html": page }) : page);
  const start = async (tenant?: string) => {
    const { versionId } = await (await send("POST", "uploads", "{}", tenant)).json();
    expect((await send("PUT", `uploads/${versionId}/files/${file}`, bytes)).status).toBe(200);
    return (named?: string) => once
      ? send("POST", "publications", JSON.stringify({ upload_id: versionId, title: "Observations" }), named)
      : send("POST", `uploads/${versionId}/commit`, JSON.stringify({ title: "Observations" }), named);
  };
  for (const [begun, other] of [["init", team], [undefined, "init"]] as const) for (const same of [begun ?? team, undefined]) {
    const finish = await start(begun), before = await rbacQuery("SELECT id FROM sites");
    const refused = await finish(other);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain("started for another workspace");
    expect(await rbacQuery("SELECT id FROM sites")).toHaveLength(before.length);
    const done = await finish(same);
    expect(done.status).toBeLessThan(300);
    expect(await rbacQuery("SELECT tenant_id FROM sites WHERE slug=$1", [(await done.json()).slug])).toEqual([{ tenant_id: begun ?? team }]);
  }
});
