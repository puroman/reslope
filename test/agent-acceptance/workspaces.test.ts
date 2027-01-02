import { expect, it, vi } from "vitest";
import { insertPublishToken } from "@/lib/db-accounts";
import { sha256hex } from "@/lib/crypto";
import { member, open } from "../remote-mcp/session";

/** The same person with a personal token that carries extra powers, as "reslope login --allow" gives. */
async function allowed({ userId }: { userId: string }, scopes: string) {
  const secret = "ahp_" + crypto.randomUUID().replaceAll("-", "");
  await insertPublishToken({ id: sha256hex(secret), userId, name: "Agent", createdAt: Date.now(), scopes, expiresAt: Date.now() + 3_600_000 });
  return open(secret);
}

/** Root administers the server, and Ada the new workspace. */
async function studio() {
  const [root, ada, ben] = [await member("root"), await member("ada"), await member("ben")];
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "root@example.test");
  const server = await allowed(root, "admin");
  const { id } = await server.ok("workspace_create", { slug: "studio", name: "Studio", admin_email: "ada@example.test" });
  return { server, ada, ben, manager: await allowed(ada, "workspaces"), workspace: { workspace_id: id as string } };
}

it("creates a workspace that its administrator can list and rename", async () => {
  const { server, ada, ben, manager, workspace } = await studio();
  const entry = { id: workspace.workspace_id, slug: "studio", name: "Studio", role: "admin", disabledAt: null };
  expect((await ada.ok("workspaces")).workspaces).toContainEqual(entry);
  expect(JSON.stringify(await ben.ok("workspaces"))).not.toContain("studio");
  await manager.ok("workspace_update", { ...workspace, name: "Field studio" });
  expect((await ada.ok("workspaces")).workspaces).toContainEqual({ ...entry, name: "Field studio" });
  expect((await server.ok("workspaces")).workspaces).toContainEqual(expect.objectContaining({ id: entry.id, name: "Field studio", artifactCount: 0 }));
  expect((await manager.ok("workspace_get", workspace)).audit).toContainEqual(expect.objectContaining({ action: "tenant.update" }));
  await manager.refused("workspace_update", workspace);
});

it("adds, promotes and removes a member, who gains and loses the workspace", async () => {
  const { ada, ben, manager, workspace } = await studio();
  const people = async () => Object.fromEntries((await manager.ok("workspace_members", workspace)).members.map((row: { user_id: string; role: string }) => [row.user_id, row.role]));
  await manager.ok("workspace_member_set", { ...workspace, email: "ben@example.test", role: "member" });
  expect(await people()).toEqual({ [ada.userId]: "admin", [ben.userId]: "member" });
  expect((await ben.ok("workspaces")).workspaces).toContainEqual(expect.objectContaining({ slug: "studio", role: "member" }));
  await manager.ok("workspace_member_set", { ...workspace, user_id: ben.userId, role: "admin" });
  expect(await people()).toEqual({ [ada.userId]: "admin", [ben.userId]: "admin" });
  await manager.ok("workspace_member_set", { ...workspace, user_id: ben.userId, role: null });
  expect(await people()).toEqual({ [ada.userId]: "admin" });
  await manager.refused("workspace_member_set", { ...workspace, user_id: ada.userId, role: null });
});

it("finds a member's private artifact without opening it", async () => {
  const { ben, manager, workspace } = await studio();
  await manager.ok("workspace_member_set", { ...workspace, email: "ben@example.test", role: "member" });
  const { slug } = await ben.ok("publish", { title: "Tide tables", html: "<h1>Tides</h1>", visibility: "private", tenant_id: workspace.workspace_id });
  const found = [expect.objectContaining({ slug, title: "Tide tables", owner_id: ben.userId })];
  expect(await manager.ok("workspace_artifacts", { ...workspace, query: "tide" })).toMatchObject({ artifacts: found, nextCursor: null });
  expect((await manager.ok("workspace_artifacts", { ...workspace, query: "orchid" })).artifacts).toEqual([]);
  expect((await manager.ok("workspace_get", workspace)).artifacts).toEqual(found);
  await manager.refused("read", { slug });
});

it("sets the defaults that new artifacts in the workspace start with", async () => {
  const { manager, workspace } = await studio();
  const before = await manager.ok("workspace_defaults", workspace);
  expect(before).toMatchObject({ sharing: { inherited: true }, viewerAccess: { choice: "inherit" } });
  const sharing = { audience: "tenant", comments: false };
  await manager.ok("workspace_defaults_set", { ...workspace, sharing });
  await manager.ok("workspace_defaults_set", { ...workspace, viewer_access: "edit" });
  expect(await manager.ok("workspace_defaults", workspace)).toMatchObject({
    sharing: { policy: sharing, inherited: false }, viewerAccess: { choice: "edit", effective: "edit" },
  });
  await manager.refused("workspace_defaults_set", { ...workspace, sharing, viewer_access: "view" });
});

it("lets only a server administrator create, disable and enable a workspace", async () => {
  const { server, ada, manager, workspace } = await studio();
  await manager.refused("workspace_create", { slug: "annex", name: "Annex", admin_email: "ada@example.test" });
  await manager.refused("workspace_update", { ...workspace, disabled: true });
  const disabledAt = async () => (await ada.ok("workspaces")).workspaces.find((row: { id: string }) => row.id === workspace.workspace_id).disabledAt;
  await server.ok("workspace_update", { ...workspace, disabled: true });
  expect(await disabledAt()).toEqual(expect.any(Number));
  await server.ok("workspace_update", { ...workspace, disabled: false });
  expect(await disabledAt()).toBeNull();
});

it("refuses a token without the scope and a person without the role", async () => {
  const { ada, ben, manager, workspace } = await studio();
  const outsider = await allowed(ben, "workspaces");
  const calls: [string, object][] = [
    ["workspace_get", {}], ["workspace_artifacts", {}], ["workspace_members", {}], ["workspace_defaults", {}],
    ["workspace_update", { name: "Taken over" }], ["workspace_member_set", { email: "ben@example.test", role: "admin" }],
    ["workspace_defaults_set", { sharing: { audience: "public", comments: true } }], ["workspace_defaults_set", { viewer_access: "edit" }],
  ];
  for (const [name, args] of calls) {
    expect((await ada.refused(name, { ...workspace, ...args })).code, name).toBe("insufficient_scope");
    expect((await outsider.refused(name, { ...workspace, ...args })).code, name).toBe("role_required");
  }
  expect((await manager.ok("workspace_members", workspace)).members).toHaveLength(1);
  expect((await ada.ok("workspaces")).workspaces).toContainEqual(expect.objectContaining({ slug: "studio", name: "Studio" }));
});

it("serves the operator token where the HTTP API does", async () => {
  const { workspace } = await studio();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-fixture");
  const operator = await open("operator-fixture");
  expect((await operator.ok("workspaces")).workspaces).toContainEqual(expect.objectContaining({ slug: "studio" }));
  await operator.ok("workspace_update", { ...workspace, name: "Annex" });
  expect((await operator.ok("workspaces")).workspaces).toContainEqual(expect.objectContaining({ name: "Annex" }));
  await operator.refused("workspace_defaults", workspace);
});
