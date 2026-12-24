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
const on = (path: string, fault: Response | "undelivered" | "lost" | "silent") =>
  (request: Sent) => request.path === path ? fault instanceof Response ? fault.clone() : fault : undefined;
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

it("refuses the session of another person than the connection's", async () => {
  const { server, app, connection } = await one(), ben = await server.person("Ben");
  const other = await app.connect(ben);
  await app.connections.replaceTokens(connection.id, (await app.connections.readTokens(other.id))!);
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
  server.fault = on("/api/v1/auth/app-session", refusing(403));
  expect(await app.open(connection.id)).toEqual(signedOut);
  expect(renewals()).toEqual([]);
  server.fault = undefined;
  const [{ id }] = await approvals(ada);
  await server.handle(new Request(server.baseUrl + "/api/v1/me/connections/" + id, { method: "DELETE", headers: ada.headers }));
  expect(await app.open(connection.id)).toEqual(signedOut);
  expect(await app.keepAlive("unknown")).toEqual(signedOut);
});

it.each([
  ["no answer", "undelivered"], ["500", refusing(500)], ["503", refusing(503)], ["a page of the network", new Response("<html>Log in to the Wi-Fi")],
  ["a redirect", Response.redirect("https://evil.example.org/")],
] as const)("keeps the tokens after %s", async (_, fault) => {
  const { server, app, connection } = await one();
  const tokens = await app.connections.readTokens(connection.id);
  later(2 * 60 * minute);
  for (const path of ["/api/v1/auth/me", "/oauth/token", "/api/v1/auth/app-session"]) {
    server.fault = on(path, fault);
    expect(await app.open(connection.id), path).toEqual({ ok: false, reason: "offline" });
    if (path !== "/api/v1/auth/app-session") expect(await app.connections.readTokens(connection.id)).toEqual(tokens);
  }
  server.fault = undefined;
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  expect(sent.every(request => request.server === server.baseUrl)).toBe(true);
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

it("says how long to wait when the server is busy", async () => {
  const { server, app, connection } = await one();
  server.fault = on("/api/v1/auth/app-session", refusing(429, {}, { "retry-after": "7" }));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "busy", retryAfter: 7 });
  server.fault = undefined;
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  __resetRateLimitForTests();
  expect(await app.open(connection.id)).toMatchObject({ ok: true });
  app.jars.clear();
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "busy", retryAfter: 60 });
  expect(await app.connections.readTokens(connection.id)).not.toBeNull();
});

it("says that a server is too old, and its release only when it is one", async () => {
  const { server, app, connection } = await one();
  server.fault = on("/api/v1/auth/app-session", refusing(404));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "too-old" });
  for (const [release, told] of [["0.3.0", { release: "0.3.0" }], ["<b>Call this number</b>", {}]] as const) {
    server.fault = ({ path }) => path === "/api/v1/instance" ? refusing(200, { release }) : path === "/api/v1/auth/app-session" ? refusing(404) : undefined;
    expect(await app.open(connection.id)).toEqual({ ok: false, reason: "too-old", ...told });
  }
  // A server that went back to 0.3.0 does not know the app any more. The tokens work again after the next update.
  later(2 * 60 * minute);
  server.fault = on("/oauth/token", refusing(401, { error: "invalid_client" }));
  expect(await app.open(connection.id)).toEqual({ ok: false, reason: "too-old" });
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
  expect(await app.keepAlive(connection.id)).toEqual(signedOut);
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
  server.fault = async ({ path, body }) => {
    if (path !== "/oauth/token" || !body.includes("refresh_token")) return;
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
