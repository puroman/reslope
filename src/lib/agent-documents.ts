import { readFileSync } from "node:fs";
import { getAgentGuide } from "@/lib/agent-guide";
import { getSkillForBase, getSkillVersion, resolvePublicBase, SKILL_VERSION_HEADER } from "@/lib/publish-skill";

function template(file: string) {
  let content: string;
  return (base: string) => (content ??= readFileSync("src/content/" + file, "utf8")).replaceAll("{{BASE_URL}}", () => base);
}

const render = { index: template("llms.txt"), agents: template("agent-instructions.md"), guide: getAgentGuide, skill: getSkillForBase };

export function agentDocumentResponse(document: keyof typeof render, request: Request) {
  const mime = document === "index" ? "text/plain" : "text/markdown";
  const body = render[document](resolvePublicBase(request.headers));
  return new Response(body, { headers: {
    "content-type": mime + "; charset=utf-8",
    "cache-control": "public, max-age=3600",
    vary: "Host, X-Forwarded-Proto",
    ...(document === "skill" ? { [SKILL_VERSION_HEADER]: getSkillVersion() } : {}),
  } });
}
