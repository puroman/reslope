import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST } from "@/lib/application/identity/backchannel-logout";
import { closeDbForTests } from "@/lib/db";
import { getSession, upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";

const issuer = "https://identity.example.org";
const audience = "account-tests";
const endpoint = "https://app.example.org/api/auth/backchannel-logout";
const event = "http://schemas.openid.net/event/backchannel-logout";
const sid = crypto.randomUUID();
const keys = await generateKeyPair("RS256");
const discovery = vi.fn(), signingKeys = vi.fn();

beforeAll(async () => {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", issuer);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", audience);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "fixture");
  const jwk = await exportJWK(keys.publicKey);
  discovery.mockImplementation(() => Response.json({ issuer, jwks_uri: issuer + "/keys" }));
  signingKeys.mockImplementation(() => Response.json({ keys: [jwk] }));
  vi.stubGlobal("fetch", async (url: URL | string) => {
    if (String(url) === issuer + "/.well-known/openid-configuration") return discovery();
    if (String(url) === issuer + "/keys") return signingKeys();
    throw new Error("Unexpected provider request");
  });
});
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await closeDbForTests(); });

function sign(overrides: Record<string, unknown> = {}, key = keys.privateKey) {
  return new SignJWT({ iss: issuer, aud: audience, sid, events: { [event]: {} }, ...overrides })
    .setProtectedHeader({ alg: "RS256" }).setIssuedAt().sign(key);
}

async function logout(token?: string) {
  const body = new URLSearchParams();
  if (token) body.set("logout_token", token);
  const response = await POST(new Request(endpoint, { method: "POST", body }));
  return [response.status, await response.json()];
}

it("requires a token before discovery and refuses issuer substitution or missing keys", async () => {
  expect(await logout()).toEqual([400, { error: "missing logout_token" }]);
  expect(discovery).not.toHaveBeenCalled();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const reply of [new Response(null, { status: 503 }), new Response("<h1>Down</h1>"), Response.json(null), Response.json({ issuer: "https://other.example.org", jwks_uri: issuer + "/keys" }), Response.json({ issuer })]) {
      discovery.mockReturnValueOnce(reply);
      expect(await logout(await sign())).toEqual([500, { error: "internal error" }]);
    }
  } finally { log.mockRestore(); }
});

it("asks the provider to try again while its keys are unavailable", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: "keys-" + sid });
  const { session } = await mintSession(new Request(endpoint), user.id, { oidcSid: "keys-" + sid });
  const token = await sign({ sid: "keys-" + sid });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const outage of [
      () => new Response(null, { status: 503 }), () => new Response("<h1>Down</h1>"), () => Response.json({}),
      () => { throw new DOMException("Too slow", "TimeoutError"); }, () => { throw new TypeError("No connection"); },
    ]) {
      signingKeys.mockImplementationOnce(outage);
      expect(await logout(token)).toEqual([500, { error: "internal error" }]);
      expect((await getSession(session.id))?.revokedAt).toBeNull();
    }
  } finally { log.mockRestore(); }
  expect(await logout(token)).toEqual([200, { revoked: 1 }]);
});

it("verifies the signature, claims and logout event before revoking any session", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: sid });
  const open = async (oidcSid: string) => (await mintSession(new Request(endpoint), user.id, { oidcSid })).session.id;
  const first = await open(sid), second = await open(sid), other = await open(crypto.randomUUID());
  const rejected = async (token: string, error: string) => expect(await logout(token)).toEqual([400, { error }]);
  await rejected(await sign({}, (await generateKeyPair("RS256")).privateKey), "invalid logout_token: signature verification failed");
  await rejected(await sign({ iss: "https://other.example.org" }), 'invalid logout_token: unexpected "iss" claim value');
  await rejected(await sign({ aud: "another-client" }), 'invalid logout_token: unexpected "aud" claim value');
  await rejected(await sign({ exp: 1 }), 'invalid logout_token: "exp" claim timestamp check failed');
  await rejected(await sign({ events: { other: {} } }), "not a logout token");
  await rejected(await sign({ sid: undefined, sub: user.id }), "missing sid");
  expect(await logout(await sign({ sid: "unknown-" + sid }))).toEqual([200, { revoked: 0 }]);
  for (const id of [first, second, other]) expect((await getSession(id))?.revokedAt).toBeNull();

  const token = await sign();
  expect(await logout(token)).toEqual([200, { revoked: 2 }]);
  expect(await logout(token)).toEqual([200, { revoked: 0 }]);
  for (const id of [first, second]) expect((await getSession(id))?.revokedAt).toEqual(expect.any(Number));
  expect((await getSession(other))?.revokedAt).toBeNull();
});
