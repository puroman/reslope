import { token } from "@/lib/application/identity/exchange";
import { authorizationServer } from "@/lib/application/identity/discovery";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";
import { POST as mcp } from "@/lib/mcp/transport";
import { disableUser } from "@/lib/admin";
import { isClaudeIssuerUrl } from "@/lib/config";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import * as accounts from "@/lib/db-accounts";
import { getOauthToken, getUser, getUserByVerifiedEmail, upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { sha256hex } from "@/lib/crypto";
import { __setClientDocumentTransportForTests } from "@/lib/client-directory";
import { __setEmaFetchForTests, JWT_BEARER_GRANT } from "@/lib/oauth-ema";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { updateSettings } from "@/lib/settings";
import { mintSession, resolveSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { canReadSite } from "@/lib/share";
import { siteSharingChange } from "@/lib/application/main-sharing";

const origin = "http://test.local";
const ISSUER = "https://identity.anthropic.com/issuers/iss_test_org_1";
const OTHER_ISSUER = "https://identity.anthropic.com/issuers/iss_other_org";
const JWKS_URI = "https://identity.anthropic.com/issuers/iss_test_org_1/jwks";
const CLAUDE_CLIENT = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const OTHER_CLIENT = "https://chatgpt.com/oauth/abc/client.json";
const documents: Record<string, unknown> = {
  [CLAUDE_CLIENT]: { client_id: CLAUDE_CLIENT, client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" },
  [OTHER_CLIENT]: { client_id: OTHER_CLIENT, client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/connector/oauth/abc"], token_endpoint_auth_method: "none" },
};

let key: CryptoKey;
let otherKey: CryptoKey;
let publicJwk: JWK;
let dir: string;
let fetched: string[] = [];
let jtiCounter = 0;
let run = "";
const at = (local: string) => `${local}-${run}@work.example`;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  key = pair.privateKey;
  publicJwk = { ...await exportJWK(pair.publicKey), kid: "k1", alg: "ES256", use: "sig" };
  otherKey = (await generateKeyPair("ES256")).privateKey;
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "oauth-ema-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "work.example";
  process.env.RESLOPE_EMA_TRUSTED_ISSUERS = ISSUER;
  fetched = [];
  run = Math.random().toString(36).slice(2, 10);
  __setClientDocumentTransportForTests({
    fetch: async (url) => (url in documents ? new Response(JSON.stringify(documents[url]), { headers: { "content-type": "application/json", "cache-control": "max-age=300" } }) : new Response("not here", { status: 404 })),
    lookup: async () => [{ address: "104.18.32.47" }],
  });
  __setEmaFetchForTests(async (url) => {
    fetched.push(url);
    if (url === `${ISSUER}/.well-known/openid-configuration`) return Response.json({ issuer: ISSUER, jwks_uri: JWKS_URI });
    if (url === JWKS_URI) return Response.json({ keys: [publicJwk] });
    if (url === `${OTHER_ISSUER}/.well-known/openid-configuration`) return Response.json({ issuer: OTHER_ISSUER, jwks_uri: JWKS_URI });
    return new Response("not here", { status: 404 });
  });
});

afterEach(async () => {
  await closeDbForTests();
  rmSync(dir, { recursive: true, force: true });
  __setClientDocumentTransportForTests(null);
  __setEmaFetchForTests(null);
  __resetRateLimitForTests();
  for (const k of ["RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_ALLOWED_EMAIL_DOMAINS", "RESLOPE_EMA_TRUSTED_ISSUERS"]) delete process.env[k];
});

interface AssertionOptions {
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  signer?: CryptoKey;
  omit?: string[];
}

async function assertion(opts: AssertionOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claims: Record<string, unknown> = {
    iss: ISSUER, sub: "opaque-subject-1", email: at("alex"), aud: [origin], client_id: CLAUDE_CLIENT,
    iat: now, nbf: now - 15, exp: now + 45, jti: `jti-${++jtiCounter}-${Math.random().toString(36).slice(2)}`, ...opts.claims,
  };
  for (const name of opts.omit ?? []) delete claims[name];
  return new SignJWT(claims).setProtectedHeader({ alg: "ES256", typ: "oauth-id-jag+jwt", kid: "k1", ...opts.header }).sign(opts.signer ?? key);
}

async function exchange(form: Record<string, string>) {
  const res = await token.POST(new Request(`${origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) }));
  return { status: res.status, body: await res.json() as Record<string, string | number> };
}

const grant = async (jwt: string, extra: Record<string, string> = {}) =>
  exchange({ grant_type: JWT_BEARER_GRANT, assertion: jwt, client_id: CLAUDE_CLIENT, resource: `${origin}/mcp`, ...extra });

const ping = (bearer: string) => mcp(new Request(`${origin}/mcp`, {
  method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
}));

function unsignedJwt(header: Record<string, unknown>, claims: Record<string, unknown>): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${b64(header)}.${b64(claims)}.`;
}

describe("discovery", () => {
  it("advertises the jwt-bearer grant only while auto-connect is configured", async () => {
    let doc = await (await authorizationServer(new Request(`${origin}/.well-known/oauth-authorization-server`))).json();
    expect(doc.grant_types_supported).toContain(JWT_BEARER_GRANT);
    expect(doc.issuer).toBe(origin);
    delete process.env.RESLOPE_EMA_TRUSTED_ISSUERS;
    doc = await (await authorizationServer(new Request(`${origin}/.well-known/oauth-authorization-server`))).json();
    expect(doc.grant_types_supported).not.toContain(JWT_BEARER_GRANT);
  });

  it("accepts only exact Claude issuer URLs in the trusted list", () => {
    expect(isClaudeIssuerUrl(ISSUER)).toBe(true);
    expect(isClaudeIssuerUrl(`${ISSUER}/`)).toBe(true);
    for (const bad of ["http://identity.anthropic.com/issuers/x", "https://identity.anthropic.com.evil.test/issuers/x", "https://evil.test/issuers/x",
      "https://identity.anthropic.com/issuers/", "https://identity.anthropic.com/issuers/x/y", "https://identity.anthropic.com/issuers/x?y=1", "https://accounts.google.com"]) {
      expect(isClaudeIssuerUrl(bad), bad).toBe(false);
    }
  });
});

describe("signing in", () => {
  it("signs a new teammate in by e-mail, with a per-user access token and no refresh token", async () => {
    const res = await grant(await assertion());
    expect(res.status).toBe(200);
    expect(res.body.token_type).toBe("Bearer");
    expect(res.body.expires_in).toBe(3600);
    expect(res.body.refresh_token).toBeUndefined();
    expect(res.body.scope).toBe("artifacts:read artifacts:write");
    expect(String(res.body.access_token)).toMatch(/^aho_/);
    expect((await ping(String(res.body.access_token))).status).toBe(200);

    const user = await getUserByVerifiedEmail(at("alex"));
    expect(user).not.toBeNull();
    const row = await getOauthToken(sha256hex(String(res.body.access_token)));
    expect(row).toMatchObject({ userId: user!.id, kind: "access", clientId: CLAUDE_CLIENT, resource: `${origin}/mcp` });
    expect(fetched).toEqual([`${ISSUER}/.well-known/openid-configuration`, JWKS_URI]);
    await grant(await assertion());
    expect(fetched).toHaveLength(2);
  });

  it("maps to the account a Google sign-in created, and a later Google sign-in keeps the auto-connect account", async () => {
    const google = await upsertUser({ authProvider: "oidc", providerSubject: `google-1-${run}`, email: at("sam"), emailVerified: true, migrateVerifiedEmail: true });
    const res = await grant(await assertion({ claims: { email: at("sam") } }));
    expect(res.status).toBe(200);
    expect((await getOauthToken(sha256hex(String(res.body.access_token))))!.userId).toBe(google.id);
    expect((await upsertUser({ authProvider: "oidc", providerSubject: `google-1-${run}`, email: at("sam"), emailVerified: true, migrateVerifiedEmail: true })).id).toBe(google.id);

    const first = await grant(await assertion({ claims: { email: at("new"), sub: `s-new-${run}` } }));
    const created = (await getOauthToken(sha256hex(String(first.body.access_token))))!.userId;
    const later = await upsertUser({ authProvider: "oidc", providerSubject: `google-new-${run}`, email: at("new"), emailVerified: true, migrateVerifiedEmail: true });
    expect(later.id).toBe(created);
    const again = await grant(await assertion({ claims: { email: at("new"), sub: `s-new-${run}` } }));
    expect((await getOauthToken(sha256hex(String(again.body.access_token))))!.userId).toBe(created);
  });

  it("issues no token for an account after the address has left it", async () => {
    const account = { authProvider: "oidc", providerSubject: `google-m-${run}`, emailVerified: true } as const;
    const { id } = await upsertUser({ ...account, email: at("moving") });
    const real = accounts.getUserByVerifiedEmail;
    let lookedUp!: () => void;
    const lookup = new Promise<void>(resolve => { lookedUp = resolve; });
    // Started out here, so it is a request of its own. It moves the address as soon as the lookup has found it.
    const move = (async () => {
      await lookup;
      await upsertUser({ ...account, email: at("moved") });
      return rbacQuery("SELECT id FROM oauth_tokens WHERE user_id=$1", [id]);
    })();
    vi.spyOn(accounts, "getUserByVerifiedEmail").mockImplementationOnce(async (...args) => {
      const user = await real(...args);
      lookedUp();
      await new Promise(resolve => setTimeout(resolve, 100));
      return user;
    });
    const res = await grant(await assertion({ claims: { email: at("moving") } }));
    expect((await getOauthToken(sha256hex(String(res.body.access_token))))!.userId).toBe(id);
    expect(await move, "tokens that existed when the address moved").toHaveLength(1);
  });

  it("does not match an unverified address", async () => {
    const unverified = await upsertUser({ authProvider: "oidc", providerSubject: `google-u-${run}`, email: at("una"), emailVerified: false });
    const res = await grant(await assertion({ claims: { email: at("una") } }));
    expect(res.status).toBe(200);
    expect((await getOauthToken(sha256hex(String(res.body.access_token))))!.userId).not.toBe(unverified.id);
  });

  it("grants requested ∩ supported scopes, narrowed by the assertion's own scope", async () => {
    let res = await grant(await assertion(), { scope: "artifacts:read openid other:thing" });
    expect(res.body.scope).toBe("artifacts:read openid");
    res = await grant(await assertion({ claims: { scope: "artifacts:read" } }), { scope: "artifacts:read artifacts:write" });
    expect(res.body.scope).toBe("artifacts:read");
    res = await grant(await assertion({ claims: { scope: "artifacts:write" } }), { scope: "artifacts:read" });
    expect(res).toMatchObject({ status: 400, body: { error: "invalid_scope" } });
  });

  it("accepts a request without resource, and a string aud", async () => {
    const res = await exchange({ grant_type: JWT_BEARER_GRANT, assertion: await assertion({ claims: { aud: origin } }), client_id: CLAUDE_CLIENT });
    expect(res.status).toBe(200);
  });
});

describe("refusals", () => {
  const refused = async (jwt: string | Promise<string>, extra: Record<string, string> = {}) => {
    const res = await grant(await jwt, extra);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error).toBe("invalid_grant");
    expect(res.body.access_token).toBeUndefined();
    return String(res.body.error_description);
  };

  it("is off, and says so, without trusted issuers", async () => {
    delete process.env.RESLOPE_EMA_TRUSTED_ISSUERS;
    const res = await grant(await assertion());
    expect(res).toMatchObject({ status: 400, body: { error: "unsupported_grant_type" } });
    expect(fetched).toEqual([]);
  });

  it("refuses an issuer nobody trusts before fetching any key", async () => {
    expect(await refused(assertion({ claims: { iss: OTHER_ISSUER } }))).toMatch(/issuer is not trusted/);
    expect(await refused(assertion({ claims: { iss: `${ISSUER}x` } }))).toMatch(/issuer is not trusted/);
    expect(await refused(assertion({ claims: { iss: "https://identity.anthropic.com/issuers/" } }))).toMatch(/issuer is not trusted/);
    expect(fetched).toEqual([]);
    process.env.RESLOPE_EMA_TRUSTED_ISSUERS = `${ISSUER},https://evil.test/issuer`;
    expect(await refused(assertion({ claims: { iss: "https://evil.test/issuer" } }))).toMatch(/issuer is not trusted/);
  });

  it("refuses a bad signature, a foreign key, alg none and HMAC", async () => {
    expect(await refused(assertion({ signer: otherKey }))).toMatch(/signature/);
    expect(await refused(assertion({ signer: otherKey, header: { kid: "unknown" } }))).toMatch(/key the issuer does not publish|signature/);
    const claims = { iss: ISSUER, sub: "s", email: at("alex"), aud: [origin], client_id: CLAUDE_CLIENT, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 45, jti: "none-1" };
    expect(await refused(unsignedJwt({ alg: "none", typ: "oauth-id-jag+jwt" }, claims))).toMatch(/ES256 or RS256/);
    const hmac = await new SignJWT(claims).setProtectedHeader({ alg: "HS256", typ: "oauth-id-jag+jwt" }).sign(new TextEncoder().encode("x".repeat(32)));
    expect(await refused(hmac)).toMatch(/ES256 or RS256/);
    expect(await refused("not-a-jwt")).toMatch(/well-formed/);
  });

  it("refuses the wrong typ", async () => {
    expect(await refused(assertion({ header: { typ: "JWT" } }))).toMatch(/typ/);
  });

  it("refuses an audience that is not this server", async () => {
    expect(await refused(assertion({ claims: { aud: ["https://other.example"] } }))).toMatch(/audience/);
    expect(await refused(assertion({ claims: { aud: [`${origin}/mcp`] } }))).toMatch(/audience/);
    expect(await refused(assertion({ claims: { aud: [origin, "https://other.example"] } }))).toMatch(/only audience/);
  });

  it("refuses an assertion issued to another client", async () => {
    expect(await refused(assertion({ claims: { client_id: OTHER_CLIENT } }))).toMatch(/different client/);
    expect(await refused(assertion(), { client_id: OTHER_CLIENT })).toMatch(/different client/);
  });

  it("refuses expired, future and not-yet-valid assertions, beyond 60 seconds of skew", async () => {
    const now = Math.floor(Date.now() / 1000);
    expect(await refused(assertion({ claims: { iat: now - 200, nbf: now - 200, exp: now - 61 } }))).toMatch(/expired/);
    expect(await refused(assertion({ claims: { iat: now + 120, nbf: now + 120, exp: now + 180 } }))).toMatch(/future|not valid yet/);
    expect(await refused(assertion({ claims: { nbf: now + 120, exp: now + 180 } }))).toMatch(/not valid yet/);
    expect((await grant(await assertion({ claims: { iat: now - 100, nbf: now - 100, exp: now - 30 } }))).status).toBe(200);
  });

  it("refuses missing sub, jti, exp or iat", async () => {
    for (const claim of ["sub", "jti", "exp", "iat"]) expect(await refused(assertion({ omit: [claim] })), claim).toMatch(new RegExp(`${claim} claim is missing`));
  });

  it("refuses the same assertion twice", async () => {
    const jwt = await assertion();
    expect((await grant(jwt)).status).toBe(200);
    expect(await refused(jwt)).toMatch(/already used/);
  });

  it("refuses an address outside the team's domain, a missing or unverified one, and runs not at all without a domain policy", async () => {
    expect(await refused(assertion({ claims: { email: "alex@gmail.com" } }))).toMatch(/domain/);
    expect(await refused(assertion({ claims: { email: `alex-${run}@work.example.evil.test` } }))).toMatch(/domain/);
    expect(await refused(assertion({ omit: ["email"] }))).toMatch(/no e-mail/);
    expect(await refused(assertion({ claims: { email_verified: false } }))).toMatch(/not verified/);
    process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "";
    expect(await refused(assertion())).toMatch(/RESLOPE_ALLOWED_EMAIL_DOMAINS/);
  });

  it("tells a non-team Claude account which address to use, and logs the refusal without the address or the assertion", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const jwt = await assertion({ claims: { email: "someone.personal@gmail.com" } });
      expect(await refused(jwt)).toMatch(/sign in to Claude with your work\.example account/);
      const line = warn.mock.calls.find((call) => call[0] === "[oauth-token] refused");
      expect(line).toBeDefined();
      const logged = JSON.parse(String(line![1])) as Record<string, unknown>;
      expect(logged).toMatchObject({ grant_type: JWT_BEARER_GRANT, client_id: CLAUDE_CLIENT, error: "invalid_grant", iss: ISSUER, assertion_client_id: CLAUDE_CLIENT, email_domain: "gmail.com" });
      expect(String(line![1])).not.toContain("someone.personal");
      expect(String(line![1])).not.toContain(jwt.split(".")[2]);
    } finally {
      warn.mockRestore();
    }
  });

  it("refuses a disabled account", async () => {
    const user = await upsertUser({ authProvider: "oidc", providerSubject: `google-d-${run}`, email: at("dee"), emailVerified: true });
    await disableUser(new Request(`${origin}/api/v1/admin/users`), { kind: "token", userId: null }, user.id, "left the team");
    expect((await getUser(user.id))!.disabledAt).not.toBeNull();
    expect(await refused(assertion({ claims: { email: at("dee") } }))).toMatch(/disabled/);
  });

  it("refuses another resource, in the request or in the assertion", async () => {
    const res = await grant(await assertion(), { resource: "https://other.example/mcp" });
    expect(res).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    expect(await refused(assertion({ claims: { resource: "https://other.example/mcp" } }))).toMatch(/another resource/);
  });

  it("refuses an issuer whose discovery document names someone else", async () => {
    process.env.RESLOPE_EMA_TRUSTED_ISSUERS = `${ISSUER},${OTHER_ISSUER}`;
    __setEmaFetchForTests(async (url) => url.startsWith(OTHER_ISSUER) ? Response.json({ issuer: ISSUER, jwks_uri: JWKS_URI }) : Response.json({ keys: [publicJwk] }));
    expect(await refused(assertion({ claims: { iss: OTHER_ISSUER } }))).toMatch(/different issuer/);
  });
});

describe("guests the sign-in policy lists by name", () => {
  const bearerRequest = (token: string) => new Request(`${origin}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  const reset = () => updateSettings({ signInPolicy: null, signInDomains: null, signInEmails: null }, null);

  it("auto-connects an allowlisted address as a guest who cannot see team artifacts; refuses everyone else", async () => {
    const ann = `ann-${run}@gmail.com`;
    let siteId: string | undefined;
    try {
      await updateSettings({ signInPolicy: "restricted", signInEmails: ann, signInDomains: `partner-${run}.io` }, null);
      const owner = await upsertUser({ authProvider: "oidc", providerSubject: `owner-${run}`, email: at("owner"), emailVerified: true });
      const { site } = await createSite({ mode: "paste", html: "<h1>Team only</h1>" }, { ownerId: owner.id });
      siteId = site.id;
      const { cookie } = await mintSession(new Request(origin), owner.id);
      await siteSharingChange(new Request(origin, { headers: { cookie: cookie.split(";")[0], origin } }), site.id, { action: "custom", policy: { audience: "login", comments: true } });
      const team = (await getSite(site.id))!;

      const res = await grant(await assertion({ claims: { email: ann, email_verified: true, sub: `ann-${run}` } }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const token = String(res.body.access_token);
      expect((await ping(token)).status).toBe(200);
      const session = await resolveSession(bearerRequest(token));
      expect(session).toMatchObject({ guest: true });
      expect(await canReadSite(bearerRequest(token), team)).toBe(false);
      const member = await grant(await assertion({ claims: { email: at("dev"), sub: `dev-${run}` } }));
      expect(await canReadSite(bearerRequest(String(member.body.access_token)), team)).toBe(true);

      expect((await grant(await assertion({ claims: { email: `joe@partner-${run}.io`, email_verified: true, sub: `joe-${run}` } }))).status).toBe(200);
      const no = async (claims: Record<string, unknown>) => {
        const r = await grant(await assertion({ claims: { sub: `x-${Math.random()}`, ...claims } }));
        expect(r.status, JSON.stringify(r.body)).toBe(400);
        return String(r.body.error_description);
      };
      expect(await no({ email: `bob-${run}@gmail.com`, email_verified: true })).toMatch(/domain/);
      expect(await no({ email: ann })).toMatch(/not verified/);
      expect(await no({ email: ann, email_verified: false })).toMatch(/not verified/);
      await updateSettings({ signInEmails: `other-${run}@gmail.com` }, null);
      expect(await resolveSession(bearerRequest(token))).toBeNull();
      expect(await no({ email: ann, email_verified: true })).toMatch(/domain/);
    } finally {
      try {
        if (siteId) await rbacQuery("DELETE FROM sites WHERE id=$1", [siteId]);
      } finally {
        await reset();
      }
    }
  });

  it("does not auto-connect outsiders that open mode would let in through the browser", async () => {
    try {
      await updateSettings({ signInPolicy: "open" }, null);
      const r = await grant(await assertion({ claims: { email: `amy-${run}@gmail.com`, email_verified: true, sub: `amy-${run}` } }));
      expect(r.status).toBe(400);
    } finally {
      await reset();
    }
  });
});
