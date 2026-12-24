import pg from "pg";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { routes } from "../apps/api/src/http/listener";
import { inProcess, localFront } from "../apps/api/src/http/local-front";
import { applyLocalSettings } from "../apps/api/src/local-settings";
import { prepareLocalOwner } from "@/lib/application/identity/local-owner";
import { enterLocalMode } from "@/lib/config";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { getUser, setUserDisabled } from "@/lib/db-accounts";
import { PostgresStore } from "@/lib/db-postgres";
import { SqliteStore } from "@/lib/db-sqlite";
import { MIGRATIONS } from "@/lib/migrations";
import { describeRuntime } from "@/lib/runtime";
import { policy, refreshSettings } from "@/lib/settings";
import { bearer, draft, member, separateAccounts, signInEnabled } from "./fixtures/agent-account";

const origin = "http://127.0.0.1:4777";
const complete = { RESLOPE_DATA_DIR: "/tmp/library", RESLOPE_DATABASE_URL: "postgres://localhost/library" };

describe("settings", () => {
  beforeEach(() => () => enterLocalMode(false));

  it("sets private defaults and the port of the address", () => {
    const env: NodeJS.ProcessEnv = { ...complete, RESLOPE_PUBLIC_URL: "http://r7k2.localhost:4777" };
    applyLocalSettings(env);
    expect(env).toMatchObject({ RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "4777", RESLOPE_CREATE_POLICY: "login",
      RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_STORAGE_DRIVER: "local", RESLOPE_INDEXING: "off" });
    const free: NodeJS.ProcessEnv = { ...complete };
    applyLocalSettings(free);
    expect(free.RESLOPE_API_PORT).toBe("0");
  });

  it.each([
    ["RESLOPE_OIDC_ISSUER", "https://login.example.org"], ["RESLOPE_OIDC_CLIENT_SECRET", "hidden-value"],
    ["RESLOPE_EMA_TRUSTED_ISSUERS", "https://login.example.org"], ["RESLOPE_PUBLISH_API_TOKEN", "hidden-value"],
    ["RESLOPE_ADMIN_EMAILS", "a@example.org"], ["RESLOPE_CREATE_POLICY", "open"], ["RESLOPE_CREATE_POLICY", "token"],
    ["RESLOPE_DEFAULT_VISIBILITY", "public"], ["RESLOPE_API_HOST", "0.0.0.0"], ["RESLOPE_STORAGE_DRIVER", "s3"],
    ["RESLOPE_PUBLIC_URL", "https://studio.example.org"], ["RESLOPE_PUBLIC_URL", "http://127.0.0.1.example.org:4777"],
    ["RESLOPE_PUBLIC_URL", "http://localhost.example.org:4777"], ["RESLOPE_PUBLIC_URL", "http://127.0.0.1"],
    ["RESLOPE_PUBLIC_URL", "http://0.0.0.0:4777"], ["RESLOPE_API_PORT", "4777"], ["RESLOPE_DATA_DIR", "relative"],
    ["RESLOPE_DATA_DIR", " /tmp/library"], ["RESLOPE_OAUTH_DCR", "on"],
  ])("refuses %s=%s and does not repeat the value", (name, value) => {
    const env: NodeJS.ProcessEnv = { ...complete, [name]: value };
    let message = "";
    try { applyLocalSettings(env); } catch (error) { message = (error as Error).message; }
    expect(message).toContain(name);
    expect(message).not.toContain("hidden-value");
    expect(env.RESLOPE_INDEXING).toBeUndefined();
  });
});

describe("server", () => {
  separateAccounts();
  beforeEach(async () => {
    // On PostgreSQL the file shares one schema, and local mode counts every account in it.
    if (process.env.RESLOPE_DB_DRIVER === "postgres") {
      const admin = new pg.Client({ connectionString: process.env.RESLOPE_DATABASE_URL });
      await admin.connect();
      try {
        const { rows: [{ schema }] } = await admin.query("SELECT current_schema() AS schema");
        expect(schema).toMatch(/^test_/);
        await admin.query(`DROP SCHEMA "${schema}" CASCADE; CREATE SCHEMA "${schema}"`);
      } finally { await admin.end(); }
    }
    vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
    vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
    enterLocalMode();
    return () => enterLocalMode(false);
  });

  const api = routes("", new AbortController().signal);
  async function start() {
    const owner = await prepareLocalOwner();
    await owner.endEarlierSessions();
    const web = vi.fn(async () => new Response("web page"));
    const front = localFront({ origin, api: request => api.fetch(request), web, openSession: owner.open });
    const send = (path: string, init: RequestInit = {}, host = "127.0.0.1:4777") =>
      front(new Request(origin + path, { ...init, headers: { host, ...init.headers as Record<string, string> } }));
    const exchange = (proof = owner.proof, headers = {}) =>
      send("/api/v1/auth/local-session", { method: "POST", headers: { ...bearer(proof), ...headers } });
    async function enter() {
      const reply = await exchange();
      expect(reply.status).toBe(200);
      return { cookie: reply.headers.get("set-cookie")!.split(";")[0] };
    }
    const create = (headers = {}) => send("/api/v1/artifacts", {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(draft),
    });
    return { owner, web, send, exchange, enter, create };
  }

  it("answers 400 to a foreign Host on API and web paths", async () => {
    const { web, send, enter } = await start();
    const session = await enter();
    for (const host of ["evil.example", "evil.example:4777", "localhost:4777", "127.0.0.1", "127.0.0.1:4778"]) {
      for (const path of ["/api/v1/auth/me", "/mcp", "/", "/_web/entry.js", "/healthz"]) {
        expect((await send(path, { headers: session }, host)).status, host + path).toBe(400);
      }
      expect((await send("/api/v1/auth/local-session", { method: "POST" }, host)).status).toBe(400);
    }
    expect(web).not.toHaveBeenCalled();
    expect((await send("/", { headers: session })).status).toBe(200);
  });

  it("creates only with the owner's session and from its own origin", async () => {
    const { owner, enter, create } = await start();
    expect((await create({ origin })).status).toBe(401);
    expect((await create()).status).toBe(401);
    const session = await enter();
    for (const foreign of ["http://evil.example", "http://localhost:4777", "http://127.0.0.1:4778", "null"]) {
      expect((await create({ ...session, origin: foreign })).status, foreign).toBe(401);
    }
    expect((await create(session)).status).toBe(401);
    const reply = await create({ ...session, origin });
    expect(reply.status).toBe(200);
    const { slug, visibility } = await reply.json();
    expect(visibility).toBe("private");
    const [site] = await rbacQuery("SELECT u.auth_provider, u.provider_subject FROM sites s JOIN users u ON u.id=s.owner_id WHERE s.slug=$1", [slug]);
    expect(site).toMatchObject({ auth_provider: "local", provider_subject: "owner" });
    expect(owner.proof).toHaveLength(43);
  });

  it("exchanges the proof once, even when two calls race", async () => {
    const { exchange, owner } = await start();
    expect((await exchange("wrong")).status).toBe(401);
    expect((await exchange(owner.proof, { origin })).status).toBe(401);
    const statuses = (await Promise.all([exchange(), exchange()])).map(reply => reply.status);
    expect(statuses.sort()).toEqual([200, 401]);
    expect((await exchange()).status).toBe(401);
  });

  it("keeps one owner across starts and ends the sessions of the previous one", async () => {
    const first = await start(), old = await first.enter();
    const second = await start();
    const me = async (headers = {}) => (await second.send("/api/v1/auth/me", { headers })).json();
    expect((await me(old)).user).toBeNull();
    expect((await second.exchange(first.owner.proof)).status).toBe(401);
    expect(await me(await second.enter())).toMatchObject({ user: { displayName: "Owner", email: null }, localOwner: true, oidcEnabled: false, isAdmin: false });
    expect(await rbacQuery("SELECT id FROM users", [])).toHaveLength(1);
  });

  it("refuses a disabled owner", async () => {
    await start();
    const [{ id }] = await rbacQuery("SELECT id FROM users", []);
    await setUserDisabled(String(id), Date.now(), "test");
    await expect(prepareLocalOwner()).rejects.toThrow("disabled");
    expect((await getUser(String(id)))!.disabledAt).not.toBeNull();
  });

  it("refuses to open a database that holds another account", async () => {
    await member();
    await closeDbForTests();
    await expect(refreshSettings()).rejects.toThrow("other accounts");
  });

  it("keeps the owner's personal tokens across starts", async () => {
    const first = await start(), session = await first.enter();
    const reply = await first.send("/api/v1/me/tokens", { method: "POST",
      headers: { ...session, origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Terminal" }) });
    const { token } = await reply.json();
    expect((await (await start()).create(bearer(token))).status).toBe(200);
  });

  it("upgrades the owner's library, keeps what is in it and ends the earlier session", async () => {
    const older = await start(), session = await older.enter();
    const { slug } = await (await older.create({ ...session, origin })).json();
    const reply = await older.send("/api/v1/me/tokens", { method: "POST",
      headers: { ...session, origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Terminal" }) });
    const { token } = await reply.json();
    const table = async (name: string) => (await rbacQuery(`SELECT * FROM ${name}`, [])).map(row => JSON.stringify(row)).sort();
    const kept = ["versions", "publish_tokens"], before = await Promise.all(kept.map(table));
    expect(before.map(rows => rows.length)).toEqual([1, 1]);
    await closeDbForTests();

    const newer = { id: "9001-color", sql: "ALTER TABLE sites ADD COLUMN color TEXT; UPDATE sites SET color='green';" };
    const { prototype } = process.env.RESLOPE_DB_DRIVER === "postgres" ? PostgresStore : SqliteStore;
    const init = prototype.init;
    const upgraded = vi.spyOn(prototype, "init").mockImplementation(function (this: PostgresStore & SqliteStore) { return init.call(this, [...MIGRATIONS, newer]); });
    onTestFinished(() => upgraded.mockRestore());
    const { send, create } = await start();
    expect(await rbacQuery("SELECT slug,title,color FROM sites", [])).toEqual([{ slug, title: draft.title, color: "green" }]);
    expect(await Promise.all(kept.map(table))).toEqual(before);
    expect((await send("/account", { headers: session })).status).toBe(401);
    const found = await send(`/api/v1/artifacts/${slug}/grep?q=observations&in=source`, { headers: bearer(token) });
    expect(found.status).toBe(200);
    expect((await found.json()).matches).toMatchObject([{ file: "index.html", before: "<h1>Field <em>", match: "observations" }]);
    expect((await create(bearer(token))).status).toBe(200);
  });

  it("does not end the running session before the port is taken", async () => {
    const { enter, send } = await start(), session = await enter();
    await prepareLocalOwner();
    expect((await send("/account", { headers: session })).status).toBe(200);
  });

  it.each(["/api/auth/logout", "/api/v1/auth/%6cogout", "/api/auth/%6cogout"])("refuses sign-out at %s", async path => {
    const { enter, send } = await start(), session = await enter();
    expect((await send(path, { method: "POST", headers: { ...session, origin } })).status).toBe(409);
    expect((await send("/account", { headers: session })).status).toBe(200);
  });

  it("guards every spelling of the session and login routes", async () => {
    const { owner, send } = await start();
    const login = await send("/api/auth/%6cogin");
    expect([login.status, login.headers.get("location")]).toEqual([303, "/"]);
    expect((await send("/api/auth/local-session", { method: "POST", headers: bearer(owner.proof) })).status).toBe(404);
    const encoded = "/api/v1/auth/%6cocal-session";
    expect((await send(encoded, { method: "POST", headers: { ...bearer(owner.proof), origin } })).status).toBe(401);
    expect((await send(encoded, { method: "POST", headers: bearer(owner.proof) })).status).toBe(200);
    expect((await send(encoded, { method: "POST", headers: bearer(owner.proof) })).status).toBe(401);
  });

  it("stores nothing for programs that ask to sign in through the browser", async () => {
    const { send } = await start();
    const json = { "content-type": "application/json" };
    for (const path of ["/api/v1/device/start", "/api/device/start", "/oauth/register", "/oauth/%72egister", "/oauth/token"]) {
      const body = JSON.stringify({ redirect_uris: ["http://127.0.0.1:4999/callback"], client_name: "Notebook" });
      expect((await send(path, { method: "POST", headers: json, body })).status, path).toBe(404);
    }
    for (const table of ["device_grants", "oauth_clients"]) expect(await rbacQuery(`SELECT * FROM ${table}`, []), table).toHaveLength(0);
  });

  it("leaves no dead end without a session or at sign-out", async () => {
    const { web, send, enter } = await start();
    const page = await send("/account");
    expect(page.status).toBe(401);
    expect(await page.text()).toContain("Open this library from the app");
    expect(web).not.toHaveBeenCalled();
    const session = await enter();
    expect((await send("/api/v1/auth/logout", { method: "POST", headers: { ...session, origin } })).status).toBe(409);
    expect((await send("/account", { headers: session })).status).toBe(200);
    expect((await send("/api/auth/login", { headers: session })).headers.get("location")).toBe("/");
  });

  it("ignores forwarding headers", async () => {
    const { exchange } = await start();
    const reply = await exchange(undefined, { "x-forwarded-proto": "https", "x-forwarded-host": "evil.example" });
    expect(reply.headers.get("set-cookie")).toMatch(/^reslope_session=/);
    expect(reply.headers.get("set-cookie")).not.toContain("Secure");
  });

  it("ignores a create policy saved by a hosted server", async () => {
    await rbacQuery("INSERT INTO settings (scope,key,value,updated_by,updated_at) VALUES ('global','createPolicy','\"open\"',NULL,1)", []);
    await refreshSettings();
    expect(policy.createPolicy).toBe("login");
    expect((await (await start()).create()).status).toBe(401);
    enterLocalMode(false);
    expect(policy.createPolicy).toBe("open");
  });

  it("does not exist on a hosted server", async () => {
    const { owner } = await start();
    enterLocalMode(false);
    signInEnabled();
    const send = (path: string) => api.fetch(new Request(origin + path, { method: "POST", headers: bearer(owner.proof) }));
    const reply = await send("/api/v1/auth/local-session");
    expect(reply.status).toBe(404);
    expect(reply.headers.get("set-cookie")).toBeNull();
    expect((await send("/api/v1/auth/app-session")).status).toBe(401);
    signInEnabled(false);
    expect(describeRuntime().errors.join()).toContain("RESLOPE_CREATE_POLICY=login needs all three OIDC settings");
  });
});

it("stops waiting for the API when the page gives up", async () => {
  const controller = new AbortController();
  const pending = inProcess(() => new Promise<Response>(() => {}))(origin, { signal: controller.signal });
  controller.abort(new Error("gone"));
  await expect(pending).rejects.toThrow("gone");
});
