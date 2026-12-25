import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth, extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";
import { OAuthTokensSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import { disableUser } from "@/lib/admin";
import { GET as account } from "@/lib/application/identity";
import { prepareAuthorization } from "@/lib/application/identity/consent";
import { authorizationServer, openidConfiguration, protectedResource } from "@/lib/application/identity/discovery";
import { profile, register, revoke, token } from "@/lib/application/identity/exchange";
import { deviceApprove, disconnect, listConnections } from "@/lib/application/identity/linked-accounts";
import { POST as personal } from "@/lib/application/identity/tokens";
import { POST as publish } from "@/lib/application/site-collection";
import { clients } from "@/lib/client-directory";
import { sha256hex } from "@/lib/crypto";
import { consumeOauthRefreshToken, getOauthClient, pruneOauth, redeemOauthCode } from "@/lib/db-accounts";
import { listSitesByOwner } from "@/lib/db-sites";
import { POST as mcp } from "@/lib/mcp/transport";
import { baseFromHeaders, requestBase } from "@/lib/public-base";
import { updateSettings } from "@/lib/settings";
import { connectionErrors } from "@/lib/runtime";
import { bearer, draft, home, member, post, separateAccounts, type Member } from "./fixtures/agent-account";
import {
  answer, apps, base, callback, desktop, installation, metadata, moveTo, notebook, planner, promptFor, serveClients,
} from "./fixtures/oauth-app";

separateAccounts();
apps();

const read = "artifacts:read", write = "artifacts:write", identity = "openid email";
const editing = read + " " + write, everything = editing + " " + identity;
const native = "cursor://survey.example.org/results";
const moved = "http://archive.example.org/lab";
const proof = () => randomBytes(48).toString("base64url");
const endpoint = (path: string) => base() + path;
const request = (path: string, headers?: HeadersInit) => new Request(endpoint(path), { headers });
const me = (key: string) => account(request("/api/v1/auth/me", bearer(key)));
const info = (key: string) => profile(request("/oauth/userinfo", bearer(key)));
const discover = () => authorizationServer(request("/.well-known/oauth-authorization-server"));
const enroll = (...redirect_uris: string[]) => register.POST(post(endpoint("/oauth/register"), { redirect_uris }));
const owned = (user: Member) => listSitesByOwner(user.id);
const showApps = async (user: Member) => {
  const response = await listConnections(request("/api/v1/me/connections", user.headers));
  expect(response.status).toBe(200);
  return (await response.json()).connections as { id: string; scope: string; clientName: string }[];
};
const remove = (user: Member, id: string) => disconnect(
  new Request(endpoint("/api/v1/me/connections/" + id), { method: "DELETE", headers: user.headers }),
  { params: Promise.resolve({ id }) },
);

function rpc(key: string, name?: string, args: object = {}) {
  const call = name ? { method: "tools/call", params: { name: "reslope_" + name, arguments: args } } : { method: "ping" };
  return mcp(post(endpoint("/mcp"), { id: 17, jsonrpc: "2.0", ...call }, {
    accept: "application/json, text/event-stream", ...bearer(key),
  }));
}

type Fields = Record<string, string>;
function consentQuery(overrides: Fields, verifier = proof()) {
  return new URLSearchParams({
    ...notebook, response_type: "code",
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"), ...overrides,
  });
}

function invitation(overrides: Fields = {}, verifier?: string) {
  return consentQuery({ state: "page 2 & map", ...overrides }, verifier);
}

async function codeRequest(user: Member, options: Fields = {}) {
  const code_verifier = proof();
  const params = invitation({ resource: endpoint("/mcp"), ...options }, code_verifier);
  const target = await callback(user, params);
  const code = target.searchParams.get("code")!;
  expect(code).toBeTruthy();
  return { code, code_verifier, grant_type: "authorization_code",
    client_id: params.get("client_id")!, redirect_uri: params.get("redirect_uri")! };
}

function form(path: string, fields: Fields) {
  return new Request(endpoint(path), { method: "POST", body: new URLSearchParams(fields) });
}

const exchange = (fields: Fields) => token.POST(form("/oauth/token", fields));
const renew = (refresh_token: string, change: Fields = {}) =>
  exchange({ client_id: notebook.client_id, grant_type: "refresh_token", refresh_token, ...change });
const withdraw = (secret: string) => revoke.POST(form("/oauth/revoke", { client_id: notebook.client_id, token: secret }));

async function expectTokens(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const data = await response.json();
  expect(data).toMatchObject({ access_token: expect.stringMatching(/^aho_/), refresh_token: expect.stringMatching(/^ahr_/),
    token_type: "Bearer", expires_in: 3600 });
  return data as { access_token: string; refresh_token: string; scope: string };
}

async function grant(user: Member, scope?: string) {
  const pair = await expectTokens(await exchange(await codeRequest(user, scope === undefined ? {} : { scope })));
  expect(pair.scope).toBe(scope ?? editing);
  return pair;
}

async function refused(response: Response, error: string, status = 400) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
}

async function suspend(user: Member) {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture-admin");
  await disableUser(request("/api/v1/admin/users", bearer("fixture-admin")), { kind: "token", userId: null }, user.id, "Account closed");
}

function advance(seconds: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + seconds * 1000);
}

describe("finding the issuer", () => {
  it("publishes matching resource documents and a public S256 code service", async () => {
    const issuer = "https://maps.example.org";
    vi.stubEnv("RESLOPE_PUBLIC_URL", issuer);
    const document = async (suffix: string) =>
      (await protectedResource(new Request(home + "/.well-known/oauth-protected-resource" + suffix))).json();
    const root = await document("");
    expect(root).toMatchObject({ resource: issuer + "/mcp", authorization_servers: [issuer],
      scopes_supported: [read, write], bearer_methods_supported: ["header"] });
    expect(await document("/mcp")).toEqual(root);
    const response = await authorizationServer(new Request(home + "/.well-known/oauth-authorization-server"));
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toMatchObject({
      issuer, grant_types_supported: ["authorization_code", "refresh_token"], response_types_supported: ["code"],
      client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
      authorization_endpoint: issuer + "/oauth/authorize", token_endpoint: issuer + "/oauth/token",
      revocation_endpoint: issuer + "/oauth/revoke", registration_endpoint: issuer + "/oauth/register",
      token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]), code_challenge_methods_supported: ["S256"],
    });
  });

  it.each(["", "/field"])("locates keys and identity claims at the configured path '%s'", async path => {
    const issuer = "https://maps.example.org" + path;
    vi.stubEnv("RESLOPE_PUBLIC_URL", issuer);
    const result = openidConfiguration(new Request(home + "/.well-known/openid-configuration"));
    expect(await result.json()).toMatchObject({ issuer, jwks_uri: issuer + "/oauth/jwks", code_challenge_methods_supported: ["S256"],
      userinfo_endpoint: issuer + "/oauth/userinfo", scopes_supported: expect.arrayContaining([read, write, "openid", "email"]) });
  });

  it.each([
    ["localhost:8081", "http", "http://localhost:8081"], ["maps.example.org", "https", "https://maps.example.org"],
  ])("agrees on the browser and API address for %s", (host, scheme, expected) => {
    const headers = new Headers({ host });
    if (scheme === "https") headers.set("x-forwarded-proto", scheme);
    expect(baseFromHeaders(headers)).toBe(expected);
    expect(requestBase(request("/oauth/token", headers))).toBe(expected);
  });
  it("needs a host unless the public address is pinned", () => {
    expect(baseFromHeaders(new Headers())).toBeNull();
    moveTo(moved);
    expect(baseFromHeaders(new Headers({ host: "unrelated.example.org" }))).toBe(moved);
    expect(requestBase(new Request(home))).toBe(moved);
  });

  it("requests authorization on first contact without reporting a broken token", async () => {
    const response = await mcp(new Request(endpoint("/mcp"), { method: "POST", body: "{}" }));
    expect(response.status).toBe(401);
    const hint = response.headers.get("www-authenticate");
    expect(hint).toContain('resource_metadata="' + endpoint("/.well-known/oauth-protected-resource/mcp") + '"');
    expect(hint).toContain('scope="' + editing + '"');
    expect(hint).not.toContain("invalid_token");
  });
  it.each(["empty object", "ping"])("labels an unknown OAuth credential before processing the %s", async body => {
    const response = body === "ping" ? await rpc("aho_unassigned") : await mcp(new Request(endpoint("/mcp"), {
      method: "POST", headers: bearer("aho_unassigned"), body: "{}",
    }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(await response.json()).toMatchObject({ code: "invalid_token" });
  });
});

describe("client admission", () => {
  // PostgreSQL shares one schema across these examples.
  afterEach(async () => {
    await updateSettings({ oauthDcr: null, oauthAppSchemes: null, oauthClientHosts: null }, null);
  });

  it.each(["environment", "settings"])("closing registration through %s hides the endpoint and refuses POST", async source => {
    if (source === "settings") await updateSettings({ oauthDcr: "off" }, null);
    else vi.stubEnv("RESLOPE_OAUTH_DCR", "off");
    const data = await discover().json();
    expect(data.issuer).toBe(home);
    expect(data.registration_endpoint).toBeUndefined();
    expect((await enroll(notebook.redirect_uri)).status).toBe(404);
    expect(await prepareAuthorization(consentQuery(planner), (await member()).session, base())).toMatchObject({ kind: "consent" });
    if (source === "settings") {
      await updateSettings({ oauthDcr: null }, null);
      expect((await discover().json()).registration_endpoint).toBe(home + "/oauth/register");
    }
  });

  it.each(["org.example.map:/finish", native, "vscode-insiders://example.maps/auth"])("registers the native return %s", async uri => {
    expect(await (await enroll(uri)).json()).toMatchObject({ client_id: expect.stringMatching(/^ahc_/) });
  });
  it.each(["ms-msdt:/open", "search-ms:term", "x-apple.systempreferences:general", "javascript:void(0)", "JavaScript:print()",
    "data:text/plain,survey", "data:text/html,notes", "file:///example/draft", "atlas:/complete", "windsurf://oauth/callback"])("blocks the untrusted scheme in %s", async uri => {
    await refused(await enroll(uri), "invalid_redirect_uri");
  });
  it.each([desktop, native, planner.redirect_uri])("a host restriction bars %s", async uri => {
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "notes.example.org");
    await refused(await enroll(uri), "invalid_redirect_uri");
  });
  it.each(["environment", "settings"])("closed registration via %s refuses an empty body before validation", async source => {
    if (source === "settings") await updateSettings({ oauthDcr: "off" }, null);
    else vi.stubEnv("RESLOPE_OAUTH_DCR", "off");
    expect((await register.POST(post(endpoint("/oauth/register"), {}))).status).toBe(404);
  });
  it("allows HTTPS callbacks at the selected host", async () => {
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "notes.example.org");
    expect((await enroll(notebook.redirect_uri)).status).toBe(201);
  });
  it("normalizes each extra application scheme saved by an administrator", async () => {
    await updateSettings({ oauthAppSchemes: "Atlas, sundial, Windsurf, zed" }, null);
    for (const url of ["atlas:/complete", "sundial://map/land", "windsurf://oauth/callback", "zed://oauth/callback"]) expect((await (await enroll(url)).json()).client_id).toBeTruthy();
  });
  it.each(["field-map!", "not a scheme!"])("rejects the invalid scheme %s", async oauthAppSchemes => {
    await expect(updateSettings({ oauthAppSchemes }, null)).rejects.toThrow(/URL scheme/);
  });
  it.each(["-map", "-bad-"])("rejects %s alongside a valid hostname", async invalid => {
    await expect(updateSettings({ oauthClientHosts: "notes.example.org," + invalid }, null)).rejects.toThrow(/hostname/);
  });
  it.each([false, true])("applies the right client list after clearing the saved setting = %s", async cleared => {
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "plan.example.org");
    await updateSettings({ oauthClientHosts: "notes.example.org" }, null);
    if (cleared) await updateSettings({ oauthClientHosts: null }, null);
    const [allowed, blocked] = cleared ? [planner, notebook] : [notebook, planner];
    const { session } = await member();
    expect(await prepareAuthorization(consentQuery(allowed), session, base())).toMatchObject({ kind: "consent" });
    expect(await prepareAuthorization(consentQuery(blocked), session, base())).toMatchObject({ kind: "invalid", title: "Unknown application" });
  });
  it("removes only unused registrations after two days", async () => {
    const first = await (await enroll(desktop)).json(), second = await (await enroll(desktop)).json();
    await promptFor(await member(), consentQuery({ client_id: first.client_id, redirect_uri: desktop }));
    await pruneOauth(Date.now() + 2 * 86_400_000);
    expect(await getOauthClient(first.client_id)).not.toBeNull();
    expect(await getOauthClient(second.client_id)).toBeNull();
  });
});

describe("where a browser may return", () => {
  let user: Member;
  beforeEach(async () => { user = await member(); });
  function begin(fields: Fields = {}) {
    return prepareAuthorization(consentQuery(fields), user.session, base());
  }
  const unknown = { kind: "invalid", title: "Unknown application" };
  const wrongAddress = { kind: "invalid", title: "Invalid redirect address" };

  it("can retrieve a document over alternate HTTPS", async () => {
    const fetch = serveClients();
    const id = "https://notes.example.org:8443/client";
    fetch.mockResolvedValueOnce(Response.json({ ...metadata, client_id: id }));
    expect(await clients.resolve(id)).toMatchObject({ id });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("stops at the port restriction before fetching", async () => {
    const fetch = serveClients();
    await expect(clients.resolve("https://notes.example.org:22/client")).rejects.toThrow(/could not be fetched/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("shows a local error for a missing client document", async () => {
    expect(await begin({ client_id: "https://notes.example.org/missing" })).toMatchObject(unknown);
  });
  it.each(["https://notes.example.org/other.json", planner.client_id])("refuses a document naming %s instead of its own URL", async client_id => {
    serveClients(undefined, { ...metadata, client_id });
    expect(await begin()).toMatchObject(unknown);
  });
  it("does not fetch metadata from a private address", async () => {
    const fetch = serveClients("10.42.12.7");
    expect(await begin()).toMatchObject(unknown);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("checks client hosts before starting consent", async () => {
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "plan.example.org");
    expect(await begin()).toMatchObject(unknown);
  });
  it("prompts a visitor to sign in for an allowed client", async () => {
    vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "notes.example.org");
    expect(await prepareAuthorization(invitation(), null, base())).toEqual({ kind: "login" });
  });
  it.each([planner.redirect_uri, "https://unrelated.example.org/return"])("refuses a foreign callback at %s", async redirect_uri => {
    expect(await begin({ redirect_uri })).toMatchObject(wrongAddress);
  });
  it("allows an available loopback port through the code exchange", async () => {
    const { client_id } = await (await enroll(desktop, native)).json();
    expect(client_id).toMatch(/^ahc_/);
    const redirect_uri = desktop.replace("4510", "59112");
    const verifier = proof();
    const result = await callback(user, invitation({ client_id, redirect_uri }, verifier));
    expect(result.port).toBe("59112");
    await expectTokens(await exchange({ client_id, redirect_uri, grant_type: "authorization_code",
      code_verifier: verifier, code: result.searchParams.get("code")! }));
  });
  it("a different loopback path stays blocked even on a free port", async () => {
    const { client_id } = await (await enroll(desktop, native)).json();
    expect(await begin({ client_id, redirect_uri: "http://127.0.0.1:59112/wrong" })).toMatchObject(wrongAddress);
  });
  it("delivers a code to the registered native handler", async () => {
    const { client_id } = await (await enroll(desktop, native)).json();
    const target = await callback(user, invitation({ client_id, redirect_uri: native }));
    expect(target.protocol).toBe("cursor:");
    expect(target.searchParams.get("code")).toBeTruthy();
  });

  it.each([
    ["no challenge", "code_challenge", "", "invalid_request"],
    ["plain PKCE", "code_challenge_method", "plain", "invalid_request"],
    ["foreign resource", "resource", "https://other.example.org/mcp", "invalid_target"],
    ["implicit flow", "response_type", "token", "unsupported_response_type"],
  ])("returns %s to the verified address with state and issuer", async (_, field, value, error) => {
    const params = invitation();
    if (value) params.set(field, value);
    else { params.delete(field); params.delete("code_challenge_method"); }
    const response = await prepareAuthorization(params, user.session, base());
    if (response.kind !== "redirect") throw new Error("Expected a callback");
    const url = new URL(response.location);
    expect(url.origin + url.pathname).toBe(notebook.redirect_uri);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ error, iss: base(), state: params.get("state") });
    expect(url.searchParams.has("code")).toBe(false);
  });
  it("checks the origin before looking up an unknown consent", async () => {
    const headers = { ...user.headers, origin: "https://unrelated.example.org" };
    expect((await answer(headers, "missing", "allow")).status).toBe(401);
  });
  it("returns a refusal without an authorization code", async () => {
    const { searchParams } = await callback(user, invitation(), "deny");
    expect(searchParams.get("error")).toBe("access_denied");
    expect(searchParams.has("code")).toBe(false);
  });
  it.each(["allow", "deny"] as const)("another member cannot choose %s", async choice => {
    const id = await promptFor(user, invitation());
    expect((await answer((await member()).headers, id, choice)).status).toBe(400);
    expect((await answer(user.headers, id, "allow")).status).toBe(303);
  });
  it("ignores a decision posted from outside the issuer", async () => {
    const id = await promptFor(user, invitation());
    expect((await answer({ ...user.headers, origin: "https://external.example.org" }, id, "allow")).status).toBe(401);
  });
});

describe("proof at the token endpoint", () => {
  it.each([
    { reason: "different verifier", fields: { code_verifier: proof() } },
    { reason: "different return path", fields: { redirect_uri: notebook.redirect_uri + "/extra" } },
    { reason: "another known client", fields: { client_id: planner.client_id } },
  ])("rejects a code with a $reason", async ({ fields }) => {
    await refused(await exchange({ ...await codeRequest(await member()), ...fields }), "invalid_grant");
  });
  it("refuses an unknown registration before redeeming a code", async () => {
    await refused(await exchange({ ...await codeRequest(await member()), client_id: "ahc_missing" }), "invalid_client", 401);
  });
  it("does not support the password grant", async () => {
    await refused(await exchange({ grant_type: "password", client_id: notebook.client_id }), "unsupported_grant_type");
  });
  it("accepts the resource root once and withdraws access on code replay", async () => {
    const params = await codeRequest(await member());
    const issued = await expectTokens(await exchange({ ...params, resource: base() }));
    expect(issued.scope).toBe(editing);
    expect((await rpc(issued.access_token)).status).toBe(200);
    await refused(await exchange(params), "invalid_grant");
    expect((await rpc(issued.access_token)).status).toBe(401);
  });
  it("a second code reader sees the winning redemption", async () => {
    const key = sha256hex((await codeRequest(await member())).code);
    expect(await redeemOauthCode(key)).toMatchObject({ reused: false });
    expect(await redeemOauthCode(key)).toMatchObject({ reused: true });
  });
  it("distinguishes an unissued code from replay", async () => {
    expect(await redeemOauthCode(sha256hex("no consent"))).toBeNull();
  });
  it("rejects an outstanding code when the owner is disabled", async () => {
    const user = await member(), params = await codeRequest(user);
    await suspend(user);
    await refused(await exchange(params), "invalid_grant");
  });
  it("will not exchange a code at a new issuer even with no resource hint", async () => {
    moveTo(home);
    const pending = await codeRequest(await member());
    moveTo(moved);
    await refused(await exchange(pending), "invalid_grant");
  });
});

describe("renewing a connection", () => {
  it("rotates both secrets, leaving one narrower grant and no wider access", async () => {
    const user = await member(), pair = await grant(user);
    const next = await expectTokens(await renew(pair.refresh_token));
    expect(next.access_token).not.toBe(pair.access_token);
    expect(next.refresh_token).not.toBe(pair.refresh_token);
    expect((await rpc(next.access_token)).status).toBe(200);
    const limited = await expectTokens(await renew(next.refresh_token, { scope: read }));
    expect(limited.scope).toBe(read);
    expect(await showApps(user)).toEqual([expect.objectContaining({ scope: read })]);
    expect((await rpc(pair.access_token)).status).toBe(401);
    expect((await rpc(next.access_token)).status).toBe(401);
    expect((await rpc(limited.access_token)).status).toBe(200);
  });
  it("retires the default access token on the first narrower renewal", async () => {
    const owner = await member(), first = await grant(owner);
    const next = await expectTokens(await renew(first.refresh_token, { scope: read }));
    expect(await showApps(owner)).toEqual([expect.objectContaining({ scope: read })]);
    expect((await rpc(first.access_token)).status).toBe(401);
    expect((await rpc(next.access_token)).status).toBe(200);
  });
  it("cannot regain permissions surrendered in an earlier rotation", async () => {
    const pair = await grant(await member());
    const limited = await expectTokens(await renew(pair.refresh_token, { scope: read }));
    await refused(await renew(limited.refresh_token, { scope: editing }), "invalid_scope");
  });
  it.each([0, 29, 30, 300])("a losing refresh at +%i seconds never issues credentials", async delay => {
    const first = await grant(await member());
    advance(0);
    const winner = await expectTokens(await renew(first.refresh_token));
    expect((await rpc(winner.access_token)).status).toBe(200);
    vi.setSystemTime(Date.now() + delay * 1000);
    await refused(await renew(first.refresh_token), "invalid_grant");
    expect((await rpc(winner.access_token)).status).toBe(delay < 30 ? 200 : 401);
  });
  it("a repeat replaces a pair nobody used, but not within 30 seconds, when it may be a second renewal at once", async () => {
    const user = await member(), first = await grant(user);
    advance(0);
    const lost = await expectTokens(await renew(first.refresh_token));
    vi.setSystemTime(Date.now() + 29_000);
    await refused(await renew(first.refresh_token), "invalid_grant");
    vi.setSystemTime(Date.now() + 1000);
    const next = await expectTokens(await renew(first.refresh_token));
    expect((await rpc(lost.access_token)).status).toBe(401);
    expect((await rpc(next.access_token)).status).toBe(200);
    expect(await showApps(user)).toHaveLength(1);
  });
  it("revoking a refresh token that was used already leaves the connection alone", async () => {
    const pair = await grant(await member()), next = await expectTokens(await renew(pair.refresh_token));
    expect((await withdraw(pair.refresh_token)).status).toBe(200);
    expect((await rpc(next.access_token)).status).toBe(200);
  });
  it("treats a second replay after the grace period as a reason to disconnect", async () => {
    const pair = await grant(await member());
    const next = await expectTokens(await renew(pair.refresh_token));
    await refused(await renew(pair.refresh_token), "invalid_grant");
    expect((await rpc(next.access_token)).status).toBe(200);
    advance(300);
    await refused(await renew(pair.refresh_token), "invalid_grant");
    expect((await rpc(next.access_token)).status).toBe(401);
  });
  it("replaying the first secret after a minute also ends its narrowed descendant", async () => {
    const pair = await grant(await member());
    const middle = await expectTokens(await renew(pair.refresh_token));
    const narrow = await expectTokens(await renew(middle.refresh_token, { scope: read }));
    await refused(await renew(narrow.refresh_token, { scope: editing }), "invalid_scope");
    advance(60);
    await refused(await renew(pair.refresh_token), "invalid_grant");
    expect((await rpc(middle.access_token)).status).toBe(401);
    expect((await rpc(narrow.access_token)).status).toBe(401);
  });
  it("records which refresh reader won", async () => {
    const key = sha256hex((await grant(await member())).refresh_token);
    expect(await consumeOauthRefreshToken(key)).toMatchObject({ reused: false });
    expect(await consumeOauthRefreshToken(key)).toMatchObject({ reused: true });
  });
  it("does not consume an access credential as a refresh", async () => {
    const pair = await grant(await member());
    expect(await consumeOauthRefreshToken(sha256hex(pair.access_token))).toBeNull();
  });
  it("blocks renewal for a disabled account", async () => {
    const user = await member(), pair = await grant(user);
    await suspend(user);
    await refused(await renew(pair.refresh_token), "invalid_grant");
  });
  it.each(["form", "SDK"])("refuses a %s renewal after a move but leaves the original issuer able to renew", async method => {
    moveTo(home);
    const user = await member(), app = installation();
    if (method === "SDK") await app.link(user);
    const refresh_token = method === "SDK" ? app.memory.credentials!.refresh_token! : (await grant(user)).refresh_token;
    moveTo(moved);
    await refused(await renew(refresh_token), "invalid_grant");
    moveTo(home);
    await expectTokens(await renew(refresh_token));
  });
});

describe("identity, reading and publishing are separate permissions", () => {
  let user: Member;
  beforeEach(async () => { user = await member(); });
  const key = async (scope: string) => (await grant(user, scope)).access_token;

  it("returns the verified address only with both identity permissions", async () => {
    const response = await info(await key(identity));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ sub: user.id, email: user.email, email_verified: true });
  });
  it("omits an email outside the requested scope", async () => {
    expect(await (await info(await key("openid"))).json()).toEqual({ sub: user.id });
  });
  it("omits an unverified email even with permission", async () => {
    const pending = await member(home, false);
    const pair = await grant(pending, identity);
    expect(await (await info(pair.access_token)).json()).toEqual({ sub: pending.id });
  });
  it("UserInfo rejects the browser cookie", async () => {
    await refused(await profile(request("/oauth/userinfo", user.headers)), "invalid_token", 401);
  });
  it("UserInfo rejects an unknown personal key", async () => {
    await refused(await info("ahp_unissued"), "invalid_token", 401);
  });
  it("UserInfo rejects a personal credential", async () => {
    const result = await personal(post(endpoint("/api/v1/me/tokens"), { name: "Data logger" }, user.headers));
    expect(result.status).toBe(201);
    await refused(await info((await result.json()).token), "invalid_token", 401);
  });
  it("UserInfo needs openid even for an artifact reader", async () => {
    await refused(await info(await key(read)), "insufficient_scope", 403);
  });
  it("UserInfo challenges an explicitly revoked access token", async () => {
    const access = await key(identity);
    expect((await withdraw(access)).status).toBe(200);
    const response = await info(access);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
    await refused(response, "invalid_token", 401);
  });
  it("UserInfo rejects disabled members", async () => {
    const access = await key(identity);
    await suspend(user);
    await refused(await info(access), "invalid_token", 401);
  });
  describe.each(["expired", "foreign"])("%s access", reason => {
    async function unusable(scope: string) {
      const access = await key(scope);
      if (reason === "expired" && scope === editing) expect((await rpc(access)).status).toBe(200);
      if (reason === "foreign") moveTo("https://unrelated.example.org");
      else advance(scope === identity ? 3660 : 7200);
      return access;
    }
    it("does not disclose the profile", async () => {
      await refused(await info(await unusable(identity)), "invalid_token", 401);
    });
    it("cannot initiate MCP requests", async () => {
      expect((await rpc(await unusable(editing))).status).toBe(401);
    });
    it("tells an agent whether to refresh or check the issuer", async () => {
      const response = await me(await unusable(editing));
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: reason === "expired" ? "token_expired" : "token_unknown" });
    });
  });
  it("rejects the old identity token at its original URL after the configured issuer moves", async () => {
    const original = request("/oauth/userinfo", bearer(await key(identity)));
    moveTo("https://unrelated.example.org");
    await refused(await profile(original), "invalid_token", 401);
  });
  it("identity permissions alone cannot read the account API", async () => {
    const result = await me(await key(identity));
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({ code: "insufficient_scope" });
  });
  it("an identity-only MCP challenge preserves requested claims and identifies the missing scope", async () => {
    const response = await rpc(await key(identity));
    expect(response.status).toBe(403);
    const challenge = response.headers.get("www-authenticate");
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="' + everything + '"');
    expect(challenge).toContain('resource_metadata="' + endpoint("/.well-known/oauth-protected-resource/mcp") + '"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "insufficient_scope", scope: read });
  });
  it.each([identity, read + " " + identity])("blocks a REST publication under %s", async scope => {
    const response = await publish(post(endpoint("/api/v1/artifacts"), draft, bearer(await key(scope))));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "insufficient_scope" });
  });
  it("a reader can inspect their account, publications and folders", async () => {
    const access = await key(read + " " + identity);
    expect((await me(access)).status).toBe(200);
    for (const operation of ["find", "folders"]) expect((await rpc(access, operation)).status).toBe(200);
  });
  it.each([
    { tool: "move", args: { slug: "survey", folder_id: null } },
    { tool: "publish", args: { html: draft.html, share: false } },
  ])("a reader cannot use $tool", async ({ tool, args }) => {
    const response = await rpc(await key(read + " " + identity), tool, args);
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(response.headers.get("www-authenticate")).toContain('scope="' + everything + '"');
    expect(await response.json()).toMatchObject({ code: "insufficient_scope" });
  });
  it("even an editor cannot mint personal credentials", async () => {
    const headers = { ...bearer(await key(editing)), origin: base() };
    expect((await personal(post(endpoint("/api/v1/me/tokens"), { name: "Export" }, headers))).status).toBe(401);
  });
  it("a connected editor cannot enumerate other applications", async () => {
    expect((await listConnections(request("/api/v1/me/connections", bearer(await key(editing))))).status).toBe(401);
  });
  it("a connected editor cannot approve a terminal", async () => {
    const headers = { ...bearer(await key(editing)), origin: base() };
    expect((await deviceApprove(post(endpoint("/api/v1/device/approve"), { user_code: "0000-0000" }, headers))).status).toBe(401);
  });
});

describe("managing connected applications", () => {
  it("a document client publishes and finds its owner's work", async () => {
    const user = await member(), app = installation();
    const call = await app.link(user);
    expect(app.memory.client?.client_id).toBe(notebook.client_id);
    const pair = app.memory.credentials!;
    expect(pair).toMatchObject({ access_token: expect.stringMatching(/^aho_/), refresh_token: expect.stringMatching(/^ahr_/), scope: editing });
    expect(await call("connection")).toMatchObject({ user: { email: user.email }, operator: false });
    const { slug } = await call("publish", { html: draft.html, share: false, title: draft.title });
    expect(slug).toBeTruthy();
    expect(await owned(user)).toContainEqual(expect.objectContaining({ slug }));
    expect((await call("find")).owned).toContainEqual(expect.objectContaining({ slug }));
    expect(await (await me(pair.access_token)).json()).toMatchObject({ user: { email: user.email } });
    expect(await showApps(user)).toEqual([expect.objectContaining({ clientName: "Notebook", clientHost: "notes.example.org", scope: editing })]);
  });
  it.each([desktop, "http://localhost:6274/oauth/callback"])("reconnecting %s replaces its earlier grant", async redirect_uri => {
    const user = await member(), first = installation({ redirect_uri }), second = installation({ redirect_uri });
    const call = await first.link(user);
    expect(first.memory.client?.client_id).toMatch(/^ahc_/);
    expect(await call("connection")).toMatchObject({ user: { email: user.email } });
    expect(await showApps(user)).toEqual([expect.objectContaining({ clientName: "Survey desktop", clientHost: null })]);
    second.memory.client = first.memory.client;
    await second.link(user);
    expect((await rpc(first.memory.credentials!.access_token)).status).toBe(401);
    expect((await rpc(second.memory.credentials!.access_token)).status).toBe(200);
    expect(await showApps(user)).toHaveLength(1);
  });
  it("installations sharing a metadata document can run side by side", async () => {
    const user = await member();
    const apps = [installation(planner), installation(planner)];
    for (const app of apps) await app.link(user);
    for (const app of apps) expect((await rpc(app.memory.credentials!.access_token)).status).toBe(200);
    expect((await showApps(user)).filter(row => row.clientName === "Planner")).toHaveLength(2);
  });
  it.each(["MCP", "account"])("rejects a pinned issuer credential at the request address on %s", async route => {
    vi.stubEnv("RESLOPE_PUBLIC_URL", "https://archive.example.org");
    const { access_token } = await grant(await member(base()));
    vi.stubEnv("RESLOPE_PUBLIC_URL", undefined);
    if (route === "MCP") return expect((await rpc(access_token)).status).toBe(401);
    const result = await me(access_token);
    expect(result.status).toBe(401);
    expect(await result.json()).toMatchObject({ code: "token_unknown" });
  });
  it("keeps a personal key usable alongside an authorized application", async () => {
    const user = await member(), app = installation();
    const { token } = await (await personal(post(endpoint("/api/v1/me/tokens"), { name: "Plotter" }, user.headers))).json();
    expect((await rpc(token)).status).toBe(200);
    await app.link(user);
    expect((await rpc(app.memory.credentials!.access_token)).status).toBe(200);
    expect((await rpc(token)).status).toBe(200);
  });
  it.each([notebook, { redirect_uri: "http://localhost:6274/oauth/callback" }])("another account cannot remove $redirect_uri", async client => {
    const user = await member(), app = installation(client);
    await app.link(user);
    const pair = app.memory.credentials!;
    const [row] = await showApps(user);
    expect((await remove(await member(), row.id)).status).toBe(404);
    expect((await rpc(pair.access_token)).status).toBe(200);
  });
  it.each([desktop, "http://localhost:6274/oauth/callback"])("removing %s leaves neighboring installations intact", async redirect_uri => {
    const user = await member(), app = installation({ redirect_uri });
    const pair = await grant(user);
    await app.link(user);
    await installation(planner).link(user);
    const rows = await showApps(user);
    expect(rows).toHaveLength(3);
    const desk = rows.find(row => row.clientName === "Survey desktop")!;
    expect((await remove(user, desk.id)).status).toBe(200);
    expect((await rpc(app.memory.credentials!.access_token)).status).toBe(401);
    expect((await rpc(pair.access_token)).status).toBe(200);
  });
  it("client revocation of a refresh token takes its access token off the account", async () => {
    const user = await member(), pair = await grant(user);
    await grant(user);
    expect((await withdraw(pair.refresh_token)).status).toBe(200);
    expect((await rpc(pair.access_token)).status).toBe(401);
    expect(await showApps(user)).toHaveLength(1);
  });
  it("disabling an account cuts off its linked app and permits later cleanup", async () => {
    const user = await member(), app = installation(planner);
    await app.link(user);
    await suspend(user);
    expect((await rpc(app.memory.credentials!.access_token)).status).toBe(401);
    expect(await pruneOauth(Date.now() + 100 * 86_400_000)).toBeGreaterThan(0);
  });
  it("moving to a new path requires fresh consent but preserves the old deployment", async () => {
    moveTo(home);
    const user = await member(), first = installation();
    expect(await (await first.link(user))("connection")).toMatchObject({ baseUrl: home });
    moveTo(moved);
    const second = installation();
    const relocated = { ...user, headers: { ...user.headers, origin: new URL(moved).origin } };
    expect(await (await second.link(relocated))("connection")).toMatchObject({ baseUrl: moved });
    expect((await rpc(first.memory.credentials!.access_token)).status).toBe(401);
    moveTo(home);
    expect((await rpc(first.memory.credentials!.access_token)).status).toBe(200);
    moveTo(moved);
    const renewed = await expectTokens(await renew(second.memory.credentials!.refresh_token!, { resource: moved + "/mcp" }));
    expect((await rpc(renewed.access_token)).status).toBe(200);
    expect(await discover().json()).toMatchObject({ issuer: moved, token_endpoint: moved + "/oauth/token" });
  });
});

describe.each(["", "/maps"])("permission upgrades at '%s'", path => {
  it("SDK 1 retries within its identity grant until the user explicitly reconnects", async () => {
    vi.stubEnv("RESLOPE_BASE_PATH", path);
    const user = await member(), app = installation();
    const initial = await grant(user, identity);
    expect(initial.refresh_token).toBeTruthy();
    app.memory.credentials = OAuthTokensSchema.parse(initial);
    const { scope } = extractWWWAuthenticateParams(await rpc(initial.access_token));
    await expect(app.connectClassic()).rejects.toThrow("403 after trying upscoping");
    expect(app.memory.prompt).toBeUndefined();
    const retry = app.memory.credentials!;
    expect(retry.scope).toBe(identity);
    expect(retry.refresh_token).toBeTruthy();
    expect(retry.refresh_token).not.toBe(initial.refresh_token);
    expect(await owned(user)).toHaveLength(0);
    expect((await info(retry.access_token)).status).toBe(200);

    app.provider.invalidateCredentials("tokens");
    const result = await auth(app.provider, { fetchFn: app.fetch, scope, serverUrl: app.endpoint });
    expect(result).toBe("REDIRECT");
    expect(app.memory.prompt!.searchParams.get("scope")).toBe(everything);
    const call = await app.finish(user);
    await call("publish", { html: draft.html, share: false });
    expect(await owned(user)).toHaveLength(1);
    expect(await (await info(app.memory.credentials!.access_token)).json()).toEqual({ sub: user.id, email: user.email, email_verified: true });
  });

  describe.each([identity, read + " " + identity, read])("SDK 2 starting with %s", scope => {
    const requested = scope.includes("openid") ? everything : editing;
    const permissions = (text: string) => new Set(text.split(" "));
    async function upgrade() {
      moveTo("https://studio.example.org" + path);
      const user = await member(base()), app = installation();
      const { code, code_verifier, client_id } = await codeRequest(user, { scope });
      app.memory.client = { client_id };
      app.memory.proof = code_verifier;
      await app.current().finishAuth(new URLSearchParams({ code, iss: base() }));
      const saved = structuredClone(app.memory.credentials!);
      expect(saved).toMatchObject({ scope, issuer: base(), refresh_token: expect.stringMatching(/^ahr_/) });
      if (scope.includes(read)) {
        const write = await app.connectCurrent();
        await expect(write()).rejects.toThrow();
      } else await expect(app.connectCurrent()).rejects.toThrow();

      const query = app.memory.prompt!.searchParams;
      expect(permissions(query.get("scope")!)).toEqual(permissions(requested));
      expect(query.get("resource")).toBe(endpoint("/mcp"));
      expect(app.exchanges).toEqual(["authorization_code"]);
      expect(app.memory.credentials).toEqual(saved);
      expect(await owned(user)).toHaveLength(0);
      return { user, app, saved, query };
    }

    it("declining the new permissions leaves both credentials and publications untouched", async () => {
      const { user, app, saved, query } = await upgrade();
      const refusal = await callback(user, query, "deny");
      expect(refusal.searchParams.get("error")).toBe("access_denied");
      expect(app.memory.credentials).toEqual(saved);
      expect(await owned(user)).toHaveLength(0);
    });
    it("reconsidering a denial adds publishing while preserving the original identity choice", async () => {
      const { user, app, query } = await upgrade();
      await callback(user, query, "deny");
      const approved = await callback(user, query);
      await app.current().finishAuth(approved.searchParams);
      const pair = app.memory.credentials!;
      expect(permissions(pair.scope!)).toEqual(permissions(requested));
      const write = await app.connectCurrent();
      expect((await write()).isError).not.toBe(true);
      expect(await owned(user)).toHaveLength(1);
      const response = await info(pair.access_token);
      if (!scope.includes("openid")) return refused(response, "insufficient_scope", 403);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ sub: user.id, email: user.email, email_verified: true });
    });
  });
});

describe.each([
  {
    host: "agent.example.org.",
    accepted: ["https://agent.example.org./cb", "https://sub.agent.example.org./cb"],
    blocked: ["https://agent.example.org/cb", "https://sub.agent.example.org/cb", "https://otheragent.example.org./cb"],
  },
  {
    host: "[::1]",
    accepted: ["https://[::1]:8443/cb"],
    blocked: ["http://[::1]/cb", "https://[::2]/cb", "https://localhost/cb", "https://127.0.0.1/cb"],
  },
])("Configured callback host $host", ({ host, accepted, blocked }) => {
  beforeEach(() => { vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", host); });
  it("passes startup validation", () => {
    expect(connectionErrors()).toEqual([]);
  });
  it.each(accepted)("matches %s", uri => {
    expect(clients.match([uri], uri)).toBe(uri);
  });
  it.each(blocked)("refuses %s", uri => {
    expect(clients.match([uri], uri)).toBeNull();
  });
});
