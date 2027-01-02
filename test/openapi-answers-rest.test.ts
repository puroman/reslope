import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { bearer, home, member, separateAccounts, signInEnabled } from "./fixtures/agent-account";
import { appToken, call, covered, notOfSites } from "./fixtures/openapi-call";
import { schemaProblems } from "./fixtures/openapi-schema";
import { app, send, token, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();

const paste = { mode: "paste", title: "Survey", html: "<title>Survey</title><h1>Harbour depths</h1>" };
const elsewhere = { origin: "http://elsewhere.example.org" };
const events = { type: "posthog", host: "us.posthog.com", project: "123", every: "1h", requests: { summary: { endpoint: "summary", into: "live/summary" } } };
const item = "artifacts/{slug}";

it("answers of editor, feed and reader operations match their description", async () => {
  const [as, other] = [await member(), await member()], sent: { cookie?: string } = {};
  const { slug } = await call("POST", "artifacts", [], { as, body: paste });
  const anonymous = await call("POST", "artifacts", [], { body: paste, sent });
  const permissions = item + "/permissions";
  await call("GET", permissions, [slug], { as });
  await call("GET", permissions, ["absent"], { status: 404 });
  await call("POST", permissions, [slug], { as });
  await call("POST", permissions, [slug], { headers: elsewhere, status: 401 });
  const receipt: { cookie?: string } = {};
  await call("POST", permissions, [anonymous.slug], { headers: { "x-edit-token": anonymous.editToken }, sent: receipt });
  expect(receipt.cookie).toBeDefined();

  const feed = await call("GET", "anonymous-feed", [], { headers: { cookie: sent.cookie! } });
  expect([feed.owned.length, Object.keys(feed.permissions)]).toEqual([1, [anonymous.slug]]);
  for (const headers of [{ cookie: as.headers.cookie }, (await token(as)).headers]) {
    expect((await call("GET", "anonymous-feed", [], { headers })).owned).toHaveLength(1);
  }

  const activity = item + "/admin-activity";
  await rbacQuery("INSERT INTO admin_log(id,actor_kind,actor_user_id,action,target_kind,target_id,reason,ip,created_at) SELECT 'adm_one','system',NULL,'site.view','site',id,'private',NULL,1 FROM sites WHERE slug=$1", [slug]);
  expect((await call("GET", activity, [slug], { as })).entries).toHaveLength(1);
  await call("GET", activity, [slug], { as: other, status: 403 });

  const unlock = item + "/main-sharing/unlock";
  await call("POST", unlock, [slug], { body: { passcode: "harbour" }, status: 404 });
  const { passcode } = await call("PUT", item + "/main-sharing", [slug], { as, body: { action: "custom", policy: { audience: "passcode", comments: true } } });
  await call("POST", unlock, [slug], { body: {}, status: 400 });
  await call("POST", unlock, [slug], { body: { passcode: "wrong" }, status: 403 });
  await call("POST", unlock, [slug], { body: { passcode: "x".repeat(5000) }, status: 413 });
  await call("POST", unlock, [slug], { headers: elsewhere, body: { passcode } });
  const form = await send("POST", `/api/v1/artifacts/${slug}/main-sharing/unlock`, { "content-type": "application/x-www-form-urlencoded" }, "passcode=wrong");
  expect(form.status).toBe(303);
});

it("answers of OAuth operations match their description", async () => {
  signInEnabled();
  const as = await member(), address = home + "/oauth/";
  const responses = (name: string) => document.paths["/oauth/" + name].post.responses;
  const raw = (name: string, body: string, headers: Headers) => app.request(address + name, { method: "POST", body, headers });
  const json = { "content-type": "application/json" }, encoded = { "content-type": "application/x-www-form-urlencoded" };

  const registered = await raw("register", JSON.stringify({ redirect_uris: ["http://127.0.0.1/back"], token_endpoint_auth_method: "client_secret_basic" }), json);
  expect(registered.status).toBe(201);
  const client = await registered.json(), described = responses("register")[201].content["application/json"].schema;
  expect(Object.keys(client).filter(name => !(name in described.properties))).toEqual([]);
  expect(described.required.filter((name: string) => !(name in client))).toEqual([]);
  expect(schemaProblems(document, described, client)).toEqual([]);
  covered.add("registerOauthClient");
  expect((await raw("register", "{}", json)).status).toBe(400);

  const basic = { authorization: "Basic " + Buffer.from(client.client_id + ":" + client.client_secret).toString("base64") };
  const revoked = await raw("revoke", "token=unknown", { ...encoded, ...basic });
  expect([revoked.status, await revoked.text()]).toEqual([200, ""]);
  covered.add("revokeOauthToken");
  expect((await raw("revoke", JSON.stringify({ client_id: client.client_id, client_secret: client.client_secret }), json)).status).toBe(200);
  expect((await raw("revoke", "token=unknown", encoded)).status).toBe(401);

  const refused = await raw("decision", "request=absent&decision=allow", { ...encoded, ...as.headers });
  expect([refused.status, refused.headers.get("content-type")]).toEqual([400, "text/html; charset=utf-8"]);
  expect((await raw("decision", "request=absent", { ...encoded, ...as.headers, ...elsewhere })).status).toBe(401);
  const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: "http://127.0.0.1/back", response_type: "code",
    code_challenge: randomBytes(32).toString("base64url"), code_challenge_method: "S256", resource: home + "/api", scope: "artifacts:read" });
  vi.stubEnv("RESLOPE_PUBLIC_URL", home);
  const page = (await send("GET", "/api/v1/oauth/authorize?" + query, as.headers)).json;
  const allowed = await raw("decision", new URLSearchParams({ request: page.requestId, decision: "allow" }).toString(), { ...encoded, ...as.headers });
  expect(allowed.status, JSON.stringify(page)).toBe(303);
  expect(Object.keys(responses("decision"))).toContain("303");
  covered.add("decideBrowserAuthorization");
});

it("answers of connector operations match their description", async () => {
  vi.stubEnv("RESLOPE_SECRET_KEYS", "active:" + "38".repeat(32));
  const [as, other] = [await member(), await member()];
  const { slug } = await call("POST", "artifacts", [], { as, body: { ...paste, capabilities: { connectors: { events } } } });
  const { declarationHash } = (await send("GET", `/api/v1/artifacts/${slug}/connectors`, as.headers)).json;
  const secret = item + "/connectors/{name}/secret", approve = item + "/connectors/{name}/approve";
  const key = "provider-secret-abcd", body = { key, declarationHash, confirmedHost: events.host };
  const empty = async (method: string, path: string, headers: Headers, data?: unknown) => {
    const { status, text } = await send(method, `/api/v1/artifacts/${slug}/connectors/events/${path}`, headers, data);
    expect([status, text], method + " " + path).toEqual([204, ""]);
  };

  await empty("PUT", "secret", as.headers, body);
  covered.add("setLiveConnectorKey");
  await empty("POST", "approve", as.headers, { declarationHash, confirmedHost: events.host });
  covered.add("approveLiveConnectorDeclaration");
  await empty("PUT", "secret", (await token(as, "connectors")).headers, body);
  await empty("DELETE", "secret", (await token(as, "sign-ins")).headers);
  await empty("DELETE", "secret", as.headers);
  covered.add("removeLiveConnectorKey");

  await call("PUT", secret, [slug, "events"], { as, body: { ...body, declarationHash: "0".repeat(64) }, status: 409 });
  await call("PUT", secret, [slug, "events"], { as, body: { key }, status: 400 });
  await call("PUT", secret, [slug, "events"], { as, body: { ...body, key: "x".repeat(40_000) }, status: 413 });
  await call("POST", approve, [slug, "events"], { as, body: { declarationHash: "x".repeat(40_000) }, status: 413 });
  await call("PUT", secret, [slug, "events"], { as, headers: elsewhere, body, status: 401 });
  await call("PUT", secret, [slug, "events"], { headers: (await token(as, "sign-ins")).headers, body, status: 403 });
  await call("DELETE", secret, [slug, "events"], { headers: (await token(as)).headers, status: 403 });
  await call("DELETE", secret, [slug, "events"], { headers: (await token(other, "sign-ins")).headers, status: 403 });
  await call("DELETE", secret, [slug, "absent"], { as, status: 404 });
});

type Operation = { operationId: string; security: Record<string, string[]>[] };
const rest = /\/(permissions|views|main-sharing|grants|admin-activity)$|connectors\/\{name\}\/(secret|approve)$|^\/api\/(connectors|v1\/anonymous-feed)|main-sharing\/unlock$|^\/oauth\/(decision|register|revoke)$/;
/** The connector callbacks succeed only after the provider has sent the browser back, so they are left out here. */
const outside = /^\/api\/connectors\//;
const operations = Object.entries(document.paths as Record<string, Record<string, Operation>>)
  .filter(([path]) => rest.test(path) && !path.startsWith("/api/v1/admin/") && !path.startsWith("/api/v1/authorization/") && !path.includes("/comments/"))
  .flatMap(([path, row]) => Object.entries(row).filter(([method]) => method !== "parameters")
    .map(([method, operation]) => ({ method: method.toUpperCase(), path, ...operation }))).filter(notOfSites);

it("has sent a request for every one of these operations", () => {
  // openapi-answers.test.ts sends the requests for the main link, invitations and visits, with the rest of sharing.
  const elsewhereSent = /\/(views|main-sharing|grants)$/;
  expect(operations.filter(({ path, operationId }) => !outside.test(path) && !elsewhereSent.test(path) && !covered.has(operationId))
    .map(({ method, path }) => method + " " + path)).toEqual([]);
});

it("names the credentials that the operations for managers accept", async () => {
  const as = await member(), published: { cookie?: string } = {};
  const { slug } = await call("POST", "artifacts", [], { as, body: { ...paste, capabilities: { connectors: { events } } } });
  await call("POST", "artifacts", [], { body: paste, sent: published });
  const share = (await call("POST", item + "/shares", [slug], { as, body: { policy: "people" }, status: 201 })).share.id;
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const ways: Record<string, [string[], Headers]> = {
    cookie: [["DevelopmentSessionCookie"], { cookie: as.headers.cookie }],
    token: [["UserBearer"], (await token(as, "sign-ins connectors")).headers],
    operator: [["OperatorBearer"], bearer("operator-of-this-test")],
    browser: [["DevelopmentAnonymousCookie"], { cookie: published.cookie! }],
    nothing: [[], {}],
  };
  const managed = operations.filter(({ path }) => /\/(views|main-sharing|grants|admin-activity)$|connectors/.test(path));
  const found: string[] = [];
  for (const { method, path, security } of managed) {
    for (const [kind, [held, headers]] of Object.entries(ways)) {
      const state = "?state=" + "a".repeat(43);
      const address = path.replace("{slug}", slug).replace("{shareId}", share).replace("{name}", "events") + (outside.test(path) ? state : "");
      const { status } = await send(method, address, { origin: home, ...headers }, method === "GET" ? undefined : {});
      const listed = security.some(entry => Object.keys(entry).every(scheme => held.includes(scheme)));
      if ((status !== 401 && status !== 403) !== listed) found.push([method, path, kind, status].join(" "));
    }
  }
  expect(found).toEqual([]);
}, 60_000);

it("answers an app that may only read as described", async () => {
  const as = await member(), { slug } = await call("POST", "artifacts", [], { as, body: paste });
  const reader = (await appToken(as, "artifacts:read")).headers;
  await call("GET", item + "/permissions", [slug], { headers: reader });
  const without = (await appToken(as, "openid")).headers;
  for (const path of [item + "/permissions", item + "/admin-activity", "anonymous-feed"]) {
    await call("GET", path, path.startsWith(item) ? [slug] : [], { headers: without, status: 403 });
  }
  await call("PUT", item + "/main-sharing", [slug], { headers: reader, body: { action: "stop" }, status: 403 });
});
