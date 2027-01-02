import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { account, member, open, origin, post, rpc, streamHeaders } from "../remote-mcp/session";

const why = "Ada left the company";

/** A personal token of this account with extra powers, as its owner would approve it. */
async function powered(userId: string, scopes: string) {
  const secret = "ahp_" + randomBytes(24).toString("base64url");
  await insertPublishToken({ id: sha256hex(secret), userId, name: "Admin agent", createdAt: Date.now(), scopes, expiresAt: Date.now() + 86_400_000 });
  return open(secret);
}

/** An agent of an administrator, and two people who know nothing of it. */
async function start() {
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "root@example.test");
  const root = await account("root"), author = await member("author"), reader = await member("reader");
  const admin = await powered(root.userId, "admin artifacts");
  const { slug } = await author.ok("publish", { title: "Estuary field notes", html: "<h1>Marsh orchids</h1>", share: false });
  return { root, admin, author, reader, slug: slug as string, item: { slug: slug as string, reason: why } };
}
type Started = Awaited<ReturnType<typeof start>>;
const logged = async ({ admin }: Started, action: string) => (await admin.ok("admin_read", { view: "log" })).entries.filter((entry: { action: string }) => entry.action === action);

it("reads the server, its accounts, artifacts and log", async () => {
  const { admin, author, slug } = await start();
  expect(await admin.ok("admin_read", { view: "overview" })).toMatchObject({ overview: expect.any(Object), runtime: expect.any(Object), recent: [] });
  expect((await admin.ok("admin_read", { view: "users", query: "author@" }))).toMatchObject({ total: 1, users: [{ id: author.userId }] });
  expect((await admin.ok("admin_read", { view: "artifacts", owner_id: author.userId })).artifacts).toMatchObject([{ slug }]);
  expect((await admin.ok("admin_read", { view: "artifacts", without_owner: true })).total).toBe(0);
  expect(await admin.ok("admin_read", { view: "workspace_availability", workspace_slug: "design" })).toEqual({ slug: "design", available: true });
  expect((await admin.refused("admin_read", { view: "overview", limit: 5 })).error).toContain("does not take limit");
});

it("changes settings, tag groups and the preview key", async () => {
  const started = await start(), { admin } = started;
  const setting = async (key: string) => (await admin.ok("admin_read", { view: "settings" })).settings.find((item: { key: string }) => item.key === key);
  const before = await setting("defaultComments");
  expect((await admin.ok("admin_settings_set", { values: { defaultComments: "off" } })).changed).toEqual(["defaultComments"]);
  expect((await setting("defaultComments")).value).toBe("off");
  await admin.ok("admin_settings_set", { values: { defaultComments: null } });
  expect((await setting("defaultComments")).value).toBe(before.value);

  const names = async () => (await admin.ok("admin_read", { view: "tag_groups" })).groups.map((group: { name: string }) => group.name);
  await admin.ok("admin_tag_group", { action: "add", name: "client", label: "Client" });
  expect(await names()).toContain("client");
  await admin.ok("admin_tag_group", { action: "remove", name: "client" });
  expect(await names()).not.toContain("client");

  const { revision } = await admin.ok("admin_read", { view: "preview_key" });
  const next = await admin.ok("admin_preview_key_rotate", { revision });
  expect(next.revision).not.toBe(revision);
  expect(await admin.ok("admin_read", { view: "preview_key" })).toEqual(next);
  await admin.refused("admin_preview_key_rotate", { revision });
  expect(await logged(started, "settings.update")).toHaveLength(3);
});

it("runs maintenance and only counts unused files unless told to delete", async () => {
  const started = await start(), { admin } = started;
  expect(await admin.ok("admin_maintenance", { task: "reconcile" })).toMatchObject({ dryRun: true, result: expect.any(Object) });
  expect(await logged(started, "maintenance.reconcile")).toHaveLength(0);
  await admin.ok("admin_maintenance", { task: "reconcile", dry_run: false });
  expect(await logged(started, "maintenance.reconcile")).toHaveLength(1);
  expect(await admin.ok("admin_maintenance", { task: "sweep-uploads" })).toEqual({ task: "sweep-uploads", result: { swept: 0 } });
  expect((await admin.refused("admin_maintenance", { task: "purge-deleted", dry_run: true })).error).toContain("does not take dry_run");
  expect(await logged(started, "maintenance.purge_deleted")).toHaveLength(0);
});

it("disables an account, enables it and sets its workspace", async () => {
  const { root, admin, reader } = await start(), user_id = reader.userId;
  await admin.refused("admin_user_update", { user_id, action: "disable" });
  await admin.ok("admin_user_update", { user_id, action: "disable", reason: why });
  expect((await post({ ...streamHeaders, authorization: "Bearer " + reader.token }, rpc("find"))).status).toBe(401);
  expect((await admin.ok("admin_read", { view: "users", disabled_only: true })).users).toMatchObject([{ id: user_id, disabledReason: why }]);
  await admin.ok("admin_user_update", { user_id, action: "enable" });
  expect((await admin.ok("admin_read", { view: "users", disabled_only: true })).total).toBe(0);

  const { id: workspace_id } = await admin.ok("workspace_create", { slug: "design", name: "Design", admin_user_id: root.userId });
  expect(await admin.ok("admin_user_update", { user_id, action: "set_workspace", workspace_id })).toMatchObject({ workspaceId: workspace_id });
  expect((await admin.ok("admin_read", { view: "users", query: "reader@" })).users[0].memberships).toContainEqual({ id: workspace_id, name: "Design" });
});

it("takes an artifact down, restores, deletes, recovers and assigns it", async () => {
  const started = await start(), { admin, author, reader, slug } = started;
  await author.ok("set_visibility", { slug, visibility: "public" });
  await admin.ok("admin_artifact_update", { slug, action: "take_down", reason: why });
  await reader.refused("read", { slug });
  expect((await admin.ok("admin_read", { view: "artifacts", state: "taken_down" })).artifacts).toMatchObject([{ slug }]);
  await admin.ok("admin_artifact_update", { slug, action: "restore" });
  expect((await reader.ok("read", { slug })).text).toContain("Marsh orchids");
  await admin.refused("admin_artifact_update", { slug, action: "delete" });
  await admin.ok("admin_artifact_update", { slug, action: "delete", reason: why });
  await author.refused("read", { slug });
  await admin.ok("admin_artifact_update", { slug, action: "undelete" });
  expect((await author.ok("read", { slug })).text).toContain("Marsh orchids");

  await rbacQuery("UPDATE sites SET owner_id=NULL WHERE slug=$1", [slug]);
  expect(await admin.ok("admin_artifact_update", { slug, action: "set_owner", email: "reader@example.test" })).toEqual({ ok: true, ownerId: reader.userId });
  expect((await reader.ok("find")).owned).toMatchObject([{ slug }]);
  expect(await logged(started, "site.take_down")).toMatchObject([{ reason: why }]);
});

it("downloads somebody else's files by version, with the reason in the log", async () => {
  const started = await start(), { admin, item } = started;
  const { versions, currentVersionId } = await admin.ok("admin_artifact_read", { ...item, view: "versions" });
  expect(versions).toHaveLength(1);
  const { files, versionId } = await admin.ok("admin_artifact_read", { ...item, view: "files" });
  expect(versionId).toBe(currentVersionId);
  const page = { ...item, view: "files", version_id: versionId, path: files[0] };
  const first = await admin.ok("admin_artifact_read", { ...page, length: 8 });
  const rest = await admin.ok("admin_artifact_read", { ...page, offset: first.nextOffset });
  expect([first.done, rest.done]).toEqual([false, true]);
  expect(Buffer.concat([first, rest].map(({ base64 }) => Buffer.from(base64, "base64"))).toString()).toContain("<h1>Marsh orchids</h1>");
  await admin.refused("admin_artifact_read", { ...item, view: "files", path: files[0] });
  await admin.refused("admin_artifact_read", { ...page, path: "../secret" });
  const log = await logged(started, "site.download");
  expect(log.length).toBeGreaterThanOrEqual(3);
  for (const entry of log) expect(entry.reason).toBe(why);
});

it("changes the main link, separate links and roles of somebody else's artifact", async () => {
  const started = await start(), { admin, reader, slug, item } = started;
  const look = (view: string, more = {}) => admin.ok("admin_artifact_read", { ...item, view, ...more });
  const change = (action: string, more = {}) => admin.ok("admin_artifact_access", { ...item, action, ...more });
  const opens = () => reader.ok("read", { slug }), closed = () => reader.refused("read", { slug });
  await closed();
  await change("set_visibility", { visibility: "public" });
  await opens();
  const main = await look("main_link");
  await change("set_main_link", { audience: "private", comments: false, expected_revision: main.revision });
  await closed();
  await admin.refused("admin_artifact_access", { ...item, action: "set_main_link", audience: "public", comments: false, expected_revision: main.revision });
  const { passcode } = await change("set_main_link", { audience: "passcode", comments: false });
  expect((await change("reset_passcode")).passcode).not.toEqual(passcode);
  await change("follow_default");
  await change("set_visibility", { visibility: "private" });
  expect(await look("access")).toMatchObject({ visibility: "private" });
  expect(await look("access", { panel: true })).toMatchObject({ canManageSharing: true });

  const { share } = await change("create_link", { policy: "people", label: "Review" }), link = { share_id: share.id };
  const guests = async () => (await look("links")).shares.find((row: { id: string }) => row.id === share.id).grants;
  await change("invite_to_link", { ...link, user_id: reader.userId });
  expect(await guests()).toMatchObject([{ userId: reader.userId }]);
  await change("remove_from_link", { ...link, user_id: reader.userId });
  expect(await guests()).toEqual([]);
  await change("update_link", { ...link, label: "Audit", mode: "comment", expires_in_days: 7 });
  await change("revoke_link", link);
  expect((await look("links")).shares).toMatchObject([{ label: "Audit", mode: "comment", status: "revoked" }]);

  const role = await change("give_role", { subject: { type: "user", id: reader.userId }, role: "viewer" });
  await opens();
  const raised = await change("change_role", { binding_id: role.id, role: "editor", expected_revision: role.revision });
  expect((await look("roles")).bindings).toMatchObject([{ id: role.id, roleId: "editor" }]);
  await change("remove_role", { binding_id: role.id, expected_revision: raised.revision });
  await closed();
  await change("give_role", { subject: { type: "user", id: reader.userId }, role: "viewer" });
  await change("stop_sharing");
  await closed();
  expect((await look("roles")).bindings).toEqual([]);
  for (const action of ["site.access_view", "site.access_change"]) {
    const log = await logged(started, action);
    expect(log.length).toBeGreaterThan(5);
    for (const entry of log) expect(entry.reason).toBe(why);
  }
  expect((await admin.refused("admin_artifact_access", { ...item, action: "revoke_link" })).error).toContain("needs share_id");
});

const everyTool = (slug: string, user_id: string): [string, object][] => [
  ["admin_read", { view: "overview" }], ["admin_read", { view: "users" }], ["admin_read", { view: "settings" }],
  ["admin_artifact_read", { slug, reason: why, view: "access" }], ["admin_artifact_read", { slug, reason: why, view: "files" }],
  ["admin_settings_set", { values: { defaultComments: "off" } }], ["admin_maintenance", { task: "reconcile" }], ["admin_maintenance", { task: "prune-audit" }],
  ["admin_preview_key_rotate", { revision: "x" }], ["admin_tag_group", { action: "add", name: "client" }], ["admin_user_update", { user_id, action: "disable", reason: why }],
  ["admin_artifact_update", { slug, action: "delete", reason: why }], ["admin_artifact_access", { slug, reason: why, action: "set_visibility", visibility: "public" }],
];

it("refuses everybody else, and an administrator's token without the power", async () => {
  const started = await start(), { root, reader, author, slug } = started;
  const everyday = await open(root.token), claimed = await powered(reader.userId, "admin artifacts"), narrow = await powered(root.userId, "artifacts");
  for (const [tool, args] of everyTool(slug, author.userId)) {
    for (const caller of [reader, author, everyday, claimed]) await caller.refused(tool, args);
    const ofArtifact = tool === "admin_artifact_read" || tool === "admin_artifact_access";
    if (!ofArtifact) await narrow.refused(tool, args);
    // A browser session is no credential here.
    expect((await post({ ...streamHeaders, origin, cookie: root.headers.cookie }, rpc(tool, args))).status).toBe(401);
  }
  expect((await author.ok("get_visibility", { slug })).visibility).toBe("private");
  expect((await started.admin.ok("admin_read", { view: "log" })).entries).toEqual([]);
});

it("accepts the operator token", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-fixture");
  const { slug, item } = await start(), operator = await open("operator-fixture");
  expect((await operator.ok("admin_read", { view: "artifacts" })).artifacts).toMatchObject([{ slug }]);
  expect(await operator.ok("admin_artifact_read", { ...item, view: "main_link" })).toMatchObject({ artifact: { title: "Estuary field notes" } });
  await operator.ok("admin_tag_group", { action: "add", name: "client" });
});
