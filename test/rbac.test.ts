import { afterEach, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";
import * as db from "@/lib/db";
import { closeDbForTests, rbacQuery as sql, rbacTransaction } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite, claimSiteAudited } from "@/lib/db-sites";
import { listAdminLog } from "@/lib/db-admin";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import { ANONYMOUS_TENANT, INIT_TENANT } from "@/lib/rbac";
import { changeTenantMember } from "@/lib/rbac-access";
import { databaseRoleAllows, putTenantAdmin } from "@/lib/role-bindings";
import { describePermissions, resolveViewer, requirePermission } from "@/lib/authz";
import { createSite, editSite, exportSiteZip } from "@/lib/sites";
import { csrfSafe, mintSession } from "@/lib/session";
import { canReadSite, canReadVersion, readableVersionFilter, hashToken } from "@/lib/share";
import { authorizePreview } from "@/lib/preview-access";
import { previewSecret } from "@/lib/preview-secret";
import { mintScopedPreviewKey, readScopedPreviewKey } from "@/lib/preview-key";
import { managementReasonHeaders } from "@/lib/management-reason";
import { getReadableView } from "@/lib/read-view";
import * as admin from "@/lib/admin";
import * as organizations from "@/lib/application/account/organisations";
import { DELETE as revoke } from "@/lib/application/account/bindings";
import { previewKey, rotateKey } from "@/lib/application/account/administration";
import { POST as assign } from "@/lib/application/account/admin-site-owner";
import { POST as claim } from "@/lib/application/identity/adopt";
import { DELETE as remove, PATCH as rename } from "@/lib/application/site";
import { POST as transfer } from "@/lib/application/site-ownership";
import { POST as issue } from "@/lib/application/shares";
import { GET as preview } from "@/lib/application/preview-file";
import { GET as search } from "@/lib/application/user-search";
import { GET as download } from "@/lib/application/export";
import type { Site } from "@/lib/types";
import { grantMember } from "./fixtures/authorization-api";
import { resolveRole } from "./fixtures/authorization-role";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

const origin = "https://rbac.example";
const params = <T extends object>(fields: T) => ({ params: Promise.resolve(fields) });
const context = ({ slug }: Site) => params({ slug });
const reason = (text: string) => ({ "x-management-reason": text });
const operator = (value: string) => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", value);
  return { authorization: "Bearer " + value };
};
function api(cookie = "", headers: Record<string, string> = {}, input?: object) {
  return new Request(origin + "/api/test", {
    method: input === undefined ? "GET" : "POST", headers: { cookie, origin, ...headers }, body: JSON.stringify(input),
  });
}

async function person() {
  const user = await upsertUser({ authProvider: "rbac", providerSubject: createId("subject"),
    email: createId("email") + "@example.com", emailVerified: true });
  const login = await mintSession(new Request(origin), user.id);
  const cookie = login.cookie.split(";")[0], { session } = login;
  const send = (input?: object) => api(cookie, {}, input);
  const role = (site: Site, headers = {}) => resolveRole(resolveViewer(api(cookie, headers), session), site);
  const manage = (tenant = "init") => putTenantAdmin(sql, tenant, user.id, true, null);
  const join = (tenant: string) => sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [tenant, user.id]);
  const publish = async () => (await createSite({ mode: "paste", html: "<html><head></head><body>one</body></html>" },
    { ownerId: user.id })).site;
  const edit = (site: Site, content: string) => editSite(site.slug, { content }, {
    method: "api", actor: { kind: "user", userId: user.id, anonId: null }, ip: null, userAgent: null,
  });
  return { id: user.id, email: user.email!, cookie, session, send, role, manage, join, publish, edit };
}
type Person = Awaited<ReturnType<typeof person>>;
const removeMembership = (id: string) => sql("DELETE FROM tenant_members WHERE tenant_id='init' AND user_id=$1", [id]);
async function organization(name: string) {
  const id = createId("tenant");
  await sql("INSERT INTO tenants(id,name) VALUES($1,$2)", [id, name]);
  return id;
}
async function hide(site: Site) {
  await updateSiteVisibility(site.id, "private");
  site.visibility = "private";
  return site;
}
async function link(site: Site, mode: "edit" | "view", versionId: string | null = null) {
  const token = createId("token");
  const { id } = await createShare({ tokenHash: hashToken(token), id: createId("share"), mode, siteId: site.id, versionId,
    policy: "public", label: null, passcodeHash: null, createdBy: site.ownerId, createdAnonId: null, expiresAt: null });
  return { id, token, headers: { "x-artifact-share": token } };
}

it("initializes the fixed tenants once without restoring removed membership on restart", async () => {
  const signIn = () => upsertUser({ authProvider: "test", providerSubject: "member" });
  const user = await signIn();
  expect(user.tenantId).toBe(INIT_TENANT);
  const fixed = [ANONYMOUS_TENANT, INIT_TENANT];
  const rows = await sql("SELECT id FROM tenants WHERE id IN ($1,$2) ORDER BY id", fixed);
  expect(rows.map(row => row.id)).toEqual(fixed);
  await sql("DELETE FROM tenant_members WHERE user_id=$1", [user.id]);
  await closeDbForTests();
  await signIn();
  expect(await sql("SELECT * FROM tenant_members WHERE user_id=$1", [user.id])).toEqual([]);
});
it("places owned and unclaimed uploads in distinct tenants", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: "owner" });
  for (const [ownerId, tenantId] of [[user.id, "init"], [null, "anonymous"]] as const) {
    const id = createId("site");
    const site = { id, slug: id, title: "t", editToken: "t", ownerId, kind: "single" as const, visibility: "private" as const };
    await insertSiteWithVersion(site, { id: createId("v"), siteId: id, entry: "index.html", source: "upload", fileCount: 1, byteSize: 1 });
    expect((await getSite(id))?.tenantId).toBe(tenantId);
  }
});

it.each([
  ["editor", "site.content.edit", true], ["editor", "site.version.rollback", true],
  ["editor", "site.sharing.manage", true], ["editor", "site.delete", false],
  ["editor", "site.owner.transfer", false], ["editor", "site.admins.manage", false],
  ["site-admin", "site.sharing.manage", true], ["site-admin", "site.owner.transfer", false],
  ["commenter", "comment.reply", true], ["viewer", "comment.read", false],
] as const)("database grants %s the action %s = %s", async (role, action, allowed) => {
  expect(await databaseRoleAllows(role, action)).toBe(allowed);
});
it("refuses an unknown permission even for the owner", async () => {
  const owner = await person(), site = await owner.publish();
  const unknown = "site.future.manage" as Parameters<typeof requirePermission>[2];
  await expect(requirePermission(owner.send(), site, unknown)).rejects.toThrow("Unsupported permission gate");
});

async function delegated() {
  const owner = await person(), editor = await person(), manager = await person(), site = await owner.publish();
  await putUserSiteRole(sql, site.id, editor.id, "editor", null);
  await putUserSiteRole(sql, site.id, manager.id, "admin", null);
  return { owner, editor, manager, site, route: context(site) };
}
it.each([
  ["editor creating an administrator", 1],
  ["administrator promoting a commenter", 3],
  ["administrator demoting a peer", 6],
] as const)("refuses an %s", async (_, steps) => {
  const { owner, editor, manager, site, route } = await delegated(), target = await person();
  expect(await editor.role(site)).toBe("editor");
  expect(await manager.role(site)).toBe("site-admin");
  const changes = [
    [editor, "admin", 403], [editor, "commenter", 200], [manager, "admin", 403],
    [manager, "editor", 200], [owner, "admin", 200], [manager, "editor", 403],
  ] as const;
  for (const [actor, role, status] of changes.slice(0, steps)) {
    const response = await grantMember(actor.send({ email: target.email, role }), route);
    expect(response.status, role).toBe(status);
  }
  const log = await sql("SELECT target_id,reason FROM rbac_audit WHERE action='authorization.grant' AND target_id=$1", [site.id]);
  if (steps === 1) expect(log).toEqual([]);
  else {
    expect(log.length).toBeGreaterThan(0);
    expect(log.some(row => JSON.parse(String(row.reason)).subject.id === target.id)).toBe(true);
  }
});
it.each(["editor", "manager"] as const)("permits rename but refuses deletion by the %s", async who => {
  const w = await delegated(), actor = w[who];
  const title = who === "editor" ? "Editor rename" : "Delegated rename";
  expect((await rename(actor.send({ title }), w.route)).status).toBe(200);
  expect((await remove(actor.send(), w.route)).status).toBe(403);
});
it("reserves transfer for the owner", async () => {
  const { owner, editor, manager, site, route } = await delegated();
  expect((await transfer(manager.send({ email: editor.email }), route)).status).toBe(403);
  expect((await getSite(site.id))?.ownerId).toBe(owner.id);
});
it("records nothing when nobody has the address of the new owner", async () => {
  const { site, route } = await delegated(), manager = await person();
  await manager.manage();
  const send = (email: string) => transfer(api(manager.cookie, reason("handover"), { email }), route);
  const entries = () => sql("SELECT action FROM rbac_audit WHERE target_id=$1 AND actor_id=$2", [site.id, manager.id]);
  const refused = await send(createId("nobody") + "@example.com");
  expect([refused.status, await refused.json()]).toMatchObject([404, { code: "user_not_found" }]);
  expect(await entries()).toEqual([]);
  expect((await send(manager.email)).status).toBe(200);
  expect((await entries()).length).toBeGreaterThan(0);
});
it("transfers to who has the address at the moment of the transfer", async () => {
  const { owner, editor, manager, site, route } = await delegated(), run = db.rbacTransaction;
  const moved = vi.spyOn(db, "rbacTransaction").mockImplementationOnce(async work => {
    await sql("UPDATE users SET email=NULL WHERE id=$1", [editor.id]);
    await sql("UPDATE users SET email=$2 WHERE id=$1", [manager.id, editor.email]);
    return run(work);
  });
  const given = await transfer(owner.send({ email: editor.email }), route);
  expect(moved).toHaveBeenCalledOnce();
  expect([given.status, await given.json()]).toEqual([200, { ok: true, ownerId: manager.id }]);
  expect((await getSite(site.id))?.ownerId).toBe(manager.id);
});
it("allows delegated sharing but rejects editing a fixed version", async () => {
  const { editor, manager, site, route } = await delegated();
  const edit = { policy: "public", mode: "edit" };
  expect((await issue(editor.send({ policy: "login", mode: "view" }), route)).status).toBe(201);
  expect((await issue(manager.send({ ...edit, versionId: site.currentVersionId }), route)).status).toBe(400);
  expect((await issue(manager.send(edit), route)).status).toBe(201);
});

it.each(["wrong tenant", "absent reason", "disabled tenant"])("withholds authority for %s", async cause => {
  const owner = await person(), manager = await person(), site = await owner.publish();
  const tenant = await organization("Other"), support = reason("support");
  await manager.join(tenant);
  await manager.manage(tenant);
  expect(await manager.role(site, support)).toBeNull();
  if (cause === "wrong tenant") return;
  await manager.manage();
  expect(await manager.role(site)).toBeNull();
  if (cause === "absent reason") return;
  expect(await manager.role(site, support)).toBe("tenant-admin");
  await sql("UPDATE tenants SET disabled_at=1 WHERE id='init'");
  try { expect(await owner.role(site)).toBeNull(); }
  finally { await sql("UPDATE tenants SET disabled_at=NULL WHERE id='init'"); }
});

it("keeps one administrator when two leave concurrently", async () => {
  const a = await person(), b = await person(), tenant = await organization("Concurrent");
  await sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2),($1,$3)", [tenant, a.id, b.id]);
  for (const who of [a, b]) await who.manage(tenant);
  const attempts = await Promise.allSettled([a, b].map(who => changeTenantMember(who.send(), tenant, who.id, null)));
  expect(attempts.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(await sql("SELECT user_id FROM authorization_tenant_members WHERE tenant_id=$1 AND role='admin'", [tenant])).toHaveLength(1);
});
it("requires another active administrator before disabling the last account", async () => {
  const a = await person(), tenant = await organization("Protected");
  await a.join(tenant);
  await a.manage(tenant);
  const disable = () => admin.disableUser(api(), { kind: "token", userId: null }, a.id, "test");
  await expect(disable()).rejects.toThrow(/another active tenant administrator/);
  const b = await person();
  await b.join(tenant);
  await b.manage(tenant);
  expect((await disable()).disabledAt).not.toBeNull();
  await expect(changeTenantMember(b.send(), tenant, a.id, null)).resolves.toBe(a.id);
});

it("grants an external editor neither management nor membership and ends access on revocation", async () => {
  const owner = await person(), other = await person(), site = await owner.publish();
  await sql("DELETE FROM tenant_members WHERE user_id=$1", [other.id]);
  const { id, headers } = await link(site, "edit"), request = api(other.cookie, headers);
  const role = () => resolveRole(resolveViewer(request, other.session), site);
  expect(await role()).toBe("editor");
  expect(await describePermissions(request, site, other.session)).toMatchObject({
    canEditContent: true, canManageSharing: false, canRename: false,
  });
  expect(await resolveRole(resolveViewer(api("", headers), null), site)).toBe("viewer");
  expect(await sql("SELECT * FROM role_bindings WHERE subject_user_id=$1 AND resource_type='site'", [other.id])).toHaveLength(0);
  const access = await authorizePreview(request, site, null);
  expect(access).not.toBeNull();
  await revokeShare(id, Date.now());
  expect(await role()).toBeNull();
  expect(await authorizePreview(api(), site, access!.key)).toBeNull();
});
it("prevents switching a fixed link or resource key to the latest version", async () => {
  const owner = await person(), original = await owner.publish();
  const result = await owner.edit(original, "<html>two</html>");
  if (!result || "conflict" in result) throw new Error("Edit failed");
  const { site } = result, { headers } = await link(site, "view", original.currentVersionId);
  const request = api("", headers);
  expect(await canReadVersion(request, site, original.currentVersionId)).toBe(true);
  expect(await canReadVersion(request, site, site.currentVersionId)).toBe(false);
  const access = await authorizePreview(request, site, null);
  expect(access?.versionId).toBe(original.currentVersionId);
  const latest = new Request(origin + "/?v=" + site.currentVersionId);
  expect(await authorizePreview(latest, site, access!.key)).toBeNull();
});

it.each(["missing browser", "forbidden destination"])("refuses adoption with %s", async why => {
  const owner = await person(), anonOwnerId = createId("anon");
  const { site } = await createSite({ mode: "paste", html: "<html>anon</html>" }, { anonOwnerId });
  expect(site.tenantId).toBe("anonymous");
  const cookies = owner.cookie + "; __Host-reslope_anon=" + anonOwnerId;
  const adopt = (cookie: string, tenantId: string) => claim(api(cookie, {}, { accountId: owner.id, siteIds: [site.id], tenantId }));
  const denied = why === "missing browser" ? await adopt(owner.cookie, "init") : await adopt(cookies, "forbidden");
  expect(denied.status).toBe(403);
  expect((await getSite(site.id))?.tenantId).toBe("anonymous");
  expect((await adopt(cookies, "init")).status).toBe(200);
  expect(await getSite(site.id)).toMatchObject({ ownerId: owner.id, tenantId: "init", anonOwnerId: null });
  expect((await (await adopt(cookies, "init")).json()).adopted).toBe(0);
});
it("rejects assignment to a nonmember both in storage and through the operator route", async () => {
  const owner = await person(), { site } = await createSite({ mode: "paste", html: "<html>unowned</html>" });
  await removeMembership(owner.id);
  expect(await claimSiteAudited(site.id, owner.id, {
    id: createId("audit"), siteId: site.id, versionId: null, action: "claim", editorKind: "admin", method: "api",
    actorUserId: null, actorAnonId: null, ip: null, userAgent: null,
  })).toBe(false);
  const request = api("", operator("rbac-assign-test"), { email: owner.email });
  expect((await assign(request, context(site))).status).toBe(403);
  expect((await getSite(site.id))?.ownerId).toBeNull();
});

it.each([["rbac-operator-test", true], ["wrong", false]] as const)("checks the bearer %s without Origin", (value, accepted) => {
  operator("rbac-operator-test");
  expect(csrfSafe(new Request(origin, { headers: { authorization: "Bearer " + value } }))).toBe(accepted);
});
it("hides browser ownership in a reusable anonymous preview key", async () => {
  const anonOwnerId = createId("secret-browser");
  const { site } = await createSite({ mode: "paste", html: "<html>private</html>" }, { anonOwnerId });
  await hide(site);
  const access = await authorizePreview(api("__Host-reslope_anon=" + anonOwnerId), site, null);
  expect(access).not.toBeNull();
  const payload = Buffer.from(access!.key!.split(".")[1], "base64url").toString();
  expect(payload).not.toContain(anonOwnerId);
  expect(await authorizePreview(api(), site, access!.key)).not.toBeNull();
});
it("redirects edit links to readable resources with no editing authority", async () => {
  const site = await (await person()).publish(), { token } = await link(site, "edit");
  const request = new Request(origin + "/api/preview/" + site.slug + "?share=" + token);
  const redirect = await preview(request, context(site));
  expect(redirect.status).toBe(307);
  const path = redirect.headers.get("location")!;
  expect(path).not.toContain(token);
  const resource = new Request(origin + path);
  expect(await resolveRole(resolveViewer(resource), site)).toBeNull();
  const content = await preview(resource, params({ slug: path.split("/")[3] }));
  expect(content.status).toBe(200);
  expect(await content.text()).toContain("one");
});

function signal() {
  let notify!: () => void;
  const wait = new Promise<void>(resolve => { notify = resolve; });
  return { notify, wait };
}
it("commits independent writes while another transaction rolls back", async () => {
  const owner = await person(), started = signal(), proceed = signal();
  const pending = rbacTransaction(async run => {
    await run("INSERT INTO tenants(id,name) VALUES('rolled-back','Temporary')");
    started.notify();
    await proceed.wait;
    throw new Error("deliberate rollback");
  });
  const failure = expect(pending).rejects.toThrow("deliberate rollback");
  await started.wait;
  const publication = owner.publish(), write = sql("INSERT INTO tenants(id,name) VALUES('independent-write','Committed')");
  proceed.notify();
  await failure;
  const site = await publication;
  await write;
  expect(await sql("SELECT id FROM tenants WHERE id='independent-write'")).toHaveLength(1);
  expect(await getSite(site.id)).not.toBeNull();
  expect(await sql("SELECT id FROM tenants WHERE id='rolled-back'")).toEqual([]);
});
it("sees uncommitted writes through implicit reads only until rollback", async () => {
  const rows = () => sql("SELECT id FROM tenants WHERE id='transaction-read'");
  await expect(rbacTransaction(async run => {
    await run("INSERT INTO tenants(id,name) VALUES('transaction-read','Temporary')");
    expect(await rows()).toHaveLength(1);
    throw new Error("rollback");
  })).rejects.toThrow("rollback");
  expect(await rows()).toEqual([]);
});

const grant = (site: Site, owner: Person, shareId: string | null) => ({
  userId: owner.id, versionId: site.currentVersionId, anonOwnerHash: null, fingerprint: "", shareId,
});
it("preserves preview identity privately and rejects changed tenants and bytes", async () => {
  const owner = await person(), site = await owner.publish(), fields = grant(site, owner, "secret-share-identity");
  const key = await mintScopedPreviewKey(site, fields);
  expect(await readScopedPreviewKey(key, site)).toMatchObject(fields);
  const bytes = Buffer.from(key.split(".")[1], "base64url");
  expect(bytes.toString()).not.toContain(owner.id);
  expect(bytes.toString()).not.toContain(fields.shareId);
  expect(await readScopedPreviewKey(key, { ...site, tenantId: "other" })).toBeNull();
  bytes[bytes.length - 1] ^= 1;
  expect(await readScopedPreviewKey("v3." + bytes.toString("base64url"), site)).toBeNull();
  vi.stubEnv("RESLOPE_PREVIEW_SIGNING_SECRET", "independent-preview-secret");
  expect(await readScopedPreviewKey(key, site)).not.toBeNull();
});
it("returns the same secret on twelve concurrent starts and after reopening storage", async () => {
  const secrets = await Promise.all(Array.from({ length: 12 }, () => previewSecret()));
  expect(new Set(secrets.map(entry => entry.secret)).size).toBe(1);
  expect(secrets[0].secret).toMatch(/^[a-f0-9]{64}$/);
  await closeDbForTests();
  expect(await previewSecret()).toEqual(secrets[0]);
});
it.each(["read", "rotate"])("denies a regular account the ability to %s the preview secret", async action => {
  const owner = await person();
  await owner.publish();
  const result = action === "read" ? await previewKey(owner.send()) : await rotateKey(owner.send({ revision: "fake" }));
  expect(result.status).toBe(401);
});
it("accepts one rotation per revision without including secrets in either response or the audit", async () => {
  const owner = await person(), site = await owner.publish(), headers = operator("preview-test-operator");
  const before = await previewSecret(), status = await previewKey(api("", headers));
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({ revision: before.revision, updatedAt: before.updatedAt });
  const fields = grant(site, owner, null), old = await mintScopedPreviewKey(site, fields);
  const rotate = () => rotateKey(api("", headers, { revision: before.revision }));
  const results = await Promise.all([rotate(), rotate()]);
  expect(results.map(row => row.status).sort()).toEqual([200, 409]);
  const after = await previewSecret();
  expect(after.secret).not.toBe(before.secret);
  for (const result of results) {
    const body = await result.text();
    for (const secret of [before.secret, after.secret]) expect(body).not.toContain(secret);
  }
  expect(await readScopedPreviewKey(old, site)).toBeNull();
  expect(await readScopedPreviewKey(await mintScopedPreviewKey(site, fields), site)).toMatchObject(fields);
  const log = await sql("SELECT * FROM admin_log WHERE target_id='preview-key'");
  expect(log).toHaveLength(1);
  expect(JSON.stringify(log)).not.toContain(after.secret);
  await closeDbForTests();
  expect(await previewSecret()).toEqual(after);
});

it.each(["details", "edit"])("returns 404 for a missing tenant during %s", async action => {
  const headers = operator("test-platform-operator"), tenant = params({ workspaceId: "missing" });
  const result = action === "details"
    ? await organizations.details(api("", headers), tenant)
    : await organizations.edit(api("", headers, { name: "Missing" }), tenant);
  expect(result.status).toBe(404);
});
it("reports a duplicate tenant separately from a missing user", async () => {
  const owner = await person(), headers = operator("test-platform-operator");
  const create = () => organizations.create(api("", headers, { slug: "duplicate", name: "Tenant", adminUserId: owner.id }));
  expect((await create()).status).toBe(201);
  expect((await create()).status).toBe(409);
  const missing = api("", headers, { email: "missing@example.com", role: "member" });
  const result = await organizations.changeMember(missing, params({ workspaceId: "init" }));
  expect(result.status).toBe(404);
  expect((await result.json()).code).toBe("user_not_found");
});
it("skips the removal audit for an absent binding", async () => {
  const owner = await person(), site = await owner.publish();
  operator("test-platform-operator");
  const request = new Request(origin + "/api/v1/artifacts/" + site.slug + "/collaborators?userId=absent", {
    method: "DELETE", headers: { cookie: owner.cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({ expectedRevision: 1 }),
  });
  expect((await revoke(request, params({ id: "absent" }))).status).toBe(404);
  expect(await sql("SELECT id FROM rbac_audit WHERE action='site.member.remove' AND target_id=$1", [site.id])).toEqual([]);
});

it("filters people by membership before applying the default search limit", async () => {
  const viewer = await person();
  await sql("INSERT INTO tenants(id,name) VALUES('picker','Picker')");
  await sql("DELETE FROM tenant_members WHERE user_id=$1", [viewer.id]);
  await sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES('picker',$1)", [viewer.id]);
  const add = (providerSubject: string, displayName: string) => upsertUser({ authProvider: "test", providerSubject, displayName });
  const wanted = await add("picker-target", "Picker target");
  await sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES('picker',$1)", [wanted.id]);
  for (let n = 0; n < 55; n++) {
    const outsider = await add("picker-outsider-" + n, "Picker outsider");
    await sql("UPDATE users SET last_login_at=$1 WHERE id=$2", [Date.now() + 1000, outsider.id]);
  }
  const result = await search(new Request(origin + "/api/v1/users/search?q=Picker", { headers: { cookie: viewer.cookie } }));
  expect(result.status).toBe(200);
  expect((await result.json()).users.map((row: { id: string }) => row.id)).toEqual([wanted.id]);
});

it("records a managed write and first read, rechecking the stream silently after membership changes", async () => {
  const owner = await person(), target = await person(), manager = await person(), site = await owner.publish();
  await manager.manage();
  const request = api(manager.cookie, reason("Support request"), { email: target.email });
  const events = (action: string) => sql("SELECT id FROM rbac_audit WHERE action=$1 AND target_id=$2", [action, site.id]);
  expect((await grantMember(request, context(site))).status).toBe(200);
  expect(await events("authorization.grant")).toHaveLength(1);
  expect(await canReadSite(request, site)).toBe(true);
  for (let n = 0; n < 3; n++) expect(await canReadSite(request, site, undefined, false)).toBe(true);
  expect(await events("site.read")).toHaveLength(1);
  await removeMembership(manager.id);
  await updateSiteVisibility(site.id, "private");
  expect(await canReadSite(request, { ...site, visibility: "private" }, undefined, false)).toBe(false);
});
it("avoids duplicate administrator reads when filtering versions", async () => {
  const owner = await person(), reviewer = await person(), site = await hide(await owner.publish());
  const audit = vi.spyOn(admin, "recordAdminRead");
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", reviewer.email);
  expect(await canReadSite(reviewer.send(), site)).toBe(true);
  audit.mockClear();
  const accepts = await readableVersionFilter(reviewer.send(), site);
  expect(audit).not.toHaveBeenCalled();
  expect(accepts(site.currentVersionId)).toBe(true);
  const log = await listAdminLog({ targetId: site.id, limit: 100 });
  expect(log.filter(row => row.action === "site.view")).toHaveLength(1);
});
it("audits a management preview once across the page and its resources", async () => {
  const owner = await person(), manager = await person(), site = await hide(await owner.publish());
  await manager.manage();
  const request = api(manager.cookie, reason("Support investigation"));
  const log = () => sql("SELECT action FROM rbac_audit WHERE target_id=$1 AND actor_id=$2", [site.id, manager.id]);
  const page = await authorizePreview(request, site, null);
  expect(page).not.toBeNull();
  expect(await log()).toEqual([{ action: "site.read" }]);
  expect(await authorizePreview(api(), site, page!.key)).not.toBeNull();
  expect(await log()).toEqual([{ action: "site.read" }]);
});
it("records an operator preview as a read", async () => {
  const site = await hide(await (await person()).publish());
  const request = api("", operator("audit-preview-operator"));
  expect(await authorizePreview(request, site, null)).not.toBeNull();
  expect(await sql("SELECT action FROM rbac_audit WHERE target_id=$1", [site.id])).toEqual([{ action: "site.read" }]);
});

const index = (zip: Uint8Array) => new TextDecoder().decode(unzipSync(zip)["index.html"]);
it("exports the selected historical bytes but rejects another site's version", async () => {
  const owner = await person(), site = await owner.publish(), other = await owner.publish();
  await owner.edit(site, "<html>new content</html>");
  const snapshot = (await exportSiteZip(site.slug, site.currentVersionId))!;
  expect(snapshot.versionId).toBe(site.currentVersionId);
  expect(index(snapshot.bytes)).toContain("one");
  expect(await exportSiteZip(site.slug, other.currentVersionId)).toBeNull();
});

async function snapshots() {
  const owner = await person(), manager = await person(), reader = await person();
  const site = await owner.publish(), other = await owner.publish();
  const latest = async () => (await getSite(site.id))!.currentVersionId;
  const original = site.currentVersionId, foreign = other.currentVersionId;
  const get = (who: Person, version = original, headers = {}) => download(
    new Request(origin + "/api/v1/artifacts/" + site.slug + "/export?version=" + version,
      { headers: { cookie: who.cookie, ...headers } }), context(site));
  await owner.edit(site, "<html>second</html>");
  const enable = () => vi.stubEnv("RESLOPE_ADMIN_EMAILS", manager.email);
  const exports = () => sql("SELECT * FROM rbac_audit WHERE target_id=$1 AND action=$2", [site.id, "site.source.export"]);
  const notes = (value: string, fields = "*") =>
    sql("SELECT " + fields + " FROM rbac_audit WHERE target_id=$1 AND reason=$2", [site.id, value]);
  const takeDown = () => sql("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), site.id]);
  return { owner, manager, reader, site, get, original, foreign, latest, enable, exports, notes, takeDown };
}
const unusableReasons = [undefined, "", "   ", "x".repeat(501)];
const reasonHeaders = (value?: string) => value === undefined ? {} : reason(value);
it("leaves ordinary downloads and refusals on one site out of the export audit", async () => {
  const { get, owner, manager, original, foreign, reader, latest, enable, exports } = await snapshots();
  const response = await get(owner);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-artifact-version")).toBe(original);
  expect(response.headers.get("content-disposition")).toContain("attachment;");
  expect(index(new Uint8Array(await response.arrayBuffer()))).toContain("one");
  expect((await get(reader)).status).toBe(404);
  expect((await get(reader, await latest())).status).toBe(200);
  expect((await get(owner, foreign)).status).toBe(404);
  enable();
  for (const value of unusableReasons) expect((await get(manager, original, reasonHeaders(value))).status).toBe(404);
  expect(await exports()).toHaveLength(0);
});
it.each(unusableReasons)("denies an administrative download with reason %j", async value => {
  const { get, manager, original, exports, enable } = await snapshots();
  enable();
  expect((await get(manager, original, reasonHeaders(value))).status).toBe(404);
  expect(await exports()).toHaveLength(0);
});
it("audits successful management exports after takedown using the decoded reason", async () => {
  const { get, owner, manager, original, exports, notes, takeDown, enable } = await snapshots();
  enable();
  await takeDown();
  expect((await get(owner)).status).toBe(200);
  expect((await get(manager, original, reason("  Support export  "))).status).toBe(200);
  const rows = await exports();
  expect(rows).toHaveLength(1);
  expect(rows[0].reason).toBe("Support export");
  const headers = managementReasonHeaders("支持导出\r\n工单确认 ✅");
  expect((await get(manager, original, headers)).status).toBe(200);
  const decoded = "支持导出 工单确认 ✅";
  expect(await notes(decoded, "action,reason")).toEqual([{ action: "site.source.export", reason: decoded }]);
});
it("does not record a foreign export as a management action", async () => {
  const { get, manager, foreign, enable, takeDown, notes } = await snapshots();
  enable();
  await takeDown();
  const label = "Rejected version export";
  expect((await get(manager, foreign, managementReasonHeaders(label))).status).toBe(404);
  expect(await notes(label)).toHaveLength(0);
});
it("distinguishes an ordinary read from a download with an oversized encoded reason", async () => {
  const { manager, site, get, original, notes, enable, takeDown } = await snapshots();
  enable();
  await takeDown();
  const label = "Normal administrative read";
  await getReadableView(api(manager.cookie, managementReasonHeaders(label)), site.slug);
  expect(await notes(label, "action")).toEqual([{ action: "site.read" }]);
  expect((await get(manager, original, managementReasonHeaders("中".repeat(501)))).status).toBe(404);
});
it("permits an owner export without an override audit until deletion", async () => {
  const { get, owner, site, original, notes, takeDown, enable } = await snapshots();
  enable();
  await takeDown();
  const label = "Owner export";
  expect((await get(owner, original, managementReasonHeaders(label))).status).toBe(200);
  expect(await notes(label)).toHaveLength(0);
  await sql("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect((await get(owner)).status).toBe(404);
});
