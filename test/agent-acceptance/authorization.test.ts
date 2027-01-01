import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { INIT_TENANT } from "@/lib/rbac";
import { putTenantAdmin } from "@/lib/role-bindings";
import { member, open } from "../remote-mcp/session";

async function shelf() {
  const owner = await member("author"), reader = await member("reader");
  const { slug } = await owner.ok("publish", { title: "Estuary field notes", html: "<h1>Marsh orchids</h1>", share: false });
  return { owner, reader, slug };
}

it("finds a colleague, gives a role, changes it and takes it away through MCP", async () => {
  const { owner, reader, slug } = await shelf();
  await reader.refused("read", { slug });
  expect((await owner.ok("access_managed", { query: "estuary" })).resources).toMatchObject([{ slug }]);
  const { roles } = await owner.ok("access_roles", { slug });
  expect(roles.map((role: { id: string }) => role.id)).toEqual(["viewer", "commenter", "editor", "site-admin"]);
  const { subjects } = await owner.ok("access_candidates", { slug, query: "reader@" });
  expect(subjects).toMatchObject([{ id: reader.userId }]);

  const grant = { slug, subject_type: "user", subject_id: subjects[0].id };
  const given = await owner.ok("access_grant", { ...grant, role_id: "viewer" });
  expect(await owner.ok("access_grant", { ...grant, role_id: "viewer" })).toMatchObject({ id: given.id, revision: given.revision });
  expect((await owner.refused("access_grant", { ...grant, role_id: "editor" })).error).toContain("already exists");
  expect((await reader.ok("read", { slug })).text).toContain("Marsh orchids");
  const explained = await reader.ok("access_explain", { slug });
  expect(explained).toMatchObject({ permissions: { canEditContent: false }, sources: [{ binding_id: given.id, role: "viewer" }] });

  const change = { binding_id: given.id, role_id: "editor", expected_revision: given.revision };
  await owner.ok("access_grant", change);
  expect((await owner.refused("access_grant", change)).error).toContain("Authorization changed");
  expect((await reader.ok("access_explain", { slug })).permissions.canEditContent).toBe(true);
  const { bindings: [row] } = await owner.ok("access_people", { slug });
  expect(row).toMatchObject({ id: given.id, roleId: "editor", subject: { type: "user", id: reader.userId } });

  await owner.ok("access_revoke", { binding_id: row.id, expected_revision: row.revision });
  expect((await owner.ok("access_people", { slug })).bindings).toEqual([]);
  await reader.refused("read", { slug });
});

it("refuses roles to those who cannot manage them, as the API does", async () => {
  const { owner, reader, slug } = await shelf();
  const everyone = { slug, subject_type: "everyone", role_id: "editor" };
  for (const target of [slug, "nothing"]) {
    for (const tool of ["access_people", "access_roles", "access_candidates", "access_explain"])
      expect((await reader.refused(tool, { slug: target })).error).toContain("Resource not found");
    expect((await reader.refused("access_grant", { ...everyone, slug: target })).error).toContain("Resource not found");
  }
  const { id, revision } = await owner.ok("access_grant", { ...everyone, role_id: "viewer" });
  // A reader knows of the artifact, but still cannot change who has a role.
  await reader.ok("access_explain", { slug });
  await reader.refused("access_people", { slug });
  await reader.refused("access_grant", { ...everyone, role_id: "editor" });
  await reader.refused("access_grant", { binding_id: id, role_id: "editor", expected_revision: revision });
  await reader.refused("access_revoke", { binding_id: id, expected_revision: revision });
  expect((await owner.ok("access_people", { slug })).bindings).toMatchObject([{ id, roleId: "viewer", revision }]);
});

it("takes exactly one way to name a role", async () => {
  const { owner, slug } = await shelf();
  const role = { role_id: "viewer" }, edit = { binding_id: "binding", expected_revision: 1 };
  for (const [args, reason] of [
    [role, "subject_type"], [{ ...role, subject_type: "everyone" }, "slug or workspace_id"],
    [{ ...role, slug, workspace_id: "init", subject_type: "everyone" }, "slug or workspace_id"],
    [{ ...role, ...edit, slug }, "binding_id"], [{ ...role, binding_id: "binding" }, "expected_revision"],
    [{ ...role, slug, subject_type: "everyone", expected_revision: 1 }, "binding_id"],
  ] as const) expect((await owner.refused("access_grant", args)).error).toContain(reason);
  expect((await owner.ok("access_people", { slug })).bindings).toEqual([]);
});

/** A person approves the powers of a token in the browser, so it is put in place here. */
async function connect(userId: string, scopes: string) {
  const secret = "ahp_" + randomBytes(24).toString("base64url"), now = Date.now();
  await insertPublishToken({ id: sha256hex(secret), userId, name: "Agent", createdAt: now, scopes, expiresAt: now + 3_600_000 });
  return open(secret);
}

it("appoints and removes a workspace administrator only with that role and a token that has the power", async () => {
  const { owner: steward, reader: colleague } = await shelf(), workspace = { workspace_id: INIT_TENANT };
  const appoint = { ...workspace, subject_type: "user", subject_id: colleague.userId, role_id: "tenant-admin" };
  await putTenantAdmin(rbacQuery, INIT_TENANT, steward.userId, true, null);
  const powers = await connect(steward.userId, "workspaces"), powerless = await connect(colleague.userId, "workspaces");
  // The everyday token of an administrator, and a token with the power of somebody who administers nothing.
  for (const caller of [steward, powerless]) {
    await caller.refused("access_people", workspace);
    await caller.refused("access_grant", appoint);
  }
  expect(await colleague.ok("access_explain", workspace)).toEqual({ role: "member" });
  expect((await powers.ok("access_managed", { type: "tenant" })).resources).toMatchObject([{ id: INIT_TENANT }]);
  const { id, revision } = await powers.ok("access_grant", appoint);
  expect(await colleague.ok("access_explain", workspace)).toEqual({ role: "admin" });
  expect((await powers.ok("access_people", workspace)).bindings).toContainEqual(expect.objectContaining({ id, roleId: "tenant-admin" }));
  await powers.ok("access_revoke", { binding_id: id, expected_revision: revision });
  expect(await colleague.ok("access_explain", workspace)).toEqual({ role: "member" });
});

it("lets the operator token manage roles", async () => {
  const { reader, slug } = await shelf();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-shelf");
  const operator = await open("operator-shelf");
  const { id, revision } = await operator.ok("access_grant", { slug, subject_type: "user", subject_id: reader.userId, role_id: "commenter" });
  expect((await reader.ok("read", { slug })).text).toContain("Marsh orchids");
  await operator.ok("access_revoke", { binding_id: id, expected_revision: revision });
  await reader.refused("read", { slug });
});
