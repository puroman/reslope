import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { guideResponse as guideGET } from "@/lib/application/agent-instructions";
import { skillResponse as forAgentsGET } from "@/lib/application/agent-instructions";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { dataMcpTools, mcpTools } from "@reslope/contracts/mcp-tools";
import { AGENT_POLICY_MAX_CHARS, getAgentGuide, guideSection, GUIDE_TOPICS, serverInstructions } from "@/lib/agent-guide";
import { getSkillForBase, getSkillMarkdown, getSkillVersion, skillVersionOf } from "@/lib/publish-skill";

const origin = "http://test.local";
const POLICY = "Offer to share any team-usable artifact; default to team access; never make anything public without an explicit ask.";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_AGENT_POLICY"];
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-guide-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open";
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests(); rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  __resetRateLimitForTests();
});
async function connect() {
  const user = await upsertUser({ authProvider: "test", providerSubject: "alice", email: "alice@example.test", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers: { cookie: cookie.split(";")[0], origin, "content-type": "application/json" }, body: JSON.stringify({ name: "alice" }) }));
  const { token } = await response.json() as { token: string };
  const c = new Client({ name: "guide", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}

it("keeps the guide under 8 KB and mentions every tool an agent calls directly", () => {
  const guide = getAgentGuide(origin);
  expect(Buffer.byteLength(guide)).toBeLessThan(8 * 1024);
  const names = new Set<string>([...mcpTools, ...dataMcpTools].map(([name]) => name));
  // The guide names these tools as families. Their own descriptions say the rest.
  for (const family of ["workspace", "sign_in", "access", "admin", "folder", "sharing", "set_sharing", "shortcut", "token", "data", "connector"]) expect(guide).toContain(`\`reslope_${family}_*\``);
  const direct = [...names].filter((name) => !/^reslope_(?:admin|upload|workspace|sign_in|access|folder|sharing|set_sharing|shortcut|token|data|connector)_/.test(name) && name !== "reslope_guide");
  for (const name of direct) expect(guide, name).toContain(name);
  const bare = [...guide.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((word) => word.includes("_") && names.has(`reslope_${word}`));
  expect(bare).toEqual([]);
  for (const topic of GUIDE_TOPICS.filter((name) => name !== "import")) expect(guideSection(topic)).toMatch(new RegExp(`^## ${topic}\\n`));
  for (const name of ["make-it-live", "refresh-data", "import-claude-artifact", "import-from-provider"]) {
    expect(guide).toContain(`\`${name}\``);
    expect(guide).not.toContain(`### ${name}`);
  }
});

it("discovers the compact data topic through MCP and the complete HTTP guide", async () => {
  const c = await connect();
  const listed = (await c.listTools()).tools.find((tool) => tool.name === "reslope_guide");
  expect(listed?.inputSchema.properties?.topic).toMatchObject({ enum: expect.arrayContaining(["data"]) });
  expect(c.getInstructions()).toContain('topic "data"');
  const response = await c.callTool({ name: "reslope_guide", arguments: { topic: "data" } });
  expect(response.isError).not.toBe(true);
  const topic = (response.content as { text: string }[])[0].text;
  expect(Buffer.byteLength(topic)).toBeLessThan(1500);
  expect(topic).toContain('"capabilities":{"db":{}}');
  expect(topic).toContain("if_version");
  expect(topic).toContain("the reader bridge");
  expect(topic).toContain("textContent");
  expect(topic).toContain("eligible signed-in reader");
  expect(topic).toContain("--as view");
  expect(topic).toContain("list the collections the page writes");
  expect(topic).toContain("deployment");
  expect(topic).toContain(`${origin}/for-agents.md`);
  const request = new Request(`${origin}/for-agents/guide.md`, { headers: { host: "test.local", "x-forwarded-proto": "http" } });
  expect(await (await guideGET(request)).text()).toContain(topic);
  const reference = await (await forAgentsGET(new Request(`${origin}/for-agents.md`, { headers: request.headers }))).text();
  expect(reference).toContain(`${origin}/for-agents/guide.md`);
  expect(reference).toContain("Page reads require the reader bridge");
  expect(reference).toContain("pinned share links");
  expect(reference).toContain("textContent");
  expect(reference).toContain("#### Recipes for page writes");
  const skill = await c.readResource({ uri: "reslope://skill" });
  expect((skill.contents[0] as { text: string }).text).toBe(reference);
});

it("directs data authors to the deployment policy before choosing access", () => {
  process.env.RESLOPE_AGENT_POLICY = POLICY;
  const topic = getAgentGuide(origin, "data");
  expect(topic).toContain('topic "publish"');
  expect(getAgentGuide(origin, "publish")).toContain(POLICY);
  expect(Buffer.byteLength(topic)).toBeLessThan(1500);
});

it("repeats the guide's loop verbatim as the TL;DR of /for-agents.md", () => {
  const loop = guideSection("The loop").split("\n").slice(1).join("\n").trim();
  expect(getSkillMarkdown()).toContain(`## TL;DR`);
  expect(getSkillMarkdown()).toContain(loop);
  expect(getSkillMarkdown()).toContain("/for-agents/guide.md");
  expect(readFileSync(join(process.cwd(), "skills/reslope/SKILL.md"), "utf8")).toContain("/for-agents/guide.md");
});

it("serves the guide as a read-only tool, a resource and markdown, without a policy by default", async () => {
  const c = await connect();
  const listed = (await c.listTools()).tools.find((tool) => tool.name === "reslope_guide");
  expect(listed?.annotations?.readOnlyHint).toBe(true);
  const whole = await c.callTool({ name: "reslope_guide", arguments: {} });
  const text = (whole.content as { text: string }[])[0].text;
  expect(text).toContain("## The loop");
  expect(text).not.toContain("agent policy\n");
  const share = (await c.callTool({ name: "reslope_guide", arguments: { topic: "share" } })).content as { text: string }[];
  expect(share[0].text).toContain("## share");
  expect(share[0].text).not.toContain("## comments");
  const resource = await c.readResource({ uri: "reslope://guide" });
  expect((resource.contents[0] as { text: string }).text).toBe(text);
  const http = await guideGET(new Request(`${origin}/for-agents/guide.md`, { headers: { host: "test.local", "x-forwarded-proto": "http" } }));
  expect(http.headers.get("content-type")).toContain("text/markdown");
  expect(await http.text()).toContain(`${origin}/for-agents.md`);
  const instructions = c.getInstructions() ?? "";
  expect(instructions).toBe(serverInstructions(origin));
  expect(instructions).toContain("when the user asks or agrees");
  expect(instructions).not.toContain("only when the user asks");
});

it("delivers RESLOPE_AGENT_POLICY in initialize, the guide, reslope://skill and the top of /for-agents.md", async () => {
  process.env.RESLOPE_AGENT_POLICY = POLICY;
  const c = await connect();
  const instructions = c.getInstructions() ?? "";
  expect(instructions).toContain(POLICY);
  expect(instructions.length).toBeLessThan(4096);
  const guide = ((await c.callTool({ name: "reslope_guide", arguments: { topic: "publish" } })).content as { text: string }[])[0].text;
  expect(guide).toContain(POLICY);
  const skill = (await c.readResource({ uri: "reslope://skill" })).contents[0] as { text: string };
  expect(skill.text).toContain(POLICY);
  const md = await (await forAgentsGET(new Request(`${origin}/for-agents.md`, { headers: { host: "test.local", "x-forwarded-proto": "http" } }))).text();
  const body = md.slice(md.indexOf("\n---\n") + 5);
  expect(body.indexOf(POLICY)).toBeGreaterThan(0);
  expect(body.indexOf(POLICY)).toBeLessThan(body.indexOf("## TL;DR"));
  expect(getSkillVersion()).not.toBe(skillVersionOf(getSkillMarkdown()));
  expect(getSkillForBase(origin)).toContain(`skill_version: ${getSkillVersion()}`);
});

it("cuts a policy that would push the instructions past the upfront limit", () => {
  process.env.RESLOPE_AGENT_POLICY = "x".repeat(5000);
  const instructions = serverInstructions(origin);
  expect(instructions.length).toBeLessThan(4096);
  expect(instructions).toContain(`${"x".repeat(AGENT_POLICY_MAX_CHARS - 1)}…`);
});

it("lets the deployment policy decide default access instead of a generic 'usually private'", async () => {
  const c = await connect();
  const publish = (await c.listTools()).tools.find((tool) => tool.name === "reslope_publish");
  const surfaces = [getAgentGuide(origin), serverInstructions(origin), getSkillMarkdown(), JSON.stringify(publish?.inputSchema)];
  for (const text of surfaces) {
    expect(text).not.toContain("usually private");
    expect(text).toMatch(/agent policy[^.]*sets a default/);
  }
  process.env.RESLOPE_AGENT_POLICY = "3. Default access is team unless the owner asks for private or public.";
  expect(getAgentGuide(origin)).toContain("where they differ (for example on default access), the policy wins");
  expect(serverInstructions(origin)).toContain("it wins where it differs from the above, e.g. on default access");
});

it("applies the policy default to forked copies too, not only to new artifacts", () => {
  const guide = getAgentGuide(origin);
  const fork = guide.split("\n").find((line) => line.includes("`reslope_fork` makes an independent copy"));
  expect(fork).toBeDefined();
  expect(fork).toMatch(/agent policy sets a default[^.]*follow it; otherwise set it `private`/);
  expect(fork).not.toMatch(/^[^;]*and set it `private` unless/);
});

it("applies the policy default in the find-template workflow too", async () => {
  process.env.RESLOPE_AGENT_POLICY = "3. Default access is team unless the owner asks for private or public.";
  const c = await connect();
  const prompt = await c.getPrompt({ name: "find-template", arguments: { kind: "report", topic: "a design review" } });
  const text = prompt.messages.map((m) => (m.content as { text?: string }).text ?? "").join("\n");
  expect(text).toMatch(/agent policy sets a default[^.]*follow it, otherwise make it `private`/);
  expect(text).not.toMatch(/set the copy `private` unless/);
});

it("applies the policy default only to new artifacts; updates keep access unless asked", async () => {
  const c = await connect();
  const tools = (await c.listTools()).tools;
  const describe = (name: string) => JSON.stringify((tools.find((t) => t.name === name)?.inputSchema as { properties: Record<string, unknown> }).properties.visibility);
  expect(describe("reslope_publish")).toMatch(/agent policy[^.]*sets a default/);
  expect(describe("reslope_update")).not.toMatch(/sets a default such as team, follow it/);
  expect(describe("reslope_update")).toMatch(/Omit it to keep the current access/);
  const publish = tools.find((t) => t.name === "reslope_publish")?.description ?? "";
  expect(publish).not.toContain("pass visibility (usually team) only once");
  expect(getAgentGuide(origin)).not.toContain("when the user agreed to share, `visibility` in the same call");
});

it("leaves proactive offers to the deployment policy", async () => {
  expect((await connect()).getInstructions()).not.toContain("propose team");
  process.env.RESLOPE_AGENT_POLICY = "Offer to publish team reports.";
  expect(serverInstructions(origin)).toContain("Offer to publish team reports.");
});

it("serves the import guide as its own topic, outside the 8 KB whole guide", () => {
  const text = getAgentGuide(origin, "import");
  expect(text).toMatch(/^# Importing work from other providers\n/);
  expect(text).toContain("Import only when asked");
  expect(text).toContain("Copy all of it.");
  expect(text).toContain("## Preflight check");
  expect(text).toContain(`${origin}/for-agents.md`);
  expect(getAgentGuide(origin)).not.toContain("## Preflight check");
  expect(GUIDE_TOPICS).toContain("import");
});
