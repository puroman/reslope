import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";

const origin = "http://test.local";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_ALLOWED_EMAIL_DOMAINS"];
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcp-details-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "example.test";
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests(); rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  __resetRateLimitForTests();
});
async function identity(subject: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: subject, email: `${subject}@example.test`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const headers = { cookie: cookie.split(";")[0], origin, "content-type": "application/json" };
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers, body: JSON.stringify({ name: subject }) }));
  return { ...await response.json(), cookie: headers.cookie } as { token: string; cookie: string };
}
async function connect(token: string) {
  const c = new Client({ name: "team", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name: `reslope_${name}`, arguments: args });
  const content = result.content as { text: string }[];
  return { error: Boolean(result.isError), data: JSON.parse(content[0].text) };
}

it("publishes a single page with a description and gets an auto card, then sets a card without a new version", async () => {
  const alice = await identity("alice");
  const ca = await connect(alice.token);
  const published = await call(ca, "publish", { html: "<html><body><h1>Churn</h1></body></html>", title: "Churn review", description: "Q3 churn by cohort", tags: ["type:report"] });
  expect(published.error).toBe(false);
  expect(published.data).toMatchObject({ description: "Q3 churn by cohort" });
  expect(published.data.preview).toBeUndefined();
  const slug = published.data.slug as string;
  expect((await call(ca, "get_artifact", { slug })).data).toMatchObject({ preview: { source: "auto" } });
  const version = (await call(ca, "export", { slug })).data.versionId;
  const card = await call(ca, "set_preview", { slug, card: { summary: "Who left and why", facts: ["Cloud", "Q3"] } });
  expect(card.error).toBe(false);
  expect(card.data).toMatchObject({ source: "card", card: { summary: "Who left and why" } });
  expect((await call(ca, "export", { slug })).data.versionId).toBe(version);
  const site = await call(ca, "get_artifact", { slug });
  expect(site.data).toMatchObject({ description: "Q3 churn by cohort", preview: { source: "card" } });
  expect((await call(ca, "update", { slug, description: "Q3 churn by cohort and plan", preview: "page" })).data).toMatchObject({ description: "Q3 churn by cohort and plan", preview: { source: "page" } });
  expect((await call(ca, "set_preview", { slug, mode: "default" })).data).toMatchObject({ source: "default" });
  expect((await call(ca, "set_preview", { slug })).error).toBe(true);
});

it("keeps an agent's own preview file instead of an auto card", async () => {
  const alice = await identity("alice");
  const ca = await connect(alice.token);
  const published = await call(ca, "publish", { files: [{ path: "index.html", content: "<h1>Site</h1>" }, { path: "preview.html", content: "<h1>Card</h1>" }], title: "Site" });
  expect(published.error).toBe(false);
  expect(published.data.preview).toBeUndefined();
});

it("re-creates a lost implicit auto card on a keyed replay, but never replaces a preview set since", async () => {
  const ca = await connect((await identity("alice")).token);
  const args = { html: "<html><body><h1>Keyed</h1></body></html>", title: "Keyed", operation_key: "auto-replay-0001" };
  const first = await call(ca, "publish", args);
  const slug = first.data.slug as string;
  await rbacQuery("DELETE FROM site_previews WHERE site_id=(SELECT id FROM sites WHERE slug=$1)", [slug]);
  expect((await call(ca, "publish", args)).data.slug).toBe(slug);
  expect((await call(ca, "get_artifact", { slug })).data).toMatchObject({ preview: { source: "auto" } });
  await call(ca, "set_preview", { slug, mode: "page" });
  await call(ca, "publish", args);
  expect((await call(ca, "get_artifact", { slug })).data).toMatchObject({ preview: { source: "page" } });
});

it("publishes capabilities through remote MCP and exports the declaration for an exact version", async () => {
  const client = await connect((await identity("alice")).token);
  const capabilities = { db: {}, sample: { opaque: ["kept"] } };
  const capabilityWarnings = [{ capability: "sample", code: "inert_capability" }];
  const published = await call(client, "publish", { html: "<h1>Original</h1>", capabilities });
  expect(published).toMatchObject({ error: false, data: { capabilities, capabilityWarnings } });
  const { slug, versionId } = published.data;
  const update = await call(client, "update", { slug, html: "<h1>Updated</h1>", expected_version: versionId });
  expect(update).toMatchObject({ error: false, data: { capabilities } });
  const cleared = await call(client, "edit", {
    slug, path: "index.html", content: "<h1>Cleared</h1>", expected_version: update.data.versionId, capabilities: {},
  });
  expect(cleared).toMatchObject({ error: false, data: { capabilities: {} } });
  expect((await call(client, "get_artifact", { slug, include: ["versions"] })).data).toMatchObject({
    version: { id: cleared.data.versionId, capabilities: {} },
    versions: expect.arrayContaining([expect.objectContaining({ id: versionId, capabilities })]),
  });
  const exported = await call(client, "export", { slug, version_id: versionId });
  expect(exported).toMatchObject({ error: false, data: { versionId, capabilities, capabilityWarnings, files: ["index.html"] } });
  const bytes = await call(client, "export", { slug, version_id: versionId, path: "index.html" });
  expect(Buffer.from(bytes.data.base64, "base64").toString()).toBe("<h1>Original</h1>");
  expect((await call(client, "update", { slug, capabilities: {} })).error).toBe(true);
  const invalid = await client.callTool({ name: "reslope_publish", arguments: {
    html: "invalid", capabilities: { artifact: { publish: "yes" } },
  } });
  expect(invalid.isError).toBe(true);
  expect(invalid.content).toMatchObject([{ type: "text", text: expect.stringContaining("capabilities.artifact.publish") }]);
});

it("reports the connector field path for invalid declarations over remote MCP", async () => {
  const client = await connect((await identity("alice")).token);
  const { tools } = await client.listTools();
  for (const name of ["reslope_publish", "reslope_update", "reslope_edit"]) {
    const capabilities = tools.find(tool => tool.name === name)?.inputSchema.properties?.capabilities as {
      properties?: { connectors?: unknown };
    } | undefined;
    expect(capabilities?.properties?.connectors).toEqual({
      type: "object",
      propertyNames: { type: "string" },
      additionalProperties: {},
      description: "Live connector declarations: scheduled and on-demand requests with owner-held keys. Validated at publish; see /for-agents.md.",
    });
  }
  const result = await client.callTool({ name: "reslope_publish", arguments: {
    html: "<h1>Status</h1>",
    capabilities: { connectors: { status: {
      type: "http", host: "https://status.example.com", every: "1h",
      requests: { status: { get: "/summary", keep: ["uptime"], into: "live/status" } },
    } } },
  } });
  expect(result.isError).toBe(true);
  expect(result.content).toMatchObject([{ type: "text", text: expect.stringContaining("capabilities.connectors.status.host") }]);
});

it("returns short-interval advice with successful MCP publication and edits", async () => {
  const client = await connect((await identity("alice")).token);
  const withInterval = (every: string) => ({ connectors: { status: {
    type: "http", host: "status.example.com", every,
    requests: { status: { get: "/summary", keep: ["uptime"], into: "live/status" } },
  } } });
  const warning = (every: string) => ({
    capability: "connectors", option: "status", code: "connector_interval_short",
    message: expect.stringContaining(`Connector "status" refreshes every ${every}.`),
  });
  const published = await call(client, "publish", { html: "<h1>Status</h1>", capabilities: withInterval("1m") });
  expect(published).toMatchObject({ error: false, data: { capabilities: withInterval("1m"), capabilityWarnings: [warning("1m")] } });
  const { slug, versionId } = published.data;
  const updated = await call(client, "update", { slug, expected_version: versionId, html: "<h1>Live status</h1>" });
  expect(updated).toMatchObject({ error: false, data: { capabilityWarnings: [warning("1m")] } });
  const edited = await call(client, "edit", {
    slug, expected_version: updated.data.versionId, path: "index.html", content: "<h1>New status</h1>", capabilities: withInterval("9m"),
  });
  expect(edited).toMatchObject({ error: false, data: { capabilityWarnings: [warning("9m")] } });
  const changed = await call(client, "update", { slug, expected_version: edited.data.versionId, capabilities: withInterval("10m") });
  expect(changed).toMatchObject({ error: false, data: { capabilities: withInterval("10m") } });
  expect(changed.data.capabilityWarnings).toBeUndefined();
});

it("lets readers export visible bytes and rechecks access for every chunk", async () => {
  const owner = await connect((await identity("owner")).token);
  const reader = await connect((await identity("reader")).token);
  const html = "<html><body>Visible bytes</body></html>";
  const { slug, versionId } = (await call(owner, "publish", { html, visibility: "team" })).data;
  const chunk = { slug, version_id: versionId, path: "index.html" };
  expect(await call(reader, "export", { slug })).toMatchObject({ error: false, data: { versionId, files: ["index.html"] } });
  const result = await call(reader, "export", chunk);
  expect(Buffer.from(result.data.base64, "base64").toString()).toContain("Visible bytes");
  expect((await call(owner, "set_visibility", { slug, visibility: "private" })).error).toBe(false);
  expect((await call(reader, "export", chunk)).error).toBe(true);
});

it("publishes a cover and accepts it as the required visual", async () => {
  const client = await connect((await identity("alice")).token);
  const preview = { template: "todo", facts: ["Tent", "Map"], done: 1 };
  const result = await call(client, "publish", { html: "<h1>Pack</h1>", preview });
  expect(result.data).toMatchObject({ preview: { source: "card" } });
  expect(result.data.previewNextStep).toBeUndefined();
  const card = { template: "report", facts: ["84%"] };
  const change = await call(client, "set_preview", { slug: result.data.slug, card, require_visual: true });
  expect(change.data).toMatchObject({ source: "card", card });
  expect(change.data.notice).toBeUndefined();
});

it("round trips a subject and an original print through agent publication and editing", async () => {
  const client = await connect((await identity("alice")).token);
  const preview = { template: "research", artwork: "wetland", edition: 12, colors: { paper: "#145536", accent: "#ffd440" } };
  const result = await call(client, "publish", { html: "<h1>Field notes</h1>", preview });
  const { slug, versionId } = result.data;
  expect((await call(client, "get_artifact", { slug })).data).toMatchObject({ preview: { card: preview, coverVersionId: versionId } });
  const card = { ...preview, artwork: [{ x: 45, y: 22, w: 87, h: 64, fill: "accent", angle: -11 }] };
  const saved = await call(client, "set_preview", { slug, expected_version: versionId, card });
  expect(saved.data).toMatchObject({ card, coverVersionId: versionId });
  expect((await call(client, "get_artifact", { slug })).data).toMatchObject({ preview: { card } });
});
