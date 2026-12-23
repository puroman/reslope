import { readFileSync } from "node:fs";
import { SITE_NAME } from "@reslope/contracts/brand-card";
import { parseSkillText } from "@reslope/contracts/skill-text";
import { agentPolicy, markdownInstanceName, policySection } from "@/lib/agent-guide";
import { appBasePath } from "@/lib/app-path";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { forwardedProto, type HeaderBag } from "@/lib/http";
import { parsePublicUrl } from "@/lib/public-base";

export const DEFAULT_BASE = "https://reslope.example.com";
export const SKILL_VERSION_HEADER = "x-reslope-skill-version";
export const IMPORT_HEADING = "### Importing work from other providers";
export const skillVersionOf = (source: string) => sha256hex(source).slice(0, 12);

// Only the source files are static. Settings and request addresses can change between reads.
let markdown: string, sources: string, version: string;
export function getSkillMarkdown() {
  return markdown ??= readFileSync("src/content/publish-skill.md", "utf8");
}

export function skillSources() {
  const optional = (file: string) => {
    try { return readFileSync(file, "utf8"); } catch { return ""; }
  };
  return sources ??= [getSkillMarkdown(), optional("skills/reslope/SKILL.md"), optional("src/content/agent-guide.md"), optional("src/content/agent-instructions.md")].join("\n\0\n");
}

export function getSkillVersion() {
  version ??= skillVersionOf(skillSources());
  const name = config.instanceDisplayName, policy = agentPolicy();
  return name === SITE_NAME && !policy ? version : skillVersionOf(JSON.stringify([version, name, policy]));
}

export function resolvePublicBase(headers: HeaderBag) {
  if (config.publicUrl) return parsePublicUrl(config.publicUrl);
  const host = headers.get("host") ?? "";
  if (!/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host)) return DEFAULT_BASE + appBasePath();
  const scheme = forwardedProto(headers) === "http" ? "http" : "https";
  return `${scheme}://${host}${appBasePath()}`;
}

const rebase = (text: string, base: string) => text.replaceAll(DEFAULT_BASE, () => base);

export function getSkillForBase(base: string) {
  const policy = policySection();
  const text = rebase(getSkillMarkdown(), base).replaceAll("{{INSTANCE_NAME}}", markdownInstanceName);
  const page = !policy ? text : /^# .*\n/m.test(text)
    ? text.replace(/^# .*\n/m, title => title + "\n" + policy)
    : policy + "\n" + text;
  return page.replace(/^---\n([\s\S]*?)\n---\n/, (_, fields: string) => {
    const metadata = fields.split("\n").filter(field => !field.startsWith("skill_version:"));
    metadata.splice(1 + metadata.findIndex(field => field.startsWith("name:")), 0, "skill_version: " + getSkillVersion());
    return ["---", ...metadata, "---", ""].join("\n");
  });
}

export type ParsedSkill = ReturnType<typeof parseSkillText>;
export const parseSkill = (base: string): ParsedSkill => parseSkillText(getSkillForBase(base));

export function getImportGuide(base: string) {
  const section = getSkillMarkdown().split("\n" + IMPORT_HEADING + "\n")[1];
  if (section === undefined) throw new Error("publish skill has no import section");
  const body = section.split("\n## ", 1)[0].trimEnd().replace(/^#### /gm, "## ");
  return `# ${IMPORT_HEADING.slice(4)}\n${rebase(body, base)}\n\nFull reference: ${base}/for-agents.md\n`;
}
