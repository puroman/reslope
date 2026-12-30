import { afterEach, expect, it, vi } from "vitest";
import { startBrowserLogin } from "@/lib/application/identity/browser";
import { listOauthConnections } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { appServers, browse, installApp, installServer, secrets, sent, type Person, type Sent } from "./fixtures/app-servers";

appServers();
afterEach(() => vi.useRealTimers());

const minute = 60_000, day = 86_400_000;
const later = (ms: number) => {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + ms);
};
const count = (path: string) => sent.filter(request => request.path === path).length;
const renewals = () => sent.filter(({ path, body }) => path === "/oauth/token" && body.includes("grant_type=refresh_token"));
const approvals = (person: Person) => person.server.inside(() => listOauthConnections(person.id));
const signedOut = { ok: false, reason: "signed-out" };
/** The server itself refused to renew it. */
const ended = { ...signedOut, ended: true };
type Fault = Response | "undelivered" | "lost" | "silent" | "redirected";
const on = (path: string, fault: Fault) =>
  (request: Sent) => request.path === path ? fault instanceof Response ? fault.clone() : fault : undefined;
/** Fails only the first request to end an approval. */
const oneFailedRevoke = (left = 1) => (request: Sent) => request.path === "/oauth/revoke" && left-- > 0 ? new Response(null, { status: 503 }) : undefined;
const refusing = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => Response.json(body, { status, headers });

async function one(baseUrl = "https://one.example.org") {
  const server = installServer(baseUrl), app = installApp();
  const ada = await server.person("Ada");
  return { server, app, ada, connection: await app.connect(ada) };
}

/** Every token, code and cookie went only to the server that gave it out, on behalf of the person it is for. */
function expectNoLeak(owners: Map<string, string>) {
  let seen = 0;
  for (const { server, owner, headers, body, path } of sent) {
    const text = JSON.stringify([...headers]) + decodeURIComponent(body) + path;
    for (const [secret, origin] of secrets) {
      if (!text.includes(secret)) continue;
      seen++;
      expect(server).toBe(origin.server);
      if (owner !== "app") expect(owners.get(owner)).toBe(origin.person);
    }
    if (owner === "app") expect(headers.get("cookie")).toBeNull();
    expect(headers.get("origin")).toBeNull();
  }
  expect(seen).toBeGreaterThan(0);
}

it("keeps two accounts on each of two servers signed in at once, and ends one alone", async () => {
  const app = installApp(), people: { person: Person; id: string }[] = [];
  for (const server of [installServer("https://one.example.org"), installServer("https://two.example.org/team")]) {
    for (const name of ["Ada", "Ben"]) {
      const person = await server.person(name);
      const connection = await app.connect(person, { chooseAccount: name === "Ben" });
      expect(connection).toMatchObject({ baseUrl: server.baseUrl, account: { subject: person.id, email: person.email, displayName: name } });
      people.push({ person, id: connection.id });
    }
  }
  const opened = await Promise.all(people.map(({ id }) => app.open(id)));
  expect(opened).toEqual(people.map(({ person }) => ({ ok: true, value: { accountId: person.id, expiresAt: expect.any(Number) } })));
  later(2 * 60 * minute);
  for (const { id } of people) app.jars.get(id)!.clear();
  await Promise.all(people.map(({ id }) => app.open(id)));
  expect(renewals()).toHaveLength(4);

  const [ended, ...rest] = people;
  expect(await app.signOut(ended.id)).toEqual({ ok: true, value: { endedOnServer: true } });
  expect(await app.windowOf(ended.person, ended.id)).toBeNull();
  expect(await approvals(ended.person)).toEqual([]);
  expect(await app.open(ended.id)).toEqual(signedOut);
  for (const { person, id } of rest) {
    expect(await app.windowOf(person, id)).toBe(person.id);
    expect(await app.open(id)).toEqual({ ok: true, value: { accountId: person.id } });
  }
  expect((await app.connections.list()).map(row => row.id)).toEqual(people.map(({ id }) => id));
  expectNoLeak(new Map(people.map(({ person, id }) => [id, person.id])));
});

it("lets the person choose an account and returns to the approval, also under a path", async () => {
  const server = installServer("https://two.example.org/team");
  const { address } = await installApp().start(server.baseUrl, { chooseAccount: true });
  const url = new URL(address);
  expect(url.origin + url.pathname).toBe(server.baseUrl + "/api/auth/login");
  expect(url.searchParams.get("switch_account")).toBe("1");
  const target = new URL(url.searchParams.get("return_to")!, url);
  const plain = new URL((await installApp().start(server.baseUrl)).address);
  expect(target.pathname).toBe("/team/oauth/authorize");
  expect([...target.searchParams.keys()]).toEqual([...plain.searchParams.keys()]);

  // The login page of the server keeps the way back as it is.
  vi.stubGlobal("fetch", async () => Response.json({ issuer: "https://login.example.org",
    authorization_endpoint: "https://login.example.org/choose", token_endpoint: "https://login.example.org/token", jwks_uri: "https://login.example.org/keys" }));
  try {
    const { status, headers } = await server.inside(() => startBrowserLogin(new Request(address)));
    expect([status, new URL(headers.get("location")!).searchParams.get("state")]).toEqual([expect.any(Number), expect.stringMatching(/^switch\./)]);
  } finally { vi.unstubAllGlobals(); }
});

it("renews the connection of the same person instead of adding a second", async () => {
  const { server, app, ada, connection } = await one();
  await app.open(connection.id);
  const attempt = await app.start(server.baseUrl);
  expect(await attempt.finish(await browse(ada, attempt))).toEqual({ ok: true, value: { connection: expect.objectContaining({ id: connection.id }), added: false } });
  expect(await app.connections.list()).toHaveLength(1);
  // The earlier approval would have stayed on the server with a session nobody here could end.
  expect(await approvals(ada)).toHaveLength(1);
  expect(await app.windowOf(ada, connection.id)).toBeNull();
  expect(await app.open(connection.id)).toMatchObject({ ok: true, value: { expiresAt: expect.any(Number) } });
});

it.each(["undelivered", "lost", 503, 429] as const)("changes nothing when the end of the earlier approval is not confirmed (%s)", async fault => {
  const { server, app, ada, connection } = await one();
  await app.open(connection.id);
  const tokens = (await app.connections.readTokens(connection.id))!;
  const attempt = await app.start(server.baseUrl, { connectionId: connection.id });
  server.fault = ({ path, body }) => path === "/oauth/revoke" && body.includes(tokens.refreshToken!)
    ? typeof fault === "number" ? refusing(fault) : fault : undefined;
  expect(await attempt.finish(await browse(ada, attempt)))
    .toEqual(fault === 429 ? { ok: false, reason: "busy", retryAfter: 60 } : { ok: false, reason: "offline", ...(fault === 503 && { status: 503 }) });
  expect(await app.connections.readTokens(connection.id)).toEqual(tokens);
  expect(await app.connections.list()).toEqual([connection]);
  // The new approval has ended. The earlier one is still there, unless only the answer was lost.
  expect(await approvals(ada)).toHaveLength(fault === "lost" ? 0 : 1);

  server.fault = undefined;
  expect(await attempt.finish(await browse(ada, attempt))).toMatchObject({ ok: true, value: { added: false } });
  expect(await approvals(ada)).toHaveLength(1);
  expect(await app.open(connection.id)).toMatchObject({ ok: true, value: { expiresAt: expect.any(Number) } });
  expect(await app.signOut(connection.id)).toEqual({ ok: true, value: { endedOnServer: true } });
  expect(await app.windowOf(ada, connection.id)).toBeNull();
  expect(await approvals(ada)).toEqual([]);
});

it("never adds two connections when one person finishes two attempts at once", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const attempts = await Promise.all([app.start(server.baseUrl), app.start(server.baseUrl)]);
  const returns = [await browse(ada, attempts[0]), await browse(ada, attempts[1])];
  const results = await Promise.all(attempts.map((attempt, i) => attempt.finish(returns[i])));
  expect(results.map(result => result.ok && result.value.added).sort()).toEqual([false, true]);
  expect(await app.connections.list()).toHaveLength(1);
  expect(await approvals(ada)).toHaveLength(1);
});

it("fills a connection that has no person yet", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const empty = await app.connections.add({ baseUrl: server.baseUrl, label: "Work" });
  expect(await app.open(empty.id)).toEqual(signedOut);
  expect(await app.connect(ada, { connectionId: empty.id })).toMatchObject({ id: empty.id, label: "Work", account: { subject: ada.id } });
  expect(await app.open(empty.id)).toMatchObject({ ok: true });
});

it("refuses somebody else, says who it was and revokes the new tokens only", async () => {
  const { server, app, ada, connection } = await one(), ben = await server.person("Ben");
  await app.open(connection.id);
  const before = await app.connections.readTokens(connection.id);
  const attempt = await app.start(server.baseUrl, { connectionId: connection.id });
  expect(await attempt.finish(await browse(ben, attempt)))
    .toEqual({ ok: false, reason: "wrong-account", account: { subject: ben.id, email: ben.email, displayName: "Ben" } });
  expect(await approvals(ben)).toEqual([]);
  expect(await app.connections.readTokens(connection.id)).toEqual(before);
  expect(await app.connections.list()).toEqual([connection]);
  expect(await app.windowOf(ada, connection.id)).toBe(ada.id);
  // The right person can still use the same address.
  expect(await attempt.finish(await browse(ada, attempt))).toMatchObject({ ok: true, value: { added: false } });
});

it("checks a shortcut’s account before adding a connection or replacing a working one", async () => {
  const { server, app, ada, connection } = await one(), ben = await server.person("Ben"), cam = await server.person("Cam");
  const before = await app.connections.readTokens(connection.id);
  const attempt = await app.start(server.baseUrl, { acceptAccount: account => account.subject === ben.id });
  for (const wrong of [cam, ada]) {
    const approved = await approvals(wrong);
    expect(await attempt.finish(await browse(wrong, attempt))).toMatchObject({ ok: false, reason: "wrong-account" });
    expect(await approvals(wrong)).toHaveLength(approved.length);
    expect(await app.connections.list()).toEqual([connection]);
    expect(await app.connections.readTokens(connection.id)).toEqual(before);
  }
  expect(await attempt.finish(await browse(ben, attempt))).toMatchObject({ ok: true, value: { added: true, connection: { account: { subject: ben.id } } } });
});

it("leaves a working sign-in alone when only a new account is wanted", async () => {
  const { server, app, ada, connection } = await one(), ben = await server.person("Ben");
  await app.open(connection.id);
  const before = await app.connections.readTokens(connection.id);
  const attempt = await app.start(server.baseUrl, { onlyNew: true, chooseAccount: true });
  sent.length = 0;
  expect(await attempt.finish(await browse(ada, attempt))).toEqual({ ok: false, reason: "already-signed-in", connection });
  expect(count("/oauth/revoke")).toBe(1);
  expect(await approvals(ada)).toHaveLength(1);
  expect(await app.connections.readTokens(connection.id)).toEqual(before);
  expect(await app.connections.list()).toEqual([connection]);
  expect(await app.windowOf(ada, connection.id)).toBe(ada.id);
  // "Try another account" uses the same address.
  expect(await attempt.finish(await browse(ben, attempt))).toMatchObject({ ok: true, value: { added: true, connection: { account: { subject: ben.id } } } });
  expect(await app.open(connection.id)).toEqual({ ok: true, value: { accountId: ada.id } });

  // Nobody is signed in to a connection that was signed out, so this renews it.
  await app.signOut(connection.id);
  const again = await app.start(server.baseUrl, { onlyNew: true });
  expect(await again.finish(await browse(ada, again))).toMatchObject({ ok: true, value: { added: false, connection: { id: connection.id } } });
});

it("tries twice to end the approval of a wrong account, and then gives up", async () => {
  const { server, app, connection } = await one(), ben = await server.person("Ben");
  const attempt = await app.start(server.baseUrl, { connectionId: connection.id });
  for (const [failures, left] of [[1, 0], [2, 1]]) {
    server.fault = oneFailedRevoke(failures);
    sent.length = 0;
    expect(await attempt.finish(await browse(ben, attempt))).toMatchObject({ ok: false, reason: "wrong-account" });
    expect(await approvals(ben)).toHaveLength(left);
    expect(count("/oauth/revoke")).toBe(2);
  }
});

it("refuses the session of another person than the connection's", async () => {
  const { server, app, connection } = await one(), ben = await server.person("Ben");
  const other = await app.connect(ben);
  await app.connections.replaceTokens(connection.id, (await app.connections.readTokens(other.id))!);
  server.fault = oneFailedRevoke();
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "wrong-account" });
  expect(await app.windowOf(ben, connection.id)).toBeNull();
});

it("checks state, issuer and address before it sends anything", async () => {
  const server = installServer("https://two.example.org/team"), app = installApp(), ada = await server.person("Ada");
  const attempt = await app.start(server.baseUrl), good = await browse(ada, attempt);
  const change = (work: (url: URL) => void) => { const url = new URL(good); work(url); return url.href; };
  const wrong = [
    change(url => url.searchParams.set("state", "x")), change(url => url.searchParams.delete("state")),
    change(url => url.searchParams.append("state", "x")), change(url => url.searchParams.set("iss", "https://two.example.org")),
    change(url => url.searchParams.delete("iss")), change(url => { url.port = "4778"; }), change(url => { url.pathname = "/other"; }),
    change(url => url.searchParams.delete("code")), good + "#x", good.replace("?", "#"), "", "nonsense",
    change(url => { url.searchParams.set("error", "access_denied"); url.searchParams.set("state", "x"); }),
  ];
  for (const address of wrong) expect(await attempt.finish(address), address).toEqual({ ok: false, reason: "invalid-return" });
  expect(sent).toEqual([]);
  expect(await attempt.finish(good)).toMatchObject({ ok: true, value: { added: true } });
  expect(await attempt.finish(good)).toEqual({ ok: false, reason: "invalid-return" });
});

it("keeps the new connection when the browser delivers one return twice", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const attempt = await app.start(server.baseUrl), returned = await browse(ada, attempt);
  const results = await Promise.all([attempt.finish(returned), attempt.finish(returned)]);
  expect(results).toMatchObject([{ ok: true }, { ok: false, reason: "invalid-return" }]);
  expect(await approvals(ada)).toHaveLength(1);
});

it("says when the person declined, and lets them open the address again", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const attempt = await app.start(server.baseUrl);
  expect(await attempt.finish(await browse(ada, attempt, "deny"))).toEqual({ ok: false, reason: "declined" });
  expect(await attempt.finish(await browse(ada, attempt))).toMatchObject({ ok: true });
});

it("refuses every return after cancel, also one that is being exchanged", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const early = await app.start(server.baseUrl), returned = await browse(ada, early);
  early.cancel();
  expect(await early.finish(returned)).toEqual({ ok: false, reason: "invalid-return" });
  expect(sent).toEqual([]);

  const late = await app.start(server.baseUrl), second = await browse(ada, late);
  server.fault = ({ path }) => { if (path === "/api/v1/auth/me") late.cancel(); };
  expect(await late.finish(second)).toEqual({ ok: false, reason: "invalid-return" });
  expect(await app.connections.list()).toEqual([]);
  expect(await approvals(ada)).toEqual([]);
});

it.each(["a new connection", "an empty connection", "a connection in use"])("can be cancelled while the keychain is read for %s", async kind => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  if (kind === "a connection in use") await app.open((await app.connect(ada)).id);
  if (kind === "an empty connection") await app.connections.add({ baseUrl: server.baseUrl });
  const [row] = await app.connections.list(), rows = await app.stores.store.read();
  const before = row && await app.stores.secrets.read(row.id);
  const attempt = await app.start(server.baseUrl, { connectionId: row?.id }), returned = await browse(ada, attempt);
  const { read } = app.stores.secrets;
  app.stores.secrets.read = async id => { const secret = await read(id); attempt.cancel(); return secret; };
  expect(await attempt.finish(returned)).toEqual({ ok: false, reason: "invalid-return" });
  app.stores.secrets.read = read;
  expect(await app.stores.store.read()).toBe(rows);
  if (row) expect(await read(row.id)).toEqual(before);
  expect(await approvals(ada)).toHaveLength(kind === "a connection in use" ? 1 : 0);
  if (kind === "a connection in use") expect(await app.windowOf(ada, row.id)).toBe(ada.id);
});

it("says when the code was exchanged too late", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const attempt = await app.start(server.baseUrl), returned = await browse(ada, attempt);
  later(61_000);
  expect(await attempt.finish(returned)).toEqual({ ok: false, reason: "expired" });
});

it("exchanges the code again if the first request never arrived", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const attempt = await app.start(server.baseUrl), returned = await browse(ada, attempt);
  server.fault = on("/oauth/token", "undelivered");
  expect(await attempt.finish(returned)).toEqual({ ok: false, reason: "offline" });
  server.fault = undefined;
  expect(await attempt.finish(returned)).toMatchObject({ ok: true });
});

it("opens one session for 20 calls at once", async () => {
  const { app, ada, connection } = await one();
  const results = await Promise.all(Array.from({ length: 20 }, () => app.open(connection.id)));
  expect(new Set(results.map(result => JSON.stringify(result))).size).toBe(1);
  expect(results[0]).toMatchObject({ ok: true, value: { accountId: ada.id } });
  expect(count("/api/v1/auth/app-session")).toBe(1);
  expect(renewals()).toEqual([]);
});

it("leaves a good session alone, even when the access token has ended", async () => {
  const { app, ada, connection } = await one();
  await app.open(connection.id);
  later(2 * 60 * minute);
  const cookie = new Map(app.jars.get(connection.id));
  expect(await app.open(connection.id)).toEqual({ ok: true, value: { accountId: ada.id } });
  expect(app.jars.get(connection.id)).toEqual(cookie);
  expect(count("/api/v1/auth/app-session")).toBe(1);
  expect(renewals()).toEqual([]);
});

it("renews once when the server refuses the access token, and never asks for permissions", async () => {
  const { server, app, ada, connection } = await one();
  let refused = 0;
  server.fault = ({ path }) => path === "/api/v1/auth/app-session" && !refused++ ? refusing(401) : undefined;
  expect(await app.open(connection.id)).toMatchObject({ ok: true, value: { accountId: ada.id } });
  expect(renewals()).toHaveLength(1);
  expect(renewals()[0].body).not.toContain("scope");

  app.jars.clear();
  server.fault = on("/api/v1/auth/app-session", refusing(401));
  expect(await app.open(connection.id)).toEqual(signedOut);
  expect(renewals()).toHaveLength(2);
});

it("is signed out when the person disconnected the app, or approved it without a session", async () => {
  const { server, app, ada, connection } = await one();
  server.fault = on("/api/v1/auth/app-session", refusing(403, { error: "Missing permission", code: "insufficient_scope", scope: "session" }));
  expect(await app.open(connection.id)).toEqual(signedOut);
  // A firewall says nothing about the sign-in.
  for (const blocked of [new Response("<h1>Blocked</h1>", { status: 403 }), refusing(403, { error: "Blocked" })]) {
    server.fault = on("/api/v1/auth/app-session", blocked);
    expect(await app.open(connection.id)).toEqual({ ok: false, reason: "offline" });
  }
  expect(renewals()).toEqual([]);
  server.fault = undefined;
  const [{ id }] = await approvals(ada);
  await server.handle(new Request(server.baseUrl + "/api/v1/me/connections/" + id, { method: "DELETE", headers: ada.headers }));
  expect(await app.open(connection.id)).toEqual(ended);
  expect(await app.keepAlive("unknown")).toEqual(signedOut);
});

it.each([
  ["no answer", "undelivered"], ["500", refusing(500), 500], ["503", refusing(503), 503], ["a page of the network", new Response("<html>Log in to the Wi-Fi")],
  ["a redirect", Response.redirect("https://evil.example.org/")],
] as [string, Fault, number?][])("keeps the tokens after %s, and says which error it was", async (_, fault, status) => {
  const { server, app, connection } = await one();
  const tokens = await app.connections.readTokens(connection.id);
  later(2 * 60 * minute);
  for (const path of ["/api/v1/auth/me", "/oauth/token", "/api/v1/auth/app-session"]) {
    server.fault = on(path, fault);
    expect(await app.open(connection.id), path).toEqual({ ok: false, reason: "offline", ...(status && { status }) });
    if (path !== "/api/v1/auth/app-session") expect(await app.connections.readTokens(connection.id)).toEqual(tokens);
  }
  server.fault = undefined;
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  expect(sent.every(request => request.server === server.baseUrl)).toBe(true);
});

it.each([
  ["empty tokens", { access_token: "", refresh_token: "", expires_in: 3600 }], ["an empty refresh token", { access_token: "a", refresh_token: "", expires_in: 3600 }],
  ["no lifetime", { access_token: "a", refresh_token: "b" }], ["a negative lifetime", { access_token: "a", refresh_token: "b", expires_in: -1 }],
  ["a lifetime of zero", { access_token: "a", refresh_token: "b", expires_in: 0 }],
])("keeps the tokens when a renewal brings %s", async (_, body) => {
  const { server, app, connection } = await one(), tokens = await app.connections.readTokens(connection.id);
  later(8 * day);
  server.fault = on("/oauth/token", refusing(200, body));
  expect(await app.keepAlive(connection.id)).toEqual({ ok: false, reason: "offline" });
  expect(await app.connections.readTokens(connection.id)).toEqual(tokens);
});

it.each([{}, { user: {} }, { user: { id: "" } }, { user: { id: 7 } }, { user: "Ada" }, null])("changes nothing when the server says %j about who is signed in", async body => {
  const { server, app, ada, connection } = await one(), ben = await server.person("Ben");
  await app.open(connection.id);
  later(2 * 60 * minute);
  sent.length = 0;
  server.fault = on("/api/v1/auth/me", refusing(200, body));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "offline" });
  expect(sent).toHaveLength(1);
  const attempt = await app.start(server.baseUrl);
  expect(await attempt.finish(await browse(ben, attempt))).toEqual({ ok: false, reason: "offline" });
  expect(await app.connections.list()).toEqual([connection]);
  expect(await approvals(ben)).toEqual([]);
  server.fault = undefined;
  expect(await app.windowOf(ada, connection.id)).toBe(ada.id);
});

it("drops a name and an email that are not text", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  server.fault = on("/api/v1/auth/me", refusing(200, { user: { id: ada.id, displayName: 42, email: ["x"] } }));
  expect((await app.connect(ada)).account).toEqual({ subject: ada.id, email: undefined, displayName: undefined });
});

it("cleans the name and the email of a person, and compares them as the server sent them", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada"), ben = await server.person("Ben");
  const says = (id: string, displayName: string, email: string) => { server.fault = on("/api/v1/auth/me", refusing(200, { user: { id, displayName, email } })); };
  const shown = { subject: ada.id, email: "ada@example.test", displayName: "Ada L" };
  says(ada.id, " Ada\u202e\n\u200b L ", "ada@example.test\u2028");
  const connection = await app.connect(ada);
  expect(connection).toMatchObject({ account: shown, label: "ada@example.test" });

  const attempt = await app.start(server.baseUrl, { connectionId: connection.id });
  says(ben.id, "B".repeat(500), "\u200b");
  expect(await attempt.finish(await browse(ben, attempt)))
    .toEqual({ ok: false, reason: "wrong-account", account: { subject: ben.id, email: undefined, displayName: "B".repeat(60) } });
  says(ada.id, "\u3164", "a".repeat(300) + "@example.test");
  expect((await app.connect(ada, { connectionId: connection.id })).account).toEqual({ subject: ada.id, email: "a".repeat(254), displayName: undefined });

  // Joiners belong to a name. One that starts with nothing to see, or never ends, is no name.
  for (const [sent, kept] of [["علی\u200cرضا 👩\u200d🔬", "علی\u200cرضا 👩\u200d🔬"], ["\u3164".repeat(60) + "Ada", undefined], ["\u202e".repeat(5_000_000) + "A", undefined]]) {
    says(ada.id, sent!, "ada@example.test");
    expect((await app.connect(ada, { connectionId: connection.id })).account.displayName).toBe(kept);
  }

  // Known by its email only, as from the command line. An email that just looks the same is somebody else.
  const imported = await app.connections.add({ baseUrl: server.baseUrl, account: { email: "ben@example.test" } });
  const again = await app.start(server.baseUrl, { connectionId: imported.id });
  says(ben.id, "Ben", "ben@example.test\u200b");
  expect(await again.finish(await browse(ben, again))).toMatchObject({ ok: false, reason: "wrong-account", account: { email: "ben@example.test" } });
});

it("tells the network stack to refuse redirects in every request", async () => {
  const { server, app, connection } = await one();
  await app.open(connection.id);
  later(8 * day);
  await app.keepAlive(connection.id);
  app.jars.clear();
  server.fault = on("/api/v1/auth/app-session", refusing(404));
  await app.open(connection.id);
  await app.signOut(connection.id);
  expect(new Set(sent.map(({ path }) => path))).toEqual(new Set(["/oauth/token", "/api/v1/auth/me", "/api/v1/auth/app-session", "/api/v1/instance", "/oauth/revoke"]));
  expect(new Set(sent.map(({ redirect }) => redirect))).toEqual(new Set(["error"]));
});

it("refuses an answer from elsewhere when the network stack followed a redirect", async () => {
  const { server, app, connection } = await one(), tokens = await app.connections.readTokens(connection.id);
  later(2 * 60 * minute);
  for (const path of ["/api/v1/auth/me", "/oauth/token"]) {
    server.fault = on(path, "redirected");
    expect(await app.open(connection.id), path).toEqual({ ok: false, reason: "offline" });
    expect(await app.connections.readTokens(connection.id)).toEqual(tokens);
  }
});

it("gives up after 15 seconds, also when the network stack ignores the signal", async () => {
  const { server, app, connection } = await one();
  server.fault = on("/api/v1/auth/me", "silent");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const result = app.open(connection.id);
  await vi.advanceTimersByTimeAsync(14_999);
  expect(await Promise.race([result, "waiting"])).toBe("waiting");
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toEqual({ ok: false, reason: "offline" });
});

it("takes only useful numbers from the server", async () => {
  const { server, app, ada, connection } = await one();
  const open = "/api/v1/auth/app-session";
  for (const [said, wait] of [["-5", 60], ["0", 60], ["Infinity", 60], ["soon", 60], ["", 60], ["2.2", 3]] as const) {
    server.fault = on(open, refusing(429, {}, { "retry-after": said }));
    expect(await app.open(connection.id), said).toEqual({ ok: false, reason: "busy", retryAfter: wait });
  }
  for (const expiresAt of [undefined, null, "tomorrow", {}]) {
    server.fault = on(open, refusing(200, { account: { id: ada.id }, expiresAt }));
    expect(await app.open(connection.id)).toStrictEqual({ ok: true, value: { accountId: ada.id } });
  }
});

it("saves a new connection under the name it is given, and leaves an older one its own", async () => {
  const server = installServer("https://one.example.org"), app = installApp(), ada = await server.person("Ada");
  const rename = vi.spyOn(app.connections, "rename");
  const { id } = await app.connect(ada, { label: "Field office" });
  expect(await app.connections.get(id)).toMatchObject({ label: "Field office", account: { email: ada.email } });
  expect(rename).not.toHaveBeenCalled();
  expect(await app.connect(ada, { label: "Another name" })).toMatchObject({ id, label: "Field office" });
  const ben = await server.person("Ben"), eve = await server.person("Eve");
  expect(await app.connect(ben, { label: " \u202eoffice\n2 " })).toMatchObject({ label: "office 2" });
  expect(await app.connect(eve, { label: "\u200b" })).toMatchObject({ label: eve.email });
});

it("says how long to wait when the server is busy", async () => {
  const { server, app, connection } = await one();
  server.fault = on("/api/v1/auth/app-session", refusing(429, {}, { "retry-after": "7" }));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "busy", retryAfter: 7 });
  // Servers up to 0.3.9 do not say it.
  server.fault = on("/api/v1/auth/app-session", refusing(429));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "busy", retryAfter: 60 });
  server.fault = undefined;
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "4");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  __resetRateLimitForTests();
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  app.jars.clear();
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "busy", retryAfter: 15 });
  expect(await app.connections.readTokens(connection.id)).not.toBeNull();
});

it("says that a server is too old, and its release only when it is one", async () => {
  const { server, app, connection } = await one();
  // Servers up to 0.3.2 say no release.
  for (const [release, told] of [[undefined, {}], ["0.3.0", { release: "0.3.0" }], ["<b>Call this number</b>", {}]] as const) {
    server.fault = ({ path }) => path === "/api/v1/instance" ? refusing(200, { displayName: "Reslope", signInEnabled: true, apiVersions: ["1"], release }) : path === "/api/v1/auth/app-session" ? refusing(404) : undefined;
    expect(await app.open(connection.id)).toEqual({ ok: false, reason: "too-old", ...told });
  }
  // A server that went back to 0.3.0 does not know the app any more. The tokens work again after the next update.
  later(2 * 60 * minute);
  server.fault = ({ path }) => path === "/api/v1/instance" ? refusing(200) : path === "/oauth/token" ? refusing(401, { error: "invalid_client" }) : undefined;
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "too-old" });
  server.fault = undefined;
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
});

it("takes a 404 for an old server only when the server itself says so", async () => {
  const { server, app, connection } = await one(), instance = "/api/v1/instance", session = "/api/v1/auth/app-session";
  const says = { displayName: "Reslope", signInEnabled: true, apiVersions: ["1"], features: ["app-session"], release: "0.4.0" };
  const offline = { ok: false, reason: "offline" }, old = { ok: false, reason: "too-old", release: "0.4.0" };
  const refuse = (path: string, answer: Fault) => { server.fault = request => on(instance, answer)(request) ?? on(path, refusing(404))(request); };
  for (const [answer, result] of [
    // A proxy answers while the server is away, or the server is back already.
    [refusing(404), offline], [refusing(502), offline], ["undelivered", offline], [new Response("<!doctype html>"), offline], [refusing(200, { release: "0.3.0" }), offline],
    [refusing(200, says), offline], [refusing(200, { ...says, apiVersions: ["1", "2"] }), offline],
    [refusing(200, { ...says, features: [] }), old], [refusing(200, { ...says, features: undefined }), old], [refusing(200, { ...says, apiVersions: undefined }), old], [refusing(200, { ...says, apiVersions: ["2"] }), old],
  ] as [Fault, object][]) {
    refuse(session, answer);
    expect(await app.open(connection.id)).toEqual(result);
  }
  // In the middle of a sign-in, and when tokens are renewed.
  const attempt = await app.start(server.baseUrl), returned = await browse(await server.person("Ben"), attempt);
  refuse("/oauth/token", refusing(200, says));
  expect(await attempt.finish(returned)).toEqual(offline);
  later(2 * 60 * minute);
  expect(await app.open(connection.id)).toEqual(offline);
  server.fault = undefined;
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
});

it("says when a store failed, and leaves no approval behind", async () => {
  const { server, app, connection } = await one(), ben = await server.person("Ben");
  const attempt = await app.start(server.baseUrl), returned = await browse(ben, attempt);
  const { write } = app.stores.store;
  app.stores.store.write = async () => { throw new Error("Disk full"); };
  expect(await attempt.finish(returned)).toEqual({ ok: false, reason: "storage" });
  expect(await approvals(ben)).toEqual([]);
  app.stores.store.write = write;
  app.stores.secrets.read = async () => { throw new Error("Keychain locked"); };
  for (const call of [app.open, app.keepAlive, app.signOut]) expect(await call(connection.id)).toEqual({ ok: false, reason: "storage" });
});

it.each(["store", "secrets"] as const)("leaves an empty connection to the next person when the %s cannot be written", async broken => {
  const server = installServer("https://one.example.org"), app = installApp();
  const ada = await server.person("Ada"), ben = await server.person("Ben");
  const empty = await app.connections.add({ baseUrl: server.baseUrl, label: "Work" });
  const attempt = await app.start(server.baseUrl, { connectionId: empty.id }), returned = await browse(ada, attempt);
  const target = app.stores[broken], { write } = target;
  target.write = async () => { throw new Error("Locked"); };
  server.fault = oneFailedRevoke();
  expect(await attempt.finish(returned)).toEqual({ ok: false, reason: "storage" });
  target.write = write;
  expect(await approvals(ada)).toEqual([]);
  expect(await app.connections.list()).toEqual([empty]);
  expect(await app.stores.secrets.read(empty.id)).toBeNull();
  expect(await app.connect(ben, { connectionId: empty.id })).toMatchObject({ id: empty.id, account: { subject: ben.id } });
});

it("renews weekly to keep a connection alive, and not before", async () => {
  const { app, connection } = await one();
  expect(await app.keepAlive(connection.id)).toEqual({ ok: true, value: undefined });
  later(6.9 * day);
  await app.keepAlive(connection.id);
  expect(renewals()).toEqual([]);
  later(0.2 * day);
  expect(await app.keepAlive(connection.id)).toEqual({ ok: true, value: undefined });
  expect(renewals()).toHaveLength(1);
  await app.keepAlive(connection.id);
  expect(renewals()).toHaveLength(1);
  // Past the 30 days of the first refresh token.
  for (let week = 0; week < 5; week++) { later(7.1 * day); expect(await app.keepAlive(connection.id)).toMatchObject({ ok: true }); }
  later(31 * day);
  expect(await app.keepAlive(connection.id)).toEqual(ended);
});

it.each([0, 10 * minute, 2 * 60 * minute, 3 * day])("stays signed in when the answer to a renewal gets lost and the app tries again after %i ms", async wait => {
  const { server, app, ada, connection } = await one();
  later(8 * day);
  server.fault = on("/oauth/token", "lost");
  expect(await app.keepAlive(connection.id)).toEqual({ ok: false, reason: "offline" });
  server.fault = undefined;
  later(wait);
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  expect(await approvals(ada)).toHaveLength(1);
});

it("signs out on the server too after the answer to a renewal got lost", async () => {
  const { server, app, ada, connection } = await one();
  later(8 * day);
  server.fault = on("/oauth/token", "lost");
  await app.keepAlive(connection.id);
  server.fault = undefined;
  expect(await app.signOut(connection.id)).toEqual({ ok: true, value: { endedOnServer: true } });
  expect(await approvals(ada)).toEqual([]);
});

it("uses the new tokens once after a weekly renewal, so that the old one stops working", async () => {
  const { server, app, connection } = await one();
  later(8 * day);
  const { refreshToken } = (await app.connections.readTokens(connection.id))!;
  expect(await app.keepAlive(connection.id)).toMatchObject({ ok: true });
  const replay = await server.handle(new Request(server.baseUrl + "/oauth/token", { method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: "reslope-app", refresh_token: refreshToken! }) }));
  expect(replay.status).toBe(400);
});

it.each(["undelivered", refusing(503)] as const)("tries again the next day when the first use of renewed tokens fails, and then the old ones have ended (%#)", async fault => {
  const { server, app, ada, connection } = await one();
  const replay = async (refresh_token: string) => (await server.handle(new Request(server.baseUrl + "/oauth/token", { method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: "reslope-app", refresh_token }) }))).status;
  later(8 * day);
  server.fault = on("/api/v1/auth/me", fault);
  expect(await app.keepAlive(connection.id)).toEqual({ ok: true, value: undefined });
  server.fault = undefined;
  later(day);
  const { refreshToken } = (await app.connections.readTokens(connection.id))!;
  expect(await app.keepAlive(connection.id)).toEqual({ ok: true, value: undefined });
  expect(renewals()).toHaveLength(2);
  later(day);
  await app.keepAlive(connection.id);
  expect(renewals()).toHaveLength(2);
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  expect(await approvals(ada)).toHaveLength(1);
  expect(await replay(refreshToken!)).toBe(400);
});

it("renews once when a session and the weekly renewal are due together", async () => {
  const { app, connection } = await one();
  later(8 * day);
  const results = await Promise.all([app.open(connection.id), app.keepAlive(connection.id), app.open(connection.id)]);
  expect(results).toMatchObject([{ ok: true }, { ok: true }, { ok: true }]);
  expect(renewals()).toHaveLength(1);
});

it.each(["remove", "replace"] as const)("throws a renewal away when it meets %s", async action => {
  const { server, app, ada, connection } = await one(), other = installApp();
  later(2 * 60 * minute);
  const fresh = (await other.connections.readTokens((await other.connect(ada)).id))!;
  expect(await approvals(ada)).toHaveLength(2);
  const revokeFails = oneFailedRevoke();
  server.fault = async request => {
    if (request.path !== "/oauth/token" || !request.body.includes("refresh_token")) return revokeFails(request);
    if (action === "remove") await app.connections.remove(connection.id);
    else await app.connections.replaceTokens(connection.id, fresh);
  };
  const result = await app.open(connection.id);
  expect(renewals()).toHaveLength(1);
  // The renewed approval was revoked, because nobody holds its tokens.
  expect(await approvals(ada)).toHaveLength(1);
  expect((await app.stores.secrets.read(connection.id))?.tokens ?? null).toEqual(action === "remove" ? null : fresh);
  if (action === "remove") expect(result).toEqual(signedOut);
  else expect(result).toMatchObject({ ok: true, value: { accountId: ada.id } });
});

it.each(["remove", "replace"] as const)("goes by the state of today when a renewal fails after it meets %s", async action => {
  const { server, app, ada, connection } = await one(), other = installApp();
  const [{ id }] = await approvals(ada);
  await server.handle(new Request(server.baseUrl + "/api/v1/me/connections/" + id, { method: "DELETE", headers: ada.headers }));
  later(8 * day);
  const fresh = (await other.connections.readTokens((await other.connect(ada)).id))!;
  server.fault = async ({ path, body }) => {
    if (path !== "/oauth/token" || !body.includes("refresh_token")) return;
    if (action === "remove") await app.connections.remove(connection.id);
    else await app.connections.replaceTokens(connection.id, fresh);
  };
  expect(await app.keepAlive(connection.id)).toEqual(action === "remove" ? signedOut : { ok: true, value: undefined });
  if (action === "replace") expect(await app.open(connection.id)).toMatchObject({ ok: true });
});

it("waits for a renewal before it signs out, so that no approval stays", async () => {
  const { app, ada, connection } = await one();
  later(2 * 60 * minute);
  const [opened, ended] = await Promise.all([app.open(connection.id), app.signOut(connection.id)]);
  expect(opened).toMatchObject({ ok: true });
  expect(ended).toEqual({ ok: true, value: { endedOnServer: true } });
  expect(await approvals(ada)).toEqual([]);
  expect(await app.windowOf(ada, connection.id)).toBeNull();
});

it("signs out here without the server, and says so", async () => {
  const { server, app, ada, connection } = await one();
  await app.open(connection.id);
  server.fault = () => "undelivered";
  expect(await app.signOut(connection.id)).toEqual({ ok: true, value: { endedOnServer: false } });
  expect(await app.stores.secrets.read(connection.id)).toBeNull();
  expect(await app.connections.list()).toEqual([connection]);
  // The session still works on the server, but the person asked to be signed out.
  server.fault = undefined;
  expect(await app.windowOf(ada, connection.id)).toBe(ada.id);
  expect(await app.open(connection.id)).toEqual(signedOut);
  expect(await app.connect(ada, { connectionId: connection.id })).toMatchObject({ id: connection.id });
});

it("throws for an address that no server can have", async () => {
  const app = installApp();
  for (const baseUrl of ["nonsense", "http://one.example.org", "https://a:b@one.example.org"]) await expect(app.start(baseUrl)).rejects.toThrow("Invalid server URL");
  expect((await app.start("http://one.example.org/", { allowInsecureHttp: true })).address).toMatch(/^http:\/\/one\.example\.org\/oauth\/authorize\?/);
});

it("puts no secret into the approval address, the list or a log", async () => {
  const logs = (["log", "warn", "error", "info", "debug"] as const).map(name => vi.spyOn(console, name).mockImplementation(() => {}));
  const { server, app, ada, connection } = await one();
  const attempt = await app.start(server.baseUrl);
  await attempt.finish(await browse(ada, attempt));
  await app.open(connection.id);
  const verifier = sent.map(({ body }) => new URLSearchParams(body).get("code_verifier")).filter(Boolean);
  expect(verifier).toHaveLength(2);
  const seen = attempt.address + await app.stores.store.read() + JSON.stringify(logs.flatMap(log => log.mock.calls));
  for (const secret of [...secrets.keys(), ...verifier]) expect(seen).not.toContain(secret);
  vi.restoreAllMocks();
});
