import { afterEach, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { randomUUID } from "node:crypto";
import { beginLogin, completeLogin, __resetDiscoveryForTests } from "@/lib/oidc";
import { closeDbForTests } from "@/lib/db";
import { getSession, upsertUser } from "@/lib/db-accounts";
import { mintSession, resolveSession } from "@/lib/session";
import * as crypto from "@/lib/crypto";
import { isAdmin } from "@/lib/auth";

const origin = "https://app.example.test";
const issuer = "https://login.example.test";
const request = (cookie = "", authorization = "") => new Request(origin, { headers: { cookie, authorization } });

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetDiscoveryForTests();
  await closeDbForTests();
});

it("requires a subject and verifies the signature, issuer, audience, expiry and nonce", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_OIDC_ISSUER", issuer);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "app");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "fixture");
  const keys = await generateKeyPair("ES256");
  const other = await generateKeyPair("ES256");
  let token = "";
  vi.stubGlobal("fetch", async (url: string | URL) => {
    switch (String(url)) {
      case issuer + "/.well-known/openid-configuration":
        return Response.json({ issuer, authorization_endpoint: issuer + "/login", token_endpoint: issuer + "/exchange", jwks_uri: issuer + "/keys" });
      case issuer + "/keys": return Response.json({ keys: [await exportJWK(keys.publicKey)] });
      case issuer + "/exchange": return Response.json({ id_token: token });
      default: throw new Error("Unexpected identity service request");
    }
  });
  async function authenticate(changes: object, key = keys.privateKey) {
    const flow = await beginLogin(request(), "/account");
    const query = new URL(flow.url).searchParams;
    token = await new SignJWT({ iss: issuer, aud: "app", sub: "account", nonce: query.get("nonce"),
      exp: Math.floor(Date.now() / 1000) + 300, ...changes }).setProtectedHeader({ alg: "ES256" }).sign(key);
    return completeLogin(request(flow.cookie.split(";")[0]), "code", query.get("state")!);
  }
  const compare = vi.spyOn(crypto, "safeEqual");
  expect((await authenticate({})).subject).toBe("account");
  expect(compare).toHaveBeenCalledWith(expect.stringMatching(/^[\w-]{43}\./), expect.stringMatching(/^[\w-]{43}\./));
  await expect(authenticate({}, other.privateKey)).rejects.toThrow();
  for (const bad of [{ iss: origin }, { aud: "other" }, { exp: 1 }, { nonce: "unrelated" }]) {
    await expect(authenticate(bad)).rejects.toThrow();
  }
  for (const sub of [undefined, "", 42, null]) {
    await expect.soft(authenticate({ sub })).rejects.toThrow(/subject|sub claim/i);
  }
});

it("checks the operator bearer in constant time and only under the Bearer scheme", () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture");
  const comparison = vi.spyOn(crypto, "safeEqual");
  expect(isAdmin(request("", "Bearer fixture"))).toBe(true);
  expect(comparison).toHaveBeenCalledWith("fixture", "fixture");
  expect(isAdmin(request("", "Basic fixture"))).toBe(false);
  expect(isAdmin(request("", "Bearer invalid"))).toBe(false);
});

it("renews only after five minutes and never beyond day ninety", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: randomUUID() });
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now(), day = 86_400_000;
  const { session, cookie } = await mintSession(request(), user.id);
  const client = request(cookie.split(";")[0]);
  expect(session.expiresAt).toBe(start + 30 * day);
  expect(session.absoluteExpiresAt).toBe(start + 90 * day);
  vi.setSystemTime(start + 300_000);
  expect((await resolveSession(client))?.expiresAt).toBe(session.expiresAt);
  vi.setSystemTime(start + 300_001);
  expect((await resolveSession(client))?.expiresAt).toBe(session.expiresAt + 300_001);
  for (const elapsed of [25, 50, 75]) {
    vi.setSystemTime(start + elapsed * day);
    expect((await resolveSession(client))?.expiresAt).toBe(start + Math.min(90, elapsed + 30) * day);
  }
  expect((await getSession(session.id))?.expiresAt).toBe(start + 90 * day);
  vi.setSystemTime(start + 90 * day);
  expect(await resolveSession(client)).toBeNull();
});
