import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/lib/mcp/transport";

beforeEach(() => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "test-mcp-discovery");
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "artifact");
  // The catalog holds every tool, and those for sites are there only with Sites on.
  for (const [name, value] of Object.entries({ RESLOPE_SITES: "on", RESLOPE_DOMAIN: "library.example.test", RESLOPE_PUBLIC_URL: "https://library.example.test" })) vi.stubEnv(name, value);
  vi.stubEnv("RESLOPE_AGENT_POLICY", "");
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "");
});
afterEach(() => { vi.unstubAllEnvs(); });

function post(body: BodyInit) {
  return POST(new Request("https://library.example.test/mcp", {
    method: "POST", body, headers: {
      authorization: "Bearer test-mcp-discovery", accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
  }));
}

it("preserves complete stateless discovery responses in wire order", async () => {
  const discovery = [];
  for (const method of ["tools/list", "resources/list", "prompts/list", "resources/templates/list"]) {
    const response = await post(JSON.stringify({ jsonrpc: "2.0", method, id: 1 }));
    expect(response.status).toBe(200);
    expect(response.headers.has("mcp-session-id")).toBe(false);
    const message = await response.json();
    expect(message.result).toHaveProperty(method === "resources/templates/list" ? "resourceTemplates" : method.split("/")[0]);
    discovery.push(message);
  }
  await expect(JSON.stringify(discovery, null, 2) + "\n").toMatchFileSnapshot("./fixtures/mcp-discovery.json");
});

it("keeps submitted text out of malformed request errors", async () => {
  const response = await post('{"token":secretXYZ}');
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain("secretXYZ");
});

it("rejects invalid UTF-8 instead of replacing bytes in submitted file text", async () => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "reslope_edit", arguments: { slug: "fixture", path: "index.html", content: "X", expected_version: "ver_fixture" } } }));
  body[body.indexOf("X")] = 0xff;
  expect((await post(body)).status).toBe(400);
});

it("refuses a tool name from before 0.2", async () => {
  const call = (name: string) => post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { slug: "missing-artifact" } } })).then(r => r.text());
  for (const name of ["reslope_get_site", "reslope_rollback"]) expect(await call(name)).toContain(`${name} not found`);
});
