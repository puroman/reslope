import { expect, it, vi } from "vitest";
import { dataMcpTools, mcpTools } from "@reslope/contracts/mcp-tools";
import { POST as retireClaim } from "@/lib/application/retired-site-claim";
import { GET, PATCH, DELETE } from "@/lib/application/site";
import { POST as save } from "@/lib/application/edit";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { listShares } from "@/lib/db-shares";
import { getSiteBySlug } from "@/lib/db-sites";
import { callApi } from "@/lib/mcp/api";
import { createId } from "@/lib/metadata-model";
import { getStorage } from "@/lib/storage";
import { account, bearer, draft, file, member, open, origin } from "./session";

const title = "Intertidal species";
const html = "<h1>" + title + "</h1>";
const operatorKey = "catalog-maintainer";

async function page(options = {}) {
  const owner = await member();
  const result = await owner.ok("publish", { title, html, ...options });
  return { owner, result, slug: result.slug };
}

it("advertises the UI catalog, remote guidance and retry semantics", async () => {
  const { sdk } = await member();
  const { tools } = await sdk.listTools();
  expect(tools.map(t => [t.name, t.title])).toEqual([...mcpTools, ...dataMcpTools]);
  expect(sdk.getInstructions()).toContain("connected remote library");
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const search = byName.get("reslope_find")!;
  expect(search.description).toContain("my artifacts");
  expect(search.description).toContain("remote");
  expect(search.inputSchema.properties?.query).toHaveProperty("description");
  expect(byName.get("reslope_read")?.annotations?.readOnlyHint).toBe(true);
  expect(byName.get("reslope_delete")?.annotations?.destructiveHint).toBe(true);
  for (const suffix of ["delete", "upload_cancel", "upload_write"]) {
    expect(byName.get("reslope_" + suffix)?.annotations?.idempotentHint).toBe(true);
  }
  const retired = [
    "file_start", "file_chunk", "file_finish", "upload_commit", "download_file", "whoami",
    "capabilities", "versions", "rename", "list_shares", "list_sites", "search",
  ];
  for (const alias of retired) {
    expect(byName.has("reslope_" + alias)).toBe(false);
  }
});

it("returns an empty personal listing with a page size but no search", async () => {
  const { ok } = await member();
  expect(await ok("find", { limit: 2 })).toMatchObject({ scope: "mine", collaborating: [], owned: [] });
});

it("exports a known revision, rolls back an edit and deletes the fork separately", async () => {
  const { slug, owner: { ok } } = await page({ share: false });
  expect((await ok("find")).owned).toContainEqual(expect.objectContaining({ slug }));
  const { versionId } = await ok("export", { slug });
  const path = "index.html";
  const bytes = await ok("export", { slug, version_id: versionId, path });
  expect(Buffer.from(bytes.base64, "base64").toString()).toBe(html);
  await ok("update", { slug, title: "Coastal survey" });
  await ok("edit", { slug, path, content: "<p>Dune grass</p>", expected_version: versionId });
  await ok("restore_version", { slug, version_id: versionId });
  expect((await ok("read", { slug })).text).toContain(title);
  const copy = await ok("fork", { slug });
  expect(copy.slug).not.toBe(slug);
  await ok("delete", { slug: copy.slug });
  await ok("delete", { slug });
});

it("uses the external base for a version-specific archive URL", async () => {
  const { slug, owner } = await page();
  const base = "https://catalog.example.test";
  vi.stubEnv("RESLOPE_PUBLIC_URL", base);
  const archive = await owner.ok("export", { slug });
  expect(archive.downloadUrl).toBe(base + "/api/v1/artifacts/" + slug + "/export?version_id=" + archive.versionId);
});

it("keeps a failed range read in the operator log alone", async () => {
  const { slug, owner } = await page();
  const { versionId } = await owner.ok("export", { slug });
  const cause = new Error("disk diagnostic");
  vi.spyOn(getStorage(), "readRange").mockRejectedValueOnce(cause);
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  const result = await owner.refused("export", { slug, version_id: versionId, path: "index.html" });
  expect(result.error).toBe("Operation failed");
  expect(report).toHaveBeenCalledWith("[mcp]", "reslope_export", cause);
});

it("leaves content and optional details intact on a title-only write", async () => {
  const { slug, owner: { ok }, result } = await page({ share: "public" });
  await ok("update", { slug, title: "Shore guide" });
  const details = await ok("get_artifact", { slug, include: ["shares", "versions"] });
  expect(details.version.id).toBe(result.versionId);
  expect(details.shares).toHaveLength(1);
  expect(details.versions).toHaveLength(1);
});

it.each([
  ["get_artifact", {}], ["get_artifact", { include: ["shares"] }], ["delete", {}],
  ["tags", { tags: ["relabel"] }], ["set_visibility", { visibility: "unlisted" }],
  ["set_official", { version_id: "" }],
] as const)("denies a non-owner %s with %j", async (action, fields) => {
  const { slug, result } = await page({ share: action === "get_artifact" ? "public" : false, official: true });
  const other = await member("naturalist");
  await other.refused(action, { slug, ...fields, ...(action === "set_official" && { version_id: result.versionId }) });
});

it("conceals site details before any link exists", async () => {
  const { slug } = await page({ share: false });
  await (await member("visitor")).refused("get_artifact", { slug });
});

it("requires the actual share to read a privately listed page", async () => {
  const { owner, slug } = await page();
  await owner.ok("share", { slug, policy: "public" });
  await (await member("collector")).refused("read", { slug });
});

it.each([
  ["edit", { path: "absent.html", content: "notes" }],
  ["update", { title: "", html: "notes" }],
  ["update", { html: "unguarded" }],
] as const)("rejects %s with %j and preserves the version", async (action, fields) => {
  const { owner, result, slug } = await page();
  const guard = action === "edit" ? { expected_version: result.versionId } : {};
  await owner.refused(action, { ...guard, slug, ...fields });
  expect((await owner.ok("get_artifact", { slug })).version.id).toBe(result.versionId);
});

it("protects a file edit from an older inline replacement", async () => {
  const { owner, slug, result } = await page();
  const expected_version = result.versionId;
  await owner.ok("edit", { slug, expected_version, path: "index.html", content: "<p>Tide pool</p>" });
  await owner.refused("update", { slug, html, expected_version });
  expect((await owner.ok("read", { slug })).text).toContain("Tide pool");
});

it("indexes canonical tags and counts their use across the library", async () => {
  const { result, owner: { ok }, slug } = await page({ tags: ["Project: Coast", "type:report"] });
  const tags = ["project:coast", "type:report"];
  expect(result).toMatchObject({ tags, newTags: tags });
  const catalog = await ok("tags");
  expect(catalog.groups.map((group: { name: string }) => group.name)).toEqual(["project", "type"]);
  expect(catalog.tags).toContainEqual({ tag: tags[0], count: 1 });
  expect((await ok("update", { slug, tags: [...tags, "beach"] })).tags).toEqual([...tags, "beach"]);
  expect((await ok("tags", { slug })).tags).toEqual(["beach", ...tags]);
  expect((await ok("find", { tags: ["beach"] })).results).toEqual([expect.objectContaining({ slug })]);
});

it("requires a target for replacing tags", async () => {
  await (await member()).refused("tags", { tags: ["coast"] });
});

it("keeps the official pointer independent of the latest version and checks its own revision", async () => {
  const { owner: { ok, refused }, result, slug } = await page({ official: true });
  expect(result.officialVersionId).toBe(result.versionId);
  const next = await ok("update", { slug, html: "<p>Ocean atlas</p>", official: true, expected_version: result.versionId });
  expect(next.officialVersionId).toBe(next.versionId);
  const info = await ok("get_artifact", { slug });
  expect(info).not.toHaveProperty("versions");
  expect((await ok("get_artifact", { slug, include: ["versions"] })).versions).toHaveLength(2);
  const pin = { slug, expected_revision: info.officialRevision };
  expect((await ok("set_official", { ...pin, version_id: result.versionId })).currentVersionId).toBe(next.versionId);
  await refused("set_official", { ...pin, version_id: next.versionId });
  await ok("clear_official", { slug });
  expect((await ok("get_artifact", { slug })).officialVersionId).toBeNull();
});

it("keeps the retired claim route from transferring either kind of ownership", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", operatorKey);
  const { slug, owner } = await page();
  const admin = await open(operatorKey);
  const managed = await admin.ok("publish", { html, share: false });
  expect((await retireClaim()).status).toBe(410);
  expect((await getSiteBySlug(slug))?.ownerId).toBe(owner.userId);
  expect((await getSiteBySlug(managed.slug))?.ownerId).toBeNull();
});

it("exempts operator pages and staged transfers from anonymous ownership, quotas and expiry", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", operatorKey);
  vi.stubEnv("RESLOPE_ANON_SITE_TTL_DAYS", "1");
  vi.stubEnv("RESLOPE_QUOTA_SITES_PER_ANON", "1");
  const admin = await open(operatorKey);
  const upload = await draft(admin);
  await upload.write(file(html));
  for (const source of [{ html }, { html: "<p>Plants</p>" }, { upload_id: upload.upload_id }]) {
    const result = await admin.ok("publish", { ...source, share: false });
    expect(result.expiresAt).toBeNull();
    expect((await getSiteBySlug(result.slug))?.anonOwnerId).toBeNull();
  }
});

it("does not accept a staging identity as an anonymous deletion cookie", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", operatorKey);
  const { slug } = await (await open(operatorKey)).ok("publish", { html, share: false });
  const cookie = "reslope_anon=mcp_" + sha256hex("Bearer " + operatorKey);
  const request = new Request(origin + "/api/v1/artifacts/" + slug, { method: "DELETE", headers: { origin, cookie } });
  expect((await DELETE(request, { params: Promise.resolve({ slug }) })).status).not.toBe(200);
  expect(await getSiteBySlug(slug)).toBeTruthy();
});

it("edits in the selected tenant through a link without acquiring title rights", async () => {
  const owner = await member();
  const guest = await member("fieldworker");
  const tenant_id = createId("tenant");
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ($1, $2)", [tenant_id, "Coastal unit"]);
  await rbacQuery("INSERT INTO tenant_members (tenant_id, user_id) VALUES ($1, $2)", [tenant_id, owner.userId]);
  const published = await owner.ok("publish", { html, share: false, tenant_id });
  const { slug } = published;
  expect(published).not.toHaveProperty("editToken");
  expect((await getSiteBySlug(slug))?.tenantId).toBe(tenant_id);
  const { token: share_token } = await owner.ok("share", { slug, policy: "login", mode: "edit" });
  const edit = await guest.ok("edit", { slug, share_token, expected_version: published.versionId, path: "index.html", content: "<p>Reef</p>" });
  await guest.refused("update", { slug, share_token, title: "Reef inventory" });
  const alias = await owner.ok("share", { slug, policy: "email", mode: "view", versionId: edit.versionId });
  expect(alias.share).toMatchObject({ policy: "people", versionId: edit.versionId });
});

it("gives unlisted readers the main link without making it discoverable", async () => {
  const { result, slug, owner: { ok } } = await page();
  const reader = await member("diver");
  expect(result.visibility).toBe("private");
  expect(result.share).toBeUndefined();
  expect((await ok("get_visibility", { slug })).visibility).toBe("private");
  const change = (visibility: string) => ok("set_visibility", { slug, visibility });
  expect(await change("unlisted")).toMatchObject({ visibility: "unlisted", independentLinksUnchanged: true });
  await reader.ok("read", { slug });
  const lookup = async () => JSON.stringify(await reader.ok("find", { query: title }));
  expect(await lookup()).not.toContain(slug);
  await change("public");
  expect(await lookup()).toContain(slug);
  await change("unlisted");
  const { id } = (await getSiteBySlug(slug))!;
  expect(await listShares(id)).toHaveLength(0);
  const [settings] = await rbacQuery("SELECT reader_access FROM site_comment_settings WHERE site_id=$1", [id]);
  expect(settings.reader_access).toBe(1);
});

it("does not grant outsiders the ability to retire an independent link", async () => {
  const { owner, slug } = await page();
  await owner.ok("share", { slug, policy: "public", mode: "comment" });
  const id = (await getSiteBySlug(slug))!.id;
  const links = await listShares(id);
  expect(links).toHaveLength(1);
  await (await member("visitor")).refused("revoke_share", { slug, share_id: links[0].id });
  expect((await listShares(id))[0].revokedAt).toBeNull();
});

it("withdraws main-link access separately from revoking a discussion link", async () => {
  const { owner, slug } = await page();
  const id = (await getSiteBySlug(slug))!.id;
  await owner.ok("set_visibility", { slug, visibility: "unlisted" });
  await owner.ok("share", { slug, policy: "public", mode: "comment" });
  await owner.ok("set_visibility", { slug, visibility: "private" });
  const [link] = await listShares(id);
  expect(link.revokedAt).toBeNull();
  await owner.ok("revoke_share", { slug, share_id: link.id });
  expect((await listShares(id))[0].revokedAt).not.toBeNull();
  await (await member("visitor")).refused("read", { slug });
});

async function endpoints() {
  const source = (token: string) => new Request(origin + "/mcp", { headers: bearer(token) });
  const { token } = await account();
  const sender = source(token);
  const { slug, versionId } = await callApi(sender, "publish", { body: { title, mode: "paste", html } });
  const context = { params: Promise.resolve({ slug }) };
  const http = (method: string, body?: object, suffix = "", auth = token) => new Request(origin + "/api/v1/artifacts/" + slug + suffix, {
    method, headers: { ...bearer(auth), origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { slug, versionId, http, context, sender, source };
}

it("returns the same site representation through both adapters", async () => {
  const { sender, http, context, slug } = await endpoints();
  const reply = await GET(http("GET"), context);
  expect(reply.status).toBe(200);
  expect(await callApi(sender, "get", { slug })).toEqual(await reply.json());
});

it("conceals other accounts' private pages consistently on rename", async () => {
  const { source, http, context, slug } = await endpoints();
  const { token } = await account("passerby");
  const body = { title: "Claimed" };
  const reply = await PATCH(http("PATCH", body, "", token), context);
  expect(reply.status).toBe(404);
  await expect(callApi(source(token), "rename", { slug, body })).rejects.toMatchObject({ statusCode: 404, data: await reply.json() });
});

it("reports the same stale file conflict to HTTP and tool callers", async () => {
  const { sender, http, context, slug, versionId } = await endpoints();
  const query = { expected_version: versionId };
  await callApi(sender, "edit", { slug, query, body: { content: "kelp" } });
  const body = { content: "coral" };
  const reply = await save(http("POST", body, "/edit?expected_version=" + versionId), context);
  expect(reply.status).toBe(409);
  await expect(callApi(sender, "edit", { slug, query, body })).rejects.toMatchObject({ statusCode: 409, data: await reply.json() });
});
