import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { errorResponse, json } from "@/lib/api-http";
import { config } from "@/lib/config";
import { revokeSessionsByOidcSid } from "@/lib/db-accounts";

const logout = "http://schemas.openid.net/event/backchannel-logout";
let trusted: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

async function signingKeys(issuer: string) {
  if (trusted?.issuer === issuer) return trusted.keys;
  const discovery = await fetch(issuer + "/.well-known/openid-configuration");
  if (!discovery.ok) throw new Error("Provider discovery returned HTTP " + discovery.status);
  const metadata = await discovery.json().catch(() => null);
  if (metadata?.issuer !== issuer || !metadata.jwks_uri) throw new Error("Cannot confirm the provider's signing keys");
  const keys = createRemoteJWKSet(new URL(metadata.jwks_uri));
  trusted = { issuer, keys };
  return keys;
}

const invalid = (error: string) => json({ error }, 400);
// The key endpoint failed, which says nothing about the token. A server error lets the provider try again.
const unavailable = new Set(["ERR_JOSE_GENERIC", "ERR_JWKS_INVALID", "ERR_JWKS_TIMEOUT"]);
export async function POST(request: Request) {
  try {
    const token = String((await request.formData()).get("logout_token") ?? "");
    if (!token) return invalid("missing logout_token");
    const { issuer, clientId: audience } = config.oidc;
    const { payload: { events, sid } } = await jwtVerify<{ events?: Record<string, unknown>; sid?: string }>(
      token, await signingKeys(issuer), { issuer, audience });
    if (!events || !(logout in events)) return invalid("not a logout token");
    if (!sid) return invalid("missing sid");
    // A repeated notification succeeds with zero newly revoked sessions.
    return json({ revoked: await revokeSessionsByOidcSid(sid) });
  } catch (error) {
    return error instanceof errors.JOSEError && !unavailable.has(error.code) ? invalid("invalid logout_token: " + error.message) : errorResponse(error);
  }
}
