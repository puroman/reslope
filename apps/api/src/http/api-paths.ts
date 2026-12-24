const agentDocuments = new Set(["/for-agents.md", "/for-agents/guide.md", "/for-agents/AGENTS.md",
  "/for-agents/skill.zip", "/for-agents/cursor-rule.mdc", "/llms.txt", "/AGENTS.md"]);

/** Whether the API or the web app answers a path. deploy/routes.caddy says the same for a hosted gateway. */
export function apiOwns(pathname: string, basePath = "") {
  if (pathname.startsWith("/.well-known/")) return true;
  if (!pathname.startsWith(basePath + "/")) return false;
  const path = pathname.slice(basePath.length);
  return agentDocuments.has(path) || path === "/mcp" || path === "/v1/access/auth/oauth/callback" ||
    /^\/(?:api|\.well-known|vendor\/pdfjs)\//.test(path) || /^\/(?:s|v)\/[^/]+\/og-image\.png$/.test(path) ||
    (path.startsWith("/oauth/") && path !== "/oauth/authorize");
}
