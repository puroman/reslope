import { createHash, randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { disableUser, enableUser } from "@/lib/admin";
import { prepareAuthorization } from "@/lib/application/identity/consent";
import { openAppSession } from "@/lib/application/identity/app-session";
import { register, revoke, token } from "@/lib/application/identity/exchange";
import { disconnect } from "@/lib/application/identity/linked-accounts";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import {
  approveOauthAuthorization, insertPublishToken, listOauthConnections, pruneOauth, redeemOauthCode, repeatOauthRefreshToken, touchOauthToken,
} from "@/lib/db-accounts";
import { personalTokenIdOf } from "@/lib/publish-token";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { bearer, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { answer, apps, base, callback, notebook, promptFor } from "./fixtures/oauth-app";

separateAccounts();
apps();

const app = { client_id: "reslope-app", redirect_uri: "http://127.0.0.1:4777/signed-in" };
const phone = { redirect_uri: "dev.reslope.app:/signed-in" };
const full = "openid artifacts:read session";
const url = (path: string) => base() + path;
const send = (path: string, fields: Record<string, string>) =>
  token.POST(new Request(url(path), { method: "POST", body: new URLSearchParams(fields) }));

function ask(verifier: string, change: Record<string, string> = {}) {
  return new URLSearchParams({ ...app, response_type: "code", scope: full, resource: url("/api"), state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...change });
}
async function approve(user: Member, change: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString("base64url"), params = ask(verifier, change);
  const code = (await callback(user, params)).searchParams.get("code")!;
  return { grant_type: "authorization_code", code, code_verifier: verifier,
    client_id: params.get("client_id")!, redirect_uri: params.get("redirect_uri")! };
}
async function connect(user: Member, change: Record<string, string> = {}) {
  const fields = await approve(user, change);
  const reply = await send("/oauth/token", fields);
  expect(reply.status).toBe(200);
  return { fields, tokens: await reply.json() as { access_token: string; refresh_token: string } };
}
const open = (key: string, headers: Record<string, string> = {}) =>
  openAppSession(new Request(url("/api/v1/auth/app-session"), { method: "POST", headers: { ...bearer(key), ...headers } }));
async function window(key: string) {
  const reply = await open(key);
  expect(reply.status).toBe(200);
  const cookie = reply.headers.get("set-cookie")!.split(";")[0];
  return () => resolveSession(new Request(url("/"), { headers: { cookie } }));
}

it("opens a window session for the member who approved", async () => {
  const user = await member(), { tokens } = await connect(user);
  const session = await (await window(tokens.access_token))();
  expect(session).toMatchObject({ userId: user.id });
  expect(session!.scopes).toBeUndefined();
});

it("gives a full browser session only by a browser, never by a token with sign-ins", async () => {
  const user = await member(), secret = "ahp_" + randomBytes(24).toString("base64url"), headers = bearer(secret), now = Date.now();
  await insertPublishToken({ id: personalTokenIdOf(secret), userId: user.id, name: "Agent", createdAt: now, scopes: "sign-ins", expiresAt: now + 60_000 });
  const session = await resolveSession(new Request(url("/"), { headers }));
  expect(await prepareAuthorization(ask("v".repeat(43)), session, base())).toMatchObject({ kind: "invalid", title: "Browser sign-in required" });
  // Also when a browser has prepared the request.
  const request = await promptFor(user, ask("v".repeat(43)));
  expect((await answer(headers, request, "allow")).status).toBe(403);
  expect((await answer(user.headers, request, "allow")).status).toBe(303);
});

it("lists a computer and a phone under different names, also after a renewal", async () => {
  const user = await member(), names = async () => (await listOauthConnections(user.id)).map(row => row.clientName).sort();
  await connect(user);
  await connect(user, { redirect_uri: "http://[::1]:5123/signed-in" });
  const { tokens } = await connect(user, phone);
  const expected = ["Reslope app (computer)", "Reslope app (computer)", "Reslope app (phone)"];
  expect(await names()).toEqual(expected);
  expect((await send("/oauth/token", { grant_type: "refresh_token", client_id: app.client_id, refresh_token: tokens.refresh_token })).status).toBe(200);
  expect(await names()).toEqual(expected);
  expect(await prepareAuthorization(ask("v".repeat(43), phone), user.session, base())).toMatchObject({ kind: "consent", clientName: "Reslope app" });
});

it("keeps one window session per connection and lets two accounts stay side by side", async () => {
  const [first, second] = [await member(), await member()];
  const a = (await connect(first)).tokens, b = (await connect(second)).tokens;
  const early = await window(a.access_token), other = await window(b.access_token), late = await window(a.access_token);
  expect(await early()).toBeNull();
  expect(await late()).toMatchObject({ userId: first.id });
  expect(await other()).toMatchObject({ userId: second.id });
});

it("survives a token renewal and ends when the app revokes its connection", async () => {
  const { tokens } = await connect(await member());
  const current = await window(tokens.access_token);
  const renewed = await (await send("/oauth/token", { grant_type: "refresh_token", client_id: app.client_id, refresh_token: tokens.refresh_token })).json();
  expect(await current()).not.toBeNull();
  await revoke.POST(new Request(url("/oauth/revoke"), { method: "POST", body: new URLSearchParams({ client_id: app.client_id, token: renewed.refresh_token }) }));
  expect(await current()).toBeNull();
  expect((await open(renewed.access_token)).status).toBe(401);
});

it("ends when the member disconnects the app, also for a change already under way", async () => {
  const user = await member(), current = await window((await connect(user)).tokens.access_token);
  const session = await current();
  await expect(assertSessionCurrent(rbacQuery, session)).resolves.toBeUndefined();
  const [{ id }] = await listOauthConnections(user.id);
  await disconnect(new Request(url("/api/v1/me/connections/" + id), { method: "DELETE", headers: user.headers }), { params: Promise.resolve({ id }) });
  expect(await current()).toBeNull();
  await expect(assertSessionCurrent(rbacQuery, session)).rejects.toThrow("revoked");
  expect(await resolveSession(new Request(url("/"), { headers: user.headers }))).not.toBeNull();
});

it.each([0, 3, 20])("ends when the code is replayed %i days later, also after a cleanup", async days => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const user = await member(), { fields, tokens } = await connect(user), current = await window(tokens.access_token);
  vi.setSystemTime(Date.now() + days * 86_400_000);
  await pruneOauth();
  expect(await current()).not.toBeNull();
  expect((await send("/oauth/token", fields)).status).toBe(400);
  expect(await current()).toBeNull();
  expect(await listOauthConnections(user.id)).toEqual([]);
});

const refresh = (refresh_token: string, scope: string) =>
  send("/oauth/token", { grant_type: "refresh_token", client_id: app.client_id, refresh_token, scope });

it("ends when the app gives up the permission", async () => {
  const user = await member(), { tokens } = await connect(user), current = await window(tokens.access_token);
  const session = await current();
  const reply = await refresh(tokens.refresh_token, "artifacts:read");
  expect(reply.status).toBe(200);
  expect(await current()).toBeNull();
  await expect(assertSessionCurrent(rbacQuery, session)).rejects.toThrow("revoked");
  expect((await open((await reply.json()).access_token)).status).toBe(403);
  expect(await listOauthConnections(user.id)).toMatchObject([{ scope: "artifacts:read" }]);
});

it("ends with the connection when a refresh asks for too much", async () => {
  const user = await member(), { tokens } = await connect(user), current = await window(tokens.access_token);
  const session = await current();
  expect((await refresh(tokens.refresh_token, full + " artifacts:write")).status).toBe(400);
  expect(await listOauthConnections(user.id)).toEqual([]);
  expect(await current()).toBeNull();
  await expect(assertSessionCurrent(rbacQuery, session)).rejects.toThrow("revoked");
  // The old access token is still good for the API, but must not open a session nobody can see.
  const again = await open(tokens.access_token);
  expect(again.status).toBe(401);
  expect(again.headers.get("set-cookie")).toBeNull();
});

it.each([
  [full, 59, 200], [full, 61, 400], ["openid artifacts:read", 61, 200],
])("gives a code for %s that is tried after %i seconds the answer %i", async (scope, seconds, status) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const fields = await approve(await member(), { scope });
  vi.setSystemTime(Date.now() + seconds * 1000);
  const reply = await send("/oauth/token", fields);
  expect(reply.status).toBe(status);
  if (status === 400) expect(await reply.json()).toMatchObject({ error: "invalid_grant" });
});

it("asks for consent every time", async () => {
  const user = await member();
  await connect(user);
  expect(await prepareAuthorization(ask("x".repeat(43)), user.session, base()))
    .toMatchObject({ kind: "consent", returnKind: "loopback", scopes: full.split(" ") });
});

it("never outlives the approval", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  let { tokens } = await connect(await member());
  for (const day of [25, 50, 75]) {
    vi.setSystemTime(start + day * 86_400_000);
    tokens = await (await send("/oauth/token", { grant_type: "refresh_token", client_id: app.client_id, refresh_token: tokens.refresh_token })).json();
  }
  expect((await (await window(tokens.access_token))())!.absoluteExpiresAt).toBe(start + 90 * 86_400_000);
});

it("gives the permission to no other client and no other address", async () => {
  const { session } = await member(), verifier = "x".repeat(43);
  expect(await prepareAuthorization(ask(verifier, { ...notebook }), session, base()))
    .toMatchObject({ kind: "redirect", location: expect.stringContaining("invalid_scope") });
  for (const redirect_uri of ["https://evil.example/signed-in", "http://127.0.0.1:4777/other", "app.reslope:/signed-in"]) {
    expect((await prepareAuthorization(ask(verifier, { redirect_uri }), session, base())).kind).toBe("invalid");
  }
});

// The approval page shows its short form for this permission, so nobody else may bring it there, by any route or name.
it("never brings the permission to the approval of another client that calls itself the app", async () => {
  const { session } = await member(), redirect_uri = "http://127.0.0.1:4777/signed-in";
  const reply = await register.POST(new Request(url("/oauth/register"), { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Reslope app", redirect_uris: [redirect_uri], token_endpoint_auth_method: "none" }) }));
  const { client_id } = await reply.json();
  const begin = (change: Record<string, string>) => prepareAuthorization(ask("x".repeat(43), { client_id, redirect_uri, ...change }), session, base());
  expect(await begin({})).toMatchObject({ kind: "redirect", location: expect.stringContaining("invalid_scope") });
  expect(await begin({ scope: "artifacts:read" })).toMatchObject({ kind: "consent", clientName: "Reslope app", scopes: ["artifacts:read"] });
  for (const id of [client_id, app.client_id]) {
    expect(await begin({ client_id: id, resource: url("/mcp") })).toMatchObject({ kind: "consent", scopes: ["openid", "artifacts:read"] });
  }
});

it("accepts only an access token with the permission", async () => {
  const user = await member(), { tokens } = await connect(user);
  const plain = (await connect(user, { scope: "openid artifacts:read artifacts:write" })).tokens;
  expect((await open(plain.access_token)).status).toBe(403);
  expect((await open(tokens.refresh_token)).status).toBe(401);
  const personal = "ahp_" + "p".repeat(43);
  await insertPublishToken({ id: sha256hex(personal), userId: user.id, name: "Laptop", createdAt: Date.now() });
  expect((await open(personal)).status).toBe(401);
});

it("ignores cookies", async () => {
  const [user, other] = [await member(), await member()];
  const bare = await openAppSession(new Request(url("/api/v1/auth/app-session"), { method: "POST", headers: user.headers }));
  expect(bare.status).toBe(401);
  const { cookie } = other.headers;
  const cookies = await openAppSession(new Request(url("/api/v1/auth/app-session"), { method: "POST", headers: { cookie } }));
  expect(cookies.status).toBe(401);
  const reply = await open((await connect(user)).tokens.access_token, { cookie });
  expect(await reply.json()).toMatchObject({ account: { id: user.id } });
});

it.each(["https://evil.example", "null", "http://studio.example.org"])("refuses a page at %s", async origin => {
  const { tokens } = await connect(await member());
  const reply = await open(tokens.access_token, { origin });
  expect(reply.status).toBe(401);
  expect(reply.headers.get("set-cookie")).toBeNull();
});

it("counts towards the rate limit", async () => {
  const { tokens } = await connect(await member());
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "2");
  __resetRateLimitForTests();
  const answers = [];
  for (let i = 0; i < 3; i++) answers.push((await open(tokens.access_token)).status);
  expect(answers).toEqual([200, 200, 429]);
});

it("works where an administrator limits other OAuth clients", async () => {
  vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "claude.ai");
  vi.stubEnv("RESLOPE_OAUTH_DCR", "off");
  await window((await connect(await member())).tokens.access_token);
});

it("signs the phone app in, renews and revokes where other clients are limited", async () => {
  vi.stubEnv("RESLOPE_OAUTH_CLIENT_HOSTS", "claude.ai");
  vi.stubEnv("RESLOPE_OAUTH_DCR", "off");
  const user = await member();
  expect((await callback(user, ask("x".repeat(43), phone))).href).toMatch(/^dev\.reslope\.app:\/signed-in\?code=/);
  const { tokens } = await connect(user, phone), current = await window(tokens.access_token);
  expect(await current()).toMatchObject({ userId: user.id });
  const renewed = await (await send("/oauth/token", { grant_type: "refresh_token", client_id: app.client_id, refresh_token: tokens.refresh_token })).json();
  expect(await current()).not.toBeNull();
  expect(await prepareAuthorization(ask("x".repeat(43), phone), user.session, base()))
    .toMatchObject({ kind: "consent", returnKind: "native", returnHost: "dev.reslope.app" });
  await revoke.POST(new Request(url("/oauth/revoke"), { method: "POST", body: new URLSearchParams({ client_id: app.client_id, token: renewed.refresh_token }) }));
  expect(await current()).toBeNull();
  expect((await open(renewed.access_token)).status).toBe(401);
});

it.each([
  "dev.reslope.app:/other", "dev.reslope.app:/signed-in/", "dev.reslope.app:signed-in",
  "dev.reslope.app://signed-in", "dev.reslope.app:///signed-in", "dev.reslope.app://host/signed-in",
  "dev.reslope.app://host:80/signed-in", "dev.reslope.app://:80/signed-in", "dev.reslope.app://user@host/signed-in",
  "dev.reslope.app:/signed-in?", "dev.reslope.app:/signed-in?a=b", "dev.reslope.app:/signed-in#", "dev.reslope.app:/signed-in#a",
  "dev.reslope.apps:/signed-in", "dev.reslope:/signed-in", "reslope:/signed-in",
])("does not return to %s", async redirect_uri => {
  const { session } = await member();
  expect((await prepareAuthorization(ask("x".repeat(43), { redirect_uri }), session, base())).kind).toBe("invalid");
});

it("does not give the permission to another client that returns to the phone app", async () => {
  const { session } = await member();
  const reply = await register.POST(new Request(url("/oauth/register"), { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [phone.redirect_uri] }) }));
  const { client_id } = await reply.json();
  expect(client_id).toMatch(/^ahc_/);
  expect(await prepareAuthorization(ask("x".repeat(43), { ...phone, client_id }), session, base()))
    .toMatchObject({ kind: "redirect", location: expect.stringContaining("invalid_scope") });
});

it.each([[phone.redirect_uri, app.redirect_uri], [app.redirect_uri, phone.redirect_uri]])("does not exchange a code for %s with %s", async (redirect_uri, other) => {
  const reply = await send("/oauth/token", { ...await approve(await member(), { redirect_uri }), redirect_uri: other });
  expect(reply.status).toBe(400);
  expect(await reply.json()).toMatchObject({ error: "invalid_grant" });
});

it.each([["cursor://app.example.org/path", "cursor://app.example.org"], ["com.example.mobile:/login", "com.example.mobile"]])("names %s as %s on the approval page", async (redirect_uri, returnHost) => {
  const { session } = await member();
  const reply = await register.POST(new Request(url("/oauth/register"), { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [redirect_uri] }) }));
  const { client_id } = await reply.json();
  expect(await prepareAuthorization(ask("x".repeat(43), { client_id, redirect_uri, scope: "openid artifacts:read" }), session, base()))
    .toMatchObject({ kind: "consent", returnKind: "native", returnHost });
});

type Pair = { access_token: string; refresh_token: string };
const minute = 60_000;
async function renewed(refresh_token: string, client_id = app.client_id): Promise<Pair | null> {
  const reply = await send("/oauth/token", { grant_type: "refresh_token", client_id, refresh_token }), body = await reply.json();
  if (reply.status !== 200) expect(body).toMatchObject({ error: "invalid_grant" });
  return reply.status === 200 ? body : null;
}
/** Later, after the hourly clean-up has run. */
async function later(time: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + time);
  await pruneOauth();
}
const opens = async ({ access_token }: Pair) => (await open(access_token)).status;

it.each([0, minute, 120 * minute, 6 * 24 * 60 * minute])("an app that lost the answer to a renewal renews again after %i ms", async wait => {
  const user = await member(), { tokens } = await connect(user);
  const lost = (await renewed(tokens.refresh_token))!;
  for (let time = 0; time < 2; time++) {
    await later(wait / 2);
    const next = (await renewed(tokens.refresh_token))!;
    if (time) expect(await opens(next)).toBe(200);
  }
  expect(await opens(lost)).toBe(401);
  expect(await listOauthConnections(user.id)).toHaveLength(1);
});

it.each(["access", "refresh"] as const)("an old refresh token ends the connection once the new %s token was used", async kind => {
  const user = await member(), { tokens } = await connect(user);
  await later(minute);
  let last = (await renewed(tokens.refresh_token))!;
  if (kind === "access") expect(await opens(last)).toBe(200);
  else { await later(minute); last = (await renewed(last.refresh_token))!; }
  expect(await renewed(tokens.refresh_token)).toBeNull();
  await later(minute);
  expect(await renewed(tokens.refresh_token)).toBeNull();
  expect(await opens(last)).toBe(401);
  expect(await listOauthConnections(user.id)).toEqual([]);
});

it.each(["used", "unused"] as const)("a thief who renews first loses the new tokens to the app, and trying again ends the connection: %s", async use => {
  const user = await member(), { tokens } = await connect(user);
  const stolen = (await renewed(tokens.refresh_token))!;
  await later(60 * minute);
  const own = (await renewed(tokens.refresh_token))!;
  expect(await opens(stolen)).toBe(401);
  if (use === "used") expect(await opens(own)).toBe(200);
  await later(minute);
  expect(await renewed(stolen.refresh_token)).toBeNull();
  expect(await opens(own)).toBe(401);
  expect(await listOauthConnections(user.id)).toEqual([]);
});

it("a repeat does not revive a connection that nobody renewed for 30 days", async () => {
  const { tokens } = await connect(await member());
  await renewed(tokens.refresh_token);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 31 * 24 * 60 * minute);
  expect(await renewed(tokens.refresh_token)).toBeNull();
});

it("a token whose first use and a repeat meet counts for only one of them", async () => {
  const { tokens } = await connect(await member()), next = (await renewed(tokens.refresh_token))!;
  const id = sha256hex(next.access_token);
  expect(await repeatOauthRefreshToken(sha256hex(tokens.refresh_token))).toBe(true);
  expect(await touchOauthToken(id)).toBe(false);
  const other = (await connect(await member())).tokens, used = (await renewed(other.refresh_token))!;
  expect(await touchOauthToken(sha256hex(used.access_token))).toBe(true);
  expect(await repeatOauthRefreshToken(sha256hex(other.refresh_token))).toBe(false);
});

it("a repeat helps no other client, no disabled account and no connection that ended", async () => {
  const user = await member(), [other, ended, disabled] = [await connect(user), await connect(user), await connect(user)].map(({ tokens }) => tokens.refresh_token);
  for (const token of [other, ended, disabled]) await renewed(token);
  await later(minute);
  expect(await renewed(other, notebook.client_id)).toBeNull();
  await revoke.POST(new Request(url("/oauth/revoke"), { method: "POST", body: new URLSearchParams({ client_id: app.client_id, token: ended }) }));
  expect(await listOauthConnections(user.id)).toHaveLength(1);
  expect(await renewed(ended)).toBeNull();
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [user.id]);
  expect(await renewed(disabled)).toBeNull();
});

it("a disabled account's unused approvals stay dead when it is enabled again", async () => {
  const user = await member(), other = await approve(await member());
  const { fields: used } = await connect(user), unused = await approve(user), page = await promptFor(user, ask("x".repeat(43)));
  const admin = { kind: "token", userId: null } as const, request = new Request(url("/api/v1/admin/users"), { headers: bearer("fixture-admin") });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture-admin");
  await disableUser(request, admin, user.id, "Lost laptop");
  await enableUser(request, admin, user.id, null);
  const refused = await send("/oauth/token", unused);
  expect([refused.status, await refused.json()]).toMatchObject([400, { error: "invalid_grant" }]);
  // The answer to a page that was open when the account was disabled.
  expect(await approveOauthAuthorization(page, user.id, { codeHash: "late", grantId: "late", expiresAt: Date.now() + minute })).toBe(false);
  expect(await listOauthConnections(user.id)).toEqual([]);
  expect(await redeemOauthCode(sha256hex(used.code))).toMatchObject({ reused: true });
  expect((await send("/oauth/token", other)).status).toBe(200);
});

it("marks only an approved phone browser and grants no session with the marker", async () => {
  const user = await member();
  const cookie = async (redirect: typeof phone, decision: "allow" | "deny") => {
    const request = await promptFor(user, ask("v".repeat(43), redirect));
    return (await answer(user.headers, request, decision)).headers.get("set-cookie");
  };
  expect(await cookie(app, "allow")).toBeNull();
  expect(await cookie(phone, "deny")).toBeNull();
  const marker = await cookie(phone, "allow");
  expect(marker).toMatch(/^reslope_app=1; Path=\/[^;]*; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure$/);
  expect(await resolveSession(new Request(url("/"), { headers: { cookie: marker!.split(";")[0] } }))).toBeNull();
});
