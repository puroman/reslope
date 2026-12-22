import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { getAgentGuide, markdownInstanceName, policySection } from "@/lib/agent-guide";
import { getImportGuide, getSkillVersion } from "@/lib/publish-skill";

export const SKILL_NAME = "reslope";
export const SKILL_URI = `skill://${SKILL_NAME}/SKILL.md`;
export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";

let cachedSkill: string | null = null;
let cachedInstructions: string | null = null;
function committedSkill(): string {
  cachedSkill ??= readFileSync(path.join(process.cwd(), "skills/reslope/SKILL.md"), "utf8");
  return cachedSkill;
}
function committedInstructions(): string {
  cachedInstructions ??= readFileSync(path.join(process.cwd(), "src/content/agent-instructions.md"), "utf8");
  return cachedInstructions;
}

export function parseSkill(text: string): { fields: Record<string, string>; body: string } {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error("SKILL.md has no frontmatter");
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const pair = line.match(/^([a-z][a-z0-9-]*):\s*(.*)$/);
    if (!pair) throw new Error(`Unexpected SKILL.md frontmatter line: ${line}`);
    fields[pair[1]] = pair[2];
  }
  return { fields, body: text.slice(match[0].length) };
}

export type SkillFrontmatter = { name: string; description: string; metadata: Record<string, string> };

export function skillFrontmatter(base: string): SkillFrontmatter {
  const { fields } = parseSkill(committedSkill());
  return { name: fields.name, description: fields.description, metadata: { skill_version: getSkillVersion(), deployment: base } };
}

function yaml(front: SkillFrontmatter): string {
  const lines = [`name: ${front.name}`, `description: ${JSON.stringify(front.description)}`, "metadata:"];
  for (const [key, value] of Object.entries(front.metadata)) lines.push(`  ${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n`;
}

function afterTitle(text: string, block: string): string {
  const title = text.match(/^# .*\n/m);
  if (!title || title.index === undefined) return `${block}\n${text}`;
  const at = title.index + title[0].length;
  return `${text.slice(0, at)}\n${block}${text.slice(at)}`;
}

function deploymentBlock(base: string): string {
  return `This copy is configured for **${base}** (MCP: \`${base}/mcp\`, full reference: ${base}/for-agents.md). The short guide is in [references/guide.md](references/guide.md).\n`;
}

export function skillMarkdown(base: string): string {
  const { body } = parseSkill(committedSkill());
  const policy = policySection();
  return yaml(skillFrontmatter(base)) + afterTitle(body, deploymentBlock(base) + (policy ? `\n${policy}` : ""));
}

export function skillFiles(base: string): Record<string, string> {
  return { "SKILL.md": skillMarkdown(base), "references/guide.md": getAgentGuide(base), "references/import.md": getImportGuide(base) };
}

export function skillZip(base: string): Uint8Array {
  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const [file, text] of Object.entries(skillFiles(base))) entries[`${SKILL_NAME}/${file}`] = [strToU8(text), { mtime: new Date("2026-01-01T00:00:00Z") }];
  return zipSync(entries, { level: 9 });
}

function instructionsBody(base: string): string {
  const text = committedInstructions().split("{{BASE_URL}}").join(base);
  const body = text.replace(/^# .*\n+/, "").replace(/^(#{2,5}) /gm, "#$1 ");
  const policy = policySection().replace(/^## /m, "### ");
  return `${policy ? `${policy}\n` : ""}${body.trimEnd()}\n`;
}

export function agentsSnippet(base: string): string {
  return `<!-- reslope skill_version: ${getSkillVersion()} · source: ${base}/for-agents/AGENTS.md -->\n## ${markdownInstanceName()} (${base})\n\n${instructionsBody(base)}${AGENTS_END}\n`;
}

export const AGENTS_END = "<!-- /reslope -->";

export function cursorRule(base: string): string {
  const description = `Publish, find, share and update artifacts on ${base} (reslope). Use when the user asks to host, share or revise HTML, sites, PDFs or documents there.`;
  return `---\ndescription: ${JSON.stringify(description)}\nalwaysApply: false\n---\n<!-- reslope skill_version: ${getSkillVersion()} · source: ${base}/for-agents/cursor-rule.mdc -->\n# ${markdownInstanceName()} (${base})\n\n${instructionsBody(base)}`;
}

export function skillEntry(base: string) {
  const files = skillFiles(base);
  return {
    uri: SKILL_URI,
    frontmatter: skillFrontmatter(base),
    resources: Object.entries(files).map(([file, text]) => {
      const bytes = Buffer.from(text, "utf8");
      return { uri: `skill://${SKILL_NAME}/${file}`, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, size: bytes.length };
    }),
  };
}

export { installCommands } from "@reslope/contracts/install-commands";
