import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { POST as issueToken } from "@/lib/application/identity/tokens";
import { upsertUser } from "@/lib/db-accounts";
import { GET, POST } from "@/lib/mcp/transport";
import { mintSession } from "@/lib/session";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { isolatedSharing } from "./fixtures/sharing";

const origin = "http://test.local";
let agent: Client;

isolatePostgres();
isolatedSharing({
  RESLOPE_ALLOWED_EMAIL_DOMAINS: "example.test",
  RESLOPE_CREATE_POLICY: "open",
  RESLOPE_DEFAULT_VISIBILITY: "private",
  RESLOPE_OIDC_ISSUER: "https://identity.test",
  RESLOPE_OIDC_CLIENT_ID: "test",
  RESLOPE_OIDC_CLIENT_SECRET: "test",
});

beforeEach(async () => {
  const alice = await upsertUser({
    authProvider: "test", providerSubject: "alice", email: "alice@example.test", emailVerified: true,
  });
  const session = await mintSession(new Request(origin), alice.id);
  const issued = await issueToken(new Request(origin + "/api/v1/me/tokens", {
    method: "POST", body: JSON.stringify({ name: "alice" }),
    headers: { cookie: session.cookie.split(";")[0], origin, "content-type": "application/json" },
  }));
  expect(issued.status).toBe(201);
  const { token } = await issued.json();
  agent = new Client({ name: "team", version: "1" });
  await agent.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    requestInit: { headers: { authorization: "Bearer " + token } },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      return request.method === "POST" ? POST(request) : GET();
    },
  }));
});
afterEach(() => agent.close());

it("advertises a machine-readable result only for the tools that supply one", async () => {
  const { tools } = await agent.listTools();
  const declared = tools.filter(tool => tool.outputSchema);
  expect(declared.map(tool => tool.name)).toEqual([
    "reslope_sign_in_start", "reslope_sign_in_poll", "reslope_sign_in_approve", "reslope_app_review", "reslope_app_decide",
    "reslope_publish", "reslope_update", "reslope_edit", "reslope_find", "reslope_tags",
    "reslope_shortcut_prepare", "reslope_shortcut_resolve", "reslope_claim_list", "reslope_claim",
    "reslope_get_artifact", "reslope_read", "reslope_grep",
    "reslope_template_search", "reslope_template_get", "reslope_template_source", "reslope_template_use",
    "reslope_template_save", "reslope_template_update", "reslope_template_delete", "reslope_fork", "reslope_get_visibility",
    "reslope_set_lifecycle", "reslope_export", "reslope_feedback", "reslope_comments_list", "reslope_likes", "reslope_like",
    "reslope_notifications_list", "reslope_notification_target", "reslope_upload_status",
    "reslope_server_info", "reslope_collection", "reslope_people_search", "reslope_admin_activity", "reslope_wait",
  ]);

  const schema = (name: string) => tools.find(tool => tool.name === name)?.outputSchema;
  const publication = schema("reslope_publish");
  expect(publication).toMatchObject({
    type: "object",
    properties: { slug: {}, url: {}, versionId: {}, access: {}, capabilities: {}, capabilityWarnings: {} },
  });
  expect(schema("reslope_find")).toMatchObject({ properties: { results: {}, owned: {}, collaborating: {}, sites: {} } });
  expect(schema("reslope_template_search")).toMatchObject({ properties: { workspaces: { type: "array", items: { properties: { workspaceId: {}, workspaceName: {} } } } } });
  expect(schema("reslope_template_delete")).toMatchObject({ properties: { grantRetained: { type: "boolean" }, warning: { type: "string" } } });
  const description = JSON.stringify(publication);
  expect(description).toContain("completed");
  expect(description).not.toContain("processing, ready");
});

it("lets a client follow the same artifact through publication, discovery, inspection and revision", async () => {
  // Discovery enables the SDK's response validation for subsequent calls.
  await agent.listTools();
  async function check(name: string, args: Record<string, unknown>) {
    const reply = await agent.callTool({ name, arguments: args });
    expect(reply.isError, name).not.toBe(true);
    const [message] = reply.content as { type: string; text: string }[];
    expect(message.type, name).toBe("text");
    const body: Record<string, unknown> = JSON.parse(message.text);
    expect(reply.structuredContent, name).toEqual(body);
    return body;
  }

  const publication = await check("reslope_publish", {
    html: "<html><body><h1>Structured</h1></body></html>", title: "Structured", tags: ["project:cloud"], visibility: "team",
  });
  expect(publication).toMatchObject({ slug: expect.any(String), versionId: expect.any(String), access: "team" });
  const { slug, versionId } = publication;
  await check("reslope_find", {});
  await check("reslope_find", { query: "Structured" });
  await check("reslope_find", { scope: "public" });
  await check("reslope_get_artifact", { slug, include: ["versions", "shares"] });
  await check("reslope_get_visibility", { slug });
  await check("reslope_export", { slug, version_id: versionId });
  await check("reslope_read", { slug });
  await check("reslope_tags", {});
  await check("reslope_tags", { slug });
  await check("reslope_comments_list", { slug });
  await check("reslope_feedback", { slug, format: "checklist" });
  await check("reslope_update", { slug, expected_version: versionId, html: "<html><body><h1>Structured v2</h1></body></html>" });
  await check("reslope_update", { slug, title: "Renamed" });

  const guide = await agent.callTool({ name: "reslope_guide", arguments: {} });
  expect(guide.structuredContent).toBeUndefined();
  const missing = await agent.callTool({ name: "reslope_get_artifact", arguments: { slug: "missing-artifact" } });
  expect(missing.content).toContainEqual({ type: "text", text: expect.stringContaining("reslope_read") });
  expect(missing.isError).toBe(true);
  expect(missing.structuredContent).toBeUndefined();
});
