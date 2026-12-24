import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { identityRoutes } from "../apps/api/src/http/identity-routes";
import { anonIdFromRequest, ensureAnonId } from "@/lib/anon";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { beginLogin, completeLogin, __resetDiscoveryForTests } from "@/lib/oidc";
import { mintSession, resolveSession } from "@/lib/session";

const origin = "https://app.example.test";
const issuer = "https://id.example.test";
const app = identityRoutes();
const pair = (cookie: string) => cookie.split(";")[0];
const browser = (cookie = "") => new Request(origin, { headers: { cookie } });
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");

async function prepare() {
  const user = await upsertUser({ authProvider: "test", providerSubject: randomUUID() });
  const interactive = await mintSession(browser(), user.id, { oidcSid: "existing" });
  const automatic = await mintSession(browser(), user.id, { automatic: true });
  const { anonId, cookie } = ensureAnonId(browser());
  const issued = await app.request(origin + "/api/v1/me/tokens", { method: "POST", headers: {
    origin, cookie: pair(interactive.cookie), "content-type": "application/json",
  }, body: JSON.stringify({ name: "Fixture" }) });
  expect(issued.status).toBe(201);
  const flows = [];
  for (const silent of [false, true]) {
    const start = await beginLogin(browser(), "/reports?q=a%2Bb#page", silent);
    flows.push({ ...start, silent });
  }
  return { interactive, automatic, anonId, anonymous: cookie!, personal: await issued.json(), flows };
}

async function resume(fixture: Awaited<ReturnType<typeof prepare>>, setFlow: (query: URLSearchParams) => void) {
  const { interactive, automatic, anonymous, anonId, personal, flows } = fixture;
  for (const { cookie, session } of [interactive, automatic]) {
    const client = browser(pair(cookie));
    expect(await resolveSession(client)).toMatchObject({ id: session.id, userId: session.userId, oidcSid: session.oidcSid,
      expiresAt: session.expiresAt, absoluteExpiresAt: session.absoluteExpiresAt });
  }
  expect(anonIdFromRequest(browser(pair(anonymous)))).toBe(anonId);
  expect(ensureAnonId(browser(pair(anonymous))).cookie).toBeNull();
  const bearer = new Request(origin, { headers: { authorization: "Bearer " + personal.token } });
  expect(await resolveSession(bearer)).toMatchObject({ userId: interactive.session.userId, id: "pt:" + personal.id });
  for (const { cookie, url, silent } of flows) {
    const query = new URL(url).searchParams;
    setFlow(query);
    const state = query.get("state")!;
    const finish = () => completeLogin(browser(pair(cookie)), "code", state);
    expect(await finish()).toMatchObject({ silent, subject: "fixture", returnTo: "/reports?q=a%2Bb#page" });
    await expect(finish()).rejects.toThrow();
  }
  const both = [interactive, automatic].map(s => pair(s.cookie)).join("; ");
  const logout = await app.request(origin + "/api/v1/auth/logout", { method: "POST", headers: { origin, cookie: both } });
  expect(logout.status).toBe(200);
  for (const { cookie } of [interactive, automatic]) expect(await resolveSession(browser(pair(cookie)))).toBeNull();
}

afterEach(async () => {
  await closeDbForTests();
  __resetDiscoveryForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("preserves cookies, personal tokens and unfinished sign-ins across versions", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_OIDC_ISSUER", issuer);
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "fixture");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "secret");
  const keys = await generateKeyPair("ES256");
  let pending: URLSearchParams;
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    switch (String(url)) {
      case issuer + "/.well-known/openid-configuration":
        return Response.json({ issuer, authorization_endpoint: issuer + "/start", token_endpoint: issuer + "/token", jwks_uri: issuer + "/keys" });
      case issuer + "/keys": return Response.json({ keys: [await exportJWK(keys.publicKey)] });
      case issuer + "/token": {
        const form = new URLSearchParams(String(init.body));
        expect(form.get("redirect_uri")).toEqual(pending.get("redirect_uri"));
        expect(digest(form.get("code_verifier")!)).toEqual(pending.get("code_challenge"));
        const id_token = await new SignJWT({ nonce: pending.get("nonce") }).setSubject("fixture").setIssuer(issuer)
          .setAudience("fixture").setExpirationTime("2m").setProtectedHeader({ alg: "ES256" }).sign(keys.privateKey);
        return Response.json({ id_token });
      }
      default: throw new Error("Unexpected identity service request");
    }
  });
  const dir = process.env.OAUTH_UPGRADE_DIR;
  if (dir) vi.stubEnv("RESLOPE_DATA_DIR", dir);
  const file = dir && join(dir, "sign-in.json");
  const receive = (query: URLSearchParams) => { pending = query; };
  if (file && process.env.OAUTH_UPGRADE_STEP === "accept") return resume(JSON.parse(readFileSync(file, "utf8")), receive);
  const fixture = await prepare();
  await closeDbForTests();
  if (file) writeFileSync(file, JSON.stringify(fixture), { mode: 0o600 });
  else await resume(fixture, receive);
});
