import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { upsertUser } from "@/lib/db-accounts";
import { emailDomainAllowed } from "@/lib/email-domain";
import { deploymentDefaultAudience } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import { __resetDiscoveryForTests, beginLogin, completeLogin } from "@/lib/oidc";
import { mintSession, resolveSession } from "@/lib/session";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { isolatedSharing } from "./fixtures/sharing";

const hub = "https://hub.example";
const issuer = "https://idp.example/oidc";
const client = "test-client";
const company = "work.example";
const member = "alex@work.example";
const guest = "guest@gmail.com";

isolatePostgres();
isolatedSharing({
  RESLOPE_PUBLIC_URL: hub,
  RESLOPE_OIDC_ISSUER: issuer,
  RESLOPE_OIDC_CLIENT_ID: client,
  RESLOPE_OIDC_CLIENT_SECRET: "shh",
  RESLOPE_ALLOWED_EMAIL_DOMAINS: company,
});

afterEach(() => {
  vi.unstubAllGlobals();
  __resetDiscoveryForTests();
});

const excluded = [
  ["a hyphen before the company name", "x@evil-work.example"],
  ["another domain after the company name", "x@work.example.evil.com"],
  ["no address", null],
] as const;

it("checks each mailbox against the same company list until restrictions are lifted", () => {
  const domains = [company];
  expect(emailDomainAllowed(member, domains)).toBe(true);
  expect(emailDomainAllowed("Alex@Tools.Work.Example", domains)).toBe(true);
  for (const [reason, email] of excluded) {
    expect(emailDomainAllowed(email, domains), reason).toBe(false);
  }
  expect(emailDomainAllowed("anyone@gmail.com", [])).toBe(true);
});

it.each(excluded)("the company list excludes %s", (_, email) => {
  expect(emailDomainAllowed(email, [company])).toBe(false);
});

const start = () => beginLogin(new Request(hub + "/api/auth/login"), "/");

async function companyLogin() {
  const header = { alg: "RS256", kid: "k1" };
  const signing = await generateKeyPair(header.alg);
  const key = await exportJWK(signing.publicKey);
  const discovery = {
    issuer, authorization_endpoint: issuer + "/auth", token_endpoint: issuer + "/token", jwks_uri: issuer + "/jwks",
  };
  const replies = new Map<string, unknown>([
    [issuer + "/.well-known/openid-configuration", discovery],
    [discovery.jwks_uri, { keys: [{ ...key, ...header }] }],
  ]);
  vi.stubGlobal("fetch", async (url: string | URL) => {
    if (!replies.has(String(url))) throw new Error("Unexpected identity provider request");
    return Response.json(replies.get(String(url)));
  });

  return async (email: string, email_verified: boolean | number) => {
    const { url, cookie } = await start();
    const query = new URL(url).searchParams;
    const claims = { sub: createId("sub"), nonce: query.get("nonce"), email, email_verified };
    const token = await new SignJWT(claims).setProtectedHeader(header)
      .setAudience(client).setIssuer(issuer).setIssuedAt().setExpirationTime("5m").sign(signing.privateKey);
    replies.set(discovery.token_endpoint, { id_token: token });
    const callback = new Request(hub + "/api/auth/callback", { headers: { cookie: cookie.split(";")[0] } });
    return completeLogin(callback, "code", query.get("state")!);
  };
}

const restriction = /limited to @work\.example/;

it("hints the company domain and rechecks each identity after a successful login", async () => {
  const login = await companyLogin();
  const prompt = new URL((await start()).url);
  expect(prompt.searchParams.get("hd")).toBe(company);
  expect(await login(member, true)).toMatchObject({ email: member, emailVerified: true });
  await expect(login(guest, true)).rejects.toThrow(restriction);
  await expect(login(member, false)).rejects.toThrow(restriction);
});

it.each([
  ["a verified outside address", guest, true],
  ["an unverified company address", member, false],
  ["a numeric verification flag", member, 1],
] as const)("a first login refuses %s", async (_, address, verified) => {
  const login = await companyLogin();
  await expect(login(address, verified)).rejects.toThrow(restriction);
});

it("recognizes only the company member when two signed-in browsers visit the account page", async () => {
  const register = (prefix: string, displayName: string, email: string) => upsertUser({
    authProvider: "oidc", providerSubject: createId(prefix), displayName, email, emailVerified: true, avatarUrl: null,
  });
  const colleague = await register("in", "Ana", "ana@work.example");
  const visitor = await register("out", "Guest", guest);
  const accountRequest = async (id: string) => {
    const { cookie } = await mintSession(new Request(hub + "/"), id);
    return new Request(hub + "/api/v1/me", { headers: { cookie: cookie.split(";")[0] } });
  };
  const workBrowser = await accountRequest(colleague.id);
  const personalBrowser = await accountRequest(visitor.id);
  expect(await resolveSession(workBrowser)).toMatchObject({ userId: colleague.id });
  expect(await resolveSession(personalBrowser)).toBeNull();
});

it("a tenant default narrows sharing only in a named organisation", () => {
  const audience = "RESLOPE_DEFAULT_AUDIENCE";
  vi.stubEnv(audience, "login");
  expect(deploymentDefaultAudience("init")).toBe("login");
  vi.stubEnv(audience, "tenant");
  expect([deploymentDefaultAudience("init"), deploymentDefaultAudience("acme")]).toEqual(["login", "tenant"]);
  vi.stubEnv(audience, undefined);
  expect(deploymentDefaultAudience("init")).toBe("public");
});
