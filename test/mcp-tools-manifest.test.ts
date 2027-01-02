import { readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, expect, it, vi } from "vitest";
import { mcpTools, dataMcpTools, siteMcpTools } from "@reslope/contracts/mcp-tools";
import { createRemoteMcpServer } from "@/lib/mcp/server";

// Read the public SDK responses, including fields which aren't part of the CLI bundle.
async function discover() {
  const peer = new Client({ name: "catalog-check", version: "2" });
  const endpoint = createRemoteMcpServer(new Request("https://library.example.test/mcp"));
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([peer.connect(local), endpoint.connect(remote)]);
    const [tools, resources, prompts, templates] = await Promise.all([peer.listTools(), peer.listResources(), peer.listPrompts(), peer.listResourceTemplates()]);
    return [tools, resources, prompts, templates] as const;
  } finally {
    await Promise.all([peer.close(), endpoint.close()]);
  }
}

type Catalog = Awaited<ReturnType<typeof discover>>;
let catalog: Catalog;
beforeAll(async () => {
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "artifact");
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "");
  vi.stubEnv("RESLOPE_AGENT_POLICY", "");
  for (const [name, value] of Object.entries({ SITES: "on", DOMAIN: "library.example.test", PUBLIC_URL: "https://library.example.test" })) vi.stubEnv("RESLOPE_" + name, value);
  try { catalog = await discover(); } finally { vi.unstubAllEnvs(); }
});

it("advertises the complete wire catalog in order, including descriptions and schemas", () => {
  const file = "test/fixtures/mcp-discovery.json";
  const saved = readFileSync(file, "utf8");
  expect(catalog).toEqual(JSON.parse(saved).map((reply: { result: unknown }) => reply.result));
  expect(catalog[0].tools.map(tool => [tool.name, tool.title])).toEqual([...siteMcpTools, ...mcpTools, ...dataMcpTools]);
});

// Offline discovery has no deployment, so no tool names one. Only the connection copy,
// publish heading and sign-in instructions are local. Preserve the CLI's serialized field order.
function offline([{ tools }, { resources }, { prompts }, { resourceTemplates }]: Catalog) {
  return {
    instructions: "Use these tools with the configured artifact server. If signed out, run reslope login --base <url>. If the server is unreachable, check the connection and retry. Never request tokens in chat. Ask before publishing or changing access.",
    tools: tools.map(tool => ({
      name: tool.name, title: tool.title,
      description: tool.name === "reslope_connection"
        ? "Check the configured server, account and upload limits. Never request a token in chat."
        : tool.description?.replace("artifact (https://library.example.test): ", ""),
      inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, annotations: tool.annotations,
    })),
    resources, resourceTemplates,
    prompts: prompts.map(prompt => prompt.name === "publish" ? { ...prompt, title: "Publish an artifact" } : prompt),
  };
}

it("ships exactly the catalog a signed-out CLI can use", () => {
  const file = "cli/src/mcp-tools.json";
  const bundle = offline(catalog);
  const bytes = JSON.stringify(bundle, null, 2) + "\n";
  expect(bundle.instructions).toContain("reslope login");
  expect(bytes).not.toMatch(/artifact[-_]site|Sample Library|library\.example\.test/i);
  if (process.env.UPDATE_MCP_TOOLS) writeFileSync(file, bytes);
  expect(readFileSync(file, "utf8"), "Refresh the offline catalog with bun run generate:mcp-tools").toBe(bytes);
});

it("makes every safety decision explicit for every command", () => {
  for (const { name, annotations } of catalog[0].tools) {
    expect(annotations, name).toMatchObject({
      readOnlyHint: expect.any(Boolean), destructiveHint: expect.any(Boolean),
      openWorldHint: expect.any(Boolean), idempotentHint: expect.any(Boolean),
    });
  }
});

it.each([
  ["publish", false, false, true],
  ["read", true, false, false],
  ["template_search", true, false, false],
  ["template_get", true, false, false],
  ["template_source", true, false, false],
  ["template_use", false, false, true],
  ["template_save", false, true, true],
  ["template_update", false, true, true],
  ["template_delete", false, true, true],
  ["claim_list", true, false, false],
  ["claim", false, true, false],
  ["set_visibility", false, true, true],
  ["access_people", true, false, false],
  ["access_grant", false, true, true],
  ["access_revoke", false, true, true],
  ["folder_create", false, false, false],
  ["folder_delete", false, true, false],
  ["folder_import", false, false, false],
  ["upload_retry", false, true, true],
  ["upload_cancel", false, true, false],
  ["data_read", true, false, false],
  ["data_write", false, true, false],
  ["data_history", true, false, false],
  ["data_export", true, false, false],
  ["data_restore", false, true, false],
  ["actions_list", true, false, false],
  ["action_run", false, false, false],
  ["data_runtime", true, false, false],
  ["data_personal", false, true, false],
] as const)("%s advertises its effects before a client calls it", (command, readOnlyHint, destructiveHint, openWorldHint) => {
  const tool = catalog[0].tools.find(item => item.name === "reslope_" + command);
  expect(tool?.annotations).toMatchObject({ readOnlyHint, destructiveHint, openWorldHint });
});
