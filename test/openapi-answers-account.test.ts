import { randomBytes, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertOauthTokens } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { bearer, home, member, separateAccounts, signInEnabled, type Member } from "./fixtures/agent-account";
import { call, covered } from "./fixtures/openapi-call";
import { schemaProblems } from "./fixtures/openapi-schema";
import { administers, send, token, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();

const paste = { mode: "paste", title: "Survey", html: "<title>Survey</title><h1>Harbour depths</h1>" };
const elsewhere = { origin: "http://elsewhere.example.org" };

async function appToken({ id: userId }: Member, scope: string) {
  const secret = "aho_" + randomBytes(24).toString("base64url"), grantId = createId("grant"), now = Date.now(), until = now + 3_600_000;
  const row = { grantId, userId, clientId: "https://notes.example.org/app.json", clientName: "Notes", scope, resource: home + "/api",
    grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null };
  // A connection that can be renewed has both, and only such a one opens a browser session.
  await insertOauthTokens([{ ...row, id: sha256hex(secret), kind: "access" }, { ...row, id: createId("refresh"), kind: "refresh" }]);
  return { grantId, headers: bearer(secret) as Headers };
}

it("answers of folder and pin operations match their description", async () => {
  const as = await member(), reader = (await appToken(as, "artifacts:read")).headers;
  const { slug } = await call("POST", "artifacts", [], { as, body: paste });
  const folders = "me/folders", one = folders + "/{id}", filed = folders + "/assignments", pins = "me/pins", pin = pins + "/{slug}";

  await call("GET", folders, [], { as });
  const { folder } = await call("POST", folders, [], { as, body: { name: "  Field " + "x".repeat(60) }, status: 201 });
  expect(folder.name).toHaveLength(40);
  await call("POST", folders, [], { as, body: {}, status: 400 });
  await call("POST", folders, [], { as, headers: elsewhere, body: { name: "Notes" }, status: 401 });
  await call("POST", folders, [], { headers: reader, body: { name: "Notes" }, status: 403 });
  await call("PATCH", one, [folder.id], { as, body: { name: "Depths" } });
  await call("PATCH", one, [folder.id], { as, body: {}, status: 400 });
  await call("PATCH", one, ["fld_absent"], { as, body: { name: "Depths" }, status: 404 });
  await call("PUT", filed, [], { as, body: { slug, folderId: folder.id } });
  await call("PUT", filed, [], { as, body: { slug }, status: 400 });
  await call("PUT", filed, [], { as, body: { slug: "absent", folderId: null }, status: 404 });
  expect((await call("GET", folders, [], { headers: reader })).assign).toEqual({ [slug]: folder.id });
  await call("PUT", filed, [], { as, body: { slug, folderId: "" } });

  const kept = { folders: [{ id: "a", name: "Depths" }, { id: "b" }], assign: { [slug]: "b", absent: "a" } };
  const { report } = await call("POST", folders + "/import", [], { as, body: kept });
  expect(report).toEqual({ foldersCreated: 1, foldersMatched: 1, sitesFiled: 1, sitesSkipped: 1 });
  await call("POST", folders + "/import", [], { as, body: "unreadable" });

  await call("POST", "me/sharing/scopes", [], { as, body: await confirmed(as, "me/sharing/scopes", { folderId: folder.id, enabled: true }) });
  await call("PUT", filed, [], { as, body: { slug, folderId: folder.id }, status: 409 });
  await call("DELETE", one, [folder.id], { as, status: 409 });
  await call("POST", "me/sharing/scopes", [], { as, body: await confirmed(as, "me/sharing/scopes", { folderId: folder.id, enabled: false, deleteFolder: true }) });
  await call("DELETE", one, [folder.id], { as, status: 404 });
  const spare = (await call("POST", folders, [], { as, body: { name: "Spare" }, status: 201 })).folder;
  await call("DELETE", one, [spare.id], { as });

  await call("POST", pins, [], { as, body: { slugs: [slug, "absent", 7] } });
  await call("POST", pins, [], { as, body: "unreadable" });
  await call("PUT", pin, [slug], { as });
  await call("PUT", pin, ["absent"], { as, status: 404 });
  expect((await call("GET", pins, [], { headers: reader })).slugs).toEqual([slug]);
  await call("DELETE", pin, [slug], { as });
  await call("DELETE", pin, ["absent"], { as });
});

/** The body that saves what a preview of this change shows. */
async function confirmed(as: Member, path: string, body: object) {
  const { confirmation } = await call("POST", path, [], { as, body });
  return { ...body, confirmation };
}

it("answers of operations on the sharing of your own artifacts match their description", async () => {
  const as = await member(), { slug } = await call("POST", "artifacts", [], { as, body: paste });
  const batch = "me/sharing/batch", move = "me/sharing/move", scopes = "me/sharing/scopes", preferences = "me/sharing/preferences";

  const change = { slugs: [slug], changes: { audience: "login", comments: false } };
  expect((await call("POST", batch, [], { as, body: await confirmed(as, batch, change) })).updated).toBe(1);
  await call("POST", batch, [], { as, body: { ...change, expectedSnapshot: "old" }, status: 409 });
  await call("POST", batch, [], { as, body: { slugs: [slug, slug], changes: {} }, status: 400 });
  await call("POST", batch, [], { as, body: { slugs: ["absent"], changes: {} }, status: 404 });
  await call("POST", batch, [], { as, body: change, headers: elsewhere, status: 403 });
  const admin = await member(), others = { slugs: [slug], changes: { comments: true } };
  await administers(admin);
  await call("POST", batch, [], { as: admin, body: others, status: 403 });
  await call("POST", batch, [], { as: admin, body: others, headers: { "x-management-reason": "Support%20request", "x-management-reason-encoding": "percent" } });

  const { folder } = await call("POST", "me/folders", [], { as, body: { name: "Shared" }, status: 201 });
  await call("POST", scopes, [], { as, body: await confirmed(as, scopes, { folderId: folder.id, enabled: true, policy: { audience: "login", comments: false } }) });
  await call("GET", scopes, [], { as, query: "?folderId=" + folder.id });
  const moving = { slugs: [slug], folderId: folder.id };
  expect((await call("POST", move, [], { as, body: moving })).items).toHaveLength(1);
  await call("POST", move, [], { as, body: await confirmed(as, move, moving) });
  await call("POST", move, [], { as, body: { ...moving, folderId: "", confirmation: "old" }, status: 409 });
  await call("POST", move, [], { as, body: { ...moving, folderId: "fld_absent" }, status: 404 });
  await call("POST", scopes, [], { as, body: { folderId: null, enabled: true, policy: { audience: "passcode", comments: true } }, status: 400 });
  await call("POST", scopes, [], { as, body: { folderId: "fld_absent", enabled: true }, status: 404 });
  expect((await call("POST", scopes, [], { as, body: { folderId: "", enabled: false } })).scope.enabled).toBe(false);

  const summary = await call("GET", "me/sharing/summary", [], { as, query: `?slug=${slug}&slug=absent` });
  expect([Object.keys(summary.states), summary.sharedFolders]).toEqual([[slug], [folder.id]]);

  const { tenants } = await call("GET", preferences, [], { as });
  const tenantId = tenants[0].id, policy = { audience: "public", comments: true };
  await call("PUT", preferences, [], { as, body: { tenantId, policy } });
  await call("PUT", preferences, [], { as, body: { tenantId, policy: null } });
  await call("GET", preferences, [], { as, query: "?tenantId=" + tenantId });
  await call("GET", preferences, [], { as, query: "?tenantId=absent", status: 404 });
  await call("PUT", preferences, [], { as, body: { tenantId, policy: { ...policy, audience: "passcode" } }, status: 400 });
  await call("PUT", preferences, [], { as, body: { tenantId: "absent", policy }, status: 404 });
});

it("answers of notification and people operations match their description", async () => {
  const [as, colleague] = [await member(), await member()];
  await rbacQuery("UPDATE users SET display_name='Tide Reader' WHERE id=$1", [colleague.id]);
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: paste });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as });
  await rbacQuery(
    "INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_site_id,role_id,created_at,updated_at) VALUES('rb_colleague','user',$1,'site',$2,'viewer',1,1)",
    [colleague.id, siteId]);
  const scope = { siteId, versionId, entry: { kind: "main" } }, anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
  const { thread } = await call("POST", "artifacts/{slug}/comments", [slug], { as, status: 201, body: { scope, clientRequestId: randomUUID(), anchor, body: "Unit?" } });
  const reply = await call("POST", "artifacts/{slug}/comments/{threadId}/messages", [slug, thread.id], { as: colleague, body: { clientRequestId: randomUUID(), body: "Metres" } });

  const path = "notifications";
  const [item] = (await call("GET", path, [], { as })).items;
  expect(item.available).toBe(true);
  await call("GET", path, [], { as, query: `?unread=1&before=${item.createdAt}&id=${item.id}` });
  expect(await call("GET", path, [], { as, query: "?badge=1" })).toEqual({ hasUnread: true });
  await call("GET", path, [], { as, query: "?page=2", status: 400 });
  await call("GET", path + "/{id}", [item.id], { as });
  await call("GET", path + "/{id}", ["absent"], { as, status: 404 });
  await call("GET", path + "/{id}", [item.id], { headers: (await token(as)).headers, status: 401 });
  await call("POST", path, [], { as, body: { id: item.id } });
  await call("POST", path, [], { as, body: {} });
  await call("POST", path, [], { as, body: { id: 7 }, status: 400 });
  await call("POST", path, [], { as, body: {}, query: "?all=1", status: 400 });
  await call("POST", path, [], { as, body: {}, headers: elsewhere, status: 403 });
  await call("POST", path, [], { as, body: { id: "x".repeat(70_000) }, status: 413 });
  await call("DELETE", "artifacts/{slug}/comments/{threadId}/messages/{messageId}", [slug, thread.id, reply.id], { as: colleague, body: { expectedRevision: 1 } });
  expect((await call("GET", path, [], { as })).items[0].available).toBe(false);

  const found = await call("GET", "users/search", [], { as, query: "?q=Tide" });
  expect(found.users).toHaveLength(1);
  await call("GET", "users/search", [], { as, query: "?q=T", status: 400 });
  await call("GET", "users/search", [], { headers: (await appToken(as, "artifacts:read")).headers, status: 403 });
});

it("answers of sign-in operations match their description", async () => {
  signInEnabled();
  const as = await member(), tokens = "me/tokens", one = tokens + "/{id}", apps = "me/connections", app = apps + "/{id}";
  const reader = (await appToken(as, "artifacts:read")).headers, plain = (await token(as)).headers, manager = (await token(as, "sign-ins")).headers;

  const created = await call("POST", tokens, [], { as, body: { name: "Laptop" }, status: 201 });
  await call("POST", tokens, [], { as, body: { name: "x".repeat(81) }, status: 400 });
  await call("POST", tokens, [], { as, body: { name: "x".repeat(5000) }, status: 413 });
  await call("POST", tokens, [], { headers: manager, body: { name: "Laptop" }, status: 401 });
  await call("POST", tokens, [], { headers: reader, body: { name: "Laptop" }, status: 403 });
  expect((await call("GET", tokens, [], { headers: manager })).tokens.length).toBeGreaterThan(2);
  await call("GET", tokens, [], { headers: plain, status: 403 });
  await call("GET", tokens, [], { headers: reader, status: 401 });
  await call("DELETE", one, [created.id], { as, headers: elsewhere, status: 401 });
  await call("DELETE", one, [created.id], { headers: reader, status: 403 });
  await call("DELETE", one, [created.id], { as });
  await call("DELETE", one, [created.id], { as, status: 404 });
  await call("DELETE", tokens + "/current", [], { as, status: 403 });
  await call("DELETE", tokens + "/current", [], { headers: reader, status: 403 });
  await call("DELETE", tokens + "/current", [], { headers: plain });
  await call("DELETE", tokens + "/current", [], { headers: plain, status: 401 });

  const { grantId } = await appToken(as, "artifacts:read");
  expect((await call("GET", apps, [], { as })).connections).toHaveLength(2);
  await call("DELETE", app, [grantId], { as });
  await call("DELETE", app, [grantId], { as, status: 404 });

  const signsIn = (await appToken(as, "session")).headers;
  for (const list of [tokens, apps]) await call("GET", list, [], { headers: signsIn, status: 403 });
  const window = await appToken(as, "artifacts:read session"), sent: { cookie?: string } = {};
  const open = "auth/app-session";
  await call("POST", open, [], { headers: window.headers, status: 401 }); // The helper sends an Origin header.
  const opened = await send("POST", "/api/v1/" + open, window.headers);
  expect(opened.status, opened.text).toBe(200);
  expect(schemaProblems(document, document.paths["/api/v1/" + open].post.responses[200].content["application/json"].schema, opened.json)).toEqual([]);
  covered.add("openAppSession");
  await call("POST", "auth/logout", [], { as, sent });
  await call("POST", "auth/logout", [], {});
  await call("POST", "auth/logout", [], { as, headers: elsewhere, status: 401 });
});

it("answers of operations that claim what a browser published match their description", async () => {
  const as = await member(), sent: { cookie?: string } = {};
  await call("POST", "artifacts", [], { body: paste, sent });
  const both = { cookie: as.headers.cookie + "; " + sent.cookie }, path = "me/adopt";
  expect(await call("GET", path, [], { as })).toEqual({ sites: [] });
  const { sites } = await call("GET", path, [], { as, headers: both });
  const claim = { tenantId: "init", accountId: as.id, siteIds: [sites[0].id] };
  await call("POST", path, [], { as, headers: both, body: { ...claim, tenantId: "anonymous" }, status: 400 });
  await call("POST", path, [], { as, headers: both, body: { ...claim, accountId: "usr_other" }, status: 409 });
  await call("POST", path, [], { as, headers: both, body: { ...claim, tenantId: "absent" }, status: 403 });
  await call("POST", path, [], { as, body: claim, status: 403 });
  expect((await call("POST", path, [], { as, headers: both, body: claim })).adopted).toBe(1);
});

const mine = ["me/folders", "me/pins", "me/sharing/", "me/tokens", "me/connections", "me/adopt", "notifications", "users/search", "auth/app-session", "auth/logout"];
type Operation = { operationId: string; security: Record<string, string[]>[]; responses: Record<string, { content?: object }> };
const account = Object.entries(document.paths as Record<string, Record<string, Operation>>)
  .filter(([path]) => mine.some(start => path.startsWith("/api/v1/" + start)))
  .flatMap(([path, item]) => Object.entries(item).map(([method, operation]) => ({ method: method.toUpperCase(), path, ...operation })));

it("has sent a request for every operation on a person's own account", () => {
  expect(account.filter(({ operationId }) => !covered.has(operationId)).map(({ method, path }) => method + " " + path)).toEqual([]);
});

it("names the credentials that each of these operations accepts", async () => {
  const published: { cookie?: string } = {};
  await call("POST", "artifacts", [], { body: paste, sent: published });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const bodies: Record<string, object> = {
    "/api/v1/me/sharing/batch": { slugs: ["absent"], changes: {} },
    "/api/v1/me/sharing/move": { slugs: ["absent"], folderId: null },
    "/api/v1/me/sharing/scopes": { folderId: null, enabled: false },
    "/api/v1/me/sharing/preferences": { tenantId: "init", policy: null },
    "/api/v1/notifications": {},
  };
  const found: string[] = [];
  for (const { method, path, security } of account) {
    // The app's token is tried above: it is one of the two kinds of UserBearer, and the only AppBearer.
    if (security.some(entry => "AppBearer" in entry)) continue;
    for (const kind of ["cookie", "cookie and browser", "token", "operator", "browser", "nothing"]) {
      const as = await member();
      const ways: Record<string, [string[], Headers]> = {
        cookie: [["DevelopmentSessionCookie"], { cookie: as.headers.cookie }],
        "cookie and browser": [["DevelopmentSessionCookie", "DevelopmentAnonymousCookie"], { cookie: as.headers.cookie + "; " + published.cookie }],
        token: [["UserBearer"], (await token(as, "sign-ins")).headers],
        operator: [["OperatorBearer"], bearer("operator-of-this-test")],
        browser: [["DevelopmentAnonymousCookie"], { cookie: published.cookie! }],
        nothing: [[], {}],
      };
      // A token meets the anonymous cookie where an operation asks for both.
      if (path.endsWith("/me/adopt") && method === "POST" && kind === "token") {
        ways.token = [["UserBearer", "DevelopmentAnonymousCookie"], { ...ways.token![1], cookie: published.cookie! }];
      }
      const [held, headers] = ways[kind]!;
      const body = method === "GET" ? undefined : bodies[path] ?? { tenantId: "init", accountId: as.id, siteIds: [], name: "Laptop" };
      const address = path.replace(/\{[^}]+\}/g, "absent") + (path.endsWith("users/search") ? "?q=Tide" : "");
      const { status } = await send(method, address, { origin: home, ...headers }, body);
      const listed = security.some(entry => Object.keys(entry).every(scheme => held.includes(scheme)));
      if ((status !== 401 && status !== 403) !== listed) found.push([method, path, kind, status].join(" "));
    }
  }
  expect(found).toEqual([]);
}, 60_000);
