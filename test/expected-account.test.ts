import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { beforeEach, expect, it, vi } from "vitest";
import { disableUser } from "@/lib/admin";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { mintSession } from "@/lib/session";
import { getSession, insertPublishToken, listOauthConnections, revokeBrowserSessions, revokeOauthGrant, revokePublishToken } from "@/lib/db-accounts";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { withoutExpectation } from "@/lib/expected-account";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { routes } from "../apps/api/src/http/listener";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps, callback } from "./fixtures/oauth-app";

/** Runs before a call to the database that is not part of an open transaction. */
const hook = vi.hoisted(() => ({ before: undefined as ((sql?: string) => Promise<void>) | undefined }));
vi.mock("@/lib/db", async load => {
  const db = await load<typeof import("@/lib/db")>(), inside = new AsyncLocalStorage<boolean>();
  const step = async (sql?: string) => { if (!inside.getStore()) await inside.run(true, async () => hook.before?.(sql)); };
  return {
    ...db,
    first: (async (read, sql, ...params) => { await step(sql); return db.first(read, sql, ...params); }) as typeof db.first,
    rbacQuery: (async (...query) => { await step(query[0]); return db.rbacQuery(...query); }) as typeof db.rbacQuery,
    lockAndAdvanceSiteDataPointer: (async (...change) => { await step(); return inside.run(true, () => db.lockAndAdvanceSiteDataPointer(...change)); }) as typeof db.lockAndAdvanceSiteDataPointer,
    rbacTransaction: (async work => { await step(); return inside.run(true, () => db.rbacTransaction(work)); }) as typeof db.rbacTransaction,
  };
});

separateAccounts();
apps();
beforeEach(() => {
  hook.before = undefined;
  // Some steps after a save report that the session ended.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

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

/** Ends the session before the nth call to the database. False when there were fewer. */
async function endingAt(n: number, end: () => Promise<unknown>, work: () => Promise<Answer>) {
  let calls = 0, fired = false, ending: Promise<unknown> | undefined;
  hook.before = async () => {
    if (++calls !== n) return;
    fired = true;
    await (ending = withoutExpectation(end));
  };
  try {
    const answer = await work();
    // Work after a save does not hold up the answer, and can be what ends the session here.
    await ending;
    return { answer, fired };
  } finally { hook.before = undefined; }
}

const table = app.routes.filter(({ method }) => !["ALL", "OPTIONS"].includes(method));

/** They act for whoever holds a ticket, not for the signed-in person, so they refuse the header. */
const byTicket = ["POST /api/v1/device/start", "POST /api/v1/device/poll", "PUT /api/v1/uploads/:versionId/handoff"];

/** They do not check the header. Every other address does, and a new one outside /api/v1 needs its reason here. */
const outside: [RegExp, string][] = [
  [/^\/(?:healthz|readyz)$/, "the same for everybody"],
  [/^\/(?:for-agents|AGENTS\.md|llms\.txt|vendor\/pdfjs|\.well-known)/, "the same for everybody"],
  [/^\/oauth\/|^\/api\/auth\/|^\/v1\/access\/auth\//, "opens or ends a sign-in"],
  [/^\/mcp$/, "agents, which have no window and no account to show"],
  [/^\/api\/slack\/|\/og-image\.png$/, "called by other services, never as a person"],
  [/^\/api\/(?:preview|thumbnails|thumbnail-render)\//, "loaded by a frame or an image, which cannot send a header"],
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
  const ada = await person(), items = await library(ada.headers), { versionId } = items;
  const query = `?q=survey&versionId=${versionId}&version_id=${versionId}`;
  let refused = 0;
  // Without random keys and times.
  const stable = (text: string) => text.replace(/~v3\.[^/"]+|[\da-f-]{6,}/g, "");
  for (const { method, path } of table) {
    if (method !== "GET" || !path.startsWith("/api/v1/") || path.endsWith("/events")) continue;
    const call = { path: fill(path, items) + (/search|grep|comments/.test(path) ? query : "") };
    const full = await send(call, ada.headers, ada.id);
    for (let n = 1; ; n++) {
      const { session, cookie } = await mintSession(new Request(home), ada.id), headers = { origin: home, cookie: cookie.split(";")[0] };
      const { answer, fired } = await endingAt(n, () => revokeBrowserSessions([session.id]), () => send(call, headers, ada.id));
      if (!fired) break;
      if (ended(answer)) refused++;
      else expect([path, n, answer.status, stable(answer.text)]).toEqual([path, n, full.status, stable(full.text)]);
    }
  }
  expect(refused).toBeGreaterThan(100);
});

const forNobody = () => rbacQuery("SELECT slug FROM sites WHERE owner_id IS NULL OR anon_owner_id IS NOT NULL ORDER BY slug");
/** Without the server's notes about a running commit. */
const work = (all: object) => JSON.stringify({ ...all, publish_operations: [] }).replace(/\\"package_lease\w*\\":(?:null|\d+|\\"[^"]*")/g, "");
const names = ["publish", "publication", "package", "new version", "upload", "upload file", "upload commit", "copy", "comment", "share", "tags", "description", "folder", "pin", "like", "token", "shared data", "delete"];
it.each(names)("%s: saves nothing after the session ended, whenever that is", async name => {
  // The first step of a package opens an upload, which nobody sees and which expires.
  const kept = async () => ({ ...await dump(), ...(name === "package" && { upload_sessions: [] }) });
  const moments: string[] = [];
  for (let n = 1; ; n++) {
    const ada = await person(), items = await library(ada.headers), before = await kept(), strangers = await forNobody();
    let then = before;
    const { answer, fired } = await endingAt(n, async () => { await ada.end(); then = await kept(); }, () => send(writes(items)[name], ada.headers, ada.id));
    const after = await kept(), moment = `call ${n}: ${answer.status} ${answer.text}`;
    expect(await forNobody(), moment).toEqual(strangers);
    if (!fired) { expect(answer.status, moment).toBeLessThan(300); break; }
    // A step after the save may fail. The answer must not say that nothing was saved.
    const saved = work(then) !== work(before);
    expect(ended(answer), moment).toBe(!saved);
    if (!saved) expect(after, moment).toEqual(before);
    moments.push(saved ? "saved" : "ended");
  }
  expect(moments).toContain("ended");
});

const post = (path: string, data: unknown = {}): Call => ({ method: "POST", path, data });
const refusal = ({ status, json, echo }: Answer) => [status, json.code, echo];

it("refuses a token next to a session cookie, and touches neither account", async () => {
  const ada = await withToken(), ben = await person(), both = { ...ada.headers, ...ben.headers };
  const before = await dump(), refused = [400, "two_credentials", null];
  for (const account of [ada.id, ben.id]) for (const call of [post("auth/logout"), post("artifacts", draft), { path: "feed" }]) {
    expect(refusal(await send(call, both, account))).toEqual(refused);
  }
  expect((await getSession(ben.session.id))?.revokedAt).toBeNull();
  expect(await dump()).toEqual(before);
  expect((await send({ path: "feed" }, both)).status).toBe(200);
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

it("never hides why an upload was thrown away behind an ended session", async () => {
  const answers = new Set<number>();
  for (let n = 1; ; n++) {
    const ada = await person(), { versionId } = (await send(post("uploads"), ada.headers)).json, commit = post(`uploads/${versionId}/commit`);
    // A website without a page can never be published, so the server deletes it.
    await send({ method: "PUT", path: `uploads/${versionId}/files/notes.txt`, bytes: "Notes" }, ada.headers);
    const { answer, fired } = await endingAt(n, ada.end, () => send(commit, ada.headers, ada.id));
    const { cookie } = await mintSession(new Request(home), ada.id);
    const again = await send(commit, { origin: home, cookie: cookie.split(";")[0] }, ada.id);
    answers.add(answer.status);
    expect([n, answer.status, again.status]).toEqual([n, ...ended(answer) ? [401, 400] : [400, 404]]);
    if (!fired) break;
  }
  expect([...answers].sort()).toEqual([400, 401]);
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
