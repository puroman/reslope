import { localPath } from "@/lib/app-path";
import { SCOPES, type Audience } from "@/lib/delegation/scopes";
export { requestBase as issuerFor } from "@/lib/public-base";

export function acceptedOauthAudience(request: Request): Audience {
  return /^\/api(?:\/|$)/.test(localPath(new URL(request.url).pathname)) ? "either" : "mcp";
}

export function bearerChallenge(issuer: string, options: { error?: "invalid_token" | "insufficient_scope"; scope?: string } = {}) {
  const fields = {
    realm: "reslope", error: options.error, resource_metadata: issuer + "/.well-known/oauth-protected-resource/mcp",
    scope: options.scope ?? SCOPES.join(" "),
  };
  const pairs = Object.entries(fields).flatMap(([key, value]) =>
    value ? [key + '="' + value.replace(/["\\]/g, "").replace(/[\r\n]/g, " ") + '"'] : []);
  return "Bearer " + pairs.join(", ");
}
