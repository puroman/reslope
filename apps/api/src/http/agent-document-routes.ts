import { Hono } from "hono";
import { agentsSnippet, cursorRule, skillZip } from "@/lib/agent-bundle";
import { bundleResponse } from "@/lib/agent-bundle-http";
import { agentDocumentResponse } from "@/lib/agent-documents";
import { guideResponse, skillResponse } from "@/lib/application/agent-instructions";

export function agentDocumentRoutes() {
  const app = new Hono();
  app.get("/for-agents.md", c => skillResponse(c.req.raw));
  app.get("/for-agents/guide.md", c => guideResponse(c.req.raw));
  app.get("/for-agents/skill.zip", c => bundleResponse(c.req.raw, skillZip, "application/zip", "reslope-skill.zip"));
  app.get("/for-agents/AGENTS.md", c => bundleResponse(c.req.raw, agentsSnippet, "text/markdown; charset=utf-8", "AGENTS.md"));
  app.get("/for-agents/cursor-rule.mdc", c => bundleResponse(c.req.raw, cursorRule, "text/markdown; charset=utf-8", "reslope.mdc"));
  app.get("/AGENTS.md", c => agentDocumentResponse("agents", c.req.raw));
  app.get("/llms.txt", c => agentDocumentResponse("index", c.req.raw));
  return app;
}
