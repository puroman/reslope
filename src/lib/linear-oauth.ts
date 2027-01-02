import { createHash } from "node:crypto";
import { config } from "@/lib/config";
import { parsePublicUrl } from "@/lib/public-base";
import { SafeFetchError, safeFetch } from "@/lib/safe-fetch";
import { travellingState } from "@/lib/workspace-host";

export const linearCallbackPath = "/api/connectors/linear/callback";
export const linearHost = "api.linear.app";

export function linearOAuthConfig() {
  const { linearClientId: clientId, linearClientSecret: clientSecret, mainUrl } = config;
  if (!clientId || !clientSecret || !mainUrl || !config.artifactSecretKeys.size) return null;
  return { clientId, clientSecret, redirectUri: parsePublicUrl(mainUrl) + linearCallbackPath };
}

type OAuthConfig = NonNullable<ReturnType<typeof linearOAuthConfig>>;
type TokenInput = { code: string; verifier: string } | { refreshToken: string };

export function linearAuthorizationUrl(oauth: OAuthConfig, state: string, verifier: string) {
  const query = new URLSearchParams({
    client_id: oauth.clientId, redirect_uri: oauth.redirectUri, response_type: "code",
    scope: "read", state: travellingState(state), prompt: "consent",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  });
  return "https://linear.app/oauth/authorize?" + query.toString();
}

export async function linearToken(oauth: OAuthConfig, input: TokenInput) {
  const exchange = "code" in input;
  const payload = new URLSearchParams({
    client_id: oauth.clientId, client_secret: oauth.clientSecret,
    ...(exchange ? {
      grant_type: "authorization_code", code: input.code, code_verifier: input.verifier, redirect_uri: oauth.redirectUri,
    } : { grant_type: "refresh_token", refresh_token: input.refreshToken }),
  });
  const response = await safeFetch(`https://${linearHost}/oauth/token`, {
    allowedHost: linearHost, method: "POST", maxBytes: 16 * 1024, acceptStatuses: [400, 401],
    headers: { "content-type": "application/x-www-form-urlencoded" }, body: payload.toString(),
  });
  const value = await response.json();
  if (!response.ok) {
    if (!exchange && (response.status === 401 || value?.error === "invalid_grant")) {
      throw new SafeFetchError("status", "Linear declined the refresh grant", 401);
    }
    throw new Error("Linear did not issue a connector token");
  }
  const { access_token: access, refresh_token: refresh, token_type: type, scope } = value ?? {};
  const isToken = (token: unknown): token is string =>
    typeof token === "string" && token.length >= 16 && token.length <= 4096 && /^[\x21-\x7e]+$/.test(token);
  const scopes = typeof scope === "string" ? scope.trim().split(/[\s,]+/) : scope;
  if (!isToken(access) || !isToken(refresh) || typeof type !== "string" || type.toLowerCase() !== "bearer" ||
      ((exchange || scope !== undefined) && (!Array.isArray(scopes) || scopes.length !== 1 || scopes[0] !== "read"))) {
    throw new Error("Linear did not issue a read-only grant");
  }
  return { access, refresh };
}
