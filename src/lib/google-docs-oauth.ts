import { travellingState } from "@/lib/workspace-host";
import { createHash } from "node:crypto";
import { config } from "@/lib/config";
import { parsePublicUrl } from "@/lib/public-base";
import { SafeFetchError, safeFetch } from "@/lib/safe-fetch";

export const googleDocsCallbackPath = "/api/connectors/google-docs/callback";
const googleDocsScope = "https://www.googleapis.com/auth/documents.readonly";
const tokenHost = "oauth2.googleapis.com";

export function googleDocsOAuthConfig() {
  const { googleDocsClientId: clientId, googleDocsClientSecret: clientSecret, mainUrl } = config;
  if (!clientId || !clientSecret || !mainUrl || !config.artifactSecretKeys.size) return null;
  return { clientId, clientSecret, redirectUri: parsePublicUrl(mainUrl) + googleDocsCallbackPath };
}

export function googleAuthorizationUrl(
  oauth: NonNullable<ReturnType<typeof googleDocsOAuthConfig>>,
  state: string, verifier: string,
) {
  const query = new URLSearchParams({
    client_id: oauth.clientId, redirect_uri: oauth.redirectUri, response_type: "code",
    scope: googleDocsScope, state: travellingState(state), access_type: "offline", prompt: "consent select_account",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + query.toString();
}

type TokenInput = { code: string; verifier: string } | { refreshToken: string };

export async function googleDocsToken(oauth: NonNullable<ReturnType<typeof googleDocsOAuthConfig>>, input: TokenInput) {
  const exchange = "code" in input;
  const payload = new URLSearchParams({
    client_id: oauth.clientId, client_secret: oauth.clientSecret,
    ...(exchange ? {
      grant_type: "authorization_code", code: input.code, code_verifier: input.verifier, redirect_uri: oauth.redirectUri,
    } : { grant_type: "refresh_token", refresh_token: input.refreshToken }),
  });
  const response = await safeFetch(`https://${tokenHost}/token`, {
    allowedHost: tokenHost, method: "POST", maxBytes: 16 * 1024, acceptStatuses: [400, 401],
    headers: { "content-type": "application/x-www-form-urlencoded" }, body: payload.toString(),
  });
  const value = await response.json();
  if (!response.ok) {
    if (!exchange && value?.error === "invalid_grant") {
      throw new SafeFetchError("status", "Google declined the offline grant", 401);
    }
    throw new Error("Google did not issue a connector token");
  }
  const { access_token: access, refresh_token: refresh, token_type: type, scope } = value ?? {};
  const isToken = (token: unknown): token is string =>
    typeof token === "string" && token.length >= 16 && token.length <= 4096 && /^[\x21-\x7e]+$/.test(token);
  if (!isToken(access) || typeof type !== "string" || type.toLowerCase() !== "bearer" ||
      ((exchange || scope !== undefined) && scope !== googleDocsScope) ||
      ((exchange || refresh !== undefined) && !isToken(refresh))) {
    throw new Error("Google did not issue the requested offline Docs grant");
  }
  return { access, refresh: isToken(refresh) ? refresh : undefined };
}
