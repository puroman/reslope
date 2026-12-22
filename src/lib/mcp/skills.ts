import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SKILL_NAME, SKILL_URI, skillEntry, skillFiles } from "@/lib/agent-bundle";

const ListSkills = z.object({ method: z.literal("skills/list"), params: z.object({ cursor: z.string().optional() }).passthrough().optional() });
const GetSkill = z.object({ method: z.literal("skills/get"), params: z.object({ uri: z.string() }).passthrough() });

const CACHE = { ttlMs: 300_000, cacheScope: "public" } as const;

export function registerSkill(server: McpServer, base: string) {
  const files = skillFiles(base);
  const front = skillEntry(base).frontmatter;
  for (const file of Object.keys(files)) {
    const uri = `skill://${SKILL_NAME}/${file}`;
    const meta = file === "SKILL.md"
      ? { mimeType: "text/markdown", description: front.description, title: front.name }
      : { mimeType: "text/markdown", description: `reslope skill: ${file}` };
    server.registerResource(file === "SKILL.md" ? SKILL_NAME : `${SKILL_NAME}/${file}`, uri, meta, async (u) => ({ contents: [{ uri: u.href, mimeType: "text/markdown", text: skillFiles(base)[file] }] }));
  }
  server.server.setRequestHandler(ListSkills, async () => ({ resultType: "complete", skills: [skillEntry(base)], ...CACHE }));
  server.server.setRequestHandler(GetSkill, async (request) => {
    if (request.params.uri !== SKILL_URI) throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${request.params.uri}`);
    return { resultType: "complete", skill: skillEntry(base), ...CACHE };
  });
}
