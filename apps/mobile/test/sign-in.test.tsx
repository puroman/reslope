import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createArtifactClient } from "@reslope/client";
import { RequestError } from "@reslope/connections/requests";
import { accountsNow, loadAccounts, signInTo } from "../src/accounts.ts";
import { connections, requests } from "../src/connections.ts";
import { setAllowsHttp } from "../src/settings.ts";

const baseUrl = "https://team.example.test/reslope";
const team = { baseUrl, allowInsecureHttp: false, name: "Team" };
const person = { id: "usr_alex", email: "alex@example.test", displayName: "Alex" };
/** Everything here that nobody but the server and the secure store may see. */
const secret = { code: "secret-code", access: "secret-access", refresh: "secret-refresh", session: "secret-session" };

interface Asked { path: string; method: string; headers: Headers; init: RequestInit; body: string }
let asked: Asked[];
/** Takes the place of the server's own answer. */
let instead: ((asked: Asked) => Response | undefined) | undefined;
let sessions: number;
let live: string | undefined;
const json = (body: object, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A server that knows one person, as docs/APP-SIGN-IN.md describes it. */
function answer(request: Asked): Response {
  const { path, headers, method } = request, other = instead?.(request);
  if (other) return other;
  if (path === "/oauth/token") return json({ access_token: secret.access, refresh_token: secret.refresh, expires_in: 3600 });
  if (path === "/oauth/revoke") return json({});
  if (path === "/api/v1/auth/app-session") {
    live = `reslope_session=${secret.session}${++sessions}`;
    return json({ account: { id: person.id }, expiresAt: Date.now() + 1e6 }, 200, { "set-cookie": `__Host-${live}; Path=/; HttpOnly, other=1; Path=/` });
  }
  const known = headers.get("authorization") === `Bearer ${secret.access}` || (live !== undefined && headers.get("cookie") === `__Host-${live}`);
  if (path === "/api/v1/auth/me") return json({ user: known ? person : null });
  const named = { "reslope-account": headers.get("reslope-account") ?? "" };
  if (!known) return json({ error: "The session has ended", code: "session_ended" }, 401, named);
  if (method === "POST") return json({ made: request.body }, 201, named);
  return json({ sites: [], total: 0, query: { page: 1 }, viewer: { userId: person.id, guest: false, displayName: "Alex" } }, 200, named);
}

/** The person approves in the browser, or `error` comes back. */
const returns = (fields: Record<string, string> = { code: secret.code }) => async (address: string, to: string) => {
  const url = new URL(address);
  assert.equal(url.origin + url.pathname, `${baseUrl}/oauth/authorize`);
  assert.equal(to, "dev.reslope.app:/signed-in");
  assert.equal(url.searchParams.get("redirect_uri"), to);
  return { type: "success", url: `${to}?${new URLSearchParams({ state: url.searchParams.get("state")!, iss: baseUrl, ...fields })}` };
};

/** The library that the app would open with after a restart. */
async function currentLibrary() {
  await loadAccounts();
  return accountsNow()!.current ?? null;
}

const real = phone.fetch;
beforeEach(() => {
  [asked, instead, sessions, live] = [[], undefined, 0, undefined];
  phone.fetch = async (address, init) => {
    assert.ok(address.startsWith(baseUrl), address);
    const request = { path: new URL(address).pathname.replace("/reslope", ""), method: init.method ?? "GET", headers: new Headers(init.headers), init, body: String(init.body ?? "") };
    asked.push(request);
    return answer(request);
  };
  phone.browser = returns();
});
afterEach(async () => {
  phone.locked = phone.full = false;
  for (const { id } of await connections.list()) {
    await requests.signOut(id);
    await connections.remove(id);
  }
  phone.fetch = real;
  setAllowsHttp(false);
  await loadAccounts();
});

/** Signs in and gives the account's `fetch`. */
async function signedIn() {
  assert.ok((await signInTo(team).open()).ok);
  return requests.fetchFor(accountsNow()!.current!.id);
}

describe("signing in", () => {
  it("ends in the server's library, which the app then opens with", async () => {
    assert.equal(await currentLibrary(), null);
    assert.deepEqual(await signInTo(team).open(), { ok: true });
    const shown = accountsNow()!.current!;
    assert.deepEqual({ ...shown, id: "" }, { id: "", name: "Team", baseUrl, person: "Alex", email: person.email, insecure: false, expired: false });
    assert.deepEqual(await currentLibrary(), shown);
    const [{ account }] = await connections.list();
    assert.deepEqual(account, { subject: person.id, email: person.email, displayName: person.displayName });
  });

  it("proves with SHA-256 that the same app started it", async () => {
    let challenge = "";
    phone.browser = (address: string, to: string) => { challenge = new URL(address).searchParams.get("code_challenge")!; return returns()(address, to); };
    await signInTo(team).open();
    const verifier = new URLSearchParams(asked.find(({ path }) => path === "/oauth/token")!.body).get("code_verifier")!;
    assert.equal(Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(verifier))).toString("base64url"), challenge);
  });

  it("opens the browser in the app's own task, where no tab of an earlier attempt can come back", async () => {
    let options: unknown;
    phone.browser = (address: string, to: string, given: unknown) => { options = given; return returns()(address, to); };
    assert.ok((await signInTo(team).open()).ok);
    assert.deepEqual(options, { createTask: false, preferEphemeralSession: false });
  });

  it("says why nobody is signed in, and can be tried again", async () => {
    const attempt = signInTo(team);
    const reason = async () => { const result = await attempt.open(); assert.ok(!result.ok); return result.reason; };
    for (const type of ["cancel", "dismiss"]) {
      phone.browser = async () => ({ type });
      assert.equal(await reason(), "closed");
    }
    phone.browser = async () => { throw new Error("No matching browser activity found"); };
    assert.equal(await reason(), "no-browser");
    phone.browser = returns({ error: "access_denied" });
    assert.equal(await reason(), "declined");
    phone.browser = returns({ code: secret.code, state: "of somebody else" });
    assert.equal(await reason(), "invalid-return");
    assert.equal(asked.length, 0);
    phone.browser = returns();
    instead = () => { throw new Error("No route"); };
    assert.equal(await reason(), "offline");
    instead = undefined;
    assert.equal(await currentLibrary(), null);
    assert.ok((await attempt.open()).ok);
  });

  it("keeps nothing if the phone cannot save the secrets, and ends the approval", async () => {
    phone.locked = true;
    const result = await signInTo(team).open();
    assert.deepEqual(result, { ok: false, reason: "storage" });
    assert.equal(asked.at(-1)!.path, "/oauth/revoke");
    phone.locked = false;
    assert.deepEqual(await connections.list(), []);
  });

  it("takes no answer after the person gave up", async () => {
    const attempt = signInTo(team);
    phone.browser = async (address: string, to: string) => { attempt.cancel(); await null; return returns()(address, to); };
    assert.deepEqual(await attempt.open(), { ok: false, reason: "invalid-return" });
    assert.equal(asked.length, 0);
  });

  it("asks for a new sign-in on a phone that has the list but not the secrets", async () => {
    await signedIn();
    phone.secrets.clear();
    const { id, name, expired } = (await currentLibrary())!;
    assert.deepEqual([name, expired], ["Team", true]);
    assert.deepEqual(await signInTo(team, id).open(), { ok: true });
    assert.deepEqual([(await connections.list()).length, (await currentLibrary())!.expired], [1, false]);
  });
});

describe("a request of the account", () => {
  it("carries its session and nothing of the phone's own cookies", async () => {
    const fetch = await signedIn(), client = createArtifactClient({ baseUrl, fetch: fetch as typeof globalThis.fetch });
    assert.equal((await client.feed()).viewer.displayName, "Alex");
    const { headers, init, path } = asked.at(-1)!;
    assert.deepEqual([path, headers.get("cookie"), headers.get("reslope-account"), init.credentials, init.redirect],
      ["/api/v1/feed", `__Host-${live}`, person.id, "omit", "error"]);
  });

  it("opens a new session when the old one has ended, also for a write, which arrives once", async () => {
    const fetch = await signedIn();
    await fetch(`${baseUrl}/api/v1/feed`);
    live = undefined;
    const response = await fetch(`${baseUrl}/api/v1/me/folders`, { method: "POST", body: "one" });
    assert.deepEqual([response.status, sessions], [201, 2]);
    assert.equal(asked.filter(({ path, headers }) => path === "/api/v1/me/folders" && headers.get("cookie") === `__Host-${live}`).length, 1);
    assert.equal(asked.at(-1)!.headers.get("origin"), "https://team.example.test");
  });

  it("needs http to be allowed each time, also with a session", async () => {
    setAllowsHttp(true);
    const { id } = await connections.add({ baseUrl: "http://10.0.4.12", allowInsecureHttp: true, account: { subject: "x" } }, { accessToken: "a", refreshToken: "b" });
    setAllowsHttp(false);
    await assert.rejects(requests.fetchFor(id)("http://10.0.4.12/api/v1/feed"), (error: RequestError) => error.failure.reason === "offline");
    assert.deepEqual(asked, []);
  });
});

it("lets no token, cookie or code out of the secure store", async t => {
  const said: unknown[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) t.mock.method(console, level, (...all: unknown[]) => { said.push(...all); });
  const fetch = await signedIn();
  await fetch(`${baseUrl}/api/v1/feed`);
  const tell = (error: Error) => said.push(String(error), error.stack, JSON.stringify(error), String(error.cause));
  // The session ends, and each part of the way to a new one fails.
  live = undefined;
  for (const broken of ["/api/v1/feed", "/api/v1/auth/me", "/api/v1/auth/app-session"]) {
    instead = ({ path, headers, body }) => { if (path === broken) throw new Error(`${headers.get("cookie")} ${headers.get("authorization")} ${body}`); return undefined; };
    await fetch(`${baseUrl}/api/v1/feed`).then(() => assert.fail(), tell);
  }
  instead = undefined;
  phone.locked = true;
  await fetch(`${baseUrl}/api/v1/feed`).then(() => assert.fail(), tell);
  const failed = await signInTo(team).open();
  phone.locked = false;
  phone.browser = async (address: string) => { throw new Error(address); };
  said.push(JSON.stringify([failed, await signInTo(team).open(), await currentLibrary(), await connections.list()]));

  const all = [...said.map(String), ...phone.files.values()].join("\n");
  assert.match(all, /Team/);
  assert.doesNotMatch(all, /secret-/);
  // It is in the one place where it belongs.
  assert.match([...phone.secrets.values()].map(({ value }) => value).join(), /secret-refresh.*secret-session/s);
});
