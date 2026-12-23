import { afterEach, expect, it } from "vitest";
import { closeDbForTests, rbacQuery as sql } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { listAudienceExcludedUserIds, listSiteSummaries, listSitesForCollaborator } from "@/lib/db-sites";
import { resolveAuthority, resolveViewer } from "@/lib/authz";
import { accountSiteRole } from "@/lib/rbac-access";
import { databaseRoleAllows } from "@/lib/role-bindings";
import { canReadVersion } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { createId } from "@/lib/metadata-model";
import { ROLE_PERMISSIONS } from "./role-catalog";
import { putUserSiteRole } from "./site-role";
import { updateSiteVisibility } from "./fixtures/stored";

afterEach(closeDbForTests);

async function privatePage() {
  const person = () => upsertUser({ authProvider: "test", providerSubject: createId("reader") });
  const owner = await person(), { id: userId } = await person();
  const { site } = await createSite({ mode: "paste", html: "<h1>Notebook</h1>" }, { ownerId: owner.id });
  await updateSiteVisibility(site.id, "private");
  site.visibility = "private";
  const grant = (subject: "everyone" | "tenant", role = "editor") => sql(
    `INSERT INTO role_bindings(id,resource_type,resource_site_id,subject_type,subject_tenant_id,role_id,created_at,updated_at)
     VALUES($1,'site',$2,$3,$4,$5,1,1)`, [createId("grant"), site.id, subject, subject === "tenant" ? site.tenantId : null, role]);
  const invite = () => putUserSiteRole(sql, site.id, userId, "editor", null);
  const role = () => accountSiteRole(site, { userId });
  const request = new Request("https://read.example");
  const readable = () => canReadVersion(request, site, site.currentVersionId, null);
  return { site, userId, role, invite, grant, readable, request };
}

it("rejects writes to the retired membership table", async () => {
  const { site, userId, role } = await privatePage();
  await expect(sql("INSERT INTO site_members(site_id,user_id,role,granted_at) VALUES($1,$2,'admin',1)", [site.id, userId])).rejects.toThrow();
  expect(await role()).toBeNull();
});

it("withdraws an editor binding on loss of tenant membership", async () => {
  const { invite, role, userId } = await privatePage();
  await invite();
  expect(await role()).toBe("editor");
  await sql("DELETE FROM tenant_members WHERE user_id=$1", [userId]);
  expect(await role()).toBeNull();
});

it("rejects a binding without the named user and site", async () => {
  await expect(sql(`INSERT INTO role_bindings(id,subject_type,resource_type,role_id,created_at,updated_at)
    VALUES('bad','user','site','editor',1,1)`)).rejects.toThrow();
});

it("matches the complete reference catalog after migration", async () => {
  for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    const rows = await sql("SELECT permission_code FROM role_permissions WHERE role_id=$1", [role]);
    const grants = rows.map(row => row.permission_code).sort();
    expect(grants, role).toEqual([...permissions].sort());
    if (role === "editor") expect(grants).toContain("site.content.edit");
  }
});

it("sees an export permission disappear without restarting", async () => {
  const { role, invite } = await privatePage();
  await invite();
  const canExport = async () => databaseRoleAllows(await role(), "site.source.export");
  expect(await canExport()).toBe(true);
  const pair = ["editor", "site.source.export"];
  await sql("DELETE FROM role_permissions WHERE role_id=$1 AND permission_code=$2", pair);
  try { expect(await canExport()).toBe(false); }
  finally { await sql("INSERT INTO role_permissions(role_id,permission_code) VALUES($1,$2)", pair); }
});

it("limits a signed-out visitor to reading under an everyone commenter grant", async () => {
  const { site, grant, request, readable } = await privatePage();
  await grant("everyone", "commenter");
  expect((await resolveAuthority(resolveViewer(request), site)).role).toBe("viewer");
  expect(await readable()).toBe(true);
});

it("keeps a broad editor grant out of discovery and collaborator lists", async () => {
  const { site, grant, userId, role } = await privatePage();
  await grant("everyone");
  expect(await role()).toBe("editor");
  for (const list of [await listSiteSummaries({ userId }), await listSitesForCollaborator(userId)]) {
    expect(list.map(row => row.slug)).not.toContain(site.slug);
  }
});

it("ends broad access at takedown", async () => {
  const { site, grant, role, readable } = await privatePage();
  await grant("everyone");
  await sql("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id]);
  site.takenDownAt = 1;
  expect(await role()).toBeNull();
  expect(await readable()).toBe(false);
});

it("excludes named collaborators alone from audience counts", async () => {
  const { grant, invite, site, userId } = await privatePage();
  await grant("everyone");
  await grant("tenant");
  expect(await listAudienceExcludedUserIds(site.id)).toEqual([]);
  await invite();
  expect(await listAudienceExcludedUserIds(site.id)).toEqual([userId]);
});
