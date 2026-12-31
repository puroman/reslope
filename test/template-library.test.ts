import { beforeEach, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { getSiteSharing } from "@/lib/main-link";
import { putTenantAdmin } from "@/lib/role-bindings";
import { createSite } from "@/lib/sites";
import { getPublisher, getStorage } from "@/lib/storage";
import { routes } from "../apps/api/src/http/listener";
import { personalToken, request, signIn, workspace, type Credentials } from "./fixtures/administration";

workspace();
beforeEach(() => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
});

const app = routes("", new AbortController().signal);
const send = (headers: Credentials, path = "", method = "GET", body?: unknown) =>
  app.request(request("/api/v1/templates" + path, headers, method, body));

async function ok(headers: Credentials, path = "", method = "GET", body?: unknown) {
  const response = await send(headers, path, method, body);
  expect(response.status, method + " " + path + " " + (response.ok ? "" : await response.clone().text())).toBe(200);
  return response.json();
}

const use = { title: "Private launch", requestId: "start-428" };
it("ranks tasks for a new user, filters capabilities and returns honest empty results", async () => {
  const { headers } = await signIn();
  expect((await send({})).status).toBe(401);
  for (const [q, id] of [
    ["Prepare a quarterly business review deck for leadership", "slide-deck"],
    ["track sales opportunities", "crm"], ["manage enterprise risk", "erm"],
    ["enterprise resource planning", "erp"], ["track my project tasks", "project-tracker"],
  ]) {
    const result = await ok(headers, "?q=" + encodeURIComponent(q));
    expect(result.templates[0], q).toMatchObject({ id: "builtin-" + id, scope: "builtin" });
    expect(result.templates[0].matches.length).toBeGreaterThan(0);
  }
  expect(await ok(headers, "?q=astronomical%20spectroscopy")).toMatchObject({ total: 0, templates: [] });
  const found = await ok(headers, "?scope=builtin&capability=connectors");
  expect(found.templates.map((t: { id: string }) => t.id)).toContain("builtin-linear-triage");
  expect((await ok(headers, "/builtin-crm")).previewHtml).toBeTruthy();
});

it("makes independent private copies exactly once, including under a public default", async () => {
  const { headers, id } = await signIn();
  const path = "/builtin-linear-triage/use";
  const [a, b] = await Promise.all([ok(headers, path, "POST", use), ok(headers, path, "POST", use)]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({ title: use.title, templateId: "builtin-linear-triage" });
  expect((await send(headers, path, "POST", { ...use, title: "Other" })).status).toBe(409);
  const copy = (await getSiteBySlug(a.slug))!;
  expect(copy).toMatchObject({ ownerId: id, visibility: "private" });
  expect((await getSiteSharing(copy)).policy.audience).toBe("private");
  expect((await getVersion(copy.currentVersionId))?.capabilities.connectors).toBeTruthy();
  expect(await rbacQuery("SELECT id FROM sites WHERE owner_id=$1", [id])).toHaveLength(1);
  for (const table of ["site_connectors", "site_data", "site_shares"]) {
    expect(await rbacQuery("SELECT 1 FROM " + table + " WHERE site_id=$1", [copy.id])).toHaveLength(0);
  }
});

async function source() {
  const owner = await signIn(), other = await signIn();
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  const { site, version } = await createSite({ mode: "folder", files: [
    { relpath: "index.html", bytes: Buffer.from("<h1>Fixture</h1>") },
    { relpath: "components/chart.js", bytes: Buffer.from("export const n = 7") },
  ] }, { ownerId: owner.id });
  const save = { title: "Orchard charts", aliases: ["pomology"], slug: site.slug, versionId: version.id, requestId: "save-test", confirmFiles: true };
  return { owner, other, site, save };
}

it("pins reviewed files, defaults to personal and checks reads, changes and stale retries", async () => {
  const { owner, other, site, save } = await source();
  const h = owner.headers;
  expect(await ok(h, "/source/" + site.slug)).toMatchObject({ files: ["components/chart.js", "index.html"], canPublishWorkspace: false });
  expect((await send(other.headers, "/source/" + site.slug)).status).toBe(404);
  expect((await send(h, "", "POST", { ...save, confirmFiles: false })).status).toBe(400);
  expect((await send(h, "", "POST", { ...save, versionId: "stale" })).status).toBe(409);
  expect((await send(h, "", "POST", { ...save, scope: "workspace" })).status).toBe(403);
  const saved = await ok(h, "", "POST", save);
  expect(saved).toMatchObject({ scope: "personal", canManage: true, sourceSlug: site.slug });
  expect(await ok(h, "", "POST", save)).toEqual(saved);
  const path = "/" + saved.id;
  expect((await ok(h, "?q=pomology&kind=folder")).total).toBe(1);
  expect((await ok(other.headers, "?scope=personal")).total).toBe(0);
  expect((await send(other.headers, path)).status).toBe(404);
  expect((await send(other.headers, path + "/use", "POST", { ...use, requestId: "brand-new" })).status).toBe(404);
  expect((await send(other.headers, path, "DELETE")).status).toBe(404);
  const read = await personalToken(owner.id, "read");
  expect((await ok(read, path)).id).toBe(saved.id);
  expect((await send(read, path + "/use", "POST", use)).status).toBe(403);
  expect((await send(read, path, "PATCH", { title: "No" })).status).toBe(403);
  expect((await send(read, path, "DELETE")).status).toBe(403);
  expect(await ok(h, path, "PATCH", { title: "Pear harvest" })).toMatchObject({ title: "Pear harvest" });
  await ok(h, path, "DELETE");
  expect((await send(h, path)).status).toBe(404);
  expect((await send(h, "", "POST", save)).status).toBe(409);
  expect((await getSiteBySlug(site.slug))?.currentVersionId).toBe(save.versionId);
});

it("shares a separate snapshot with members, scopes direct IDs and revokes only the snapshot grant", async () => {
  const { owner, other, site, save } = await source();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  await rbacQuery("INSERT INTO tenants(id,name,slug) VALUES('second','Second','second')");
  await rbacQuery("INSERT INTO tenant_members(user_id,tenant_id) VALUES($1,'second')", [other.id]);
  const outside = { ...other.headers, "x-artifact-tenant": "second" };
  const data = { ...save, scope: "workspace" };
  expect((await send(await personalToken(owner.id), "", "POST", data)).status).toBe(403);
  const saved = await ok(owner.headers, "", "POST", data);
  expect(await ok(owner.headers, "", "POST", data)).toEqual(saved);
  expect(saved.sourceSlug).not.toBe(site.slug);
  const path = "/" + saved.id;
  expect((await ok(outside, "?scope=workspace")).total).toBe(0);
  expect((await send(outside, path)).status).toBe(404);
  expect((await send(outside, path + "/use", "POST", use)).status).toBe(404);
  expect((await send({ ...owner.headers, "x-artifact-tenant": "second" })).status).toBe(403);
  expect((await ok(other.headers, "?scope=workspace")).total).toBe(1);
  expect(await ok(other.headers, path)).toMatchObject({ canManage: false, scope: "workspace" });
  expect((await send(other.headers, path, "DELETE")).status).toBe(403);
  expect((await send(other.headers, path, "PATCH", { title: "No" })).status).toBe(403);
  const result = await ok(other.headers, path + "/use", "POST", use);
  const copy = (await getSiteBySlug(result.slug))!;
  expect(copy).toMatchObject({ ownerId: other.id, visibility: "private" });
  expect(Buffer.from(await getStorage().read(copy.id, copy.currentVersionId, "components/chart.js")).toString()).toBe("export const n = 7");
  expect(await rbacQuery("SELECT id FROM role_bindings WHERE resource_site_id=$1 OR resource_site_id=$2", [site.id, copy.id])).toEqual([]);
  expect((await getSiteSharing(site)).policy.audience).toBe("private");
  await ok(owner.headers, path, "DELETE");
  expect((await send(other.headers, path + "/use", "POST", { ...use, requestId: "brand-new" })).status).toBe(404);
  const snapshot = (await getSiteBySlug(saved.sourceSlug))!;
  expect(await rbacQuery("SELECT id FROM role_bindings WHERE resource_site_id=$1", [snapshot.id])).toEqual([]);
  expect((await getSiteBySlug(copy.slug))?.deletedAt).toBeNull();
});

it("runs the installation check through a prefixed gateway", async () => {
  const { verifyTemplates } = await import("../scripts/template-smoke.mjs");
  const { authorization } = await personalToken((await signIn()).id);
  const mounted = routes("/hub", new AbortController().signal);
  await verifyTemplates("https://workspace.example/hub/", authorization.slice(7), async request => mounted.request(request));
});

it("keeps saved files pinned and rejects stale sources, grants and revoked membership", async () => {
  const { owner, other, site, save } = await source();
  const personal = await ok(owner.headers, "", "POST", save);
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const live = await ok(owner.headers, "", "POST", { ...save, requestId: "workspace-pinned", scope: "workspace" });
  const outsider = await signIn();
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [outsider.id]);
  expect((await send(outsider.headers)).status).toBe(403);
  expect((await send(outsider.headers, "/" + live.id)).status).toBe(404);
  const update = await app.request(request("/api/v1/artifacts/" + site.slug + "/edit?expected_version=" + save.versionId,
    owner.headers, "POST", { path: "components/chart.js", content: "export const n = 99" }));
  expect(update.status).toBe(200);
  const fresh = await ok(owner.headers, "/" + personal.id + "/use", "POST", use);
  const artifact = (await getSiteBySlug(fresh.slug))!;
  expect(Buffer.from(await getStorage().read(artifact.id, fresh.versionId, "components/chart.js")).toString()).toBe("export const n = 7");
  await rbacQuery("UPDATE sites SET lifecycle_state='retired' WHERE id=$1", [site.id]);
  expect((await send(owner.headers, "/" + personal.id)).status).toBe(404);
  expect((await ok(owner.headers, "?scope=personal")).total).toBe(0);
  expect((await ok(other.headers, "?scope=workspace")).total).toBe(1);
  const snapshot = (await getSiteBySlug(live.sourceSlug))!;
  await rbacQuery("DELETE FROM role_bindings WHERE resource_site_id=$1", [snapshot.id]);
  expect((await ok(other.headers, "?scope=workspace")).total).toBe(0);
  expect((await send(other.headers, "/" + live.id)).status).toBe(404);
  expect((await send(other.headers, "/" + live.id + "/use", "POST", use)).status).toBe(404);
});

it("reuses connector definitions without credentials, approvals, runtime data or recipients", async () => {
  const owner = await signIn();
  const original = await ok(owner.headers, "/builtin-linear-triage/use", "POST", use);
  const site = (await getSiteBySlug(original.slug))!;
  const declaration = (await getVersion(site.currentVersionId))!.capabilities;
  await rbacQuery(`INSERT INTO site_connectors(site_id,name,host,hint,state,approved_hash)
    VALUES($1,'linear','example.test','fixture-only','live','test-approval')`, [site.id]);
  await rbacQuery(`INSERT INTO site_data(site_id,generation,object_key,sha256,byte_size,doc_count,updated_at)
    VALUES($1,1,'sample-private-key','sample',1,1,'2026-01-01')`, [site.id]);
  const saved = await ok(owner.headers, "", "POST", { title: "Planning", slug: site.slug, versionId: site.currentVersionId,
    confirmFiles: true, requestId: "connector-template" });
  expect(JSON.stringify(saved)).not.toContain("test-approval");
  const reused = await ok(owner.headers, "/" + saved.id + "/use", "POST", { requestId: "connector-copy" });
  const copy = (await getSiteBySlug(reused.slug))!;
  expect((await getVersion(copy.currentVersionId))?.capabilities).toEqual(declaration);
  for (const table of ["site_connectors", "site_data", "site_shares"]) {
    expect(await rbacQuery("SELECT 1 FROM " + table + " WHERE site_id=$1", [copy.id])).toEqual([]);
  }
});

it.each(["keys/server.key", "prod.env", "config/app.env"])("refuses %s even after review", async path => {
  const owner = await signIn();
  const { site, version } = await createSite({ mode: "folder", files: [
    { relpath: "index.html", bytes: Buffer.from("<h1>Fixture</h1>") },
    { relpath: path, bytes: Buffer.from("synthetic") },
  ] }, { ownerId: owner.id });
  const response = await send(owner.headers, "", "POST", { slug: site.slug, versionId: version.id,
    title: "Unsafe source", confirmFiles: true, requestId: "reject-key" });
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("credential");
});

it("rolls back a staged snapshot if its publisher loses the workspace role", async () => {
  const { owner, site, save } = await source();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const storage = getPublisher("website");
  const copy = storage.copyVersionTree.bind(storage);
  const staged = vi.spyOn(storage, "copyVersionTree").mockImplementationOnce(async (...args) => {
    const result = await copy(...args);
    await putTenantAdmin(rbacQuery, "init", owner.id, false, null);
    return result;
  });
  const data = { ...save, scope: "workspace" };
  const result = await send(owner.headers, "", "POST", data);
  expect(staged).toHaveBeenCalledOnce();
  expect(result.status).toBe(403);
  expect(await rbacQuery("SELECT id FROM sites WHERE owner_id=$1", [owner.id])).toEqual([{ id: site.id }]);
  expect(await rbacQuery("SELECT request_id FROM template_requests WHERE user_id=$1", [owner.id])).toEqual([]);
  expect(await rbacQuery("SELECT id FROM artifact_templates WHERE creator_id=$1", [owner.id])).toEqual([]);
  expect((await getSiteSharing(site)).policy.audience).toBe("private");
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const retry = await ok(await personalToken(owner.id, "workspaces"), "", "POST", data);
  expect(retry).toMatchObject({ scope: "workspace", canManage: true });
  await ok(owner.headers, "/" + retry.id, "DELETE");
});

it("locks a workspace snapshot but leaves the source editable and existing copy receipts valid", async () => {
  const { owner, other, site, save } = await source();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const record = await ok(owner.headers, "", "POST", { ...save, scope: "workspace" });
  const path = "/api/v1/artifacts/" + record.sourceSlug;
  const change = (url: string, method: string, body?: unknown) => app.request(request(url, owner.headers, method, body));
  const edit = { path: "index.html", content: "<h1>Unreviewed version</h1>" };
  expect((await change(path + "/edit?expected_version=" + record.versionId, "POST", edit)).status).toBe(409);
  expect((await change(path + "/ownership", "POST", { email: other.email })).status).toBe(409);
  expect((await change(path + "/lifecycle", "PUT", { state: "retired", expectedRevision: 0 })).status).toBe(409);
  expect((await change(path, "DELETE")).status).toBe(409);
  expect((await change("/api/v1/artifacts/" + site.slug + "/edit?expected_version=" + save.versionId, "POST", edit)).status).toBe(200);
  expect((await ok(other.headers, "/" + record.id)).versionId).toBe(record.versionId);
  const start = "/" + record.id + "/use";
  const result = await ok(other.headers, start, "POST", use);
  const copy = (await getSiteBySlug(result.slug))!;
  expect(Buffer.from(await getStorage().read(copy.id, copy.currentVersionId, "index.html")).toString()).toBe("<h1>Fixture</h1>");
  await ok(owner.headers, "/" + record.id, "DELETE");
  expect(await ok(other.headers, start, "POST", use)).toEqual(result);
  expect((await send(other.headers, start, "POST", { ...use, requestId: "new-start" })).status).toBe(404);
  expect((await change(path + "/edit?expected_version=" + record.versionId, "POST", edit)).status).toBe(200);
});

it("lets only managers remove stale entries and reports independently modified grants", async () => {
  const { owner, other, site, save } = await source();
  const personal = await ok(owner.headers, "", "POST", save);
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  for (const modified of [false, true]) {
    const entry = await ok(owner.headers, "", "POST", { ...save, requestId: "stale-" + modified, scope: "workspace" });
    const snapshot = (await getSiteBySlug(entry.sourceSlug))!;
    await rbacQuery("UPDATE sites SET lifecycle_state='retired',owner_id=$2 WHERE id=$1", [snapshot.id, other.id]);
    if (modified) await rbacQuery("UPDATE role_bindings SET revision=2 WHERE resource_site_id=$1", [snapshot.id]);
    const path = "/" + entry.id;
    expect((await send(owner.headers, path)).status).toBe(404);
    expect((await send(other.headers, path, "DELETE")).status).toBe(404);
    expect((await send(owner.headers, path + "?scope=personal", "DELETE")).status).toBe(404);
    expect(await ok(owner.headers, path + "?scope=workspace", "DELETE")).toEqual(modified ? { ok: true, grantRetained: true } : { ok: true });
    expect(await rbacQuery("SELECT id FROM role_bindings WHERE resource_site_id=$1", [snapshot.id])).toHaveLength(Number(modified));
  }
  await rbacQuery("UPDATE sites SET lifecycle_state='retired' WHERE id=$1", [site.id]);
  expect((await send(other.headers, "/" + personal.id, "DELETE")).status).toBe(404);
  expect(await ok(owner.headers, "/" + personal.id, "DELETE")).toEqual({ ok: true });
});

it("reviews a non-default workspace only for an active owner and pins that workspace on save", async () => {
  const { owner, other, site, save } = await source();
  await rbacQuery("INSERT INTO tenants(id,name,slug) VALUES('studio','Studio','studio')");
  await rbacQuery("INSERT INTO tenant_members(user_id,tenant_id) VALUES($1,'studio')", [owner.id]);
  await rbacQuery("UPDATE sites SET tenant_id='studio' WHERE id=$1", [site.id]);
  const headers = { ...owner.headers, "x-artifact-tenant": "studio" };
  const path = "/source/" + site.slug;
  expect((await ok(owner.headers, path)).workspaceId).toBe("studio");
  expect((await send(other.headers, path)).status).toBe(404);
  expect((await send({ ...owner.headers, "x-artifact-tenant": "init" }, path)).status).toBe(404);
  expect((await send(owner.headers, "", "POST", save)).status).toBe(404);
  const entry = await ok(headers, "", "POST", save);
  expect((await ok(owner.headers)).workspaces).toContainEqual({ workspaceId: "studio", workspaceName: "Studio" });
  expect((await ok(other.headers)).workspaces).not.toContainEqual({ workspaceId: "studio", workspaceName: "Studio" });
  expect((await send({ ...owner.headers, "x-artifact-tenant": "init" }, "/" + entry.id)).status).toBe(404);
  expect((await ok(headers, "/" + entry.id)).title).toBe(save.title);
});

const picture = (siteId: string, versionId: string, status = "ready", revision = 0) => rbacQuery(
  `INSERT INTO site_thumbnails(site_id,version_id,status,preview_revision,updated_at) VALUES($1,$2,$3,$4,1)
   ON CONFLICT(site_id) DO UPDATE SET version_id=excluded.version_id,status=excluded.status,preview_revision=excluded.preview_revision`,
  [siteId, versionId, status, revision]);
const rename = (id: string, name: string) => rbacQuery("UPDATE users SET display_name=$2 WHERE id=$1", [id, name]);

it("gives the author, date and picture of exactly the saved version", async () => {
  const { owner, other, site, save } = await source();
  await rename(owner.id, "Pear Grower");
  await rename(other.id, "Hired Hand");
  const { createdAt } = (await getVersion(save.versionId))!;
  const publish = (id: string, by: string, at: number) => rbacQuery(
    "INSERT INTO audit_log(id,site_id,version_id,action,editor_kind,actor_user_id,method,created_at) VALUES($1,$2,$3,'edit','user',$4,'api',$5)", [id, site.id, save.versionId, by, at]);
  await publish("aud_owner", owner.id, 1);
  const saved = await ok(owner.headers, "", "POST", save), path = "/" + saved.id;
  const record = { sourceSlug: site.slug, authorName: "Pear Grower", versionCreatedAt: createdAt };
  const both = async () => [(await ok(owner.headers, "?scope=personal")).templates[0], await ok(owner.headers, path)];
  expect(saved).toMatchObject(record);
  await picture(site.id, save.versionId, "failed");
  for (const item of await both()) {
    expect(item).toMatchObject(record);
    expect(item).not.toHaveProperty("thumbnailVersion");
  }
  await picture(site.id, save.versionId, "ready", 3);
  for (const item of await both()) expect(item).toMatchObject({ ...record, thumbnailVersion: save.versionId + ".p3" });

  // An editor has published the version. Without a name of their own, nobody else gets the credit.
  await rbacQuery("DELETE FROM audit_log WHERE site_id=$1", [site.id]);
  await publish("aud_hand", other.id, 1);
  await publish("aud_later", owner.id, 2);
  for (const item of await both()) expect(item.authorName).toBe("Hired Hand");
  await rbacQuery("UPDATE users SET display_name=NULL WHERE id=$1", [other.id]);
  for (const item of await both()) expect(item).not.toHaveProperty("authorName");
  // The audit log may be pruned.
  await rbacQuery("DELETE FROM audit_log WHERE site_id=$1", [site.id]);
  for (const item of await both()) expect(item).not.toHaveProperty("authorName");

  // A newer version has another picture. The template still is the old one.
  expect((await app.request(request("/api/v1/artifacts/" + site.slug + "/edit?expected_version=" + save.versionId,
    owner.headers, "POST", { path: "components/chart.js", content: "export const n = 99" }))).status).toBe(200);
  await picture(site.id, (await getSiteBySlug(site.slug))!.currentVersionId);
  for (const item of await both()) {
    expect(item).toMatchObject({ sourceSlug: site.slug, versionCreatedAt: createdAt, versionId: save.versionId });
    expect(item).not.toHaveProperty("thumbnailVersion");
  }
});

it("leaves built-in templates without an author, date or picture, and they still open by their address", async () => {
  const { headers } = await signIn();
  const { templates, workspaceId } = await ok(headers, "?scope=builtin&limit=100");
  for (const item of [...templates, await ok(headers, "/builtin-crm")])
    for (const field of ["sourceSlug", "authorName", "versionCreatedAt", "thumbnailVersion"]) expect(item).not.toHaveProperty(field);
  expect(await ok(headers, "/builtin-crm")).toMatchObject({ workspaceId, previewHtml: expect.any(String) });
});

it("opens a shared address in whichever workspace has the template, and only for people who may see it", async () => {
  const { owner, other, save } = await source(), outsider = await signIn();
  await rename(owner.id, "Pear Grower");
  await rbacQuery("INSERT INTO tenants(id,name,slug) VALUES('orchard','Orchard','orchard')");
  await rbacQuery("INSERT INTO tenant_members(user_id,tenant_id) VALUES($1,'orchard'),($2,'orchard')", [owner.id, other.id]);
  await rbacQuery("UPDATE sites SET tenant_id='orchard' WHERE slug=$1", [save.slug]);
  await putTenantAdmin(rbacQuery, "orchard", owner.id, true, null);
  const orchard = { ...owner.headers, "x-artifact-tenant": "orchard" };
  const shared = await ok(orchard, "", "POST", { ...save, scope: "workspace" });
  const personal = await ok(orchard, "", "POST", { ...save, requestId: "save-for-me" });
  const path = "/" + shared.id;
  const snapshot = (await getSiteBySlug(shared.sourceSlug))!;
  await picture(snapshot.id, shared.versionId);

  const seen = await ok(other.headers, path);
  expect(seen).toMatchObject({ workspaceId: "orchard", workspaceName: "Orchard", canManage: false, authorName: "Pear Grower",
    sourceSlug: shared.sourceSlug, thumbnailVersion: shared.versionId });
  expect((await ok(other.headers)).workspaceId).toBe("init");
  const copy = await ok({ ...other.headers, "x-artifact-tenant": seen.workspaceId }, path + "/use", "POST", use);
  expect((await getSiteBySlug(copy.slug))!.tenantId).toBe("orchard");
  // Reading finds the workspace. A change has to name it.
  expect((await send(owner.headers, path, "DELETE")).status).toBe(404);

  const hidden = async (person: Credentials, address: string) => {
    const reply = await send(person, address), text = await reply.text();
    expect(reply.status).toBe(404);
    for (const secret of [save.title, "Pear Grower", "Orchard", shared.sourceSlug, save.slug]) expect(text).not.toContain(secret);
    return text;
  };
  const absent = await hidden(outsider.headers, "/template_absent");
  expect(await hidden(outsider.headers, path)).toBe(absent);
  expect(await hidden(other.headers, "/" + personal.id)).toBe(absent);
  // The default workspace is closed: the other one still opens, and nothing tells a colleague's template from an unknown id.
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id='init'");
  expect((await send(other.headers)).status).toBe(403);
  expect(await ok(other.headers, path)).toMatchObject({ workspaceId: "orchard" });
  expect(await hidden(other.headers, "/" + personal.id)).toBe(absent);
  expect(await hidden(other.headers, "/template_absent")).toBe(absent);
  await rbacQuery("UPDATE tenants SET disabled_at=NULL WHERE id='init'");
  await rbacQuery("DELETE FROM role_bindings WHERE resource_site_id=$1", [snapshot.id]);
  expect(await hidden(other.headers, path)).toBe(absent);
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1 AND tenant_id='orchard'", [other.id]);
  expect(await hidden(other.headers, path)).toBe(absent);
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id='orchard'");
  expect(await hidden(owner.headers, path)).toBe(absent);
});

it.each([
  ["config.js", 'const headers = {"x-api-key":"synthetic-private-value"}'],
  ["config.env.example", "export DB_PASSWORD=synthetic-private-value"],
  ["widget.vue", 'const authorization = "Bearer synthetic-private-value"'],
])("rejects a credential across a split read in %s", async (path, code) => {
  const owner = await signIn();
  const { site, version } = await createSite({ mode: "folder", files: [
    { relpath: "index.html", bytes: Buffer.from("<h1>Example</h1>") },
    { relpath: path, bytes: Buffer.from(" ".repeat(256 * 1024 - 10) + code) },
  ] }, { ownerId: owner.id });
  const reply = await send(owner.headers, "", "POST", { slug: site.slug, versionId: version.id,
    title: "Do not save", confirmFiles: true, requestId: "reject-secret" });
  expect(reply.status).toBe(400);
  const message = await reply.text();
  expect(message).toContain(path);
  expect(message).not.toContain("synthetic-private-value");
  expect((await ok(owner.headers, "?scope=personal")).total).toBe(0);
});

it("keeps count, pagination, direct reads and copies behind the installation version policy", async () => {
  const { publicationPolicy } = await import("@/lib/publication-policy");
  const { owner, other, save } = await source();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const entry = await ok(owner.headers, "", "POST", { ...save, scope: "workspace" });
  const check = vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  for (const viewer of [owner, other]) {
    expect(await ok(viewer.headers, "?scope=workspace&limit=1")).toMatchObject({ total: 0, templates: [] });
    expect((await send(viewer.headers, "/" + entry.id)).status).toBe(404);
    expect((await send(viewer.headers, "/" + entry.id + "/use", "POST", use)).status).toBe(404);
  }
  check.mockRestore();
  await ok(owner.headers, "/" + entry.id, "DELETE");
});

it("keeps workspace snapshots free of live data, even from the owner", async () => {
  const owner = await signIn(), member = await signIn();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const { site, version } = await createSite({ mode: "paste", html: "<p>Orders</p>", capabilities: { db: {} } }, { ownerId: owner.id });
  const record = await ok(owner.headers, "", "POST", { slug: site.slug, versionId: version.id,
    title: "Orders", scope: "workspace", confirmFiles: true, requestId: "save-orders" });
  const copy = await ok(member.headers, "/" + record.id + "/use", "POST", use);
  const data = (slug: string, headers: Credentials, operation: string, body: unknown) =>
    app.request(request("/api/v1/artifacts/" + slug + "/data/" + operation, headers, "POST", body));
  const write = { action: "set", path: "orders/first", data: { customer: "Example" } };
  const snapshot = record.sourceSlug;
  expect((await data(site.slug, owner.headers, "write", write)).status).toBe(200);
  expect((await data(copy.slug, member.headers, "write", write)).status).toBe(200);
  const denied = await data(snapshot, owner.headers, "write", write);
  expect(denied.status).toBe(409);
  expect(await denied.json()).toMatchObject({ code: "conflict", error: expect.stringContaining("template snapshot") });
  const read = await data(snapshot, member.headers, "read", { action: "get", path: write.path });
  expect(read.status).toBe(200);
  expect((await read.json()).document).toBeNull();
  expect((await data(snapshot, owner.headers, "restore", { generation: 1, if_generation: 2 })).status).toBe(409);
  expect(await rbacQuery("SELECT 1 FROM site_data d JOIN sites s ON s.id=d.site_id WHERE s.slug=$1", [snapshot])).toEqual([]);
  await ok(owner.headers, "/" + record.id, "DELETE");
  expect((await data(snapshot, owner.headers, "write", write)).status).toBe(200);
});

it("blocks connector setup and approval on a workspace snapshot", async () => {
  const owner = await signIn();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const base = await ok(owner.headers, "/builtin-linear-triage/use", "POST", use);
  const record = await ok(owner.headers, "", "POST", { slug: base.slug, versionId: base.versionId, title: "Issues",
    scope: "workspace", confirmFiles: true, requestId: "save-issues" });
  const path = "/api/v1/artifacts/" + record.sourceSlug + "/connectors";
  const { declarationHash } = await (await app.request(request(path, owner.headers))).json();
  expect(declarationHash).toBeTruthy();
  for (const action of ["approve", "linear", "secret"]) {
    const secret = action === "secret";
    const response = await app.request(request(path + "/linear/" + action, owner.headers, secret ? "PUT" : "POST",
      secret ? { declarationHash, key: "synthetic-value-placeholder" } : { declarationHash }));
    expect(response.status, action).toBe(409);
    expect((await response.json()).error).toContain("template snapshot");
  }
  expect(await rbacQuery("SELECT 1 FROM site_connectors c JOIN sites s ON s.id=c.site_id WHERE s.slug=$1", [record.sourceSlug])).toEqual([]);
});

it("accepts a login form that reads the current user's input without embedding a password", async () => {
  const owner = await signIn();
  const { site, version } = await createSite({ mode: "folder", files: [
    { relpath: "index.html", bytes: Buffer.from('<input name="password" type="password"><p>Password: at least 8 characters</p>') },
    { relpath: "form.js", bytes: Buffer.from("const password = form.password.value; if (token === null) reset();") },
    { relpath: "form.css", bytes: Buffer.from(":root { --token: #fff }") },
    { relpath: "session.js", bytes: Buffer.from('const headers = { Authorization: `Bearer ${token}` }; hidden ? "password" : "text"') },
    { relpath: "en.json", bytes: Buffer.from('{"password":"Password is required"}') },
    { relpath: "README", bytes: Buffer.from("Use Bearer authentication.") },
  ] }, { ownerId: owner.id });
  const result = await ok(owner.headers, "", "POST", { slug: site.slug, versionId: version.id,
    title: "Account form", confirmFiles: true, requestId: "login-form" });
  expect(result.scope).toBe("personal");
});
