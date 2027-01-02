import { __resetStorageForTests } from "@/lib/storage";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { PUT as putTags } from "@/lib/application/labels";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { putUserSiteRole } from "./site-role";
import { changesTemplateMark, TEMPLATE_TAG } from "@/lib/templates";
import { getSiteTags, setSiteTags } from "@/lib/tags";
import { putTenantAdmin } from "@/lib/role-bindings";
import { personalToken } from "./fixtures/administration";
import { routes } from "../apps/api/src/http/listener";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { keepPowers, select, signedIn } from "../cli/src/accounts";

const origin = "http://test.local";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_ALLOWED_EMAIL_DOMAINS"];
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "templates-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "example.test";
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests();
  __resetStorageForTests();
  rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
});
async function identity(subject: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: subject, email: `${subject}@example.test`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const headers = { cookie: cookie.split(";")[0], origin, "content-type": "application/json" };
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers, body: JSON.stringify({ name: subject }) }));
  return { ...await response.json(), cookie: headers.cookie, id: user.id } as { token: string; cookie: string; id: string };
}
async function connect(token: string, workspace?: string) {
  const c = new Client({ name: "templates", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}`, ...workspace && { "x-artifact-tenant": workspace } } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name: `reslope_${name}`, arguments: args });
  const content = result.content as { text: string }[];
  let data: Record<string, unknown> & { [key: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { data = JSON.parse(content[0].text); } catch { data = { text: content[0].text }; }
  return { error: Boolean(result.isError), data };
}

it("lets only the owner (or an admin) add or remove type:template; other tag edits stay with editors of metadata", async () => {
  expect(changesTemplateMark(["a"], ["a", TEMPLATE_TAG])).toBe(true);
  expect(changesTemplateMark([TEMPLATE_TAG], [TEMPLATE_TAG, "b"])).toBe(false);
  const owner = await identity("owner"), manager = await identity("manager");
  const { site } = await createSite({ mode: "paste", html: "<h1>Deck</h1>" }, { ownerId: owner.id });
  await putUserSiteRole(rbacQuery, site.id, manager.id, "site-admin", owner.id);
  const context = { params: Promise.resolve({ slug: site.slug }) };
  const put = (cookie: string, tags: string[]) => putTags(new Request(`${origin}/api/v1/artifacts/${site.slug}/tags`, { method: "PUT", headers: { cookie, origin, "content-type": "application/json" }, body: JSON.stringify({ tags }) }), context);
  expect((await put(manager.cookie, ["type:slides"])).status).toBe(200);
  const denied = await put(manager.cookie, ["type:slides", "Type: Template"]);
  expect(denied.status).toBe(403);
  expect((await denied.json()).error).toMatch(/owner or an administrator/);
  expect((await put(owner.cookie, ["type:slides", TEMPLATE_TAG])).status).toBe(200);
  expect((await put(manager.cookie, ["type:slides", "project:cloud", TEMPLATE_TAG])).status).toBe(200);
  expect((await put(manager.cookie, ["type:slides"])).status).toBe(403);
});

it("finds templates in one call and starts from one in a second call with title, tags and team access", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token), cb = await connect(bob.token);
  const publish = (title: string, tags: string[]) => call(ca, "publish", { html: `<html><body><h1>${title}</h1><p>${title} body</p></body></html>`, title, tags, visibility: "team" });
  const review = await publish("Design review", ["type:design-review", TEMPLATE_TAG, "project:cloud"]);
  const report = await publish("Quarterly report", ["type:report", TEMPLATE_TAG]);
  const plain = await publish("Design review of Q3", ["type:design-review"]);
  expect(review.error).toBe(false); expect(report.error).toBe(false);

  const all = await call(cb, "templates");
  expect(all.error).toBe(false);
  expect(all.data.templates.map((t: { title: string }) => t.title).sort()).toEqual(["Design review", "Quarterly report"]);
  expect(all.data.templates[0]).toMatchObject({ previewUrl: expect.stringContaining("/api/thumbnails/"), resource: expect.stringMatching(/^reslope:\/\/templates\//), relationship: "team" });
  const design = await call(cb, "templates", { query: "design review" });
  expect(design.data).toMatchObject({ matched: true }); expect(design.data.templates.map((t: { slug: string }) => t.slug)).toEqual([review.data.slug]);
  const none = await call(cb, "templates", { query: "design zebra" });
  expect(none.data.matched).toBe(false); expect(none.data.templates).toHaveLength(2);
  expect((await call(cb, "templates", { project: "cloud" })).data.templates.map((t: { slug: string }) => t.slug)).toEqual([review.data.slug]);
  expect((await call(cb, "templates", { kind: "document" })).data.templates).toEqual([]);

  const fork = await call(cb, "fork", { slug: review.data.slug, title: "Design review: onboarding", tags: ["type:design-review", "project:cloud"], visibility: "team" });
  expect(fork.error).toBe(false);
  expect(fork.data).toMatchObject({ title: "Design review: onboarding", tags: ["type:design-review", "project:cloud"], access: "team" });
  expect(fork.data.titleError ?? fork.data.tagsError ?? fork.data.visibilityError).toBeUndefined();
  expect((await call(cb, "tags", { slug: fork.data.slug })).data.tags).not.toContain(TEMPLATE_TAG);
  expect((await call(cb, "fork", { slug: plain.data.slug })).error).toBe(false);
  const before = (await rbacQuery("SELECT COUNT(*) AS n FROM sites", []))[0].n;
  expect((await call(cb, "fork", { slug: review.data.slug, title: "x".repeat(121) })).error).toBe(true);
  expect((await rbacQuery("SELECT COUNT(*) AS n FROM sites", []))[0].n).toBe(before);
  const foldered = await call(cb, "fork", { slug: report.data.slug, folder_id: "missing-folder" });
  expect(foldered.error).toBe(false); expect(foldered.data.slug).toEqual(expect.any(String)); expect(foldered.data.folderError).toMatch(/retry only reslope_move/);
});

it("serves reslope://templates/{slug} for templates only", async () => {
  const alice = await identity("alice");
  const ca = await connect(alice.token);
  const template = await call(ca, "publish", { html: "<html><body><h1>Proposal</h1></body></html>", title: "Proposal", description: "One-page proposal layout", tags: [TEMPLATE_TAG, "type:proposal"] });
  const plain = await call(ca, "publish", { html: "<html><body><h1>Notes</h1></body></html>", title: "Notes" });
  const templates = (await ca.listResourceTemplates()).resourceTemplates.map((t) => t.uriTemplate);
  expect(templates).toContain("reslope://templates/{slug}");
  const listed = (await ca.listResources()).resources.map((r) => r.uri);
  expect(listed).toContain(`reslope://templates/${template.data.slug}`);
  expect(listed).not.toContain(`reslope://templates/${plain.data.slug}`);
  const read = (await ca.readResource({ uri: `reslope://templates/${template.data.slug}` })).contents[0] as { text: string };
  expect(read.text).toContain("# Template: Proposal");
  expect(read.text).toContain("One-page proposal layout");
  expect(read.text).toContain("reslope_fork");
  await expect(ca.readResource({ uri: `reslope://templates/${plain.data.slug}` })).rejects.toThrow(/not a template/);
  await expect(ca.readResource({ uri: "reslope://templates/missing-slug" })).rejects.toThrow(/not found/);
});

it("lets a reader without source export open a template card, and filters kind before the limit", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token), cb = await connect(bob.token);
  const template = await call(ca, "publish", { html: "<html><body><h1>Brief</h1></body></html>", title: "Brief", description: "Project brief layout", tags: [TEMPLATE_TAG], visibility: "team" });
  expect((await call(cb, "get", { slug: template.data.slug })).error).toBe(true);
  const card = (await cb.readResource({ uri: `reslope://templates/${template.data.slug}` })).contents[0] as { text: string };
  expect(card.text).toContain("# Template: Brief");
  expect(card.text).toContain("Project brief layout");
  const folder = await call(ca, "publish", { html: "<h1>Kit</h1>", title: "Kit", tags: [TEMPLATE_TAG], visibility: "team" });
  await rbacQuery("UPDATE sites SET kind='folder' WHERE slug=$1", [folder.data.slug]);
  for (const title of ["One", "Two", "Three"]) await call(ca, "publish", { html: `<h1>${title}</h1>`, title, tags: [TEMPLATE_TAG], visibility: "team" });
  const kinds = await call(cb, "templates", { kind: "folder", limit: 1 });
  expect(kinds.data.templates.map((t: { title: string; kind: string }) => [t.title, t.kind])).toEqual([["Kit", "folder"]]);
});

it("checks the template mark on the tags inside the write transaction", async () => {
  const owner = await identity("owner");
  const { site } = await createSite({ mode: "paste", html: "<h1>Deck</h1>" }, { ownerId: owner.id });
  await setSiteTags(site.id, ["type:slides", TEMPLATE_TAG], owner.id);
  const seen: string[][] = [];
  await expect(setSiteTags(site.id, ["type:slides"], null, Date.now(), (before, next) => {
    seen.push(before);
    if (changesTemplateMark(before, next)) throw new Error("refused");
  })).rejects.toThrow("refused");
  expect(seen).toEqual([["type:slides", TEMPLATE_TAG]]);
  expect(await getSiteTags(site.id)).toEqual(["type:slides", TEMPLATE_TAG]);
});

it("takes an agent with no artifacts from a task to an editable private copy and a reusable personal template", async () => {
  const agent = await connect((await identity("author")).token);
  const other = await connect((await identity("other")).token);
  const { tools } = await agent.listTools(); // Enable SDK output validation before calling tools.
  expect(tools.find(t => t.name === "reslope_template_search")?.annotations?.readOnlyHint).toBe(true);
  expect(agent.getInstructions()).toContain("reslope_template_search");
  expect((await agent.listResourceTemplates()).resourceTemplates.map(r => r.uriTemplate)).toContain("reslope://template-library/{id}");
  expect((await call(agent, "find")).data.owned).toEqual([]);
  const { data: results } = await call(agent, "template_search", { query: "CRM", scope: "builtin", limit: 1 });
  expect(results.templates).toMatchObject([{ id: "builtin-crm", matches: expect.any(Array) }]);
  expect(results.templates[0].matches.length).toBeGreaterThan(0);
  expect((await call(agent, "template_search", { query: "zzzsquigglezzz" })).data).toMatchObject({ templates: [], total: 0 });
  const id = results.templates[0].id;
  const { data: detail } = await call(agent, "template_get", { id });
  expect(detail).toMatchObject({ files: expect.arrayContaining(["index.html"]), instructions: expect.any(String), dataTrust: "untrusted" });
  expect(detail).not.toHaveProperty("previewHtml");
  const resource = async (client: Client, key: string) => {
    const card = (await client.readResource({ uri: "reslope://template-library/" + key })).contents[0];
    expect(card.mimeType).toBe("application/json");
    if (!("text" in card)) throw new Error("Expected a JSON template resource");
    return JSON.parse(card.text);
  };
  expect(await resource(agent, id)).toEqual(detail);
  const use = { id, title: "Field accounts", request_id: "example-copy-01" };
  const { data: copy } = await call(agent, "template_use", use);
  expect(copy).toMatchObject({ title: use.title, templateId: id, versionId: expect.any(String) });
  expect((await call(agent, "template_use", use)).data.slug).toBe(copy.slug);
  const slug = copy.slug;
  expect((await call(agent, "get_visibility", { slug })).data.access).toBe("private");
  const edit = await call(agent, "edit", { slug, expected_version: copy.versionId, path: "index.html", content: "<h1>Field accounts</h1>" });
  expect(edit.error).toBe(false);
  const { data: source } = await call(agent, "template_source", { slug });
  expect(source).toMatchObject({ workspaceWarning: expect.stringContaining("All workspace members"), versionId: edit.data.versionId, workspaceId: expect.any(String), files: ["index.html"] });
  const save = { slug, title: "Field guide", version_id: source.versionId, request_id: "example-save-01" };
  expect((await call(agent, "template_save", save)).error).toBe(true);
  const { data: personal } = await call(agent, "template_save", { ...save, confirm_files: true });
  expect(personal).toMatchObject({ scope: "personal", canManage: true, versionId: source.versionId });
  expect((await call(agent, "template_save", { ...save, confirm_files: true })).data.id).toBe(personal.id);
  const saved = { id: personal.id };
  vi.stubEnv("RESLOPE_BUILTIN_TEMPLATES", "off");
  expect((await call(agent, "template_search")).data.templates).toMatchObject([saved]);
  await expect(resource(agent, id)).rejects.toThrow();
  expect((await call(agent, "template_update", { ...saved, aliases: ["orchard"] })).data.aliases).toEqual(["orchard"]);
  expect((await call(agent, "template_search", { query: "orchard", scope: "personal" })).data.templates).toMatchObject([saved]);
  expect(await resource(agent, saved.id)).toMatchObject(saved);
  await expect(resource(other, saved.id)).rejects.toThrow();
  expect((await call(other, "template_use", { ...saved, request_id: "unrelated-01" })).error).toBe(true);
  const { data: another } = await call(agent, "template_use", { ...saved, request_id: "example-copy-02" });
  expect(another.slug).not.toBe(slug);
  expect((await call(agent, "template_delete", saved)).error).toBe(true);
  expect((await call(agent, "template_delete", { ...saved, confirm: true })).data.ok).toBe(true);
  await expect(resource(agent, saved.id)).rejects.toThrow();
  expect((await call(agent, "read", { slug: another.slug, file: "index.html" })).data).toMatchObject({ text: expect.stringContaining("Field accounts") });
});

it("publishes an explicit workspace snapshot through CLI and enforces its audience on MCP tools and resources", async () => {
  const owner = await identity("owner"), member = await identity("member");
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  await rbacQuery("INSERT INTO tenants(id,name,slug) VALUES('tenant_alt','Alt','alt')");
  await rbacQuery("INSERT INTO tenant_members(user_id,tenant_id) VALUES($1,'tenant_alt')", [member.id]);
  const app = routes("", new AbortController().signal);
  const baseUrl = "https://cli.example.test";
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "cli"));
  vi.stubEnv("RESLOPE_TOKEN", undefined);
  vi.stubEnv("RESLOPE_URL", baseUrl);
  await signedIn(baseUrl, owner.token, { id: owner.id });
  const account = (await select({ base: baseUrl }))!.connection!;
  const secret = async (userId: string, scopes: string) => (await personalToken(userId, scopes)).authorization.slice(7);
  await keepPowers(account.id, { baseUrl, token: owner.token, userId: owner.id }, {
    token: await secret(owner.id, "workspaces"), scopes: ["workspaces"], expiresAt: Date.now() + 60_000,
  });
  const cli = async (...words: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(["--json", "--tenant", "init", "templates", ...words], {
      out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
    }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, retries: 0, fetch: async (input, init) => app.fetch(new Request(input, init)) }));
    expect(code, err.join("\n")).toBe(0);
    return JSON.parse(out.join("\n"));
  };
  const { templates } = await cli("search", "track sales opportunities", "--limit", "1");
  expect(templates).toMatchObject([{ id: "builtin-crm" }]);
  const copy = await cli("use", templates[0].id, "--request-id", "workspace-copy-01");
  const source = await cli("source", copy.slug, "--scope", "workspace");
  expect(source).toMatchObject({ workspaceId: "init", canPublishWorkspace: true, versionId: copy.versionId });
  const { id } = await cli("save", copy.slug, "--scope", "workspace", "--version-id", source.versionId,
    "--title", "Sales kit", "--request-id", "workspace-save-01", "--confirm-files");
  const uri = "reslope://template-library/" + id;
  const within = await connect(member.token), outside = await connect(member.token, "tenant_alt");
  const readOnly = await mint(new Request(origin + "/api/v1/me/tokens", {
    method: "POST", headers: { origin, cookie: member.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "reader", access: "read" }),
  }));
  const reader = await connect((await readOnly.json()).token);
  expect((await reader.listResources()).resources.map(row => row.uri)).toContain(uri);
  const { data: listing } = await call(reader, "template_search", { scope: "workspace" });
  expect(listing.templates).toMatchObject([{ id }]);
  expect(listing.workspaces).toContainEqual({ workspaceId: "tenant_alt", workspaceName: "Alt" });
  expect((await call(reader, "template_get", { id })).data.title).toBe("Sales kit");
  await expect(call(reader, "template_use", { id, request_id: "reader-copy-01" })).rejects.toThrow(/403|reading only/);
  expect((await call(within, "template_get", { id, tenant_id: "tenant_alt" })).error).toBe(true);
  await expect(outside.readResource({ uri })).rejects.toThrow();
  expect((await outside.listResources()).resources.map(row => row.uri)).not.toContain(uri);
  const { data: saved } = await call(within, "template_use", { id, request_id: "member-copy-01" });
  expect(saved.slug).toEqual(expect.any(String));
  expect((await cli("delete", id, "--scope", "workspace", "--yes")).ok).toBe(true);
  await expect(within.readResource({ uri })).rejects.toThrow();
  expect((await call(within, "get_visibility", { slug: saved.slug })).data.access).toBe("private");

  const changed = await cli("save", copy.slug, "--scope", "workspace", "--version-id", source.versionId,
    "--title", "Revised kit", "--request-id", "workspace-save-02", "--confirm-files");
  await rbacQuery("UPDATE role_bindings SET revision=2 WHERE id=(SELECT binding_id FROM artifact_templates WHERE id=$1)", [changed.id]);
  const manager = await connect(await secret(owner.id, "workspaces"));
  await manager.listTools();
  const result = await call(manager, "template_delete", { id: changed.id, confirm: true });
  expect(result.data).toMatchObject({ ok: true, grantRetained: true, warning: expect.stringContaining("Review snapshot access") });
});
