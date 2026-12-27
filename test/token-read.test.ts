import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getPublishToken, insertOauthTokens } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps } from "./fixtures/oauth-app";
import { administers, fill, library, made, plain, send, serverAdmins, table, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();
apps();

const create = (person: Member, access?: unknown) => send("POST", "/api/v1/me/tokens", person.headers, { name: "Reader", access });
async function token(person: Member, access: string) {
  const answer = await create(person, access);
  expect(answer.json).toMatchObject({ access });
  return { id: answer.json.id as string, secret: answer.json.token as string, headers: bearer(answer.json.token) as Headers };
}

it("says what a token may do where it is made, listed and used", async () => {
  const ada = await member(), reader = await token(ada, "read"), plainly = (await create(ada)).json;
  expect(plainly).toMatchObject({ access: "full" });
  expect((await made("GET", "/api/v1/me/tokens", ada.headers)).tokens.map(({ id, access, scopes, expiresAt }: Record<string, unknown>) => [id, access, scopes, expiresAt]).sort())
    .toEqual([[reader.id, "read", [], null], [plainly.id, "full", [], null]].sort());
  expect((await made("GET", "/api/v1/auth/me", reader.headers)).token).toMatchObject({ id: reader.id, access: "read", scopes: [] });
  expect((await made("GET", "/api/v1/auth/me", bearer(plainly.token))).token).toMatchObject({ access: "full" });
  // Anything unknown is refused, so that nobody gets more than they asked for.
  for (const access of ["write", "", null, ["read"], true]) expect((await create(ada, access)).status).toBe(400);
});

it("is unknown to an older release, which would let it do everything", async () => {
  const reader = await token(await member(), "read");
  expect(await getPublishToken(sha256hex(reader.secret))).toBeNull();
  expect(await getPublishToken(reader.id)).toMatchObject({ scopes: "read" });
});

/** An app that was only given `artifacts:read`. */
async function readingApp({ id: userId }: Member): Promise<Headers> {
  const secret = "aho_" + randomBytes(24).toString("base64url"), now = Date.now(), until = now + 3_600_000;
  await insertOauthTokens([{ id: sha256hex(secret), kind: "access", grantId: createId("grant"), userId, clientId: "https://notes.example.org/app.json",
    clientName: "Notes", scope: "artifacts:read", resource: home + "/api", grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null }]);
  return bearer(secret);
}

/** Everything the server keeps, without what any look leaves: when a token was used, who opened a shared link, and the key for previews. */
async function kept() {
  const tables = await rbacQuery(config.dbDriver === "postgres" ? "SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema()"
    : "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'site_texts_fts%'");
  const all: Record<string, string[]> = {};
  for (const name of tables.map(row => String(row.name)).filter(name => !["share_views", "preview_secret"].includes(name)).sort())
    all[name] = (await rbacQuery(`SELECT * FROM ${name}`)).map(({ last_used_at: _, ...row }) => JSON.stringify(row)).sort();
  return all;
}

it("is held to reading at every address like an app that may only read", async () => {
  const ada = await member(), items = await library(ada.headers), reader = await token(ada, "read"), notes = await readingApp(ada);
  // Not even for somebody with every role.
  await administers(ada);
  serverAdmins(ada);
  const before = await kept(), other: string[] = [];
  let refused = 0;
  for (const { method, path } of table) {
    // Ending itself is the one thing it may do. That and the tools of an agent have their own tests.
    if (["/api/v1/me/tokens/current", "/mcp"].includes(path) || path.startsWith("/oauth/") || path.startsWith("/api/v1/device/")) continue;
    const url = fill(path, items, ada.id) + (method === "GET" ? "?q=survey" : ""), data = method === "GET" ? undefined : {};
    const [mine, theirs] = [await send(method, url, reader.headers, data), await send(method, url, notes, data)];
    if (mine.text.includes('"insufficient_scope"')) refused++;
    // Both can be refused with other words, because a personal token could have been given a power.
    if ([mine, theirs].every(({ status }) => [401, 403].includes(status))) continue;
    if (mine.status !== theirs.status || !mine.text.includes('"insufficient_scope"') && plain(mine.text, items) !== plain(theirs.text, items)) other.push(`${method} ${path} ${mine.status} ${theirs.status}`);
  }
  expect(other).toEqual([]);
  expect(refused).toBeGreaterThan(60);
  expect(await kept()).toEqual(before);
}, 120_000);

it("cannot make a change that its person could make", async () => {
  const ada = await member(), reader = await token(ada, "read"), full = await token(ada, "full");
  const { slug, versionId } = await library(ada.headers), path = "/api/v1/artifacts/" + slug;
  const [{ id: siteId }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  const comment = () => ({ scope: { siteId, versionId, entry: { kind: "main" } }, clientRequestId: randomUUID(), body: "Mine", anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } });
  const { thread } = await made("POST", path + "/comments", ada.headers, comment()), at = `${path}/comments/${thread.id}`;
  const { items: [message] } = await made("GET", at + "/messages", ada.headers);
  const mcp = { accept: "application/json, text/event-stream" };
  const tool = (name: string, args: object) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const changes: [string, string, unknown][] = [
    ["POST", "/api/v1/artifacts", draft],
    ["POST", "/api/v1/uploads", { title: "New" }],
    ["PATCH", path, { title: "Renamed" }],
    ["PUT", path + "/tags", { tags: ["x"] }],
    ["PUT", path + "/sharing", { visibility: "public" }],
    ["POST", path + "/shares", { policy: "login" }],
    ["PATCH", path + "/comment-settings", { mainPolicy: "members" }],
    ["PUT", path + "/likes", { liked: true }],
    ["POST", path + "/data/write", { action: "set", path: "votes/a", data: { n: 1 } }],
    ["POST", path + "/comments", comment()],
    ["POST", at + "/messages", { clientRequestId: randomUUID(), body: "Hello" }],
    ["PATCH", `${at}/messages/${message.id}`, { body: "Other", expectedRevision: message.revision }],
    ["PUT", `${at}/messages/${message.id}/reactions`, { emoji: "👍", reacted: true }],
    ["POST", at + "/subscription", { following: false }],
    ["PATCH", at + "/status", { status: "resolved", expectedRevision: thread.revision }],
    ["POST", path + "/comments/unread", { versionId, readerId: ada.id }],
    ["POST", "/api/v1/notifications", { through: Date.now() }],
    ["POST", "/api/v1/me/folders", { name: "Folder" }],
    ["POST", "/api/v1/me/sharing/batch", { slugs: [slug], changes: { audience: "anyone" } }],
    ["POST", "/api/v1/me/sharing/move", { slugs: [slug], folderId: null }],
    ["PUT", "/api/v1/me/sharing/preferences", { tenantId: "init", policy: null }],
    ["POST", "/mcp", tool("reslope_set_visibility", { slug, visibility: "public" })],
    ["DELETE", path, {}],
  ];
  const before = await kept(), let_in: unknown[] = [];
  for (const [method, url, data] of changes) {
    const answer = await send(method, url, { ...reader.headers, ...mcp }, data);
    // The rules of the live data answer with 400 to everybody who may not write.
    if (![401, 403].includes(answer.status) && !answer.text.includes("Data write is not allowed")) let_in.push([method, url, answer.status, answer.text.slice(0, 200)]);
  }
  expect(let_in).toEqual([]);
  expect(await kept()).toEqual(before);
  // Each of them is a complete request, so the token with full access gets through.
  const stopped: unknown[] = [];
  for (const [method, url, data] of changes) {
    const answer = await send(method, url, { ...full.headers, ...mcp }, data);
    if (answer.status >= 300) stopped.push([method, url, answer.status, answer.text.slice(0, 300)]);
  }
  expect(stopped).toEqual([]);
});

it("reads through the tools of an agent, and ends itself", async () => {
  const ada = await member(), reader = await token(ada, "read"), { slug } = await library(ada.headers);
  const tool = (name: string, args: object) => send("POST", "/mcp", { ...reader.headers, accept: "application/json, text/event-stream" },
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  expect((await tool("reslope_read", { slug })).text).toContain("observations");
  expect((await tool("reslope_find", {})).text).toContain(slug);
  expect((await tool("reslope_edit", { slug })).json).toMatchObject({ code: "insufficient_scope" });
  expect((await send("DELETE", "/api/v1/me/tokens/current", reader.headers)).status).toBe(200);
  expect((await send("GET", "/api/v1/auth/me", reader.headers)).status).toBe(401);
});

describe("asked for in the sign-in with a code", () => {
  const ask = (scopes: unknown) => send("POST", "/api/v1/device/start", {}, { name: "Reader", scopes });
  const approve = (user_code: string, person: Member, scopes?: unknown) => send("POST", "/api/v1/device/approve", person.headers, { user_code, scopes });
  const poll = (device_code: string) => send("POST", "/api/v1/device/poll", {}, { device_code });

  it("gives a token that only reads and does not end, once the person has seen that", async () => {
    const ada = await member(), items = await library(ada.headers), { device_code, user_code, scopes, user_message } = (await ask(["read", "read"])).json;
    expect(scopes).toEqual(["read"]);
    expect(user_message).toMatch(/until you revoke it\. It can only read\.$/);
    for (const seen of [undefined, [], ["sign-ins"], ["read", "sign-ins"], "read"]) {
      const answer = await approve(user_code, ada, seen);
      expect([answer.status, answer.json]).toEqual([409, { code: "confirm_scopes", name: "Reader", scopes: ["read"], expiresAt: null, error: expect.any(String) }]);
      expect((await poll(device_code)).json).toEqual({ status: "pending" });
    }
    expect((await approve(user_code, ada, ["read"])).json).toEqual({ ok: true });
    const answer = (await poll(device_code)).json, headers = bearer(answer.token);
    expect(answer).toMatchObject({ status: "approved", access: "read", scopes: [], expiresAt: null });
    expect((await made("GET", "/api/v1/auth/me", headers)).token).toMatchObject({ name: "Reader", access: "read", scopes: [], expiresAt: null });
    expect((await send("GET", "/api/v1/artifacts/" + items.slug, headers)).status).toBe(200);
    expect((await send("PATCH", "/api/v1/artifacts/" + items.slug, headers, { title: "Theirs" })).json).toMatchObject({ code: "insufficient_scope" });
    expect(await getPublishToken(sha256hex(answer.token))).toBeNull();
    expect((await poll(device_code)).status).toBe(400);
  });

  it("is never mixed with a power, and says of any other token that it has full access", async () => {
    for (const scopes of [["read", "admin"], ["sign-ins", "read"], ["Read"], "read"]) expect((await ask(scopes)).json).toMatchObject({ code: "invalid_scope" });
    const ada = await member();
    for (const scopes of [[], ["sign-ins"]]) {
      const { device_code, user_code } = (await ask(scopes)).json;
      expect((await approve(user_code, ada, scopes)).json).toEqual({ ok: true });
      expect((await poll(device_code)).json).toMatchObject({ access: "full", scopes });
    }
  });
});
