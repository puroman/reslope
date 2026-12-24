import { afterEach, beforeEach, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { getSkillVersion } from "@/lib/publish-skill";
import { installCommands, SKILL_URI, SKILLS_EXTENSION } from "@/lib/agent-bundle";

import { agentDocumentRoutes } from "../apps/api/src/http/agent-document-routes";
const agentRoutes = agentDocumentRoutes();
const zipGET = agentRoutes.fetch;
const agentsGET = agentRoutes.fetch;
const cursorGET = agentRoutes.fetch;

const origin = "http://test.local";
const POLICY = "Offer to share any team-usable artifact; default to team access; never make anything public without an explicit ask.";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_AGENT_POLICY", "RESLOPE_PUBLIC_URL"];
const page = (path: string) => new Request(`${origin}${path}`, { headers: { host: "test.local", "x-forwarded-proto": "http" } });
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-skill-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_AGENT_POLICY = POLICY;
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests(); rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  __resetRateLimitForTests();
});

function checkSkillFrontmatter(text: string, directory: string) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  expect(match, "frontmatter").not.toBeNull();
  const front: Record<string, unknown> = {};
  let block: Record<string, string> | null = null;
  for (const line of match![1].split("\n")) {
    const nested = line.match(/^ {2}([A-Za-z0-9_.-]+): (.+)$/);
    if (nested) { expect(block, line).not.toBeNull(); block![nested[1]] = JSON.parse(nested[2]); continue; }
    const pair = line.match(/^([a-z-]+):(?: (.*))?$/);
    expect(pair, line).not.toBeNull();
    if (pair![2] === undefined) { block = {}; front[pair![1]] = block; continue; }
    block = null; front[pair![1]] = pair![2].startsWith("\"") ? JSON.parse(pair![2]) : pair![2];
  }
  for (const key of Object.keys(front)) expect(["name", "description", "license", "compatibility", "metadata", "allowed-tools"]).toContain(key);
  const name = front.name as string, description = front.description as string;
  expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/); expect(name.length).toBeLessThanOrEqual(64); expect(name).toBe(directory);
  expect(description.length).toBeGreaterThan(0); expect(description.length).toBeLessThanOrEqual(1024);
  for (const value of Object.values(front.metadata as Record<string, unknown>)) expect(typeof value).toBe("string");
  return front as { name: string; description: string; metadata: Record<string, string> };
}

it("serves the skill as a ZIP that unpacks to a valid reslope skill with version and policy", async () => {
  const response = await zipGET(page("/for-agents/skill.zip"));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/zip");
  expect(response.headers.get("x-reslope-skill-version")).toBe(getSkillVersion());
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual(["reslope/SKILL.md", "reslope/references/guide.md", "reslope/references/import.md"]);
  const importGuide = strFromU8(files["reslope/references/import.md"]);
  expect(importGuide).toMatch(/^# Importing work from other providers\n/);
  for (const provider of ["Claude", "ChatGPT", "Grok", "Gemini", "v0", "Lovable"]) expect(importGuide).toContain(provider);
  expect(importGuide).toContain(`${origin}/for-agents.md`);
  const skill = strFromU8(files["reslope/SKILL.md"]);
  const front = checkSkillFrontmatter(skill, "reslope");
  expect(front.metadata).toEqual({ skill_version: getSkillVersion(), deployment: origin });
  expect(skill).toContain(POLICY);
  expect(skill).toContain(`${origin}/mcp`);
  expect(skill).toContain('topic "data"');
  expect(skill).toContain("Recipes for page writes");
  expect(skill).toContain("reslope://skill");
  expect(skill).toContain("references/import.md");
  const guide = strFromU8(files["reslope/references/guide.md"]);
  expect(guide).toContain(POLICY);
  expect(guide).toContain("## data\n");
  expect(guide).toContain(`“Recipes for page writes” in \`${origin}/for-agents.md\``);
  const again = new Uint8Array(await (await zipGET(page("/for-agents/skill.zip"))).arrayBuffer());
  expect(Buffer.from(again).equals(Buffer.from(await (await zipGET(page("/for-agents/skill.zip"))).arrayBuffer()))).toBe(true);
});

it("serves an AGENTS.md block and a Cursor rule for this deployment, with version and policy", async () => {
  process.env.RESLOPE_PUBLIC_URL = "https://artifacts.example.org";
  const agents = await agentsGET(page("/for-agents/AGENTS.md"));
  expect(agents.status).toBe(200);
  const block = await agents.text();
  expect(block.split("\n")[0]).toBe(`<!-- reslope skill_version: ${getSkillVersion()} · source: https://artifacts.example.org/for-agents/AGENTS.md -->`);
  expect(block).toContain("## Reslope (https://artifacts.example.org)");
  expect(block).toContain(POLICY);
  expect(block).not.toContain("{{BASE_URL}}");
  expect(block).not.toMatch(/^# /m); // pastes under an existing title
  const cursor = await (await cursorGET(page("/for-agents/cursor-rule.mdc"))).text();
  const front = cursor.match(/^---\n([\s\S]*?)\n---\n/)![1].split("\n");
  expect(front[0]).toMatch(/^description: ".+"$/); expect(front[1]).toBe("alwaysApply: false"); expect(front).toHaveLength(2);
  expect(cursor).toContain(`skill_version: ${getSkillVersion()}`);
  expect(cursor).toContain(POLICY);
  expect(cursor).toContain("https://artifacts.example.org/for-agents/guide.md");
  const index = await agentRoutes.fetch(page("/llms.txt"));
  expect(await index.text()).toContain("https://artifacts.example.org/for-agents/guide.md");
});

it("leaves the policy out when none is set", async () => {
  delete process.env.RESLOPE_AGENT_POLICY;
  const files = unzipSync(new Uint8Array(await (await zipGET(page("/for-agents/skill.zip"))).arrayBuffer()));
  expect(strFromU8(files["reslope/SKILL.md"])).not.toContain("This deployment's agent policy");
  expect(await (await agentsGET(page("/for-agents/AGENTS.md"))).text()).not.toContain("This deployment's agent policy");
});

async function connect() {
  const user = await upsertUser({ authProvider: "test", providerSubject: "alice", email: "alice@example.test", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers: { cookie: cookie.split(";")[0], origin, "content-type": "application/json" }, body: JSON.stringify({ name: "alice" }) }));
  const { token } = await response.json() as { token: string };
  const c = new Client({ name: "skills", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}

const Entry = z.object({ uri: z.string(), frontmatter: z.object({ name: z.string(), description: z.string(), metadata: z.record(z.string(), z.string()) }), resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) });

it("serves the skill over the MCP Skills extension with verifiable digests", async () => {
  const c = await connect();
  expect(c.getServerCapabilities()?.extensions?.[SKILLS_EXTENSION]).toEqual({});
  expect(c.getServerCapabilities()?.resources).toBeDefined();
  const Cache = { ttlMs: z.number().int().positive(), cacheScope: z.literal("public") };
  const list = await c.request({ method: "skills/list", params: {} }, z.object({ skills: z.array(Entry), ...Cache }));
  expect(list.skills.map((s) => s.uri)).toEqual([SKILL_URI]);
  const entry = list.skills[0];
  expect(entry.frontmatter.name).toBe("reslope");
  for (const file of entry.resources) {
    const read = await c.readResource({ uri: file.uri });
    const bytes = Buffer.from((read.contents[0] as { text: string }).text, "utf8");
    expect(file.digest).toBe(`sha256:${createHash("sha256").update(bytes).digest("hex")}`);
    expect(file.size).toBe(bytes.length);
  }
  const skill = (await c.readResource({ uri: SKILL_URI })).contents[0] as { text: string };
  expect(checkSkillFrontmatter(skill.text, "reslope")).toEqual(entry.frontmatter);
  expect(skill.text).toContain(POLICY);
  const resources = (await c.listResources()).resources.map((r) => r.uri);
  expect(resources).toEqual(expect.arrayContaining([SKILL_URI, "skill://reslope/references/guide.md", "skill://reslope/references/import.md"]));
  const got = await c.request({ method: "skills/get", params: { uri: SKILL_URI } }, z.object({ skill: Entry, ...Cache }));
  expect(got.skill).toEqual(entry);
  await expect(c.request({ method: "skills/get", params: { uri: "skill://other/SKILL.md" } }, z.object({ skill: Entry }))).rejects.toMatchObject({ code: -32602 });
});

it("gives one-line installs that point at this deployment's files", () => {
  const install = installCommands("https://artifacts.example.org");
  expect(install.claude).toContain("https://artifacts.example.org/for-agents/skill.zip"); expect(install.claude).toContain("-d ~/.claude/skills");
  expect(install.codex).toContain("-d ~/.agents/skills");
  expect(install.agents).toContain("https://artifacts.example.org/for-agents/AGENTS.md");
  expect(install.cursor).toContain(".cursor/rules/reslope.mdc");
});

it("re-installing the AGENTS.md block replaces the earlier copy instead of appending a second one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agents-md-"));
  const snippet = join(dir, "snippet.md");
  const command = installCommands(origin).agents.replace(/^curl -fsSL \S+ -o (\S+)/, `cp ${snippet} $1`);
  writeFileSync(join(dir, "AGENTS.md"), "# Repo rules\n\nKeep this.\n");
  writeFileSync(snippet, "<!-- reslope skill_version: old000000000 · source: x -->\n## Reslope (old)\n\nstale rule\n<!-- /reslope -->\n");
  execSync(command, { cwd: dir, shell: "/bin/bash" });
  writeFileSync(snippet, await (await agentsGET(page("/for-agents/AGENTS.md"))).text());
  execSync(command, { cwd: dir, shell: "/bin/bash" });
  execSync(command, { cwd: dir, shell: "/bin/bash" });
  const result = readFileSync(join(dir, "AGENTS.md"), "utf8");
  expect(result.startsWith("# Repo rules\n\nKeep this.\n")).toBe(true);
  expect(result).not.toContain("stale rule");
  expect(result.match(/<!-- reslope skill_version:/g)).toHaveLength(1);
  expect(result.trimEnd().endsWith("<!-- /reslope -->")).toBe(true);
  rmSync(dir, { recursive: true, force: true });
});
