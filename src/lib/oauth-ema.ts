import { createHash } from "node:crypto";
import { createRemoteJWKSet, customFetch, decodeProtectedHeader, errors as joseErrors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { getUserByVerifiedEmail, upsertUser } from "@/lib/db-accounts";
import { emailDomainAllowed } from "@/lib/email-domain";
import { judgeSignIn, signInRules } from "@/lib/sign-in-policy";
import type { Client as OauthClient } from "@/lib/delegation/clients";
import { OauthError, grantedScopes, normalizeResource, parseScopeList } from "@/lib/delegation/scopes";
import type { User } from "@/lib/types";

export const JWT_BEARER_GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer";
export const ID_JAG_TYP = "oauth-id-jag+jwt";
export const EMA_CLOCK_SKEW_S = 60;
const ALGORITHMS = ["ES256", "RS256"];
const MAX_ASSERTION_CHARS = 8 * 1024;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const DISCOVERY_TIMEOUT_MS = 5_000;
const EMA_SUBJECT_PREFIX = "claude-ema:";

export function emaEnabled(): boolean {
  return config.emaTrustedIssuers.length > 0;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (url, init) => fetch(url, init);
const keySets = new Map<string, { jwksUri: string; keys: JWTVerifyGetKey; fetchedAt: number }>();

export function __setEmaFetchForTests(next: Fetcher | null): void {
  fetcher = next ?? ((url, init) => fetch(url, init));
  keySets.clear();
}

export async function issuerKeys(iss: string, now: number): Promise<JWTVerifyGetKey> {
  const cached = keySets.get(iss);
  if (cached && now - cached.fetchedAt < DISCOVERY_TTL_MS) return cached.keys;
  const discoveryUrl = `${iss.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  let doc: { issuer?: unknown; jwks_uri?: unknown };
  try {
    const res = await fetcher(discoveryUrl, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    doc = await res.json() as typeof doc;
  } catch (error) {
    console.warn("[oauth-ema] issuer discovery failed", discoveryUrl, (error as Error).message);
    throw new OauthError("invalid_grant", "The assertion issuer's keys could not be fetched; try again shortly");
  }
  if (doc.issuer !== iss) throw new OauthError("invalid_grant", "The issuer's discovery document names a different issuer");
  if (typeof doc.jwks_uri !== "string" || !doc.jwks_uri.startsWith("https://")) throw new OauthError("invalid_grant", "The issuer's discovery document has no https jwks_uri");
  const jwksUri = doc.jwks_uri;
  const keys = cached && cached.jwksUri === jwksUri ? cached.keys : createRemoteJWKSet(new URL(jwksUri), {
    timeoutDuration: DISCOVERY_TIMEOUT_MS, cooldownDuration: 30_000, cacheMaxAge: DISCOVERY_TTL_MS,
    [customFetch]: (url: string, init: RequestInit) => fetcher(url, init),
  });
  keySets.set(iss, { jwksUri, keys, fetchedAt: now });
  return keys;
}

export async function claimJti(iss: string, jti: string, expSeconds: number, now: number): Promise<boolean> {
  const id = createHash("sha256").update(`${iss}\n${jti}`).digest("hex");
  await rbacQuery("DELETE FROM oauth_assertion_jtis WHERE expires_at < $1", [now]);
  const rows = await rbacQuery(
    "INSERT INTO oauth_assertion_jtis (id, expires_at) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id",
    [id, (expSeconds + EMA_CLOCK_SKEW_S) * 1000],
  );
  return rows.length === 1;
}

export interface EmaGrant {
  /** Looks the address up. Call it in the transaction that issues the token, because an address can move to another account. */
  account(): Promise<User>;
  scope: string;
  resource: string;
}

const denied = (why: string) => new OauthError("invalid_grant", why);

function audienceList(aud: JWTPayload["aud"]): string[] {
  return aud == null ? [] : Array.isArray(aud) ? aud : [aud];
}

export async function verifyEmaAssertion(
  client: OauthClient,
  input: { assertion: string | null; scope: string | null; resource: string | null },
  issuer: string,
  now = Date.now(),
): Promise<EmaGrant> {
  const trusted = config.emaTrustedIssuers;
  if (trusted.length === 0) throw new OauthError("unsupported_grant_type", "Auto-connect (the jwt-bearer grant) is not enabled on this server");
  const domains = config.allowedEmailDomains;
  if (domains.length === 0) throw denied("Auto-connect needs RESLOPE_ALLOWED_EMAIL_DOMAINS on this server");
  const assertion = input.assertion?.trim() ?? "";
  if (!assertion) throw new OauthError("invalid_request", "assertion is required");
  if (assertion.length > MAX_ASSERTION_CHARS) throw new OauthError("invalid_request", "assertion is too long");

  const resource = normalizeResource(input.resource, issuer, "mcp");
  if (!resource) throw new OauthError("invalid_target", "resource must identify this server");

  let header: ReturnType<typeof decodeProtectedHeader>;
  let unverified: JWTPayload;
  try {
    header = decodeProtectedHeader(assertion);
    const part = assertion.split(".")[1] ?? "";
    unverified = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as JWTPayload;
  } catch {
    throw denied("The assertion is not a well-formed JWT");
  }
  const iss = typeof unverified?.iss === "string" ? unverified.iss : "";
  if (!trusted.includes(iss)) throw denied("The assertion's issuer is not trusted by this server");
  if (typeof header.alg !== "string" || !ALGORITHMS.includes(header.alg)) throw denied("The assertion must be signed with ES256 or RS256");

  const keys = await issuerKeys(iss, now);
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(assertion, keys, {
      issuer: iss, audience: issuer, typ: ID_JAG_TYP, algorithms: ALGORITHMS,
      clockTolerance: EMA_CLOCK_SKEW_S, currentDate: new Date(now), requiredClaims: ["sub", "jti", "exp", "iat"],
    }));
  } catch (error) {
    throw denied(describeJoseFailure(error));
  }
  if (typeof payload.iat !== "number" || payload.iat > now / 1000 + EMA_CLOCK_SKEW_S) throw denied("The assertion was issued in the future");
  if (audienceList(payload.aud).length !== 1) throw denied("The assertion must name this server as its only audience");

  if (payload.client_id !== client.id) throw denied("The assertion was issued to a different client");
  if (typeof payload.sub !== "string" || !payload.sub) throw denied("The assertion has no subject");
  if (typeof payload.jti !== "string" || !payload.jti) throw denied("The assertion has no jti");
  if (typeof payload.exp !== "number") throw denied("The assertion has no expiry");

  const claimed = payload.resource == null ? [] : Array.isArray(payload.resource) ? payload.resource : [payload.resource];
  if (claimed.some((r) => typeof r !== "string" || normalizeResource(r, issuer, "mcp") !== resource)) throw denied("The assertion was issued for another resource");

  let scopes = grantedScopes(input.scope);
  if (typeof payload.scope === "string") {
    const allowed = parseScopeList(payload.scope);
    const narrowed = input.scope ? scopes.filter((s) => allowed.includes(s)) : grantedScopes(payload.scope).filter((s) => allowed.includes(s));
    if (narrowed.length === 0) throw new OauthError("invalid_scope", "The assertion does not allow any scope this server grants");
    scopes = narrowed;
  }

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) throw denied("The assertion carries no e-mail address");
  if (payload.email_verified === false) throw denied("The assertion's e-mail address is not verified");
  const rules = signInRules();
  if (!emailDomainAllowed(email, domains)) {
    const listed = rules.emails.includes(email) || (rules.domains.length > 0 && emailDomainAllowed(email, rules.domains));
    if (!listed) throw denied(`The Claude account's e-mail address is not on a domain this server admits (${domains.join(", ")}) or on its sign-in allowlist; sign in to Claude with your ${domains[0]} account, or ask an administrator to add your address`);
    if (payload.email_verified !== true) throw denied("The assertion's e-mail address is not verified");
  }
  if (judgeSignIn({ email, emailVerified: true }, rules) === "refused") throw denied("The sign-in policy does not admit this account");

  if (!await claimJti(iss, payload.jti, payload.exp, now)) throw denied("The assertion was already used");

  const { sub } = payload;
  return { scope: scopes.join(" "), resource, async account() {
    const user = await resolveEmaUser(iss, sub, email);
    if (user.disabledAt != null) throw denied("The account is disabled");
    return user;
  } };
}

async function resolveEmaUser(iss: string, sub: string, email: string): Promise<User> {
  const existing = await getUserByVerifiedEmail(email);
  if (existing) return existing;
  const subject = EMA_SUBJECT_PREFIX + createHash("sha256").update(`${iss}\n${sub}`).digest("base64url");
  return upsertUser({ authProvider: "oidc", providerSubject: subject, email, emailVerified: true, migrateVerifiedEmail: true });
}

function describeJoseFailure(error: unknown): string {
  if (error instanceof joseErrors.JWTExpired) return "The assertion has expired";
  if (error instanceof joseErrors.JWTClaimValidationFailed) {
    if (error.reason === "missing") return `The assertion's ${error.claim} claim is missing`;
    if (error.claim === "aud") return "The assertion's audience is not this server";
    if (error.claim === "typ") return `The assertion's typ must be ${ID_JAG_TYP}`;
    if (error.claim === "nbf") return "The assertion is not valid yet";
    if (error.claim === "iat") return "The assertion was issued in the future";
    return `The assertion's ${error.claim} claim is missing or invalid`;
  }
  if (error instanceof joseErrors.JWSSignatureVerificationFailed) return "The assertion's signature does not verify";
  if (error instanceof joseErrors.JWKSNoMatchingKey) return "The assertion was signed with a key the issuer does not publish";
  if (error instanceof joseErrors.JOSEAlgNotAllowed) return "The assertion must be signed with ES256 or RS256";
  if (error instanceof joseErrors.JWKSTimeout || error instanceof joseErrors.JOSEError && error.code === "ERR_JWKS_INVALID") return "The issuer's keys could not be fetched; try again shortly";
  return "The assertion is invalid";
}

export function assertionLogFields(assertion: string | null): Record<string, unknown> {
  try {
    const part = (assertion ?? "").split(".")[1] ?? "";
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as JWTPayload;
    const email = typeof claims.email === "string" ? claims.email : "";
    return {
      iss: typeof claims.iss === "string" ? claims.iss.slice(0, 200) : null,
      assertion_client_id: typeof claims.client_id === "string" ? claims.client_id.slice(0, 200) : null,
      email_domain: email.includes("@") ? email.slice(email.lastIndexOf("@") + 1).toLowerCase().slice(0, 100) : null,
      exp_in_s: typeof claims.exp === "number" ? Math.round(claims.exp - Date.now() / 1000) : null,
    };
  } catch {
    return { assertion: "unparseable" };
  }
}
