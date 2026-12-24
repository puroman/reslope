import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { identityRoutes, discoveryRoutes } from "../apps/api/src/http/identity-routes";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession, resolveSession } from "@/lib/session";

const origin = "https://issuer.example.test";
const redirect_uri = "https://app.example.test/return";
const code_verifier = "x".repeat(64);
const app = identityRoutes();
const post = (path: string, body = {}, cookie = "") => app.request(origin + path, {
  method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
});

async function discovery() {
  const paths = ["oauth-authorization-server", "openid-configuration", "oauth-protected-resource/mcp", "oauth-protected-resource/api"];
  return Promise.all(paths.map(async path => (await discoveryRoutes().request(origin + "/.well-known/" + path)).json()));
}

async function issue() {
  const user = await upsertUser({ authProvider: "fixture", providerSubject: randomUUID(), emailVerified: true, email: randomUUID() + "@example.test" });
  const cookie = (await mintSession(new Request(origin), user.id)).cookie.split(";")[0];
  const { client_id, client_secret } = await (await post("/oauth/register", {
    redirect_uris: [redirect_uri], token_endpoint_auth_method: "client_secret_post",
  })).json();
  expect(client_secret).toMatch(/^ahs_/);
  const client = { client_id, client_secret };
  const query = new URLSearchParams({ client_id, redirect_uri, response_type: "code", code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url") });
  async function approve() {
    const consent = await app.request(origin + "/api/v1/oauth/authorize?" + query, { headers: { cookie } });
    const { requestId } = await consent.json();
    const answer = await app.request(origin + "/oauth/decision", {
      method: "POST", headers: { origin, cookie }, body: new URLSearchParams({ request: requestId, decision: "allow" }),
    });
    expect(answer.status).toBe(303);
    const code = new URL(answer.headers.get("location")!).searchParams.get("code");
    expect(code).toMatch(/^[\w-]{43}$/);
    return { ...client, code, code_verifier, redirect_uri, grant_type: "authorization_code" };
  }
  const tokens = await (await post("/oauth/token", await approve())).json();
  const device = await (await post("/api/v1/device/start")).json();
  const prior = await (await post("/api/v1/device/start")).json();
  expect((await post("/api/v1/device/approve", { user_code: prior.user_code }, cookie)).status).toBe(200);
  const { token } = await (await post("/api/v1/device/poll", { device_code: prior.device_code })).json();
  expect(token).toMatch(/^ahp_/);
  return { cookie, client, tokens, device, token, code: await approve(), userId: user.id, metadata: await discovery() };
}

async function accept({ cookie, client, tokens, device, token, code, userId, metadata }: Awaited<ReturnType<typeof issue>>) {
  expect(await discovery()).toEqual(metadata);
  const account = async (secret: string) => (await resolveSession(new Request(origin + "/api/v1/auth/me", {
    headers: { authorization: "Bearer " + secret },
  })))?.userId;
  const list = await app.request(origin + "/api/v1/me/connections", { headers: { cookie } });
  expect((await list.json()).connections).toContainEqual(expect.objectContaining({ clientId: client.client_id }));
  expect(await account(token)).toBe(userId);
  expect(await account(tokens.access_token)).toBe(userId);
  const rotated = await post("/oauth/token", { ...client, grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  expect(await account((await rotated.json()).access_token)).toBe(userId);
  expect(await account(tokens.access_token)).toBeUndefined();
  expect(await account((await (await post("/oauth/token", code)).json()).access_token)).toBe(userId);
  expect((await post("/api/v1/device/approve", { user_code: device.user_code }, cookie)).status).toBe(200);
  const poll = await post("/api/v1/device/poll", { device_code: device.device_code });
  expect(await account((await poll.json()).token)).toBe(userId);
}

afterEach(async () => { await closeDbForTests(); vi.unstubAllEnvs(); });

it("keeps sessions, grants, pending codes, devices and discovery across a restart", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.test");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "fixture");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "fixture");
  const dir = process.env.OAUTH_UPGRADE_DIR;
  if (dir) vi.stubEnv("RESLOPE_DATA_DIR", dir);
  if (dir && process.env.OAUTH_UPGRADE_STEP === "accept") return accept(JSON.parse(readFileSync(join(dir, "issued.json"), "utf8")));
  const fixture = await issue();
  await closeDbForTests();
  if (dir) writeFileSync(join(dir, "issued.json"), JSON.stringify(fixture), { mode: 0o600 });
  else await accept(fixture);
});
