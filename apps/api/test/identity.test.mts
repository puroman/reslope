import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { disposableDatabase, startApi } from "./fixture.mts";
import { pageFetch } from "./page-fetch.mts";
import { feedAccounts, startFeedOidcFixture } from "./feed-fixture.mts";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

async function json(response: any, expected: any) {
  if (response.status !== expected) assert.fail(`Expected HTTP ${expected}, got ${response.status}: ${await response.text()}`);
  return response.json();
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const prefixCookie = (response: any, name: string) => {
  const value = response.headers.getSetCookie().find((cookie: any) => cookie.startsWith(`${name}=`));
  assert.match(value, /; HttpOnly; SameSite=Lax.*; Secure/);
  return value.split(";", 1)[0];
};

test("standalone identity preserves browser, device and audience-bound PKCE sessions", { timeout: 60_000 }, async t => {
  const mount = "/identity-test";
  const issuer = `https://127.0.0.1${mount}`;
  const origin = new URL(issuer).origin;
  const resource = `${issuer}/api`;
  const data = await mkdtemp(join(tmpdir(), "artifact-api-identity-"));
  let database!: Awaited<ReturnType<typeof disposableDatabase>>, oidc!: Awaited<ReturnType<typeof startFeedOidcFixture>>, api!: Awaited<ReturnType<typeof startApi>>, loopback!: Server;
  t.after(async () => {
    try { await api?.stop(); }
    finally {
      if (loopback) await new Promise(resolve => loopback.close(resolve));
      await oidc?.close();
      await database?.close();
      await rm(data, { recursive: true, force: true });
    }
  });
  let received!: URLSearchParams;
  loopback = createServer((request, response) => {
    received = new URL(request.url!, "http://127.0.0.1").searchParams;
    response.writeHead(200, { "content-type": "text/plain" }).end("You can return to the application.");
  });
  await new Promise<void>(resolve => loopback.listen(0, "127.0.0.1", resolve));
  const redirectUri = `http://127.0.0.1:${(loopback.address() as AddressInfo).port}/callback`;
  oidc = await startFeedOidcFixture({ publicUrl: issuer });
  database = await disposableDatabase();
  api = await startApi({
    RESLOPE_DATABASE_URL: database.url,
    RESLOPE_BASE_PATH: mount,
    RESLOPE_PUBLIC_URL: issuer,
    RESLOPE_API_PORT: "0",
    RESLOPE_STORAGE_DRIVER: "local",
    RESLOPE_DATA_DIR: data,
    RESLOPE_RATE_LIMIT: "off",
    RESLOPE_CREATE_POLICY: "open",
    RESLOPE_PUBLISH_API_TOKEN: "identity-fixture-operator",
    RESLOPE_OAUTH_DCR: "on",
    RESLOPE_OIDC_ISSUER: oidc.issuer,
    RESLOPE_OIDC_CLIENT_ID: oidc.clientId,
    RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
  });
  const request = (path: string, init: RequestInit = {}) => pageFetch(mount)(api.base + path, {
    ...init, redirect: "manual", headers: { "x-forwarded-proto": "https", ...init.headers },
  });
  const submit = (path: string, body: any, headers = {}) => request(path, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  const form = (path: string, fields: any, headers = {}) => request(path, {
    method: "POST", headers, body: new URLSearchParams(fields),
  });
  const whoami = async (headers: any) => json(await request("/api/v1/auth/me", { headers }), 200);
  let session!: string, owner!: any;

  await t.test("discovers distinct protected resources and creates a browser session from a validated OAuth request", async () => {
    const server = await json(await request("/.well-known/oauth-authorization-server"), 200);
    assert.equal(server.issuer, issuer);
    assert.equal(server.authorization_endpoint, `${issuer}/oauth/authorize`);
    assert.equal(server.token_endpoint, `${issuer}/oauth/token`);
    assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
    for (const [path, expected] of [["api", resource], ["mcp", `${issuer}/mcp`]]) {
      const metadata = await json(await request(`/.well-known/oauth-protected-resource/${path}`), 200);
      assert.equal(metadata.resource, expected);
      assert.deepEqual(metadata.authorization_servers, [issuer]);
    }
    const discoverAtOrigin = async (path: string) => json(await fetch(new URL(path, api.base)), 200);
    const originMetadata = await discoverAtOrigin(`/.well-known/openid-configuration${mount}`);
    assert.equal(originMetadata.issuer, issuer);
    assert.equal((await discoverAtOrigin(`/.well-known/oauth-authorization-server${mount}`)).issuer, issuer);
    assert.equal((await discoverAtOrigin(`/.well-known/oauth-protected-resource${mount}/mcp`)).resource, `${issuer}/mcp`);
    assert.equal((await discoverAtOrigin(`/.well-known/oauth-protected-resource${mount}/api`)).resource, resource);
    const preflight = await request("/oauth/token", { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.has("access-control-allow-origin"));

    const client = await json(await submit("/oauth/register", {
      client_name: "Standalone loopback client", token_endpoint_auth_method: "none",
      redirect_uris: [redirectUri],
    }), 201);
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(18).toString("base64url");
    const params = new URLSearchParams({
      client_id: client.client_id, redirect_uri: redirectUri, response_type: "code", state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
      resource,
    });
    const projection = (headers?: any, query = params) => request(`/api/v1/oauth/authorize?${query}`, { headers });
    const anonymous = await projection();
    assert.equal(anonymous.headers.get("cache-control"), "private, no-store");
    const login = await json(anonymous, 200);
    assert.equal(login.kind, "login");
    assert.equal(login.returnTo, `/oauth/authorize?${params}`);
    const rejectedTarget = new URLSearchParams(params);
    rejectedTarget.set("resource", "https://foreign.example.test/api");
    const refused = await json(await projection({}, rejectedTarget), 200);
    assert.equal(refused.kind, "redirect");
    assert.equal(new URL(refused.location).searchParams.get("error"), "invalid_target");
    const badScope = new URLSearchParams(params);
    badScope.set("scope", "unrecognized");
    assert.equal(new URL((await json(await projection({}, badScope), 200)).location).searchParams.get("error"), "invalid_scope");
    const badRedirect = new URLSearchParams(params);
    badRedirect.set("redirect_uri", `${redirectUri}/not-registered`);
    assert.equal((await json(await projection({}, badRedirect), 200)).kind, "invalid");

    const loginRequest = await request(`/api/auth/login?return_to=${encodeURIComponent(login.returnTo)}`);
    assert.equal(loginRequest.status, 302);
    const flowCookie = prefixCookie(loginRequest, "__Host-oidc_flow");
    const loginUrl = loginRequest.headers.get("location")!;
    const loginForm = await fetch(loginUrl);
    const flow = (await loginForm.text()).match(/name="flow" value="([\w-]+)"/)?.[1];
    assert.ok(flow);
    const selected = await fetch(loginUrl, {
      method: "POST", redirect: "manual", body: new URLSearchParams({ flow, account: "owner" }),
    });
    assert.equal(selected.status, 302);
    const callback = new URL(selected.headers.get("location")!);
    assert.equal(callback.origin, origin);
    const finished = await request(callback.pathname.slice(mount.length) + callback.search, { headers: { cookie: flowCookie } });
    assert.equal(finished.status, 302);
    assert.equal(new URL(finished.headers.get("location")!).pathname, `${mount}/oauth/authorize`);
    session = prefixCookie(finished, "__Host-reslope_session");
    owner = (await whoami({ cookie: session })).user;
    assert.equal(owner.email, feedAccounts.owner.email);

    const consent = await json(await projection({ cookie: session }), 200);
    assert.equal(consent.kind, "consent");
    assert.equal(consent.clientName, "Standalone loopback client");
    assert.equal(consent.accountLabel, owner.displayName);
    assert.equal(consent.accountEmail, owner.email);
    assert.equal(consent.returnKind, "loopback");
    assert.equal(consent.returnHost, new URL(redirectUri).host);
    assert.equal(consent.clientHost, null);
    assert.deepEqual(consent.scopes, ["artifacts:read"]);
    assert.ok(consent.requestId);
    const decision = { request: consent.requestId, decision: "allow" };
    assert.equal((await form("/oauth/decision", decision, { cookie: session, origin: "https://unrelated.test" })).status, 401);
    const allowed = await form("/oauth/decision", decision, { cookie: session, origin });
    assert.equal(allowed.status, 303);
    assert.equal((await fetch(allowed.headers.get("location")!)).status, 200);
    assert.equal(received.get("state"), state);
    assert.equal(received.get("iss"), issuer);
    assert.ok(received.get("code"));
    assert.equal((await form("/oauth/decision", decision, { cookie: session, origin })).status, 400);

    const issued = await json(await form("/oauth/token", {
      grant_type: "authorization_code", client_id: client.client_id, redirect_uri: redirectUri,
      code: received.get("code"), code_verifier: verifier, resource,
    }), 200);
    assert.equal(issued.scope, "artifacts:read");
    assert.equal((await whoami(bearer(issued.access_token))).user.id, owner.id);
    const ownerFeed = await json(await request("/api/v1/feed", { headers: bearer(issued.access_token) }), 200);
    assert.equal(ownerFeed.viewer.userId, owner.id);
    const refusedWrite = await json(await submit("/api/v1/publications", { html: "<h1>Denied</h1>" }, bearer(issued.access_token)), 403);
    assert.equal(refusedWrite.code, "insufficient_scope");
    const wrongMcpAudience = await submit("/mcp", {
      jsonrpc: "2.0", id: 1, method: "initialize",
    }, { ...bearer(issued.access_token), accept: "application/json, text/event-stream" });
    assert.equal(wrongMcpAudience.status, 401);
    assert.match(wrongMcpAudience.headers.get("www-authenticate")!, /oauth-protected-resource\/mcp/);
    const refresh = { grant_type: "refresh_token", client_id: client.client_id, refresh_token: issued.refresh_token };
    assert.equal((await json(await form("/oauth/token", { ...refresh, resource: `${issuer}/mcp` }), 400)).error, "invalid_target");
    const renewed = await json(await form("/oauth/token", { ...refresh, resource }), 200);
    assert.equal(renewed.scope, "artifacts:read");
    assert.equal((await request("/api/v1/auth/me", { headers: bearer(issued.access_token) })).status, 401);
    assert.equal((await whoami(bearer(renewed.access_token))).user.id, owner.id);
    const active = await database.pool.query("SELECT resource, scope FROM oauth_tokens WHERE revoked_at IS NULL");
    assert.deepEqual(active.rows, Array.from({ length: 2 }, () => ({ resource, scope: "artifacts:read" })));
    assert.equal((await form("/oauth/revoke", { client_id: client.client_id, token: renewed.refresh_token })).status, 200);
    assert.equal((await request("/api/v1/auth/me", { headers: bearer(renewed.access_token) })).status, 401);
    assert.equal((await form("/oauth/token", { ...refresh, refresh_token: renewed.refresh_token, resource })).status, 400);
  });

  await t.test("preserves browser-only approval, one-use device redemption and MCP access", async () => {
    const start = await json(await submit("/api/v1/device/start", {}), 200);
    assert.equal(new URL(start.verification_url).pathname, `${mount}/activate`);
    assert.equal(new URL(start.verification_url).searchParams.get("code"), start.user_code);
    const approve = { user_code: start.user_code };
    const poll = { device_code: start.device_code };
    assert.deepEqual(await json(await submit("/api/v1/device/poll", poll), 200), { status: "pending" });
    assert.equal((await submit("/api/v1/device/approve", approve, { origin })).status, 401);
    assert.equal((await submit("/api/v1/device/approve", approve, { cookie: session, origin: "https://unrelated.test" })).status, 401);
    assert.deepEqual(await json(await submit("/api/v1/device/approve", approve, { cookie: session, origin }), 200), { ok: true });
    const grant = await json(await submit("/api/v1/device/poll", poll), 200);
    assert.equal(grant.status, "approved");
    assert.equal(grant.user.email, owner.email);
    assert.equal((await submit("/api/v1/device/poll", poll)).status, 400);
    assert.equal((await whoami(bearer(grant.token))).user.id, owner.id);
    const refusedApproval = await json(await submit("/api/v1/device/approve", approve, { ...bearer(grant.token), origin }), 403);
    assert.equal(refusedApproval.code, "insufficient_scope");
    const client = new Client({ name: "identity-acceptance", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(api.base + "/mcp"), { requestInit: { headers: bearer(grant.token) } }));
    try { assert.ok((await client.listTools()).tools.some(tool => tool.name === "reslope_find")); }
    finally { await client.close(); }
    const { tokens } = await json(await request("/api/v1/me/tokens", { headers: { cookie: session } }), 200);
    assert.equal(tokens.length, 1);
    assert.equal((await request(`/api/v1/me/tokens/${tokens[0].id}`, { method: "DELETE", headers: { cookie: session, origin } })).status, 200);
    assert.equal((await request("/api/v1/auth/me", { headers: bearer(grant.token) })).status, 401);
  });

  await t.test("gates OAuth writes, MCP tools, and account administration independently", async () => {
    async function connectOauth(name: string, scope: string, audience?: any) {
      const client = await json(await submit("/oauth/register", { client_name: name, redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }), 201);
      const verifier = randomBytes(32).toString("base64url");
      const params = new URLSearchParams({
        response_type: "code", client_id: client.client_id, redirect_uri: redirectUri, scope,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
        ...(audience ? { resource: audience } : {}),
      });
      const consent = await json(await request(`/api/v1/oauth/authorize?${params}`, { headers: { cookie: session } }), 200);
      assert.equal(consent.kind, "consent");
      const decision = await form("/oauth/decision", { request: consent.requestId, decision: "allow" }, { cookie: session, origin });
      assert.equal(decision.status, 303);
      const callback = new URL(decision.headers.get("location")!);
      return json(await form("/oauth/token", {
        grant_type: "authorization_code", code: callback.searchParams.get("code"), code_verifier: verifier,
        redirect_uri: redirectUri, client_id: client.client_id, ...(audience ? { resource: audience } : {}),
      }), 200);
    }
    const mcp = await connectOauth("Legacy MCP client", "artifacts:read");
    assert.equal((await whoami(bearer(mcp.access_token))).user.id, owner.id);
    const client = new Client({ name: "legacy-oauth-acceptance", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(api.base + "/mcp"), { requestInit: { headers: bearer(mcp.access_token) } }));
    try { assert.ok((await client.listTools()).tools.some(tool => tool.name === "reslope_find")); }
    finally { await client.close(); }

    const apiWriter = await connectOauth("Standalone write client", "artifacts:read artifacts:write", resource);
    const published = await json(await submit("/api/v1/publications", { html: "<h1>Identity fixture</h1>", visibility: "private" }, bearer(apiWriter.access_token)), 200);
    const library = await json(await request("/api/v1/me/artifacts", { headers: { cookie: session } }), 200);
    assert.ok(library.owned.some((site: any) => site.slug === published.slug));
    const { folder } = await json(await submit("/api/v1/me/folders", { name: "Identity reports" }, { cookie: session, origin }), 201);
    const assignment = await request("/api/v1/me/folders/assignments", {
      method: "PUT", headers: { cookie: session, origin, "content-type": "application/json" },
      body: JSON.stringify({ slug: published.slug, folderId: folder.id }),
    });
    assert.equal((await json(assignment, 200)).folderId, folder.id);
    assert.equal((await json(await request("/api/v1/me/folders", { headers: { cookie: session } }), 200)).assign[published.slug], folder.id);
    const tenants = await json(await request("/api/v1/tenants", { headers: { cookie: session } }), 200);
    assert.ok(tenants.tenants.some((tenant: any) => tenant.id === "init"));
    assert.equal((await request("/api/v1/tenants")).status, 401);
    assert.equal((await request("/api/v1/notifications")).status, 401);
    assert.equal((await request("/api/v1/notifications?badge=1", { headers: { cookie: session } })).status, 200);
    assert.equal((await request("/api/v1/admin/overview", { headers: bearer(apiWriter.access_token) })).status, 401);
    assert.equal((await request("/api/v1/admin/overview", { headers: { cookie: session } })).status, 401);
    assert.equal((await request("/api/v1/admin/overview", { headers: bearer("identity-fixture-operator") })).status, 200);
  });

  await t.test("logs out and clears every browser session cookie on the mounted API", async () => {
    const result = await submit("/api/v1/auth/logout", {}, { origin, cookie: session });
    assert.deepEqual(await json(result, 200), { ok: true });
    const cookies = result.headers.getSetCookie();
    assert.ok(cookies.some(value => value.startsWith("__Host-reslope_session=;") && value.includes("Max-Age=0")));
    assert.ok(cookies.some(value => value.startsWith("__Host-reslope_auth_change=;") && value.includes("Path=/;")));
    assert.equal((await whoami({ cookie: session })).user, null);
  });
  assert.deepEqual(await api.stop(), [0, null], api.log());
});
