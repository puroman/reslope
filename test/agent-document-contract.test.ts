import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { parseSkillText } from "@reslope/contracts/skill-text";
import { agentDocumentResponse } from "@/lib/agent-documents";
import { guideResponse, skillResponse } from "@/lib/application/agent-instructions";
import { getSkillVersion, SKILL_VERSION_HEADER } from "@/lib/publish-skill";

afterEach(() => { vi.unstubAllEnvs(); });

it("keeps each document bound to the serving deployment, including cached sources", async () => {
  const request = new Request("https://origin.example.test/", { headers: { host: "origin.example.test" } });
  for (const base of ["https://one.example.test", "https://two.example.test/library"]) {
    vi.stubEnv("RESLOPE_PUBLIC_URL", base);
    for (const [key, file] of [["agents", "agent-instructions.md"], ["index", "llms.txt"]] as const) {
      const response = agentDocumentResponse(key, request);
      const template = readFileSync("src/content/" + file, "utf8");
      expect(await response.text()).toBe(template.replaceAll("{{BASE_URL}}", base));
      expect(response.headers.get("content-type")).toBe(key === "index" ? "text/plain; charset=utf-8" : "text/markdown; charset=utf-8");
    }
    for (const [index, response] of [await guideResponse(request), await skillResponse(request)].entries()) {
      expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(response.headers.get("vary")).toBe("Host, X-Forwarded-Proto");
      expect(response.headers.get(SKILL_VERSION_HEADER)).toBe(index ? getSkillVersion() : null);
      expect(await response.text()).toContain(base);
    }
  }
});

it("reads only supported fields and keeps colons and body separators intact", () => {
  const body = "# Guide\n\n---\nname: body text";
  const header = "---\nname: test\ndescription: Deploy: one\nunknown: ignored\n---\n\n";
  expect(parseSkillText(header + body)).toEqual({ meta: { name: "test", description: "Deploy: one" }, body });
  expect(parseSkillText("---\nname: test\n---")).toEqual({ meta: { name: "test" }, body: "" });
  expect(parseSkillText(body)).toEqual({ meta: {}, body });
});
