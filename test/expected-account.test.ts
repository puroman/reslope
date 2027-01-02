import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { ACCOUNT_HEADER, VISITOR } from "@reslope/contracts/features";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { disableUser } from "@/lib/admin";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { mintSession } from "@/lib/session";
import { getSession, insertPublishToken, listOauthConnections, revokeBrowserSessions, revokeOauthGrant, revokePublishToken } from "@/lib/db-accounts";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { routes } from "./fixtures/page-routes";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps, callback } from "./fixtures/oauth-app";

/** Runs after each look at who is asking. */
const hook = vi.hoisted(() => ({ looked: undefined as (() => Promise<void>) | undefined }));
vi.mock("@/lib/session", async load => {
  const real = await load<typeof import("@/lib/session")>();
  return { ...real, resolveSession: (async (...look) => {
    const session = await real.resolveSession(...look);
    await hook.looked?.();
    return session;
  }) as typeof real.resolveSession };
});

separateAccounts();
apps();
beforeEach(() => { hook.looked = undefined; });

const app = routes("", new AbortController().signal);
type Headers = Record<string, string>;
type Call = { method?: string; path: string; data?: unknown; bytes?: string };

async function send({ method = "GET", path, data, bytes }: Call, headers: Headers, account?: string) {
  __resetRateLimitForTests();
  const response = await app.request(home + "/api/v1/" + path, {
    method, body: bytes ?? (data === undefined ? undefined : JSON.stringify(data)),
    headers: { ...(data !== undefined && { "content-type": "application/json" }), ...headers, ...(account !== undefined && { [ACCOUNT_HEADER]: account }) },
  });
  const text = await response.text();
  await flushAfterResponseForTests();
  return { status: response.status, echo: response.headers.get(ACCOUNT_HEADER), headers: response.headers, text, get json() { return JSON.parse(text); } };
}
type Answer = Awaited<ReturnType<typeof send>>;
const ended = (answer: Answer) => answer.status === 401 && answer.text.includes('"session_ended"');

async function dump() {
  const postgres = config.dbDriver === "postgres";
  const tables = await rbacQuery(postgres ? "SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema()"
    : "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'site_texts_fts%'");
  const all: Record<string, string[]> = {};
  // It changes when a test ends the session.
  for (const name of tables.map(row => String(row.name)).filter(name => name !== "sessions").sort()) {
    all[name] = (await rbacQuery(`SELECT * FROM ${name}`)).map(row => JSON.stringify(row)).sort();
  }
  return all;
}

interface Person extends Member { end(): Promise<unknown> }
async function person(): Promise<Person> {
  const user = await member();
  return { ...user, end: () => revokeBrowserSessions([user.session.id]) };
}

/** Signs in the way an app does, and keeps the session of its window. */
async function inApp(): Promise<Person> {
  const user = await member(), verifier = randomBytes(32).toString("base64url");
  const client = { client_id: "reslope-app", redirect_uri: "http://127.0.0.1:4777/signed-in" };
  const params = new URLSearchParams({ ...client, response_type: "code", scope: "openid artifacts:read session", resource: home + "/api", state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  const code = (await callback(user, params)).searchParams.get("code")!;
  const token = await app.request(home + "/oauth/token", { method: "POST",
    body: new URLSearchParams({ ...client, grant_type: "authorization_code", code, code_verifier: verifier }) });
  const opened = await app.request(home + "/api/v1/auth/app-session", { method: "POST", headers: bearer((await token.json()).access_token) });
  const [{ id: grant }] = await listOauthConnections(user.id);
  return { ...user, headers: { origin: home, cookie: opened.headers.get("set-cookie")!.split(";")[0] },
    end: () => revokeOauthGrant(grant, Date.now(), user.id) };
}

async function withToken(): Promise<Person> {
  const user = await member(), secret = "ahp_" + randomBytes(32).toString("base64url").slice(0, 43), id = sha256hex(secret);
  await insertPublishToken({ id, userId: user.id, name: "Laptop", createdAt: Date.now() });
  return { ...user, headers: bearer(secret) as unknown as Person["headers"], end: () => revokePublishToken(id, user.id) };
}

/** Each way to be no longer signed in as the account that the app shows. */
const kinds: Record<string, () => Promise<{ ada: Person; end(): Promise<Headers> }>> = {
  async "an ended session"() {
    const ada = await person();
    return { ada, end: async () => { await ada.end(); return ada.headers; } };
  },
  async "another person's session"() {
    const ada = await person(), ben = await person();
    return { ada, end: async () => ben.headers };
  },
  async "a revoked approval"() {
    const ada = await inApp();
    return { ada, end: async () => { await ada.end(); return ada.headers; } };
  },
  async "a disabled account"() {
    const ada = await person();
    return { ada, end: async () => {
      await disableUser(new Request(home), { kind: "token", userId: null, email: null } as never, ada.id, "Left");
      return ada.headers;
    } };
  },
  async "a revoked token"() {
    const ada = await withToken();
    return { ada, end: async () => { await ada.end(); return ada.headers; } };
  },
  async "no sign-in"() {
    return { ada: await person(), end: async () => ({ origin: home }) };
  },
};

/** An artifact with shared data and a tag, an open upload with a file, and a shared collection. */
async function library(headers: Headers) {
  const make = async (call: Call) => {
    const answer = await send(call, headers);
    expect(answer.status, call.path + answer.text).toBeLessThan(300);
    return answer.json;
  };
  const { slug, versionId } = await make({ method: "POST", path: "artifacts", data: { ...draft, capabilities: { db: {} } } });
  await make({ method: "POST", path: `artifacts/${slug}/data/write`, data: observation("first") });
  const upload = (await make({ method: "POST", path: "uploads", data: { title: "Transect" } })).versionId as string;
  await make({ method: "PUT", path: `uploads/${upload}/files/index.html`, bytes: "<h1>Transect</h1>" });
  await make({ method: "PUT", path: `artifacts/${slug}/tags`, data: { tags: ["survey"] } });
  await make({ method: "PUT", path: `artifacts/${slug}/sharing`, data: { visibility: "public" } });
  const token = (await make({ method: "POST", path: `artifacts/${slug}/shares`, data: { policy: "login" } })).token as string;
  const scope: Call = { method: "POST", path: "me/sharing/scopes", data: { folderId: null, enabled: true, policy: { audience: "public", comments: true } } };
  const { confirmation } = await make(scope);
  if (confirmation) await make({ ...scope, data: { ...scope.data as object, confirmation } });
  const collection = String((await make({ path: "me/sharing/scopes" })).url).replace("/c/", "");
  const [site] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  return { slug, versionId, upload, token, collection, siteId: String(site.id) };
}
const observation = (name: string) => ({ action: "set", path: "docs/" + name, data: { name } });
type Library = Awaited<ReturnType<typeof library>>;

const writes = ({ slug, versionId, upload, siteId }: Library): Record<string, Call> => ({
  publish: { method: "POST", path: "artifacts", data: { ...draft, title: "New" } },
  publication: { method: "POST", path: "publications", data: { html: "<h1>New</h1>", tags: ["fresh"], description: "New" } },
  package: { method: "POST", path: "publications", data: { files: ["a", "b"].map(name => ({ path: name + ".txt", content: name })) } },
  "new version": { method: "POST", path: `artifacts/${slug}/versions?expected_version=${versionId}`, data: { ...draft, html: "<h1>Two</h1>" } },
  upload: { method: "POST", path: "uploads", data: { title: "Next" } },
  "upload file": { method: "PUT", path: `uploads/${upload}/files/notes.txt`, bytes: "Notes" },
  "upload commit": { method: "POST", path: `uploads/${upload}/commit`, data: {} },
  copy: { method: "POST", path: `artifacts/${slug}/fork`, data: {} },
  comment: { method: "POST", path: `artifacts/${slug}/comments`, data: comment(siteId, versionId) },
  share: { method: "POST", path: `artifacts/${slug}/shares`, data: { policy: "public" } },
  tags: { method: "PUT", path: `artifacts/${slug}/tags`, data: { tags: ["other"] } },
  description: { method: "PUT", path: `artifacts/${slug}/description`, data: { description: "Other" } },
  folder: { method: "POST", path: "me/folders", data: { name: "Field work" } },
  pin: { method: "PUT", path: `me/pins/${slug}` },
  like: { method: "PUT", path: `artifacts/${slug}/likes`, data: { liked: true } },
  token: { method: "POST", path: "me/tokens", data: { name: "Laptop" } },
  "shared data": { method: "POST", path: `artifacts/${slug}/data/write`, data: observation("next") },
  delete: { method: "DELETE", path: `artifacts/${slug}` },
});
const reads = ({ slug, token, collection }: Library): Record<string, Call> => ({
  search: { path: "search?q=survey" }, "tag list": { path: "tags" }, feed: { path: "feed" }, "upload jobs": { path: "uploads/jobs" },
  "share link": { path: "shares/" + token }, artifact: { path: "artifacts/" + slug }, folders: { path: "me/folders" },
  collection: { path: "collections/" + collection }, "read data": { path: `artifacts/${slug}/data/freshness` },
});
const comment = (siteId: string, versionId: string) => ({
  clientRequestId: randomUUID(), body: "Which transect?", scope: { siteId, versionId, entry: { kind: "main" } },
  anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" },
});

for (const [kind, arrange] of Object.entries(kinds)) {
  it(`refuses every read and write for ${kind}, and saves nothing`, async () => {
    const { ada, end } = await arrange();
    const items = await library(ada.headers), calls = Object.entries({ ...reads(items), ...writes(items) });
    const headers = await end(), before = await dump();
    for (const [name, call] of calls) {
      const answer = await send(call, headers, ada.id);
      expect([name, answer.status, answer.json.code, answer.echo]).toEqual([name, 401, "session_ended", null]);
    }
    expect(await dump()).toEqual(before);
  });
}

it.each([["cookie", person], ["token", withToken]] as const)("serves the account that a %s signs in, and says so", async (credential, arrange) => {
  const ada = await arrange(), items = await library(ada.headers);
  for (const [name, call] of Object.entries({ ...reads(items), ...writes(items) })) {
    // Only a browser may create a token.
    if (name === "token" && credential === "token") continue;
    const answer = await send(call, ada.headers, ada.id);
    expect([name, answer.status < 300, answer.echo], answer.text).toEqual([name, true, ada.id]);
  }
});

it("refuses an empty name and two names", async () => {
  const ada = await person();
  for (const name of ["", `${ada.id}, ${ada.id}`]) expect(ended(await send({ path: "feed" }, ada.headers, name))).toBe(true);
});

it("gives no access and no proof to a request that fails for another reason", async () => {
  const ada = await person(), ben = await person(), { slug } = await library(ada.headers);
  await send({ method: "PUT", path: `artifacts/${slug}/sharing`, data: { visibility: "private" } }, ada.headers);
  const secret = await send({ path: "artifacts/" + slug }, ben.headers, ben.id), plain = await send({ path: "artifacts/" + slug }, ben.headers);
  expect([secret.status, secret.text, secret.echo]).toEqual([plain.status, plain.text, ben.id]);
  expect(secret.status).toBeGreaterThanOrEqual(400);
});

it("changes nothing without the header", async () => {
  const ada = await person(), items = await library(ada.headers);
  await ada.end();
  for (const [name, call] of Object.entries(reads(items))) {
    const answer = await send(call, ada.headers), visitor = await send(call, { origin: home });
    expect([name, answer.status, answer.text, answer.echo]).toEqual([name, visitor.status, visitor.text, null]);
  }
  const published = await send(writes(items).publish, ada.headers);
  expect(published.status).toBe(200);
  const [row] = await rbacQuery("SELECT owner_id FROM sites WHERE slug=$1", [published.json.slug]);
  expect(row.owner_id).toBeNull();
});

const asAnotherRequest = AsyncLocalStorage.snapshot();
/** Ends the session after the nth look at who is asking. False when there were fewer. */
async function endingAfter(n: number, end: () => Promise<unknown>, work: () => Promise<Answer>) {
  let looks = 0, fired = false, ending: Promise<unknown> | undefined;
  hook.looked = async () => {
    if (++looks !== n) return;
    fired = true;
    ending = asAnotherRequest(end);
    // A save that looks inside its transaction holds the lock that ending a session waits for, so it goes on first.
    await Promise.race([ending, pause(1000)]);
  };
  try { return { answer: await work(), fired }; } finally {
    hook.looked = undefined;
    await ending;
  }
}

const table = app.routes.filter(({ method }) => !["ALL", "OPTIONS"].includes(method));

/** They act for whoever holds a ticket, not for the signed-in person, so they refuse the header. */
const byTicket = ["POST /api/v1/device/start", "POST /api/v1/device/poll", "PUT /api/v1/uploads/:versionId/handoff"];

/** They do not check the header. Every other address does, and a new one outside /api/v1 needs its reason here. */
const outside: [RegExp, string][] = [
  [/^\/(?:healthz|readyz)$/, "the same for everybody"],
  [/^\/(?:for-agents|AGENTS\.md|llms\.txt|\.well-known)/, "the same for everybody"],
  [/^\/oauth\/|^\/api\/auth\/|^\/v1\/access\/auth\//, "opens or ends a sign-in"],
  [/^\/mcp$/, "agents, which have no window and no account to show"],
  [/^\/api\/slack\/|\/og-image\.png$/, "called by other services, never as a person"],
  [/^\/api\/(?:icons|preview|site-previews|thumbnails|thumbnail-render)\//, "loaded by a frame or an image, which cannot send a header"],
  [/^\/api\/connectors\//, "the return from another service in the browser"],
];

it("covers every address under /api/v1, and names the others", async () => {
  const ada = await person(), items = await library(ada.headers), checked = new Set<string>();
  await ada.end();
  const before = await dump();
  for (const { method, path } of table) {
    if (!path.startsWith("/api/v1/")) {
      expect(outside.filter(([pattern]) => pattern.test(path)), path).toHaveLength(1);
      continue;
    }
    const call = { method, path: fill(path, items), data: method === "GET" ? undefined : {} };
    const { status, json } = await send(call, ada.headers, ada.id);
    expect([method, path, status, json.code]).toEqual([method, path, ...byTicket.includes(`${method} ${path}`) ? [400, "account_not_used"] : [401, "session_ended"]]);
    checked.add(path);
  }
  expect(await dump()).toEqual(before);
  expect(checked.size).toBeGreaterThan(100);
});

const fill = (path: string, { slug, token, collection, upload }: Library) => path.replace("/api/v1/", "").replace("uploads/:versionId", "uploads/" + upload)
  .replace("artifacts/:slug", "artifacts/" + slug).replace("collections/:token", "collections/" + collection).replace(":token", token).replace(/:\w+(?:\{[^}]*\})?/g, "x1");

it("never answers a read with less when the session ends on the way", async () => {
  // A ZIP holds the time it was made, so the clock stands still.
  vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
  onTestFinished(() => { vi.useRealTimers(); });
  const ada = await person(), items = await library(ada.headers), { versionId, slug } = items;
  await rbacQuery(`INSERT INTO package_jobs(version_id,owner_key,payload,state,stage,result,available_at,created_at,expires_at)
    VALUES('ver_done',$1,'{}','completed','done',$2,0,0,$3)`, ["u:" + ada.id, JSON.stringify({ slug, versionId }), Date.now() + 60_000]);
  const query = `?q=survey&versionId=${versionId}&version_id=${versionId}`;
  let refused = 0;
  // Without random keys and times.
  const stable = (text: string) => text.replace(/"csrfToken":"[^"]+"/, "").replace(/~v3\.[^/"]+|[\da-f-]{6,}/g, "");
  for (const { method, path } of table) {
    if (method !== "GET" || !path.startsWith("/api/v1/") || path.endsWith("/events") || path.endsWith("/auth/csrf")) continue;
    const call = { path: fill(path, items) + (/search|grep|comments/.test(path) ? query : "") };
    const full = await send(call, ada.headers, ada.id);
    for (let n = 1; ; n++) {
      const { session, cookie } = await mintSession(new Request(home), ada.id), headers = { origin: home, cookie: cookie.split(";")[0] };
      const { answer, fired } = await endingAfter(n, () => revokeBrowserSessions([session.id]), () => send(call, headers, ada.id));
      if (!fired) break;
      // Shared data has no answer of its own for this, and says that it is unavailable.
      if (ended(answer) || (path.includes("/data") && answer.status === 503)) refused++;
      else expect([path, n, answer.status, stable(answer.text)]).toEqual([path, n, full.status, stable(full.text)]);
    }
  }
  expect(refused).toBeGreaterThan(50);
});

const forNobody = () => rbacQuery("SELECT slug FROM sites WHERE owner_id IS NULL OR anon_owner_id IS NOT NULL ORDER BY slug");
const names = ["publish", "publication", "package", "new version", "upload", "upload file", "upload commit", "copy", "comment", "share", "tags", "description", "folder", "pin", "like", "token", "shared data", "delete"];
it.each(names)("%s: is never done for a visitor when the session ends on the way", async name => {
  for (let n = 1; ; n++) {
    const ada = await person(), items = await library(ada.headers), before = await dump(), strangers = await forNobody();
    const { answer, fired } = await endingAfter(n, ada.end, () => send(writes(items)[name], ada.headers, ada.id));
    const moment = `look ${n}: ${answer.status} ${answer.text}`;
    expect(await forNobody(), moment).toEqual(strangers);
    if (!fired) { expect([answer.status < 300, answer.echo], moment).toEqual([true, ada.id]); break; }
    // The outcome of a write is unknown, so only a request that no handler has seen may be called safe to repeat.
    expect(ended(answer), moment).toBe(false);
    if (n > 1) continue;
    expect([answer.status < 400, answer.echo], moment).toEqual([false, answer.status === 401 ? null : ada.id]);
    expect(await dump(), moment).toEqual(before);
  }
});

const post = (path: string, data: unknown = {}): Call => ({ method: "POST", path, data });
const refusal = ({ status, json, echo }: Answer) => [status, json.code, echo];

it("refuses any bearer token next to a session cookie, and touches neither account", async () => {
  const ada = await withToken(), ben = await person(), both = { ...ada.headers, ...ben.headers };
  // The key behind the tokens of pages is made at their first use.
  await send({ path: "auth/csrf" }, ben.headers);
  const before = await dump(), refused = [400, "two_credentials", null], operator = { ...ben.headers, authorization: "Bearer operator" };
  for (const account of [ada.id, ben.id]) for (const call of [post("auth/logout"), post("artifacts", draft), { path: "feed" }]) {
    for (const headers of [both, operator]) expect(refusal(await send(call, headers, account))).toEqual(refused);
  }
  expect((await getSession(ben.session.id))?.revokedAt).toBeNull();
  expect(await dump()).toEqual(before);
  expect((await send({ path: "feed" }, both)).status).toBe(200);
  // A browser sends the password of a proxy in front of the server along. It names nobody here.
  const behindProxy = { ...ben.headers, authorization: "Basic " + btoa("office:door") };
  expect(await send({ path: "feed" }, behindProxy, ben.id)).toMatchObject({ status: 200, echo: ben.id });
  expect(ended(await send({ path: "feed" }, behindProxy, ada.id))).toBe(true);
});

it("serves a request for a visitor only while nobody is signed in", async () => {
  const ada = await withToken(), ben = await person(), { slug, versionId } = await library(ben.headers), nobody = { origin: home };
  const read: Call = post(`artifacts/${slug}/data/read`, { action: "get", path: "docs/first" });
  expect(await send(read, nobody, VISITOR)).toMatchObject({ status: 200, echo: VISITOR });
  // Notes when the token was used, once in a while.
  await send({ path: "feed" }, ada.headers);
  const before = await dump();
  const calls = [read, { path: `artifacts/${slug}/events?version_id=${versionId}` }, post(`artifacts/${slug}/data/write`, observation("second")), post("publications", { ...draft, slug })];
  for (const call of calls) for (const { headers } of [ada, ben]) expect(ended(await send(call, headers, VISITOR)), call.path).toBe(true);
  expect(await dump()).toEqual(before);
});

it("refuses the header where a ticket decides whose account it is", async () => {
  const ada = await person(), ben = await person();
  const { user_code, device_code } = (await send(post("device/start"), {})).json;
  expect((await send(post("device/approve", { user_code }), ben.headers, ben.id)).status).toBe(200);
  const { versionId } = (await send(post("uploads", { package: { source: "archive", name: "site.zip" } }), ben.headers)).json;
  const path = `uploads/${versionId}/handoff`, ticket = (await send(post(path), ben.headers, ben.id)).json.headers;
  const calls: [Call, Headers][] = [[post("device/start"), {}], [post("device/poll", { device_code }), {}], [{ method: "PUT", path, bytes: "PK" }, ticket]];
  const before = await dump();
  for (const [call, headers] of calls) expect(refusal(await send(call, { ...headers, ...ada.headers }, ada.id))).toEqual([400, "account_not_used", null]);
  expect(await dump()).toEqual(before);
  // The tickets are not spent.
  for (const [call, headers] of calls) expect((await send(call, headers)).status, call.path).toBe(200);
});

it("does not hold one person to the account that another one's app expects", async () => {
  const ada = await withToken(), ben = await person(), both = { ...ada, headers: { ...ada.headers, ...ben.headers } };
  const page = { ...draft, capabilities: { db: { rules: [{ path: "docs", read: "view", write: "view" }] } } };
  const { slug } = (await send({ method: "POST", path: "artifacts", data: page }, ada.headers)).json;
  await send({ method: "PUT", path: `artifacts/${slug}/sharing`, data: { visibility: "public" } }, ada.headers);
  const write = (name: string, { headers }: Person, account?: string) => send({ method: "POST", path: `artifacts/${slug}/data/write`, data: observation(name) }, headers, account);
  // The server can save these in one commit. SQLite always does.
  const answers = await Promise.all([write("a", ada, ada.id), write("b", ben), write("c", ben, ben.id), write("d", ben, ada.id)]);
  expect(answers.map(({ status, echo }) => [status, echo]), answers.map(answer => answer.text).join()).toEqual([[200, ada.id], [200, null], [200, ben.id], [401, null]]);
  if (config.dbDriver === "sqlite") expect(new Set(answers.slice(0, 3).map(answer => answer.json.generation)).size).toBe(1);
  // A request of Ada's that also carries Ben's cookie. With the header it is refused, without it is hers.
  for (const [account, status] of [[ada.id, 400], [undefined, 200]] as const) {
    const pair = (name: string, first: Person, second: Person) => Promise.all([first, second].map(who => write(name + status + who.id, who, who === ben ? ben.id : account)));
    expect([...await pair("e", both, ben), ...await pair("f", ben, both)].map(answer => answer.status)).toEqual([status, 200, 200, status]);
  }
});
