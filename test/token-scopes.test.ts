import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getPublishToken } from "@/lib/db-accounts";
import { TOKEN_SCOPES } from "@/lib/delegation/token-scopes";
import { INIT_TENANT } from "@/lib/rbac";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps } from "./fixtures/oauth-app";
import { administers, app, brief, fill, library, made, month, send, serverAdmins, table, token, type Headers } from "./fixtures/scoped-tokens";

/** Runs once, after the first look at who is asking. */
const hook = vi.hoisted(() => ({ looked: undefined as (() => Promise<unknown>) | undefined }));
vi.mock("@/lib/session", async load => {
  const real = await load<typeof import("@/lib/session")>();
  return { ...real, resolveSession: (async (...look) => {
    const session = await real.resolveSession(...look), run = hook.looked;
    hook.looked = undefined;
    await run?.();
    return session;
  }) as typeof real.resolveSession };
});

separateAccounts();
apps();
beforeEach(() => { hook.looked = undefined; });

const ask = (data?: unknown) => send("POST", "/api/v1/device/start", {}, data);
const approve = (user_code: string, { headers }: { headers: Headers }, scopes?: unknown) => send("POST", "/api/v1/device/approve", headers, { user_code, scopes });
const poll = (device_code: string) => send("POST", "/api/v1/device/poll", {}, { device_code });
describe("asking", () => {
  it("works as before with an empty body, and for a program that only gives its name", async () => {
    for (const [data, name] of [[undefined, /^Device authorization · /], ["", /^Device authorization · /], [{ name: " reslope on ada-mac " }, /^reslope on ada-mac$/]] as const) {
      const ada = await member(), { device_code, user_code, scopes } = (await ask(data)).json;
      expect(scopes).toEqual([]);
      expect((await approve(user_code, ada)).json).toEqual({ ok: true });
      const answer = (await poll(device_code)).json;
      expect(answer).toMatchObject({ status: "approved", scopes: [], expiresAt: null });
      expect(await getPublishToken(sha256hex(answer.token))).toMatchObject({ name: expect.stringMatching(name), scopes: null, expiresAt: null });
    }
  });

  it("repeats the scopes in one order, each once", async () => {
    expect((await ask({ scopes: ["admin", "sign-ins", "admin"] })).json.scopes).toEqual(["sign-ins", "admin"]);
  });

  it.each([["artifacts:write"], ["sign-ins", "root"], ["sign-ins admin"], [""], [null], "admin", { 0: "admin" }, 1])("refuses the scopes %j", async (...scopes) => {
    const asked = scopes.length === 1 && !["artifacts:write", "sign-ins admin", "", null].includes(scopes[0] as string) ? scopes[0] : scopes;
    expect(brief(await ask({ scopes: asked }))).toEqual([400, "invalid_scope"]);
    expect(await rbacQuery("SELECT 1 FROM device_grants WHERE scopes IS NOT NULL AND scopes NOT IN ('sign-ins admin','sign-ins','workspaces','admin','sign-ins workspaces admin')")).toEqual([]);
  });

  it("takes a name of one visible line, up to 60 characters", async () => {
    for (const name of ["é".repeat(60), "🦆".repeat(60), "Ada's Mac (M4)", "מחשב"]) expect((await ask({ name })).status, name).toBe(200);
    for (const name of ["x".repeat(61), "two\nlines", "a\u2028b", "a\u0000b", "a\u001b[2Jb", "evil\u202Egnp", "a\u2066b", "a\u200Fb", "a\u200Bb", 5, ["x"]]) {
      expect(brief(await ask({ name })), JSON.stringify(name)).toEqual([400, "invalid_name"]);
    }
  });
});

describe("approving", () => {
  it("approves nothing until the powers come back exactly as they were asked for", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ada = await member();
    await administers(ada);
    const { device_code, user_code } = (await ask({ name: "reslope on ada-mac", scopes: ["workspaces", "sign-ins"] })).json;
    for (const scopes of [undefined, null, [], ["sign-ins"], ["workspaces"], [...TOKEN_SCOPES], "sign-ins workspaces", ["sign-ins", "workspaces", "root"]]) {
      const answer = await approve(user_code, ada, scopes);
      expect([answer.status, answer.json], JSON.stringify(scopes)).toEqual([409, {
        code: "confirm_scopes", name: "reslope on ada-mac", scopes: ["sign-ins", "workspaces"], expiresAt: Date.now() + month, error: expect.any(String),
      }]);
      expect((await poll(device_code)).json).toEqual({ status: "pending" });
    }
    const approvedAt = Date.now();
    expect((await approve(user_code, ada, ["workspaces", "sign-ins"])).json).toEqual({ ok: true });
    vi.setSystemTime(approvedAt + 300_000); // The end counts from the approval.
    const { token: secret, ...answer } = (await poll(device_code)).json, held = { scopes: ["sign-ins", "workspaces"], expiresAt: approvedAt + month };
    expect(answer).toMatchObject({ status: "approved", ...held });
    const headers = bearer(secret), named = { id: sha256hex(secret), name: "reslope on ada-mac", access: "full", ...held };
    expect((await send("GET", "/api/v1/auth/me", headers)).json.token).toEqual(named);
    expect((await send("GET", "/api/v1/me/tokens", ada.headers)).json.tokens).toEqual([expect.objectContaining(named)]);
    expect((await send("GET", "/api/v1/auth/me", ada.headers)).json).not.toHaveProperty("token");
  });

  it("needs the role for each power, and gives all of them or none", async () => {
    const [ada, workspace, server] = [await member(), await member(), await member()];
    await administers(workspace);
    serverAdmins(server);
    const outcome = async (user: Member, scopes: string[], headers: Headers = {}) => {
      const { device_code, user_code } = (await ask({ scopes })).json, person = { headers: { ...user.headers, ...headers } };
      const answers = [await approve(user_code, person), await approve(user_code, person, scopes)];
      const { status } = (await poll(device_code)).json;
      if (answers[1].status === 200) return status;
      expect(status).toBe("pending");
      expect(answers.map(brief)).toEqual([[403, "role_required"], [403, "role_required"]]);
      return answers[1].json.scope;
    };
    expect(await outcome(ada, ["sign-ins"])).toBe("approved");
    expect(await outcome(ada, ["sign-ins", "workspaces"])).toBe("workspaces");
    expect(await outcome(workspace, ["workspaces"])).toBe("approved");
    expect(await outcome(workspace, ["workspaces", "admin"])).toBe("admin");
    expect(await outcome(workspace, ["artifacts"])).toBe("approved");
    expect(await outcome(ada, ["artifacts"])).toBe("artifacts");
    expect(await outcome(server, ["admin"])).toBe("approved");
    expect(await outcome(server, ["admin", "artifacts"])).toBe("approved");
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    expect(await outcome(ada, ["admin"], bearer("operator"))).toBe("admin");
    await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [INIT_TENANT]);
    try { for (const scope of ["workspaces", "artifacts"]) expect(await outcome(workspace, [scope])).toBe(scope); }
    finally { await rbacQuery("UPDATE tenants SET disabled_at=NULL WHERE id=$1", [INIT_TENANT]); }
  });

  it("takes a browser session only on this site, and no token without sign-ins", async () => {
    const ada = await member();
    await administers(ada);
    serverAdmins(ada);
    const { headers } = await token(ada, TOKEN_SCOPES.join(" ")), scopes = ["sign-ins"], { device_code, user_code } = (await ask({ scopes })).json;
    for (const refused of [{}, { ...ada.headers, origin: "https://other.example" }, { cookie: ada.headers.cookie }] as Record<string, string>[]) {
      for (const confirmed of [undefined, scopes]) {
        const answer = await approve(user_code, { headers: refused }, confirmed);
        expect([answer.status, answer.text.includes("sign-ins")]).toEqual([401, false]);
      }
    }
    const without = (await token(ada, TOKEN_SCOPES.filter(name => name !== "sign-ins").join(" "))).headers;
    for (const refused of [without, { ...without, origin: home }, { ...ada.headers, ...without }])
      expect((await approve(user_code, { headers: refused }, scopes)).json).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
    expect((await poll(device_code)).json).toEqual({ status: "pending" });
    expect((await send("POST", "/api/v1/me/tokens", { ...headers, origin: home }, { name: "Another" })).status).toBe(401);
  });

  it("counts against the same limit as an ordinary approval", async () => {
    const ada = await member(), { user_code } = (await ask({ scopes: ["sign-ins"] })).json;
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    let status = 0;
    for (let n = 0; n < 50 && status !== 429; n++) {
      status = (await app.request(home + "/api/v1/device/approve", { method: "POST", headers: { ...ada.headers, "content-type": "application/json" }, body: JSON.stringify({ user_code }) })).status;
    }
    expect(status).toBe(429);
  });

  it("gives no token for an approval by a release that did not show the powers", async () => {
    const ada = await member(), { device_code, user_code } = (await ask({ scopes: ["sign-ins"] })).json;
    await rbacQuery("UPDATE device_grants SET status='approved', user_id=$1 WHERE user_code=$2", [ada.id, user_code]);
    expect((await poll(device_code)).status).toBe(400);
    expect((await send("GET", "/api/v1/me/tokens", ada.headers)).json.tokens).toEqual([]);
  });
});

/** What a program needs to sign in again, and addresses that never look at a personal token. */
const forAnybody = [
  /^\/(?:healthz|readyz|for-agents|AGENTS\.md|llms\.txt|vendor\/|\.well-known\/|oauth\/)/, /^\/v1\/access\/auth\//, /\/og-image\.png$/,
  /^\/api\/v1\/(?:instance|device\/start|device\/poll)$/,
];

describe("a token that has ended", () => {
  it("is refused with token_expired at every address, and is no longer listed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ada = await member(), items = await library(ada.headers), { headers, id } = await token(ada, "sign-ins"), end = Date.now() + month;
    vi.setSystemTime(end - 1);
    expect((await send("GET", "/api/v1/auth/me", headers)).json.token).toMatchObject({ id, expiresAt: end });
    expect((await getPublishToken(id))!.lastUsedAt).toBe(end - 1);
    vi.setSystemTime(end);
    const other: string[] = [];
    for (const { method, path } of table) {
      const answer = await send(method, fill(path, items, ada.id), headers, method === "GET" ? undefined : {});
      if (path === "/mcp" && method !== "POST") expect(answer.status).toBe(405);
      else if (answer.status !== 401 || !answer.text.includes('"token_expired"')) other.push(path);
    }
    expect(other.filter(path => !forAnybody.some(pattern => pattern.test(path)))).toEqual([]);
    const fresh = await member();
    await rbacQuery("UPDATE publish_tokens SET user_id=$1 WHERE id=$2", [fresh.id, id]);
    const { session } = fresh;
    await rbacQuery("UPDATE sessions SET expires_at=$1, absolute_expires_at=$1 WHERE id=$2", [end + 1000, session.id]);
    expect((await send("GET", "/api/v1/me/tokens", fresh.headers)).json.tokens).toEqual([]);
  });

  it("is refused when it ends during the request, and nothing is saved", async () => {
    const ada = await member(), { slug, versionId } = await library(ada.headers);
    for (const [method, path, data] of [
      ["POST", "/api/v1/artifacts", draft], ["POST", `/api/v1/artifacts/${slug}/versions?expected_version=${versionId}`, draft],
      ["PUT", `/api/v1/artifacts/${slug}/tags`, { tags: ["late"] }], ["POST", "/api/v1/notifications", {}],
      ["POST", `/api/v1/artifacts/${slug}/data/write`, { action: "set", path: "docs/late", data: {} }],
    ] as const) {
      const { headers, end } = await token(ada, "sign-ins"), count = () => rbacQuery("SELECT id FROM versions ORDER BY id");
      const before = await count();
      hook.looked = () => end();
      expect(brief(await send(method, path, headers, data)), path).toEqual([401, "token_expired"]);
      expect(await count()).toEqual(before);
    }
  });

  it("saves no folder and no pin when it ends during the request", async () => {
    const ada = await member(), { slug } = await library(ada.headers), { slug: other } = await library(ada.headers);
    const { folder } = await made("POST", "/api/v1/me/folders", ada.headers, { name: "Work" });
    await made("PUT", `/api/v1/me/pins/${slug}`, ada.headers);
    const saved = async () => [await made("GET", "/api/v1/me/folders", ada.headers), await made("GET", "/api/v1/me/pins", ada.headers)];
    const before = await saved(), file = { slug, folderId: folder.id };
    const changes = [
      ["POST", "/api/v1/me/folders", { name: "Late" }], ["PATCH", `/api/v1/me/folders/${folder.id}`, { name: "Late" }],
      ["DELETE", `/api/v1/me/folders/${folder.id}`], ["PUT", "/api/v1/me/folders/assignments", file],
      ["POST", "/api/v1/me/folders/import", { folders: [{ id: "x", name: "Late", createdAt: 1 }], assign: { [slug]: "x" } }],
      ["POST", "/api/v1/me/pins", { slugs: [other] }], ["PUT", `/api/v1/me/pins/${other}`], ["DELETE", `/api/v1/me/pins/${slug}`],
    ] as const;
    for (const [method, path, data] of changes) {
      const { headers, end } = await token(ada);
      hook.looked = () => end();
      expect(brief(await send(method, path, headers, data)), `${method} ${path}`).toEqual([401, "token_expired"]);
      expect(await saved(), `${method} ${path}`).toEqual(before);
    }
    const { headers } = await token(ada);
    for (const [method, path, data] of changes.filter(([method]) => method !== "DELETE")) await made(method, path, headers, data);
    expect(await saved()).not.toEqual(before);
  });

  it("says revoked for one that was revoked first", async () => {
    const ada = await member(), { headers, end } = await token(ada, "sign-ins");
    await made("DELETE", "/api/v1/me/tokens/current", headers);
    await end();
    expect(brief(await send("GET", "/api/v1/auth/me", headers))).toEqual([401, "token_revoked"]);
  });
});

it("names the scopes in the feature list, but not in discovery or the logs", async () => {
  const log = ["log", "info", "warn", "error"].map(level => vi.spyOn(console, level as "log").mockImplementation(() => {}));
  const ada = await member(), { device_code, user_code } = (await ask({ scopes: ["sign-ins"] })).json;
  await approve(user_code, ada, ["sign-ins"]);
  const { token: secret } = (await poll(device_code)).json;
  const again = await poll(device_code);
  expect(again.status).toBe(400);
  const seen = JSON.stringify(log.flatMap(spy => spy.mock.calls)) + again.text;
  for (const value of [secret, device_code, sha256hex(secret)]) expect(seen).not.toContain(value);
  for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    expect((await send("GET", path)).text).not.toMatch(/sign-ins|workspaces|"admin"/);
  }
  expect((await send("GET", "/api/v1/instance")).json.features).toContain("token-scopes");
});
