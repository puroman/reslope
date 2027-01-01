import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";

const origin = "https://harbor.example.test";
const settings = {
  RESLOPE_OIDC_ISSUER: "https://identity.test", RESLOPE_OIDC_CLIENT_ID: "test", RESLOPE_OIDC_CLIENT_SECRET: "test",
  RESLOPE_CREATE_POLICY: "open", RESLOPE_PUBLIC_URL: origin, RESLOPE_INSTANCE_DISPLAY_NAME: "Harbor\n Library",
};
let dir: string, client: Client;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcp-identity-"));
  Object.assign(process.env, settings, { RESLOPE_DATA_DIR: dir });
  const user = await upsertUser({ authProvider: "test", providerSubject: "alice", email: "alice@example.test", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers: { cookie: cookie.split(";")[0], origin, "content-type": "application/json" }, body: JSON.stringify({ name: "alice" }) }));
  const { token } = await response.json() as { token: string };
  client = new Client({ name: "identity", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
});
afterEach(async () => {
  await client.close(); await closeDbForTests(); rmSync(dir, { recursive: true, force: true });
  for (const key of ["RESLOPE_DATA_DIR", ...Object.keys(settings)]) delete process.env[key];
  __resetRateLimitForTests();
});
async function call(name: string, args: Record<string, unknown>) {
  const { content, isError } = await client.callTool({ name: `reslope_${name}`, arguments: args });
  const texts = (content as { text: string }[]).map(part => part.text);
  return { isError: isError === true, data: JSON.parse(texts[0]), texts };
}
const publish = async (html: string) => (await call("publish", { html, title: "Tide table", visibility: "private" })).data as { slug: string; versionId: string };

it("names the library and its address in the handshake and in every tool that can change something", async () => {
  expect(client.getServerVersion()).toMatchObject({ name: "reslope", title: "Harbor Library", websiteUrl: origin });
  expect(client.getInstructions()).toMatch(/^Harbor Library \(https:\/\/harbor\.example\.test\) is a connected remote library/);
  const { tools } = await client.listTools();
  const label = `Harbor Library (${origin}): `;
  for (const { name, description, annotations } of tools) expect(description!.startsWith(label), name).toBe(!annotations!.readOnlyHint);
  expect(tools.find(tool => tool.name === "reslope_publish")!.description).toMatch(/^Harbor Library \(\S+\): Publish a new artifact/);
});

it("says how to choose between connected libraries and forbids a silent substitute", () => {
  const instructions = client.getInstructions()!;
  expect(instructions).toContain("the library the user named, then the address in a link, then the user's or project's rules");
  expect(instructions).toContain("never use another library in its place");
});

it("takes an artifact's address in place of its slug, with the version it names", async () => {
  const first = await publish("<p>low tide</p>");
  await call("update", { slug: `${origin}/s/${first.slug}`, html: "<p>high tide</p>", expected_version: first.versionId });
  expect((await call("read", { slug: `${origin}/s/${first.slug}?panel=comments` })).data.text).toContain("high tide");
  expect((await call("read", { slug: `${origin}/s/${first.slug}?version=${first.versionId}` })).data.text).toContain("low tide");
  const copy = (await call("fork", { slug: `${origin}/s/${first.slug}?version=${first.versionId}` })).data;
  expect((await call("read", { slug: copy.slug ?? copy.site.slug })).data.text).toContain("low tide");
});

it("refuses an address on another server before doing anything, and does not repeat the address", async () => {
  const { slug, versionId } = await publish("<p>stays</p>");
  for (const [tool, args] of [["read", {}], ["delete", {}], ["update", { html: "<p>gone</p>", expected_version: versionId }]] as const) {
    const refused = await call(tool, { slug: `https://quay.example.test/s/${slug}?t=secret-part`, ...args });
    expect(refused.isError, tool).toBe(true);
    expect(refused.data).toMatchObject({ code: "other_server" });
    expect(refused.data.error).toContain("quay.example.test");
    expect(refused.data.error).toContain(`Harbor Library (${origin})`);
    const shown = refused.texts.join(" ");
    expect(shown).not.toContain("secret-part");
    expect(shown).not.toContain("To connect an agent");
  }
  expect((await call("read", { slug })).data.text).toContain("stays");
});

it("refuses addresses here that do not name an artifact", async () => {
  for (const address of [`${origin}/v/share-token`, `${origin}/library`, `${origin}/s/`, `${origin}/s/a%2Fb`]) {
    const refused = await call("read", { slug: address });
    expect(refused.isError, address).toBe(true);
    expect(refused.data.error).toContain("does not name an artifact");
    expect(refused.data.error).not.toContain("share-token");
  }
});
