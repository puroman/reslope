import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { appPath, localPath } from "@/lib/app-path";
import { config } from "@/lib/config";
import { safeEqual, secret, sha256hex } from "@/lib/crypto";
import { consumeOidcFlow, createOidcFlow } from "@/lib/db-accounts";
import { readCookie, isSecureRequest } from "@/lib/http";
import { autoLoginOptedOut } from "@/lib/session/preferences";
import { cookie, flowName, loginMode } from "@/lib/sign-in/cookies";
import { flows, lifetime, OidcError, safeReturnTo } from "@/lib/sign-in/flows";
import { travellingState } from "@/lib/workspace-host";
import { judgeSignIn, signInRules, outsidersMaySignIn, signInRefusal } from "@/lib/sign-in-policy";

export { OidcError, safeReturnTo, SilentLoginFailure, loginFailureTarget, rememberLoginFailureTarget } from "@/lib/sign-in/flows";

type Discovery = { issuer: string; jwks_uri: string; authorization_endpoint: string; token_endpoint: string };
let cached: (Discovery & { keys: ReturnType<typeof createRemoteJWKSet> }) | undefined;
export function __resetDiscoveryForTests() { cached = undefined; }

async function read<T>(operation: string, url: string, timeout: number, init?: RequestInit): Promise<T> {
  let reason = "we could not reach the identity service";
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new OidcError(`${operation} returned HTTP ${response.status}`);
    reason = "the provider's reply was not valid JSON";
    return await response.json() as T;
  } catch (error) {
    if (error instanceof OidcError) throw error;
    if (error instanceof DOMException && error.name === "TimeoutError") throw new OidcError(operation + " timed out. Please try again.");
    throw new OidcError(operation + " failed because " + reason);
  }
}

async function provider() {
  const { issuer } = config.oidc;
  if (!issuer) throw new OidcError("Set RESLOPE_OIDC_ISSUER to enable sign-in");
  if (issuer === cached?.issuer) return cached;
  const metadata = await read<Discovery>("Provider discovery", issuer + "/.well-known/openid-configuration", 5000);
  if (metadata.issuer !== issuer) throw new OidcError("Unexpected issuer in provider settings");
  cached = { ...metadata, keys: createRemoteJWKSet(new URL(metadata.jwks_uri)) };
  return cached;
}

export function redirectUri() {
  if (!config.mainUrl) throw new OidcError("Set RESLOPE_PUBLIC_URL to configure the callback");
  return config.mainUrl + config.oidcRedirectPath;
}

const login = flows({
  createOidcFlow, consumeOidcFlow, callback: redirectUri, secret, hash: sha256hex, now: () => Date.now(),
  equal: (a, b) => safeEqual(a, b),
  challenge: value => createHash("sha256").update(value).digest("base64url"),
  async exchange(code, code_verifier, redirect_uri) {
    const { issuer, keys, token_endpoint } = await provider();
    const { clientId, clientSecret } = config.oidc;
    const body = new URLSearchParams({
      code, code_verifier, redirect_uri, client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code",
    });
    const tokens = await read<{ id_token?: string }>("Code exchange", token_endpoint, 8000, {
      method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    if (!tokens.id_token) throw new OidcError("Missing id_token in the provider's reply");
    return (await jwtVerify(tokens.id_token, keys, { issuer, audience: clientId })).payload;
  },
  refusal(email, emailVerified, silent) {
    const rules = signInRules(), result = judgeSignIn({ email, emailVerified }, rules);
    return result === "refused" || (silent && result === "guest") ? signInRefusal(rules) : null;
  },
});

export async function beginLogin(request: Request, path: string | null, silent = false, switching = false, guest = false) {
  const { authorization_endpoint } = await provider();
  const flow = await login.start(appPath(safeReturnTo(localPath(path || "/"))), silent, switching);
  const query = new URLSearchParams({
    ...flow, state: travellingState(flow.state), response_type: "code", scope: "openid profile email", client_id: config.oidc.clientId,
  });
  const domains = config.allowedEmailDomains;
  if (domains.length === 1 && (silent || !guest || !outsidersMaySignIn())) query.set("hd", domains[0]);
  if (silent || switching) query.set("prompt", silent ? "none" : "login");
  const secure = isSecureRequest(request);
  const key = flowName(secure, silent, flow.state, sha256hex);
  return { url: authorization_endpoint + "?" + query, cookie: cookie(secure, key, flow.state, lifetime) };
}

export function clearFlowCookie(request: Request, silent = false) {
  const secure = isSecureRequest(request), state = new URL(request.url).searchParams.get("state") ?? "";
  return cookie(secure, flowName(secure, silent, state, sha256hex), "", 0);
}

export function completeLogin(request: Request, code: string, state: string) {
  const key = flowName(isSecureRequest(request), loginMode(state) === "silent", state, sha256hex);
  const cancelled = new URL(request.url).searchParams.has("error");
  return login.finish(state, readCookie(request, key), cancelled ? "" : code, autoLoginOptedOut(request));
}
export type OidcClaims = Awaited<ReturnType<typeof completeLogin>>;
