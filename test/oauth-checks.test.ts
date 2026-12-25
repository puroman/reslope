import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { identityRoutes } from "../apps/api/src/http/identity-routes";
import * as crypto from "@/lib/crypto";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { mintSession, resolveSession } from "@/lib/session";

const app = identityRoutes();
const origin = "https://server.example.test";
const redirect_uri = "https://client.example.test/complete";
const code_verifier = "a".repeat(43);
const challenge = (text: string) => createHash("sha256").update(text).digest("base64url");
const post = (path: string, body: object, headers = {}) => app.request(origin + path, {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});
const register = (uri = redirect_uri) => post("/oauth/register", { redirect_uris: [uri], token_endpoint_auth_method: "client_secret_basic" });

beforeEach(() => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.test");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "test");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "test");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
  __setSafeFetchTransportForTests(null);
  await closeDbForTests();
});

async function browser() {
  const subject = randomUUID();
  const user = await upsertUser({ authProvider: "fixture", providerSubject: subject, email: subject + "@example.test", emailVerified: true });
  const cookie = (await mintSession(new Request(origin), user.id)).cookie.split(";")[0];
  const { client_id, client_secret } = await (await register()).json();
  const params = { client_id, redirect_uri, response_type: "code", code_challenge_method: "S256", code_challenge: challenge(code_verifier) };
  const ask = (changes = {}, ip = "unknown") => app.request(origin + "/api/v1/oauth/authorize?" + new URLSearchParams({ ...params, ...changes }),
    { headers: { cookie, "x-real-ip": ip } });
  const allow = (request: string) => app.request(origin + "/oauth/decision", { method: "POST", headers: { cookie, origin },
    body: new URLSearchParams({ decision: "allow", request }) });
  async function grant(verifier = code_verifier) {
    const page = await (await ask({ code_challenge: challenge(verifier) })).json();
    const answer = await allow(page.requestId);
    const code = new URL(answer.headers.get("location")!).searchParams.get("code");
    return { code, grant_type: "authorization_code", redirect_uri, code_verifier: verifier };
  }
  const exchange = (fields: object, secret = client_secret) => post("/oauth/token", fields, {
    authorization: "Basic " + Buffer.from(client_id + ":" + secret).toString("base64"),
  });
  return { ask, allow, grant, exchange, client_secret, user, params };
}

it("tells the email address only to the account that is asked", async () => {
  const log = vi.spyOn(console, "log"), error = vi.spyOn(console, "error");
  const { ask, user, params } = await browser();
  expect(await (await ask()).json()).toMatchObject({ kind: "consent", accountLabel: user.email, accountEmail: user.email });
  await upsertUser({ authProvider: "fixture", providerSubject: user.email!.split("@")[0], email: user.email, emailVerified: true, displayName: "Alex Morgan" });
  expect(await (await ask()).json()).toMatchObject({ kind: "consent", accountLabel: "Alex Morgan", accountEmail: user.email });
  const others = [await ask({ client_id: "unknown" }), await app.request(origin + "/api/v1/oauth/authorize?" + new URLSearchParams(params))];
  const answers = await Promise.all(others.map(answer => answer.json()));
  expect(answers.map(({ kind }) => kind)).toEqual(["invalid", "login"]);
  for (const answer of answers) expect(answer).not.toHaveProperty("accountEmail");
  expect(JSON.stringify([answers, log.mock.calls, error.mock.calls])).not.toContain(user.email);
});

it("uses constant-time comparison for the client secret and S256 proof", async () => {
  const { exchange, grant, client_secret } = await browser();
  const fields = await grant();
  const compare = vi.spyOn(crypto, "safeEqual");
  expect((await exchange(fields, "different")).status).toBe(401);
  expect(compare).toHaveBeenCalledWith(crypto.sha256hex("different"), crypto.sha256hex(client_secret));
  expect((await exchange(fields)).status).toBe(200);
  expect(compare).toHaveBeenCalledWith(challenge(code_verifier), challenge(code_verifier));
});

it("rejects plain PKCE, malformed challenges and malformed verifiers even when their hashes match", async () => {
  const { ask, grant, exchange } = await browser();
  for (const changes of [{ code_challenge_method: "plain" }, { code_challenge: "a".repeat(42) }, { code_challenge: ".".repeat(43) }]) {
    const page = await (await ask(changes)).json();
    expect(new URL(page.location).searchParams.get("error")).toBe("invalid_request");
  }
  for (const verifier of ["a".repeat(42), "a".repeat(129), code_verifier + "/"]) {
    expect(await (await exchange(await grant(verifier))).json()).toMatchObject({ error: "invalid_grant" });
  }
});

it("enforces the two separate ten-minute windows for consent and redemption", async () => {
  const { ask, allow, grant, exchange } = await browser();
  vi.useFakeTimers({ toFake: ["Date"] });
  const fields = await grant();
  const { requestId } = await (await ask()).json();
  vi.setSystemTime(Date.now() + 600_000);
  expect((await allow(requestId)).status).toBe(400);
  expect(await (await exchange(fields)).json()).toMatchObject({ error: "invalid_grant" });
});

it.each(["http://app.example.test/", "https://user@app.example.test/", redirect_uri + "#part", "javascript:alert(1)"])(
  "rejects unsafe callback %s at registration", async uri => {
    expect(await (await register(uri)).json()).toMatchObject({ error: "invalid_redirect_uri" });
  });

it("rejects metadata with a private DNS answer or a forbidden port before sending a request", async () => {
  const send = vi.fn(async () => Response.json({}));
  __setSafeFetchTransportForTests({ fetch: send, lookup: async host => host.startsWith("mixed.")
    ? [{ address: "8.8.8.8" }, { address: "127.0.0.1" }] : [{ address: "8.8.8.8" }] });
  for (const host of ["mixed.example.test", "blocked.example.test:22", "127.0.0.1", "[::1]"]) {
    const response = await post("/oauth/token", { client_id: "https://" + host + "/client.json" });
    expect(response.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  }
});

it.each(["/oauth/register", "/oauth/revoke", "/oauth/token", "/oauth/userinfo", "/oauth/decision", "/api/v1/device/start", "/api/v1/device/approve"])(
  "limits repeated requests to %s", async path => {
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
    expect((await post(path, {})).status).not.toBe(429);
    expect((await post(path, {})).status).toBe(429);
  });

it("limits consent by account across addresses and by address across accounts", async () => {
  const a = await browser(), b = await browser();
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  expect((await (await a.ask()).json()).kind).toBe("consent");
  expect((await (await a.ask({}, "another")).json()).kind).toBe("invalid");
  expect((await (await b.ask()).json()).kind).toBe("invalid");
});

it("revokes the winning grant when two exchanges present the same code together", async () => {
  const { grant, exchange } = await browser();
  const fields = await grant();
  const replies = await Promise.all([exchange(fields), exchange(fields)]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 400]);
  const { refresh_token } = await replies.find(r => r.ok)!.json();
  expect(refresh_token).toMatch(/^ahr_/);
  const next = await exchange({ grant_type: "refresh_token", refresh_token });
  expect(await next.json()).toMatchObject({ error: "invalid_grant" });
});

it("binds a code to its client even when another client registered the same address", async () => {
  const a = await browser(), b = await browser();
  const code = await a.grant();
  expect(await (await b.exchange(code)).json()).toMatchObject({ error: "invalid_grant" });
  expect(await (await a.exchange(code)).json()).toMatchObject({ error: "invalid_grant" });
});

it("allows no grace for another client replaying a just-rotated refresh token", async () => {
  const a = await browser(), b = await browser();
  const pair = await (await a.exchange(await a.grant())).json();
  const refresh = { grant_type: "refresh_token", refresh_token: pair.refresh_token };
  const latest = await (await a.exchange(refresh)).json();
  expect(latest.refresh_token).toMatch(/^ahr_/);
  expect(await (await b.exchange(refresh)).json()).toMatchObject({ error: "invalid_grant" });
  expect(await (await a.exchange({ ...refresh, refresh_token: latest.refresh_token })).json()).toMatchObject({ error: "invalid_grant" });
});

it("caps rotated tokens at 90 days even after regular use", async () => {
  const { grant, exchange } = await browser();
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  const day = 86_400_000;
  let pair = await (await exchange(await grant())).json();
  async function rotateAt(time: number) {
    vi.setSystemTime(start + time);
    pair = await (await exchange({ grant_type: "refresh_token", refresh_token: pair.refresh_token })).json();
  }
  for (const days of [25, 50, 75]) {
    await rotateAt(days * day);
    expect(pair.expires_in).toBe(3600);
  }
  await rotateAt(90 * day - 10_000);
  expect(pair.expires_in).toBe(10);
  await rotateAt(90 * day);
  expect(pair.error).toBe("invalid_grant");
});

it("keeps an API grant read-only by default and out of MCP", async () => {
  const { ask, allow, exchange } = await browser();
  const resource = origin + "/api";
  const bad = await (await ask({ resource, scope: "unsupported" })).json();
  expect(new URL(bad.location).searchParams.get("error")).toBe("invalid_scope");
  const page = await (await ask({ resource })).json();
  expect(page.scopes).toEqual(["artifacts:read"]);
  const decision = await allow(page.requestId);
  const code = new URL(decision.headers.get("location")!).searchParams.get("code");
  const tokens = await (await exchange({ grant_type: "authorization_code", code, code_verifier, resource, redirect_uri })).json();
  const headers = { authorization: "Bearer " + tokens.access_token };
  expect(await resolveSession(new Request(origin + "/mcp", { headers }))).toBeNull();
  expect(await resolveSession(new Request(origin + "/api/v1/auth/me", { headers }))).toMatchObject({ scopes: ["artifacts:read"] });
  const refresh = { grant_type: "refresh_token", refresh_token: tokens.refresh_token };
  expect(await (await exchange({ ...refresh, resource: origin + "/mcp" })).json()).toMatchObject({ error: "invalid_target" });
  expect((await exchange({ ...refresh, resource })).status).toBe(200);
});

it("refuses multiple callbacks, repeated state and oversized request bodies", async () => {
  const { ask } = await browser();
  const initial = await (await ask({ state: "x".repeat(2049) })).json();
  expect(initial.kind).toBe("invalid");
  for (const name of ["state", "redirect_uri"]) {
    const params = new URLSearchParams({ client_id: (await (await register()).json()).client_id, redirect_uri,
      state: "first", response_type: "code", code_challenge: challenge(code_verifier) });
    params.append(name, "second");
    const result = await app.request(origin + "/api/v1/oauth/authorize?" + params);
    expect((await result.json()).kind).toBe("invalid");
  }
  for (const path of ["/oauth/register", "/oauth/revoke", "/oauth/token"]) {
    expect(await (await post(path, { padding: "x".repeat(16384) })).json()).toMatchObject({ error: "invalid_request" });
  }
});
