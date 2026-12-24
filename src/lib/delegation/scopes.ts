import { readOnlyMcpTools } from "@reslope/contracts/mcp-tools";

export class OauthError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) {
    super(message);
    this.name = "OauthError";
  }
}

export const SCOPE_READ = "artifacts:read", SCOPE_WRITE = "artifacts:write";
export const SCOPES = [SCOPE_READ, SCOPE_WRITE];
const identity = ["openid", "email"];
/** Opens a full browser session. Only the server's own app may ask for it, so discovery leaves it out. */
export const SCOPE_SESSION = "session";
export const supported = SCOPES.concat(identity);
export const parseScopeList = (value: string): string[] => value.match(/\S+/g) ?? [];

export function requiredScopeForTool(tool: string) {
  return tool.startsWith("reslope_") ? (readOnlyMcpTools.has(tool) ? SCOPE_READ : SCOPE_WRITE) : null;
}

export function artifactConsentScope(current: readonly string[]) {
  return SCOPES.concat(identity.filter(name => current.includes(name))).join(" ");
}

// MCP clients can send their own scopes. Keep the artifact defaults if none apply here.
export function grantedScopes(value?: string | null) {
  const scopes = new Set(parseScopeList(value ?? "").filter(name => supported.includes(name)));
  return scopes.size ? Array.from(scopes) : SCOPES.slice();
}

export function apiGrantedScopes(value: string | null, ownApp = false) {
  if (value === null) return [SCOPE_READ];
  const names = [...new Set(parseScopeList(value))];
  return names.length && names.every(name => supported.includes(name) || (ownApp && name === SCOPE_SESSION)) ? names : null;
}

export type Audience = "either" | "mcp";
export function matchesResource(resource: string, issuer: string, audience: Audience = "either") {
  return resource === issuer + "/mcp" || (audience === "either" && resource === issuer + "/api");
}

export function normalizeResource(raw: string | null | undefined, issuer: string, audience: Audience = "either") {
  if (!raw) return issuer + "/mcp";
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.search || url.hash) return null;
  const resource = url.href.replace(/\/+$/, "");
  if (resource === issuer) return issuer + "/mcp";
  return matchesResource(resource, issuer, audience) ? resource : null;
}
