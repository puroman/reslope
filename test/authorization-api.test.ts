import { afterEach, expect, it } from "vitest";
import { closeDbForTests, rbacQuery as query } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import { upsertUser } from "@/lib/db-accounts";
import { createSite, editSite } from "@/lib/sites";
import { getSite } from "@/lib/db-sites";
import { createShare } from "@/lib/db-shares";
import { mintSession } from "@/lib/session";
import { putTenantAdmin } from "@/lib/role-bindings";
import { accountSiteRole, changeTenantMember } from "@/lib/rbac-access";
import { resolveAuthority, resolveViewer, requirePermission } from "@/lib/authz";
import { canReadVersion, hashToken } from "@/lib/share";
import { authorizePreview } from "@/lib/preview-access";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { resolveCommentAccess } from "@/lib/comments/access";
import * as bindings from "@/lib/application/account/bindings";
import { GET as roles } from "@/lib/application/account/authorization-roles";
import { GET as resources } from "@/lib/application/account/authorization-resources";
import { GET as subjects } from "@/lib/application/account/authorization-subjects";
import { putUserSiteRole } from "./site-role";

afterEach(closeDbForTests);
const origin = "https://authorization.example";
const address = origin + "/api/v1/authorization/bindings";
const target = (id: string) => ({ params: Promise.resolve({ id }) });
const ids = (rows: { id: string }[]) => rows.map(row => row.id);
const everyone = { type: "everyone" };
const reader = (id: string) => ({ type: "user", id });
function request(cookie = "", suffix = "", method = "GET", data?: object) {
  return new Request(address + suffix, { method, body: JSON.stringify(data),
    headers: { origin, "content-type": "application/json", cookie } });
}

async function identity() {
  const user = await upsertUser({ authProvider: "authorization-test", providerSubject: createId("actor"),
    email: createId("email") + "@example.com", emailVerified: true });
  const { session, cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, email: user.email!, session, cookie: cookie.split(";")[0] };
}
type Person = Awaited<ReturnType<typeof identity>>;
async function workspace() {
  const owner = await identity(), member = await identity(), outsider = await identity();
  const { site } = await createSite({ mode: "paste", html: "<p>Restricted</p>" }, { ownerId: owner.id });
  await query("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  site.visibility = "private";
  await query("DELETE FROM tenant_members WHERE user_id=$1", [outsider.id]);
  const resource = { type: "site", id: site.id }, filter = "?resourceType=site&resourceId=" + site.id;
  const list = (who: Person) => request(who.cookie, filter);
  const role = (who = member) => accountSiteRole(site, who.session);
  const grant = (subject: object, roleId = "viewer", cookie = owner.cookie) =>
    bindings.POST(request(cookie, "", "POST", { resource, subject, roleId }));
  const assign = (role: "viewer" | "editor" | "admin", who = member) => putUserSiteRole(query, site.id, who.id, role, owner.id);
  const audit = () => query("SELECT id FROM rbac_audit WHERE target_id=$1 AND action LIKE 'authorization.%'", [site.id]);
  const remove = (id: string, revision: number, who = owner) =>
    bindings.DELETE(request(who.cookie, "", "DELETE", { expectedRevision: revision }), target(id));
  return { owner, member, outsider, site, resource, filter, list, role, grant, assign, audit, remove };
}

it("records creation, a single successful concurrent edit and removal", async () => {
  const w = await workspace();
  const created = await w.grant(reader(w.member.id));
  expect(created.status).toBe(200);
  const { id, revision } = await created.json();
  expect(await w.role()).toBe("viewer");
  const list = await bindings.GET(w.list(w.owner));
  expect(list.headers.get("cache-control")).toContain("no-store");
  expect((await list.json()).bindings).toHaveLength(1);
  const change = () => bindings.PATCH(request(w.owner.cookie, "", "PATCH", { roleId: "commenter", expectedRevision: revision }), target(id));
  const results = await Promise.all([change(), change()]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  expect(await w.role()).toBe("commenter");
  expect((await w.remove(id, 2)).status).toBe(200);
  expect(await w.role()).toBeNull();
  expect(await w.audit()).toHaveLength(3);
});

it.each(["outsider", "foreign tenant", "owner", "global admin", "wildcard"])("rejects the invalid binding for %s", async kind => {
  const w = await workspace();
  const invalid: Record<string, [object, string]> = {
    outsider: [reader(w.outsider.id), "viewer"],
    "foreign tenant": [{ type: "tenant", id: "foreign" }, "viewer"],
    owner: [reader(w.owner.id), "editor"],
    "global admin": [everyone, "site-admin"],
    wildcard: [{ ...everyone, id: "*" }, "viewer"],
  };
  expect((await w.grant(...invalid[kind])).status).toBe(400);
});
it("answers about an artifact or a role that somebody cannot see as about one that does not exist", async () => {
  const w = await workspace(), { id } = await (await w.grant(reader(w.member.id))).json(), stranger = await identity();
  await putTenantAdmin(query, "init", w.owner.id, true, null);
  const [{ id: admin }] = await query("SELECT id FROM role_bindings WHERE resource_tenant_id='init' AND subject_user_id=$1", [w.owner.id]);
  const read = async (answer: Promise<Response>) => { const { status } = await answer; return [status, await (await answer).text()]; };
  const missing = [404, JSON.stringify({ error: "Resource not found" })];
  for (const { cookie } of [w.outsider, stranger, { cookie: "" }]) {
    for (const filter of [w.filter, "?resourceType=site&resourceId=nothing"]) for (const get of [bindings.GET, roles, subjects])
      expect(await read(get(request(cookie, filter + "&subjectType=user")))).toEqual(missing);
    for (const resource of [w.resource, { type: "site", id: "nothing" }])
      expect(await read(bindings.POST(request(cookie, "", "POST", { resource, subject: everyone, roleId: "viewer" })))).toEqual(missing);
    for (const role of [id, String(admin), "nothing"]) {
      expect(await read(bindings.DELETE(request(cookie, "", "DELETE", { expectedRevision: 1 }), target(role)))).toEqual(missing);
      expect(await read(bindings.PATCH(request(cookie, "", "PATCH", { roleId: "editor", expectedRevision: 1 }), target(role)))).toEqual(missing);
    }
  }
  await query("UPDATE sites SET taken_down_at=1 WHERE id=$1", [w.site.id]);
  for (const get of [bindings.GET, roles, subjects]) expect(await read(get(request(w.outsider.cookie, w.filter + "&subjectType=user")))).toEqual(missing);
  expect(await read(w.remove(id, 1, w.outsider))).toEqual(missing);
  expect((await bindings.GET(w.list(w.owner))).status).toBe(200);
  await query("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [w.site.id]);
  // Who can open the artifact knows that it exists.
  expect((await bindings.GET(w.list(w.member))).status).toBe(403);
  expect((await w.remove(id, 1, w.member)).status).toBe(403);
  expect((await w.remove(id, 1)).status).toBe(200);
});

it("combines personal, tenant and global rights and invalidates a removed global grant", async () => {
  const w = await workspace(), { member, outsider, site } = w;
  expect((await w.grant(reader(member.id), "viewer")).status).toBe(200);
  expect((await w.grant({ type: "tenant", id: site.tenantId }, "editor")).status).toBe(200);
  expect((await w.grant(everyone, "commenter")).status).toBe(200);
  expect(await w.role(member)).toBe("editor");
  expect(await w.role(outsider)).toBe("commenter");
  expect((await resolveAuthority(resolveViewer(request()), site)).role).toBe("viewer");
  expect(await canReadVersion(request(), site, site.currentVersionId, null)).toBe(true);
  const key = (await authorizePreview(request(), site, null))?.key;
  expect(key).toBeTruthy();
  expect(await authorizePreview(request(), site, key!)).not.toBeNull();
  await query("DELETE FROM role_bindings WHERE subject_type='everyone'");
  expect(await authorizePreview(request(), site, key!)).toBeNull();
});

async function revisions(content = "<p>New</p>") {
  const { site, owner, member, assign } = await workspace();
  const previous = site.currentVersionId;
  await editSite(site.slug, { content }, {
    actor: { kind: "user", userId: owner.id, anonId: null }, ip: null, userAgent: null, method: "api",
  });
  const current = (await getSite(site.id))!;
  const visit = (suffix: string) => new Request(origin + suffix, { headers: { cookie: member.cookie } });
  async function link(mode: "edit" | "view") {
    await assign("viewer");
    const token = createId("share");
    await createShare({ id: createId("shr"), siteId: site.id, mode, policy: "public", createdBy: owner.id,
      tokenHash: hashToken(token), passcodeHash: null, expiresAt: null, createdAnonId: null,
      label: mode === "edit" ? "edit" : null, versionId: mode === "edit" ? null : previous });
    return token;
  }
  return { current, previous, member, assign, visit, link };
}

it.each(["history", "resource key", "export"])("removes %s on downgrade from editor to viewer", async right => {
  const { previous, current, member, assign, visit } = await revisions();
  await assign("editor");
  const req = visit("/preview?v=" + previous);
  const key = (await authorizePreview(req, current, null))?.key;
  expect(key).toBeTruthy();
  await assign("viewer");
  if (right === "history") expect(await canReadVersion(request(member.cookie), current, previous, member.session)).toBe(false);
  if (right === "resource key") expect(await authorizePreview(req, current, key!)).toBeNull();
  if (right === "export") await expect(requirePermission(request(member.cookie), current, "site.source.export", member.session)).rejects.toThrow();
});
it("adds editing to a viewer without exposing history", async () => {
  const { member, visit, link, previous, current } = await revisions();
  const req = visit("/?share=" + await link("edit"));
  expect((await resolveAuthority(resolveViewer(req, member.session), current)).role).toBe("editor");
  expect(await canReadVersion(req, current, previous, member.session)).toBe(false);
});
it("retains direct access to the current version alongside a pinned link", async () => {
  const { current, link, visit } = await revisions("<p>Current</p>");
  const req = visit("/preview?share=" + await link("view") + "&v=" + current.currentVersionId);
  const grant = await authorizePreview(req, current, null);
  expect(grant?.versionId).toBe(current.currentVersionId);
  expect(await authorizePreview(new Request(origin), current, grant!.key)).not.toBeNull();
});

it("lets a commenter contribute under members but honors off", async () => {
  const { member, grant, site } = await workspace();
  await grant(reader(member.id), "commenter");
  const canPost = async () => describeCommentPermissions(await resolveCommentAccess(request(member.cookie), site, {
    siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" },
  }, member.session)).canCreate;
  await query("INSERT INTO site_comment_settings(site_id,main_policy,updated_at) VALUES($1,'members',1) ON CONFLICT(site_id) DO UPDATE SET main_policy='members'", [site.id]);
  expect(await canPost()).toBe(true);
  await query("UPDATE site_comment_settings SET main_policy='off' WHERE site_id=$1", [site.id]);
  expect(await canPost()).toBe(false);
});

async function join(id: string, name: string, user: Person) {
  await query("INSERT INTO tenants(id,name) VALUES($1,$2)", [id, name]);
  await query("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [id, user.id]);
}
it("does not reinstate personal bindings on rejoining", async () => {
  const { member, owner, grant, role } = await workspace();
  await putTenantAdmin(query, "init", owner.id, true, null);
  await grant(reader(member.id), "editor");
  const destination = createId("destination");
  await join(destination, "Destination", member);
  await query("UPDATE users SET tenant_id=$1 WHERE id=$2", [destination, member.id]);
  await changeTenantMember(request(owner.cookie), "init", member.id, null);
  expect(await query("SELECT id FROM role_bindings WHERE subject_user_id=$1", [member.id])).toHaveLength(0);
  await changeTenantMember(request(owner.cookie), "init", member.id, "member", "add");
  expect(await role()).toBeNull();
});
it("rejects removal of a tenant's only administrator who also runs another tenant", async () => {
  const { owner, remove } = await workspace(), id = createId("isolated");
  await join(id, "Last administrator", owner);
  for (const tenant of ["init", id]) await putTenantAdmin(query, tenant, owner.id, true, null);
  const [row] = await query("SELECT id,revision FROM role_bindings WHERE resource_tenant_id=$1", [id]);
  expect((await remove(String(row.id), Number(row.revision))).status).toBe(400);
});
it("offers delegated roles in order and blocks delegation of site administration", async () => {
  const w = await workspace(), { member, owner } = w;
  await w.grant(reader(member.id), "site-admin");
  expect(ids((await (await roles(w.list(member))).json()).roles)).toEqual(["viewer", "commenter", "editor"]);
  expect((await w.grant({ type: "tenant", id: "init" }, "site-admin", member.cookie)).status).toBe(403);
  expect((await resources(request(member.cookie))).status).toBe(200);
  expect(ids((await (await subjects(w.list(owner))).json()).subjects)).not.toContain(w.outsider.id);
});
it("matches the email and title as literal search terms", async () => {
  const { member, owner, filter, site } = await workspace();
  const search = (prefix: string, term: string) => request(owner.cookie, prefix + encodeURIComponent(term));
  const people = await subjects(search(filter + "&q=", member.email));
  expect(ids((await people.json()).subjects)).toContain(member.id);
  await query("UPDATE sites SET title='100%_report!' WHERE id=$1", [site.id]);
  const results = await resources(search("?q=", "100%_report!"));
  expect(ids((await results.json()).resources)).toContain(site.id);
});

it("revokes dormant grants while reserving admin removal for the owner", async () => {
  const { member, assign, remove, site } = await workspace(), admin = await identity();
  await assign("admin", admin);
  const grants = (columns: string) => query("SELECT " + columns + " FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2", [site.id, member.id]);
  for (const role of ["editor", "admin"] as const) {
    await assign(role);
    await query("UPDATE users SET disabled_at=1 WHERE id=$1", [member.id]);
    const [binding] = await grants("id,revision");
    const revoke = (who?: Person) => remove(String(binding.id), Number(binding.revision), who);
    if (role === "admin") expect((await revoke(admin)).status).toBe(403);
    expect((await revoke()).status).toBe(200);
    expect(await grants("id")).toHaveLength(0);
    await query("UPDATE users SET disabled_at=NULL WHERE id=$1", [member.id]);
    const { session } = await mintSession(new Request(origin), member.id);
    expect(await accountSiteRole(site, session)).toBeNull();
  }
  expect(await query("SELECT id FROM rbac_audit WHERE target_id=$1 AND action='authorization.revoke'", [site.id])).toHaveLength(2);
});

it("records each managed read once, apart from owner access and mutations", async () => {
  const { site, member, owner, resource, list, filter, audit, assign } = await workspace();
  await putTenantAdmin(query, site.tenantId, member.id, true, owner.id);
  const reason = (req: Request) => {
    req.headers.set("X-Management-Reason", "Review access");
    return req;
  };
  const events = () => query("SELECT * FROM rbac_audit WHERE target_id=$1 AND action='site.management'", [site.id]);
  expect((await bindings.GET(list(owner))).status).toBe(200);
  expect(await events()).toHaveLength(0);
  for (const handler of [bindings.GET, subjects, roles]) {
    expect((await handler(reason(request(member.cookie, filter + "&subjectType=user")))).status).toBe(200);
  }
  const reads = await events();
  expect(reads).toHaveLength(3);
  expect(JSON.stringify(reads)).toContain("Review access");
  expect(JSON.stringify(reads)).toContain(member.id);
  const body = { resource, subject: everyone, roleId: "viewer" };
  expect((await bindings.POST(reason(request(member.cookie, filter, "POST", body)))).status).toBe(200);
  expect(await events()).toHaveLength(3);
  expect(await audit()).toHaveLength(1);
  await assign("editor");
  expect((await resolveAuthority(resolveViewer(reason(list(member)), member.session), site)).source).toBe("management");
  await putTenantAdmin(query, site.tenantId, owner.id, true, owner.id);
  expect((await resolveAuthority(resolveViewer(reason(request(owner.cookie)), owner.session), site)).source).toBe("account");
});
