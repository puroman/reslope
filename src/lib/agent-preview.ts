import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PathKind } from "@/lib/storage";

export const AGENT_PREVIEW_PAGE = "preview.html";
export const AGENT_PREVIEW_IMAGE = "preview.png";
export const AGENT_PREVIEW_FILES = [AGENT_PREVIEW_PAGE, AGENT_PREVIEW_IMAGE] as const;

export const PREVIEW_TEMPLATE_URI = "reslope://preview-template";
export const PREVIEW_SKILL_URI = "reslope://preview-skill";

export async function findAgentPreview(stat: (name: string) => Promise<PathKind>): Promise<string | null> {
  for (const name of AGENT_PREVIEW_FILES) if ((await stat(name)) === "file") return name;
  return null;
}

export function hasAgentPreview(relpaths: Iterable<string>): boolean {
  for (const relpath of relpaths) if ((AGENT_PREVIEW_FILES as readonly string[]).includes(relpath)) return true;
  return false;
}

export function agentPreviewImagePage(): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:${tokens.paper}}img{display:block;width:100%;height:100%;object-fit:cover;object-position:top center}</style></head><body><img src="${AGENT_PREVIEW_IMAGE}" alt=""></body></html>`;
}

let cachedTemplate: string | null = null;
let cachedSkill: string | null = null;

export function getPreviewSkill(): string {
  cachedSkill ??= readFileSync(path.join(process.cwd(), "src/content/preview-skill.md"), "utf8");
  return cachedSkill;
}

export function getPreviewTemplate(): string {
  cachedTemplate ??= readFileSync(path.join(process.cwd(), "src/content/preview-template.html"), "utf8");
  return cachedTemplate;
}
