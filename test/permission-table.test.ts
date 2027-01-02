import { afterEach, expect, it, vi } from "vitest";
import { sharingAudiences } from "@reslope/contracts/sharing-policy";
import { resolveAuthority, resolveViewer, permissionsForRole } from "@/lib/authz";
import { closeDbForTests, rbacQuery as query } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare, getShare } from "@/lib/db-shares";
import { setMainLink } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import type { ResourceRole } from "@/lib/rbac";
import { authorityPermissions, putTenantAdmin, rolePermissions } from "@/lib/role-bindings";
import { mintSession } from "@/lib/session";
import { buildPasscodeCookie, hashPasscode, hashToken, readAccess } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { SHARE_POLICIES, type Session, type Site } from "@/lib/types";
import { putUserSiteRole } from "./site-role";

afterEach(async () => { vi.unstubAllEnvs(); await closeDbForTests(); });
const url = "https://access.example";
const request = new Request(url);
async function account() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("user") });
  return (await mintSession(request, user.id)).session;
}

const viewer = ["site.read", "site.data.read"];
const commenter = [...viewer, "comment.read", "comment.create", "comment.reply", "comment.editOwn", "comment.deleteOwn", "comment.resolveOwn"];
const editLink = [...commenter, "site.content.edit", "site.data.write", "site.source.export", "site.history.read", "comment.resolve"];
const editor = [...editLink, "site.rename", "site.version.rollback", "site.version.official.manage", "site.lifecycle.manage",
  "site.sharing.manage", "site.members.manage", "site.audit.read", "comment.moderate", "comment.aggregate"];
const siteAdmin = [...editor, "site.publish"];
const owner = [...siteAdmin, "site.admins.manage", "site.delete", "site.owner.transfer"];
const manager = [...owner, "site.create", "tenant.manage", "tenant.members.manage"];
const grants: Record<ResourceRole, string[]> = {
  viewer, commenter, editor, owner, "site-admin": siteAdmin, "tenant-admin": manager,
  "tenant-member": ["site.create", "site.data.read", "site.data.write"],
  "platform-admin": [...manager, "platform.users.manage", "platform.tenants.manage"],
};

it("records all grants, including what a temporary editor lacks", async () => {
  for (const role of Object.keys(grants) as ResourceRole[]) {
    expect((await rolePermissions(role)).sort(), role).toEqual([...grants[role]].sort());
  }
  expect((await authorityPermissions({ role: "editor", source: "share" })).sort()).toEqual([...editLink].sort());
  const mayEdit = ["site.content.edit", "site.source.export"];
  expect((await authorityPermissions({ role: "commenter", source: "main", viewerEdit: true })).sort()).toEqual([...commenter, ...mayEdit].sort());
  expect((await authorityPermissions({ role: null, source: "none", viewerEdit: true })).sort()).toEqual(mayEdit);
});

async function decision(site: Site, session: Session | null, req = request) {
  const person = resolveViewer(req, session);
  const authority = await resolveAuthority(person, site);
  const read = await readAccess(req, site, session, false, authority);
  const rights = permissionsForRole(person, site, await authorityPermissions(authority));
  return [authority.role, authority.source, read, rights.canEditContent, rights.canManageGrants];
}
const closed = [null, "none", null, false, false];

it("checks each account role before and after disabling the account, tenant or artifact", async () => {
  const creator = await account();
  const { site } = await createSite({ mode: "paste", html: "test" }, { ownerId: creator.userId });
  site.visibility = "private";
  await query("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "permission-test");
  const operator = new Request(url, { headers: { authorization: "Bearer permission-test" } });
  expect(await decision({ ...site, takenDownAt: 1 }, null, operator)).toEqual(["platform-admin", "operator", "capability", true, true]);
  expect(await decision({ ...site, deletedAt: 1 }, null, operator)).toEqual(closed);
  const oversight = new Request(url, { headers: { "x-management-reason": "support" } });
  for (const role of ["viewer", "commenter", "editor", "site-admin", "owner", "tenant-admin", "tenant-member"] as const) {
    const user = role === "owner" ? creator : await account();
    if (role === "tenant-admin") await putTenantAdmin(query, site.tenantId, user.userId, true, null);
    else if (role !== "tenant-member" && role !== "owner") await putUserSiteRole(query, site.id, user.userId, role, null);
    const check = (target = site) => decision(target, user, role === "tenant-admin" ? oversight : request);
    const direct = role === "tenant-admin" ? ["management", "admin"] : ["account", "capability"];
    const writes = !["viewer", "commenter"].includes(role);
    expect(await check(), role).toEqual(role === "tenant-member" ? closed : [role, ...direct, writes, writes]);
    expect(await check({ ...site, takenDownAt: 1 }), role).toEqual(role === "tenant-member" ? closed : [role, ...direct, false, false]);
    expect(await check({ ...site, deletedAt: 1 }), role).toEqual(closed);
    await query("UPDATE tenants SET disabled_at=1 WHERE id=$1", [site.tenantId]);
    expect(await check(), role).toEqual(closed);
    await query("UPDATE tenants SET disabled_at=NULL WHERE id=$1", [site.tenantId]);
    await query("UPDATE users SET disabled_at=1 WHERE id=$1", [user.userId]);
    expect(await check(), role).toEqual(closed);
    await query("UPDATE users SET disabled_at=NULL WHERE id=$1", [user.userId]);
  }
});

it("records signed-in and anonymous access for every main audience and share policy", async () => {
  const creator = await account(), member = await account();
  const { site } = await createSite({ mode: "paste", html: "test" }, { ownerId: creator.userId });
  site.visibility = "private";
  await query("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  for (const audience of sharingAudiences) {
    const visibility = audience === "public" ? "public" : audience === "anyone" ? "unlisted" : "private";
    const open = visibility === "private" ? closed : [null, "none", "public", false, false];
    const signedIn = visibility === "private" ? closed : [null, "none", "public", true, false];
    for (const comments of [0, 1]) {
      await setMainLink(query, site, { audience, comments: !!comments }, { source: "manual", sourceId: null }, { userId: creator.userId });
      const team = [comments ? "commenter" : "viewer", "main", "public", true, false];
      expect(await decision({ ...site, visibility }, member), audience).toEqual(["tenant", "login"].includes(audience) ? team : signedIn);
      expect(await decision({ ...site, visibility }, null), audience).toEqual(open);
    }
  }
  await setMainLink(query, site, { audience: "private", comments: false }, { source: "manual", sourceId: null }, { userId: creator.userId });
  for (const policy of SHARE_POLICIES) for (const mode of ["view", "comment", "edit"] as const) {
    const token = createId("token"), id = createId("link");
    await createShare({ id, siteId: site.id, policy, mode, tokenHash: hashToken(token), versionId: null,
      passcodeHash: policy === "passcode" ? hashPasscode("1234") : null, label: null, createdBy: creator.userId, createdAnonId: null, expiresAt: null });
    const req = new Request(url, { headers: { "x-artifact-share": token } });
    const admitted = (edit: boolean) => [edit ? "editor" : mode === "comment" ? "commenter" : "viewer", "share", "share", edit, false];
    expect(await decision(site, member, req), policy).toEqual(["public", "login"].includes(policy) ? admitted(mode === "edit") : closed);
    expect(await decision(site, null, req), policy).toEqual(policy === "public" ? admitted(false) : closed);
    if (policy === "people") await query("INSERT INTO share_grants(share_id,user_id,granted_at) VALUES($1,$2,1)", [id, member.userId]);
    if (policy === "passcode") req.headers.set("cookie", (await buildPasscodeCookie(req, (await getShare(id))!)).split(";")[0]);
    expect(await decision(site, member, req), policy).toEqual(admitted(mode === "edit"));
    await query("UPDATE site_shares SET version_id=$2 WHERE id=$1", [id, site.currentVersionId]);
    expect(await decision(site, member, req), policy).toEqual(admitted(false));
    await query("UPDATE site_shares SET expires_at=1 WHERE id=$1", [id]);
    expect(await decision(site, member, req)).toEqual(closed);
    await query("UPDATE site_shares SET expires_at=NULL,revoked_at=1 WHERE id=$1", [id]);
    expect(await decision(site, member, req)).toEqual(closed);
  }
});
