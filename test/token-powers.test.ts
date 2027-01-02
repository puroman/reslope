import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertOauthTokens } from "@/lib/db-accounts";
import { TOKEN_SCOPES } from "@/lib/delegation/token-scopes";
import { createId } from "@/lib/metadata-model";
import { INIT_TENANT } from "@/lib/rbac";
import { putTenantAdmin } from "@/lib/role-bindings";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps } from "./fixtures/oauth-app";
import { administers, app, brief, fill, library, made, plain, send, serverAdmins, table, token, type Answer, type Headers } from "./fixtures/scoped-tokens";

/** Runs once, after every check before the transaction and before the first one inside. */
const hook = vi.hoisted(() => ({ writing: undefined as (() => Promise<unknown>) | undefined }));
vi.mock("@/lib/db", async load => {
  const real = await load<typeof import("@/lib/db")>();
  return { ...real, rbacTransaction: (async work => {
    const run = hook.writing;
    hook.writing = undefined;
    await run?.();
    return real.rbacTransaction(work);
  }) as typeof real.rbacTransaction };
});

separateAccounts();
apps();
beforeEach(() => {
  hook.writing = undefined;
  // `/api/auth/login` looks up an identity provider that does not exist. Without a network that fails always in the same way.
  vi.stubGlobal("fetch", async () => { throw new TypeError("No network in this test"); });
  vi.stubEnv("RESLOPE_SECRET_KEYS", "active:" + "38".repeat(32));
});

const every = TOKEN_SCOPES.join(" ");

async function appToken({ id: userId }: Member, scope: string): Promise<Headers> {
  const secret = "aho_" + randomBytes(24).toString("base64url"), now = Date.now(), until = now + 3_600_000;
  await insertOauthTokens([{ id: sha256hex(secret), kind: "access", grantId: createId("grant"), userId, clientId: "https://notes.example.org/app.json",
    clientName: "Notes", scope, resource: home + "/api", grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null }]);
  return bearer(secret);
}

/**
 * Every operation that a scope changes, and nothing else. A new route that accepts one fails here until it is added.
 * `?` marks what is asked about a workspace; the same address about an artifact stays closed.
 */
const opened = {
  "sign-ins": ["GET /api/v1/me/tokens", "POST /api/v1/me/tokens", "DELETE /api/v1/me/tokens/:id", "GET /api/v1/me/connections", "DELETE /api/v1/me/connections/:id",
    "DELETE /api/v1/artifacts/:slug/connectors/:name/secret"],
  connectors: ["PUT /secret", "POST /approve", "POST /google", "POST /linear"].map(name => name.replace(" ", " /api/v1/artifacts/:slug/connectors/:name")),
  workspaces: ["GET /api/v1/workspaces/:workspaceId", "PATCH /api/v1/workspaces/:workspaceId", "GET /api/v1/workspaces/:workspaceId/artifacts", "GET /api/v1/workspaces/:workspaceId/members", "PUT /api/v1/workspaces/:workspaceId/members",
    "GET /api/v1/workspaces/:workspaceId/sharing-defaults", "PUT /api/v1/workspaces/:workspaceId/sharing-defaults",
    "GET /api/v1/workspaces/:workspaceId/viewer-access", "PUT /api/v1/workspaces/:workspaceId/viewer-access",
    "GET /api/v1/authorization/bindings?", "POST /api/v1/authorization/bindings?", "PATCH /api/v1/authorization/bindings/:id?", "DELETE /api/v1/authorization/bindings/:id?",
    "GET /api/v1/authorization/roles?", "GET /api/v1/authorization/subjects?", "GET /api/v1/authorization/resources?"],
  admin: ["GET /api/v1/admin/log", "POST /api/v1/admin/maintenance", "GET /api/v1/admin/overview", "GET /api/v1/admin/preview-key", "POST /api/v1/admin/preview-key",
    "POST /api/v1/admin/reconcile", "GET /api/v1/admin/settings", "PUT /api/v1/admin/settings", "GET /api/v1/admin/artifacts", "PATCH /api/v1/admin/artifacts/:slug",
    "DELETE /api/v1/admin/artifacts/:slug", "POST /api/v1/admin/artifacts/:slug/owner", "GET /api/v1/admin/tag-groups", "POST /api/v1/admin/tag-groups",
    "DELETE /api/v1/admin/tag-groups", "GET /api/v1/admin/workspaces/availability", "GET /api/v1/admin/users", "PATCH /api/v1/admin/users/:id",
    "PATCH /api/v1/admin/users/:id/workspace", "POST /api/v1/workspaces"],
  artifacts: ["GET /download", "GET /versions", "GET /sharing", "PUT /sharing", "GET /main-sharing", "PUT /main-sharing", "GET /shares", "POST /shares", "PATCH /shares/:shareId", "DELETE /shares/:shareId", "POST /shares/:shareId/grants", "DELETE /shares/:shareId/grants", "GET /bindings", "POST /bindings", "PATCH /bindings/:id", "DELETE /bindings/:id"]
    .map(name => name.replace(" ", " /api/v1/admin/artifacts/:slug")),
};
/** Open to every token, and `admin` shows more: every workspace, and that its person administers the server. */
const fuller = ["GET /api/v1/workspaces", "GET /api/v1/auth/me"];

/** Read before the role is checked, so an empty body would hide the answer. */
const full: Record<string, unknown> = {
  "PUT /api/v1/workspaces/:workspaceId/sharing-defaults": { audience: "private", comments: true },
  "PUT /api/v1/workspaces/:workspaceId/viewer-access": { viewerAccess: "inherit" },
};
interface Call { name: string; method: string; path: string; data?: unknown }
/** Every address once, with little enough that it changes nothing, and those that ask about a resource also about a workspace. */
function calls(binding: string, user: string): Call[] {
  // Ending the token itself, and addresses that take no personal token, have their own tests.
  const plainly = table.filter(({ path }) => path !== "/api/v1/me/tokens/current" && !path.startsWith("/oauth/") && !path.startsWith("/api/v1/device/"));
  const about = (type: string, id: string, mark: string): Call[] => ["bindings", "roles", "subjects", "resources", "effective"].map(kind => (
    { name: `GET /api/v1/authorization/${kind}${mark}`, method: "GET", path: `/api/v1/authorization/${kind}?type=${type}&resourceType=${type}&resourceId=${id}` }));
  return [
    ...plainly.map(({ method, path }) => ({ name: `${method} ${path}`, method, path: path + (method === "GET" ? "?q=survey" : ""), data: method === "GET" ? undefined : full[`${method} ${path}`] ?? {} })),
    ...about("tenant", INIT_TENANT, "?"), ...about("site", ":site", ""),
    { name: "POST /api/v1/authorization/bindings?", method: "POST", path: "/api/v1/authorization/bindings", data: { resource: { type: "tenant", id: INIT_TENANT }, subject: { type: "user", id: user }, roleId: "nothing" } },
    ...["PATCH", "DELETE"].map(method => ({ name: `${method} /api/v1/authorization/bindings/:id?`, method, path: "/api/v1/authorization/bindings/" + binding, data: { expectedRevision: 99, ...(method === "PATCH" && { roleId: "tenant-admin" }) } })),
  ];
}
const refusal = ({ text }: Answer) => /"code":"(insufficient_scope|role_required)","scope":"(sign-ins|workspaces|admin|artifacts|connectors)"/.exec(text)?.slice(1).join(" ");

type Roles = { workspace?: boolean; server?: boolean; own?: boolean; reason?: boolean };
it.each<[string, Roles]>([
  ["the owner of an artifact", { own: true }], ["a workspace administrator", { workspace: true }], ["a server administrator", { server: true }],
  ["a person without a role", {}], ["somebody with every role and a management reason", { workspace: true, server: true, own: true, reason: true }],
])("the whole route table for %s: only the listed operations change their answer", async (_, { workspace, server, own, reason }) => {
  const [ada, ben, eve] = [await member(), await member(), await member()], owner = own ? ada : ben;
  await administers(eve);
  if (workspace) await administers(ada);
  serverAdmins(server ? ada : eve);
  const [{ id: binding }] = await rbacQuery("SELECT id FROM role_bindings WHERE resource_tenant_id=$1 AND subject_user_id=$2", [INIT_TENANT, eve.id]);
  const personal = await Promise.all([null, ...TOKEN_SCOPES, every].map(async scopes => ({ scopes: scopes?.split(" ") ?? [], ...await token(ada, scopes), items: await library(owner.headers) })));
  const oauth = await Promise.all(["artifacts:read artifacts:write", "artifacts:read"].map(async scope => ({ headers: await appToken(ada, scope), items: await library(owner.headers) })));
  const shared = await library(owner.headers), extra: Headers = reason ? { "x-management-reason": "support" } : {};
  const run = ({ method, path, data }: Call, headers: Headers, items: typeof shared) => {
    const used = method === "GET" ? shared : items;
    return send(method, fill(path, used, ben.id).replace(":site", used.slug), { ...headers, ...extra }, data);
  };
  /** What a token with these scopes hears about an operation behind `scope`. Undefined: it is let in. */
  const expected = (scope: string, scopes: string[], name: string) => {
    if (["workspaces", "admin"].includes(scope) && server && scopes.includes("admin")) return undefined;
    if (!scopes.includes(scope)) return "insufficient_scope " + scope;
    // The body is read before the artifact, so the empty one is what is wrong here.
    return scope === "sign-ins" || scope === "connectors" || (scope === "workspaces" && workspace) || (scope === "artifacts" && (server || workspace && !/\/(download|versions)$/.test(name))) ? undefined : "role_required " + scope;
  };
  const list = calls(String(binding), ben.id), seen = new Set<string>();
  expect(list.length).toBeGreaterThan(160);
  for (const call of list) {
    const scope = Object.entries(opened).find(([, names]) => names.includes(call.name))?.[0], answers = [];
    // Who does not administer the workspace hears that there is no such role.
    const hidden = call.name.endsWith("bindings/:id?") && !workspace && !server;
    seen.add(call.name);
    for (const { headers, items } of personal) answers.push({ answer: await run(call, headers, items), items: call.method === "GET" ? shared : items });
    for (const [n, { answer, items }] of answers.entries()) {
      const { scopes } = personal[n], where = [call.name, scopes.join()];
      if (scope) {
        // Finding workspaces answers with those the person administers, so there is no role to lack.
        const wanted = expected(scope, scopes, call.name), found = hidden || call.name.endsWith("resources?") && wanted?.startsWith("role") ? undefined : wanted;
        if (hidden) expect([...where, answer.status]).toEqual([...where, 404]);
        expect([...where, refusal(answer)]).toEqual([...where, found]);
        expect([...where, answer.status === 401 || (answer.status === 403) !== !!found]).toEqual([...where, false]);
      } else if (workspace && scopes.includes("workspaces") &&
          (call.name === "GET /api/v1/templates" || own && call.name === "GET /api/v1/templates/source/:slug")) {
        const baseline = answers[0].answer;
        expect([baseline.status, answer.status]).toEqual([200, 200]);
        const original = JSON.parse(baseline.text);
        expect(original.canPublishWorkspace).toBe(false);
        expect(JSON.parse(answer.text)).toStrictEqual({ ...original, canPublishWorkspace: true });
      } else if (fuller.includes(call.name) && server && scopes.includes("admin")) {
        expect(answer.text).toContain(call.name.endsWith("me") ? '"isAdmin":true' : '"platform-admin"');
      } else {
        expect([...where, answer.status, plain(answer.text, items)]).toEqual([...where, answers[0].answer.status, plain(answers[0].answer.text, answers[0].items)]);
        expect([...where, refusal(answer)]).toEqual([...where, undefined]);
      }
    }
    for (const [n, { headers, items }] of oauth.entries()) {
      const answer = await run(call, headers, items), where = [call.name, n ? "read" : "full"];
      expect([...where, refusal(answer)]).toEqual([...where, undefined]);
      if (scope && !call.name.endsWith("resources?")) expect([...where, (hidden && !n ? [404] : [401, 403]).includes(answer.status)]).toEqual([...where, true]);
      if (call.name === "GET /api/v1/templates" || own && call.name === "GET /api/v1/templates/source/:slug") {
        expect(answer.status).toBe(200);
        expect(JSON.parse(answer.text).canPublishWorkspace).toBe(false);
      }
      if (fuller.includes(call.name)) expect(answer.text).not.toMatch(/"isAdmin":true|platform-admin/);
    }
  }
  expect(Object.values(opened).flat().filter(name => !seen.has(name))).toEqual([]);
}, 300_000);

/** An artifact of `owner` with a stored connector key. */
async function connected(owner: Member) {
  const events = { type: "posthog", host: "us.posthog.com", project: "123", every: "1h", requests: { summary: { endpoint: "summary", into: "live/summary" } } };
  const { slug } = await made("POST", "/api/v1/artifacts", owner.headers, { ...draft, capabilities: { connectors: { events } } });
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, owner.headers, { visibility: "private" });
  const path = `/api/v1/artifacts/${slug}/connectors`, { declarationHash } = await made("GET", path, owner.headers);
  const store = { key: "provider-secret-abcd", declarationHash };
  expect((await send("PUT", path + "/events/secret", owner.headers, store)).status).toBe(204);
  return { slug: slug as string, path: path + "/events", store, stored: async () => (await made("GET", path, owner.headers)).connectors[0].hint !== null };
}
async function everything() {
  const ada = await member();
  await administers(ada);
  serverAdmins(ada);
  return { ada, ...await token(ada, every) };
}

describe("approving with a token", () => {
  const approve = (headers: Headers, user_code: string, scopes?: string[]) => send("POST", "/api/v1/device/approve", headers, { user_code, scopes });
  const ask = (scopes?: string[]) => made("POST", "/api/v1/device/start", {}, { name: "Printer", scopes });
  const collect = (device_code: string) => made("POST", "/api/v1/device/poll", {}, { device_code });

  it("needs sign-ins, a confirmation each time, and ends the new token with its own", async () => {
    const ada = await member(), until = Date.now() + 3_600_000, { headers, id } = await token(ada, "sign-ins", until);
    const { user_code, device_code } = await ask();
    expect(brief(await approve((await token(ada)).headers, user_code, []))).toEqual([403, "insufficient_scope"]);
    expect((await approve(await appToken(ada, "artifacts:read artifacts:write"), user_code, [])).status).toBe(401);
    expect((await approve(headers, user_code)).json).toMatchObject({ code: "confirm_scopes", name: "Printer", scopes: [], expiresAt: until });
    expect(await collect(device_code)).toEqual({ status: "pending" });
    expect((await approve(headers, user_code, [])).json).toEqual({ ok: true });
    const fresh = await collect(device_code);
    expect(fresh).toMatchObject({ status: "approved", access: "full", scopes: [], expiresAt: until, user: { email: ada.email } });
    expect(await made("GET", "/api/v1/auth/me", bearer(fresh.token))).toMatchObject({ user: { id: ada.id }, token: { name: "Printer", expiresAt: until } });
    expect(await rbacQuery("SELECT target_id, token_id, reason FROM rbac_audit WHERE actor_id=$1 AND action='device.approve'", [ada.id]))
      .toEqual([{ target_id: user_code, token_id: id, reason: '{"name":"Printer"}' }]);
    const reader = await ask(["read"]);
    expect((await approve(headers, reader.user_code, ["read"])).status).toBe(200);
    expect(await collect(reader.device_code)).toMatchObject({ access: "read", expiresAt: until });
    await rbacQuery("UPDATE publish_tokens SET expires_at=$1 WHERE name='Printer'", [Date.now() - 1]);
    expect(brief(await send("GET", "/api/v1/me/artifacts", bearer(fresh.token)))).toEqual([401, "token_expired"]);
  });

  it("hands on only powers that the token has, while the person still has the role", async () => {
    const ada = await member(), { headers } = await token(ada, "sign-ins"), both = await token(ada, "sign-ins workspaces");
    serverAdmins(ada);
    await administers(ada);
    const admin = await ask(["admin"]), workspaces = await ask(["workspaces"]);
    for (const sent of [headers, both.headers, { ...ada.headers, ...headers }]) expect((await approve(sent, admin.user_code, ["admin"])).json).toMatchObject({ code: "insufficient_scope", scope: "admin" });
    expect(await collect(admin.device_code)).toEqual({ status: "pending" });
    expect((await approve(both.headers, workspaces.user_code, [])).json).toMatchObject({ code: "confirm_scopes", scopes: ["workspaces"] });
    expect((await approve(both.headers, workspaces.user_code, ["workspaces"])).status).toBe(200);
    expect(await collect(workspaces.device_code)).toMatchObject({ scopes: ["workspaces"] });
    const eve = await member(), plain = await token(eve, "sign-ins workspaces");
    expect((await approve(plain.headers, (await ask(["workspaces"])).user_code, ["workspaces"])).json).toMatchObject({ code: "role_required", scope: "workspaces" });
    expect((await approve(ada.headers, admin.user_code, ["admin"])).json).toEqual({ ok: true });
  });

  it("approves nothing when the token ends meanwhile", async () => {
    const ada = await member(), { headers, end } = await token(ada, "sign-ins"), { user_code, device_code } = await ask();
    hook.writing = () => end();
    expect((await approve(headers, user_code, [])).status).toBe(401);
    expect(await collect(device_code)).toEqual({ status: "pending" });
  });
});

describe("never, with every scope and every role", () => {
  it("opens or changes the artifacts and comments of somebody else, also with a reason", async () => {
    const { ada, headers } = await everything(), ben = await member(), { slug, versionId } = await library(ben.headers), path = `/api/v1/artifacts/${slug}`;
    const [{ id: siteId }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
    const thread = (await made("POST", path + "/comments", ben.headers, { scope: { siteId, versionId, entry: { kind: "main" } }, clientRequestId: randomUUID(), body: "Mine",
      anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } })).thread.id;
    const reason = { "x-management-reason": "support" };
    for (const [method, rest, data] of [["GET", ""], ["GET", "/text"], ["GET", "/versions"], ["GET", "/comments/" + thread], ["GET", "/sharing"], ["PATCH", "", { title: "Theirs" }],
      ["PATCH", `/comments/${thread}/status`, { status: "resolved", expectedRevision: 1 }], ["POST", `/comments/${thread}/messages`, { clientRequestId: randomUUID(), body: "Hello" }],
      ["PUT", "/sharing", { visibility: "public" }], ["PUT", "/tags", { tags: ["x"] }], ["DELETE", ""]] as const) {
      for (const sent of [headers, { ...headers, ...reason }]) expect([401, 403, 404], method + rest).toContain((await send(method, path + rest, sent, data)).status);
    }
    // A browser may, so the token had something to gain.
    expect((await send("GET", path, { ...ada.headers, ...reason })).status).toBe(200);
    expect((await send("GET", `${path}/comments/${thread}`, { ...ada.headers, ...reason })).status).toBe(200);
    const sites = await made("GET", "/api/v1/authorization/resources?type=site", headers);
    expect(sites.resources).toEqual([]);
  });

  it.each([{}, { "x-management-reason": "support" }] as Headers[])("gives the tools of an agent anything, with the headers %j", async extra => {
    const { ada, headers } = await everything(), ordinary = await token(ada), ben = await member(), { slug } = await library(ben.headers);
    const tool = async (sent: Headers, name: string, args = {}) => {
      const answer = await send("POST", "/mcp", { ...sent, accept: "application/json, text/event-stream" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
      expect(answer.status).toBe(200);
      return plain(answer.text.replace(/\\"token\\":\{.*?\}/, ""), {} as never);
    };
    for (const [name, args] of [["reslope_connection", {}], ["reslope_get_artifact", { slug }], ["reslope_find", { query: "survey" }], ["reslope_delete", { slug }]] as const) {
      expect(await tool({ ...headers, ...extra }, name, args), name).toEqual(await tool({ ...ordinary.headers, ...extra }, name, args));
    }
  });

  it("says whether a workspace, an artifact or a role exists that the person cannot see", async () => {
    const [ada, ben] = [await member(), await member()], key = await connected(ben);
    serverAdmins();
    await rbacQuery("INSERT INTO tenants(id,name) VALUES('studio','Studio')");
    try {
      await putTenantAdmin(rbacQuery, "studio", ben.id, true, null);
      const [{ id }] = await rbacQuery("SELECT id FROM role_bindings WHERE resource_tenant_id='studio'");
      for (const scopes of [null, "sign-ins", "workspaces", "admin", every]) {
        const { headers } = await token(ada, scopes);
        for (const [method, real, missing, data] of [
          ["GET", "/tenants/studio", "/tenants/nothing"], ["PATCH", "/tenants/studio", "/tenants/nothing", { name: "X" }],
          ["PUT", "/tenants/studio/members", "/tenants/nothing/members", { userId: ben.id, role: "admin" }],
          ["GET", "/authorization/bindings?resourceType=tenant&resourceId=studio", "/authorization/bindings?resourceType=tenant&resourceId=nothing"],
          ["DELETE", "/authorization/bindings/" + id, "/authorization/bindings/nothing", { expectedRevision: 1 }],
          ["DELETE", key.path.slice(7) + "/secret", "/artifacts/nothing/connectors/events/secret"],
        ] as const) {
          const [one, other] = [await send(method, "/api/v1" + real, headers, data), await send(method, "/api/v1" + missing, headers, data)];
          expect([real, one.status, one.text]).toEqual([real, other.status, other.text]);
          expect([403, 404]).toContain(one.status);
        }
      }
      expect(await key.stored()).toBe(true);
    } finally { await rbacQuery("DELETE FROM role_bindings WHERE resource_tenant_id='studio'"); await rbacQuery("DELETE FROM tenants WHERE id='studio'"); }
  });
});

it("lets a server administrator who does not administer the workspace in only with admin", async () => {
  const ada = await member(), path = "/api/v1/tenants/" + INIT_TENANT;
  serverAdmins(ada);
  expect(brief(await send("GET", path, (await token(ada, "workspaces")).headers))).toEqual([403, "role_required"]);
  expect((await send("GET", path, (await token(ada, "admin")).headers)).status).toBe(200);
  expect((await made("GET", "/api/v1/authorization/resources?type=tenant", (await token(ada, "workspaces")).headers)).resources).toEqual([]);
  expect((await made("GET", "/api/v1/authorization/resources?type=tenant", (await token(ada, "admin")).headers)).resources).toContainEqual(expect.objectContaining({ id: INIT_TENANT }));
});

it("takes a connector's key away only for the artifact's owner, also where others can read or edit it", async () => {
  const [ada, ben] = [await member(), await member()], { slug, path, stored } = await connected(ben), { headers } = await token(ada, every);
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, ben.headers, { visibility: "team" });
  const refused = async () => brief(await send("DELETE", path + "/secret", headers));
  expect(await refused()).toEqual([403, "role_required"]);
  const [{ id }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  await made("POST", "/api/v1/authorization/bindings", ben.headers, { resource: { type: "site", id }, subject: { type: "user", id: ada.id }, roleId: "site-admin" });
  expect(await refused()).toEqual([403, "role_required"]);
  expect(await stored()).toBe(true);
});

it("stores and approves only for the artifact's owner, and never for an app or the operator token", async () => {
  const [ada, ben] = [await member(), await member()], { path, store } = await connected(ben), { headers } = await token(ada, every);
  await made("PUT", path.replace("/connectors/events", "/sharing"), ben.headers, { visibility: "team" });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const before = await rbacQuery("SELECT * FROM site_connectors"), consent = { declarationHash: store.declarationHash };
  for (const [method, action, data] of [["PUT", "/secret", store], ["POST", "/approve", consent], ["POST", "/google", consent], ["POST", "/linear", consent]] as const) {
    expect(brief(await send(method, path + action, headers, data)), action).toEqual([403, "role_required"]);
    for (const refused of [await appToken(ben, "artifacts:read artifacts:write"), bearer("operator-of-this-test")]) {
      for (const extra of [{}, ben.headers]) expect((await send(method, path + action, { ...refused, ...extra }, data)).status, action).toBe(401);
    }
  }
  expect(await rbacQuery("SELECT * FROM site_connectors")).toEqual(before);
});

it("asks again before a maintenance job when the request took its time", async () => {
  const ada = await member();
  serverAdmins(ada);
  const { id, headers } = await token(ada, "admin"), jobs = () => rbacQuery("SELECT id FROM admin_log WHERE actor_user_id=$1", [ada.id]);
  const body = new ReadableStream({ async pull(stream) {
    await rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]);
    stream.enqueue(new TextEncoder().encode('{"task":"sweep-uploads"}'));
    stream.close();
  } }, { highWaterMark: 0 });
  const answer = await app.request(new Request(home + "/api/v1/admin/maintenance", { method: "POST", headers, body, duplex: "half" } as RequestInit));
  expect(answer.status).toBe(401);
  expect(await jobs()).toEqual([]);
  const other = await token(ada, "admin");
  await made("POST", "/api/v1/admin/maintenance", other.headers, { task: "sweep-uploads" });
  expect(await jobs()).toHaveLength(1);
});

it("needs admin to enable or disable a workspace", async () => {
  const ada = await member(), path = "/api/v1/tenants/" + INIT_TENANT;
  await administers(ada);
  const answer = await send("PATCH", path, (await token(ada, "workspaces")).headers, { disabled: false });
  expect([...brief(answer), answer.json.scope]).toEqual([403, "insufficient_scope", "admin"]);
});

/** One write of each kind: where its log entry is, and how the person loses the role for it. */
type Write = { scope: string; method: string; path: string; data?: unknown; log?: "server" | "workspace" | "artifact"; entry?: string; lose?: () => Promise<unknown> };
const writes: Record<string, (ada: Member) => Promise<Write>> = {
  "revoking a token": async ada => ({ scope: "sign-ins", method: "DELETE", path: "/me/tokens/" + (await token(ada)).id, log: "workspace" }),
  "creating a token": async () => ({ scope: "sign-ins", method: "POST", path: "/me/tokens", data: { name: "Robot" }, log: "workspace" }),
  "disconnecting an app": async ada => {
    const now = Date.now(), grantId = createId("grant");
    await insertOauthTokens([{ id: createId("refresh"), kind: "refresh", grantId, userId: ada.id, clientId: "https://notes.example.org/app.json", clientName: "Notes", scope: "artifacts:read",
      resource: home + "/api", grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000, lastUsedAt: null, revokedAt: null }]);
    return { scope: "sign-ins", method: "DELETE", path: "/me/connections/" + grantId, log: "workspace" };
  },
  "removing a connector's key": async ada => {
    const { path, slug } = await connected(ada), ben = await member();
    return { scope: "sign-ins", method: "DELETE", path: path.slice(7) + "/secret", log: "artifact", lose: () => rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug=$2", [ben.id, slug]) };
  },
  "storing a connector's key": async ada => {
    const { path, slug, store } = await connected(ada), ben = await member();
    return { scope: "connectors", method: "PUT", path: path.slice(7) + "/secret", data: { ...store, key: "provider-secret-wxyz" }, log: "artifact", entry: "site.connector.key.replaced",
      lose: () => rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug=$2", [ben.id, slug]) };
  },
  "approving a connector": async ada => {
    const { path, slug, store } = await connected(ada), ben = await member();
    await rbacQuery("UPDATE site_connectors SET state='needs_approval' WHERE site_id=(SELECT id FROM sites WHERE slug=$1)", [slug]);
    return { scope: "connectors", method: "POST", path: path.slice(7) + "/approve", data: { declarationHash: store.declarationHash }, log: "artifact", entry: "site.connector.change.approved",
      lose: () => rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug=$2", [ben.id, slug]) };
  },
  "renaming a workspace": async () => ({ scope: "workspaces", method: "PATCH", path: "/tenants/" + INIT_TENANT, data: { name: "Shared" }, log: "workspace" }),
  "changing a member": async () => ({ scope: "workspaces", method: "PUT", path: `/tenants/${INIT_TENANT}/members`, data: { userId: (await member()).id, role: "admin" }, log: "workspace" }),
  "sharing defaults": async () => ({ scope: "workspaces", method: "PUT", path: `/tenants/${INIT_TENANT}/sharing-defaults`, data: { audience: "tenant", comments: false }, log: "workspace" }),
  "viewer access": async () => ({ scope: "workspaces", method: "PUT", path: `/tenants/${INIT_TENANT}/viewer-access`, data: { viewerAccess: "edit" }, log: "workspace" }),
  "giving a role": async () => ({ scope: "workspaces", method: "POST", path: "/authorization/bindings", log: "workspace",
    data: { resource: { type: "tenant", id: INIT_TENANT }, subject: { type: "user", id: (await member()).id }, roleId: "tenant-admin" } }),
  "taking a role away": async () => {
    const ben = await member();
    await administers(ben);
    const [{ id }] = await rbacQuery("SELECT id FROM role_bindings WHERE subject_user_id=$1", [ben.id]);
    return { scope: "workspaces", method: "DELETE", path: "/authorization/bindings/" + id, data: { expectedRevision: 1 }, log: "workspace" };
  },
  "disabling an account": async () => ({ scope: "admin", method: "PATCH", path: "/admin/users/" + (await member()).id, data: { disabled: true, reason: "Left" }, log: "server" }),
  "enabling an account": async () => {
    const { id } = await member();
    await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [id]);
    return { scope: "admin", method: "PATCH", path: "/admin/users/" + id, data: { disabled: false }, log: "server" };
  },
  "a default workspace": async () => {
    const { id } = await member();
    await rbacQuery("UPDATE users SET tenant_id=NULL WHERE id=$1", [id]);
    return { scope: "admin", method: "PATCH", path: `/admin/users/${id}/tenant`, data: { tenantId: INIT_TENANT }, log: "server" };
  },
  "creating a workspace": async ada => ({ scope: "admin", method: "POST", path: "/tenants", data: { slug: "studio-" + randomBytes(4).toString("hex"), name: "Studio", adminUserId: ada.id } }),
  "taking an artifact down": async () => ({ scope: "admin", method: "PATCH", path: "/admin/artifacts/" + (await library((await member()).headers)).slug, data: { takenDown: true, reason: "Spam" }, log: "server" }),
  "deleting an artifact": async () => ({ scope: "admin", method: "DELETE", path: "/admin/artifacts/" + (await library((await member()).headers)).slug, data: { reason: "Spam" }, log: "server" }),
  "recovering an artifact": async () => {
    const { slug } = await library((await member()).headers);
    await rbacQuery("UPDATE sites SET deleted_at=1 WHERE slug=$1", [slug]);
    return { scope: "admin", method: "PATCH", path: "/admin/artifacts/" + slug, data: { deleted: false }, log: "server" };
  },
  "giving an owner": async () => {
    const ben = await member(), { slug } = await made("POST", "/api/v1/artifacts", {}, draft);
    return { scope: "admin", method: "POST", path: `/admin/artifacts/${slug}/owner`, data: { email: ben.email }, log: "server" };
  },
  settings: async () => ({ scope: "admin", method: "PUT", path: "/admin/settings", data: { values: { quotaSitesPerUser: 1000 + randomInt(100_000) } }, log: "server" }),
  "a tag group": async () => ({ scope: "admin", method: "POST", path: "/admin/tag-groups", data: { name: "team" }, log: "server" }),
  "removing a tag group": async () => {
    await rbacQuery("INSERT INTO tag_groups(name,label,position,created_at) VALUES('old','Old',9,1) ON CONFLICT DO NOTHING");
    return { scope: "admin", method: "DELETE", path: "/admin/tag-groups?name=old", log: "server" };
  },
  "a new preview key": async ada => ({ scope: "admin", method: "POST", path: "/admin/preview-key", data: { revision: (await made("GET", "/api/v1/admin/preview-key", ada.headers)).revision }, log: "server" }),
};

/** Whatever these writes could have saved. */
const state = async () => Promise.all([
  "SELECT id, revoked_at FROM publish_tokens ORDER BY id", "SELECT id, revoked_at FROM oauth_tokens ORDER BY id", "SELECT site_id, state, hint FROM site_connectors ORDER BY site_id",
  "SELECT id, name, disabled_at FROM tenants ORDER BY id", "SELECT tenant_id, user_id FROM tenant_members ORDER BY tenant_id, user_id", "SELECT id, role_id FROM role_bindings ORDER BY id",
  "SELECT * FROM sharing_defaults ORDER BY tenant_id, user_id", "SELECT * FROM tenant_viewer_access ORDER BY tenant_id", "SELECT id, tenant_id, disabled_at FROM users ORDER BY id",
  "SELECT id, owner_id, taken_down_at, deleted_at FROM sites ORDER BY id", "SELECT key, value FROM settings ORDER BY key", "SELECT name FROM tag_groups ORDER BY name",
  "SELECT revision FROM preview_secret", "SELECT id FROM admin_log ORDER BY id", "SELECT id FROM rbac_audit ORDER BY id",
].map(sql => rbacQuery(sql)));

describe.each(Object.entries(writes))("%s", (_, prepare) => {
  async function start() {
    const ada = await member();
    await administers(ada);
    await administers(await member()); // So that the last administrator is never the reason.
    serverAdmins(ada);
    const write = await prepare(ada), { headers, id, end } = await token(ada, write.scope);
    const lose = write.lose ?? (write.scope === "admin" ? async () => serverAdmins() : write.scope === "workspaces" ? () => putTenantAdmin(rbacQuery, INIT_TENANT, ada.id, false, null) : undefined);
    const ways = { role: lose, revoked: () => rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]), ended: () => end(),
      disabled: () => rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [ada.id]) };
    return { ada, id, headers, write, ways, go: () => send(write.method, "/api/v1" + write.path, headers, write.data) };
  }

  it.each(["role", "revoked", "ended", "disabled"] as const)("stops after the change of: %s, at the next request and in one already running", async way => {
    for (const running of [false, true]) {
      const { go, ways } = await start(), happens = ways[way];
      if (!happens) return; // Nobody loses the right to their own sign-ins.
      let before: unknown;
      const change = async () => { await happens(); before = await state(); };
      if (running) hook.writing = change;
      else await change();
      const answer = await go();
      expect(before, "the change came before the write").toBeDefined();
      expect([401, 403, ...(way === "role" ? [404] : [])], answer.text).toContain(answer.status);
      if (way === "ended") expect(answer.text).toContain("token_expired");
      expect(await state()).toEqual(before);
    }
  });

  it("works, and the log names the person and the token", async () => {
    const { ada, id, headers, write, go } = await start(), answer = await go();
    expect(answer.status, answer.text).toBeLessThan(300);
    const named = { id, name: "Laptop" }, secret = headers.authorization.slice(7);
    if (write.log === "server") {
      const log = await send("GET", "/api/v1/admin/log?limit=1", ada.headers);
      expect(log.json.entries).toMatchObject([{ actorKind: "user", actorUserId: ada.id, token: named }]);
      expect(log.text).not.toContain(secret);
    } else if (write.log === "workspace") {
      const log = await send("GET", "/api/v1/tenants/" + INIT_TENANT, ada.headers);
      expect(log.json.audit[0]).toMatchObject({ actor_id: ada.id, token: named });
      expect(log.text).not.toContain(secret);
    } else if (write.log === "artifact") {
      expect(await rbacQuery("SELECT actor_id, token_id FROM rbac_audit WHERE action=$1 AND actor_id=$2", [write.entry ?? "site.connector.key.removed", ada.id])).toEqual([{ actor_id: ada.id, token_id: id }]);
    }
  });
});

it("names no token for a browser", async () => {
  const ada = await member();
  await administers(ada);
  serverAdmins(ada);
  await made("PATCH", "/api/v1/tenants/" + INIT_TENANT, ada.headers, { name: "Shared" });
  await made("POST", "/api/v1/admin/tag-groups", ada.headers, { name: "browser" });
  expect((await made("GET", "/api/v1/tenants/" + INIT_TENANT, ada.headers)).audit[0].token).toBeNull();
  expect((await made("GET", "/api/v1/admin/log?limit=1", ada.headers)).entries[0].token).toBeNull();
});

/** What any token may change of its person's own artifacts, and the entry that the workspace's record gets for it. */
const own: [string, string, (headers: Headers, slug: string) => Promise<unknown>][] = [
  ["its main link", "sharing.main", (headers, slug) => made("PUT", `/api/v1/artifacts/${slug}/main-sharing`, headers, { action: "custom", policy: { audience: "login", comments: true } })],
  ["its access level", "sharing.main", (headers, slug) => made("PUT", `/api/v1/artifacts/${slug}/sharing`, headers, { visibility: "unlisted" })],
  ["who may edit", "sharing.viewer-access", (headers, slug) => made("PUT", `/api/v1/artifacts/${slug}/sharing`, headers, { viewerAccess: "edit" })],
  ["its comments", "sharing.main", (headers, slug) => made("PATCH", `/api/v1/artifacts/${slug}/comment-settings`, headers, { mainPolicy: "off" })],
  ["several main links", "sharing.main", async (headers, slug) => {
    const change = { slugs: [slug], changes: { audience: "login" } }, { snapshot, confirmation } = await made("POST", "/api/v1/me/sharing/batch", headers, change);
    await made("POST", "/api/v1/me/sharing/batch", headers, { ...change, expectedSnapshot: snapshot, confirmation });
  }],
  ["what its page may do", "site.data.declaration.change", (headers, slug) => made("POST", `/api/v1/artifacts/${slug}/versions`, headers, { ...draft, capabilities: { db: {} } })],
];
it.each(own)("names the token that changed %s, and none for a browser", async (_, action, change) => {
  const ada = await member(), { id, headers } = await token(ada);
  for (const [who, tokenId] of [[headers, id], [ada.headers, null]] as const) {
    const { slug } = await made("POST", "/api/v1/artifacts", ada.headers, draft), [site] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
    const entries = () => rbacQuery("SELECT actor_id, token_id FROM rbac_audit WHERE target_id=$1 AND action=$2", [String(site.id), action]);
    const before = (await entries()).length;
    await change(who, slug);
    expect((await entries()).length, "one entry").toBe(before + 1);
    expect(await entries()).toContainEqual({ actor_id: ada.id, token_id: tokenId });
  }
});

it("names the token that published with capabilities or with a chosen default", async () => {
  const ada = await member(), { id, headers } = await token(ada);
  await made("PUT", "/api/v1/me/sharing/preferences", ada.headers, { tenantId: INIT_TENANT, policy: { audience: "login", comments: true } });
  const { slug } = await made("POST", "/api/v1/artifacts", headers, { ...draft, capabilities: { db: {} } });
  const entries = await rbacQuery("SELECT l.action, l.actor_id, l.token_id FROM rbac_audit l JOIN sites s ON s.id=l.target_id WHERE s.slug=$1", [slug]);
  expect(new Set(entries.map(entry => entry.action))).toEqual(new Set(["sharing.main", "site.data.declaration.change"]));
  for (const entry of entries) expect(entry).toMatchObject({ actor_id: ada.id, token_id: id });
});

it("makes a token that has no powers and ends with the one that asked", async () => {
  const ada = await member(), { id, headers } = await token(ada, every);
  await rbacQuery("UPDATE publish_tokens SET expires_at=$1 WHERE id=$2", [Date.now() + 60_000, id]);
  const [{ expires_at }] = await rbacQuery("SELECT expires_at FROM publish_tokens WHERE id=$1", [id]);
  for (const access of ["full", "read"]) {
    const child = await made("POST", "/api/v1/me/tokens", headers, { name: "Robot", access, scopes: ["admin"], expiresAt: null });
    expect(child).toMatchObject({ access, expiresAt: Number(expires_at) });
    const sent = { authorization: "Bearer " + child.token };
    expect((await made("GET", "/api/v1/auth/me", sent)).token).toMatchObject({ id: child.id, access, scopes: [], expiresAt: Number(expires_at) });
    expect((await send("POST", "/api/v1/me/tokens", sent, { name: "Grandchild" })).status).toBe(403);
    await rbacQuery("UPDATE publish_tokens SET expires_at=1 WHERE id=$1", [child.id]);
    expect((await send("GET", "/api/v1/me/artifacts", sent)).status).toBe(401);
  }
  expect((await made("POST", "/api/v1/me/tokens", ada.headers, { name: "Browser" })).expiresAt).toBeNull();
});

it("records who ended which sign-in, once, and nothing for an unknown one", async () => {
  const ada = await member(), laptop = await token(ada), phone = await token(ada);
  const entries = () => rbacQuery("SELECT tenant_id, target_id, token_id, reason FROM rbac_audit WHERE actor_id=$1 AND action='token.end' ORDER BY created_at, id", [ada.id]);
  await made("DELETE", "/api/v1/me/tokens/current", laptop.headers);
  expect((await send("DELETE", "/api/v1/me/tokens/current", laptop.headers)).status).toBe(401);
  const itself = { tenant_id: INIT_TENANT, target_id: laptop.id, token_id: laptop.id, reason: '{"name":"Laptop"}' };
  expect(await entries()).toEqual([itself]);
  expect((await send("DELETE", "/api/v1/me/tokens/" + phone.id, (await member()).headers)).status).toBe(404);
  await made("DELETE", "/api/v1/me/tokens/" + phone.id, ada.headers);
  expect((await send("DELETE", "/api/v1/me/tokens/" + phone.id, ada.headers)).status).toBe(404);
  expect(await entries()).toHaveLength(2);
  expect(await entries()).toContainEqual({ ...itself, target_id: phone.id, token_id: null });
});

it("records a new owner once, with the token, and nothing false about the main link", async () => {
  const ada = await member(), ben = await member(), { id, headers } = await token(ada);
  const { slug } = await made("POST", "/api/v1/artifacts", ada.headers, draft), [site] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, ada.headers, { visibility: "unlisted" });
  await rbacQuery("DELETE FROM rbac_audit WHERE target_id=$1", [String(site.id)]);
  await made("POST", `/api/v1/artifacts/${slug}/ownership`, headers, { email: ben.email });
  expect(await rbacQuery("SELECT action, actor_id, token_id, reason FROM rbac_audit WHERE target_id=$1", [String(site.id)]))
    .toEqual([{ action: "site.owner.transfer", actor_id: ada.id, token_id: id, reason: ben.id }]);
});

it("names the owner of what the operator token publishes beside a browser session", async () => {
  const ada = await member();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-secret-for-this-test");
  await made("PUT", "/api/v1/me/sharing/preferences", ada.headers, { tenantId: INIT_TENANT, policy: { audience: "login", comments: true } });
  const { slug } = await made("POST", "/api/v1/artifacts", { ...ada.headers, ...bearer("operator-secret-for-this-test") }, draft);
  expect(await rbacQuery("SELECT l.actor_id, l.token_id FROM rbac_audit l JOIN sites s ON s.id=l.target_id WHERE s.slug=$1 AND l.action='sharing.main'", [slug]))
    .toEqual([{ actor_id: ada.id, token_id: null }]);
});
