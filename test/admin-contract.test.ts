import { readFile } from "node:fs/promises";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { beforeEach, expect, it, vi } from "vitest";
import { connections } from "@/lib/connected-apps";
import { rbacQuery } from "@/lib/db";
import { insertAdminLog } from "@/lib/db-admin";
import { OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createSite } from "@/lib/sites";
import type { OauthToken } from "@/lib/types";
import { routes } from "../apps/api/src/http/listener";
import contract from "../packages/contracts/routes/account.json";
import { configureLogin, operator, origin, personalToken, request, signIn, workspace, type Credentials } from "./fixtures/administration";

/**
 * The administration addresses the command line uses. Answers are checked against the documented schema:
 * a new field passes, and a documented field that is missing, renamed or of another type fails.
 */
workspace("console");
beforeEach(() => {
  configureLogin();
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "desk@example.org");
});

interface Schema { $ref?: string; type?: string | string[]; required?: string[]; properties?: Record<string, Schema>; items?: Schema }
interface Parameter { name: string; schema: { type: string; default?: unknown; enum?: string[]; minimum?: number; maximum?: number; maxLength?: number } }
type Body = { content: { "application/json": { schema: Schema } } };
interface Operation { parameters?: Parameter[]; requestBody?: Body; responses: Record<string, Body> }

const app = routes("", new AbortController().signal);
const operations = {
  overview: ["GET", "/api/v1/admin/overview"], log: ["GET", "/api/v1/admin/log"], users: ["GET", "/api/v1/admin/users"],
  account: ["PATCH", "/api/v1/admin/users/{id}"], workspace: ["PATCH", "/api/v1/admin/users/{id}/workspace"],
  artifact: ["PATCH", "/api/v1/admin/artifacts/{slug}"], deletion: ["DELETE", "/api/v1/admin/artifacts/{slug}"],
} as const;
type Name = keyof typeof operations;
const names = Object.keys(operations) as Name[];
const paths = contract.paths as unknown as Record<string, Record<string, Operation>>;
const operation = (name: Name) => paths[operations[name][1]][operations[name][0].toLowerCase()];
const body = (part: Body) => part.content["application/json"].schema;

const schemas = contract.schemas as unknown as Record<string, Schema>;
const resolve = (schema: Schema): Schema => schema.$ref ? schemas[schema.$ref.split("/").pop()!] : schema;
const check = (schema: Schema, value: unknown) =>
  new AjvJsonSchemaValidator().getValidator({ ...schema, components: { schemas } } as never)(value);

interface Call { id?: string; query?: string; data?: unknown; who?: Credentials; fresh?: boolean }
async function call(name: Name, { id = "", query = "", data, who = operator, fresh = true }: Call = {}) {
  if (fresh) __resetRateLimitForTests();
  const [method, path] = operations[name];
  const response = await app.request(request(path.replace(/\{\w+\}/, id) + query, who, method, data));
  const answer = await response.json(), documented = operation(name).responses[response.status];
  expect(documented, `${name} answers ${response.status}`).toBeDefined();
  expect(check(body(documented), answer), name).toMatchObject({ valid: true });
  return { status: response.status, answer };
}
const status = async (...asked: Parameters<typeof call>) => (await call(...asked)).status;

/** Every documented field with each of its types, as `path: type`. */
function documented(schema: Schema, at = ""): string[] {
  const { type, properties, items } = resolve(schema);
  if (properties) return Object.entries(properties).flatMap(([name, field]) => documented(field, `${at}.${name}`));
  if (items) return documented(items, at + "[]");
  return [type!].flat().map(name => `${at}: ${name}`);
}
/** The same for real answers, so that a nullable field counts only once it was seen with a value. */
function seen(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap(item => seen(item, at + "[]"));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([name, field]) => seen(field, `${at}.${name}`));
  return [`${at}: ${value === null ? "null" : typeof value === "number" ? "integer" : typeof value}`];
}
function covers(name: Name, answers: unknown[]) {
  const found = new Set(answers.flatMap(answer => seen(answer)));
  expect(documented(body(operation(name).responses[200])).filter(field => !found.has(field)), `${name}: never seen`).toEqual([]);
}

/** An administrator, a disabled account with an artifact, and somebody without a name or address who never signed in. */
async function people() {
  const desk = await signIn("desk"), author = await signIn("author"), other = await signIn("other");
  const publish = async (ownerId = desk.id) => (await createSite({ mode: "paste", html: "<h1>Notes</h1>" }, { ownerId })).site.slug;
  await publish(author.id);
  await rbacQuery("UPDATE users SET email=NULL, display_name=NULL, last_login_at=NULL, tenant_id=NULL WHERE id=$1", [other.id]);
  const token = { ...await personalToken(desk.id, "admin"), "x-real-ip": "192.0.2.7" };
  const disabled = await call("account", { id: author.id, who: token, data: { disabled: true, reason: "Left" } });
  /** One accepted change for each address that makes one. */
  const changes = async () => {
    const id = await publish();
    return {
      account: { id: author.id, data: { disabled: false } }, workspace: { id: other.id, data: { tenantId: "init" } },
      artifact: { id, data: { takenDown: true, reason: "Spam" } }, deletion: { id, data: { reason: "Spam" } },
    } as Partial<Record<Name, Call>>;
  };
  return { desk, author, other, disabled, publish, changes };
}

it("answers with every documented field", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", "");
  const { author, other, disabled, publish } = await people();
  const enabled = await call("account", { id: author.id, data: { disabled: false } });
  covers("account", [disabled.answer, enabled.answer]);
  await call("account", { id: author.id, data: { disabled: true, reason: "Left" } });
  const joined = await call("workspace", { id: other.id, data: { tenantId: "init" } });
  covers("workspace", [joined.answer]);
  const id = await publish();
  const states = [await call("artifact", { id, data: { takenDown: true, reason: "Spam" } }), await call("deletion", { id, data: { reason: "Spam" } }),
    await call("artifact", { id, data: { deleted: false } }), await call("artifact", { id, data: { takenDown: false } })];
  covers("artifact", states.map(({ answer }) => answer));
  expect(states.map(({ answer: { site } }) => [site.takenDownReason, site.deletedAt !== null])).toEqual([["Spam", false], ["Spam", true], ["Spam", false], [null, false]]);
  // Its answer has the same schema, but deletedAt is null only if somebody recovers the artifact at that moment.
  covers("deletion", [states[1].answer, (await call("deletion", { id: await publish(), data: { reason: "Spam" } })).answer, states[3].answer]);
  await rbacQuery("UPDATE users SET tenant_id=NULL WHERE id=$1", [other.id]);
  covers("users", [(await call("users")).answer]);
  covers("log", [(await call("log")).answer]);
  // A misspelled driver is an error in the setup, not in the running test.
  vi.stubEnv("RESLOPE_STORAGE_DRIVER", "tape");
  const { answer } = await call("overview");
  covers("overview", [answer]);
  expect(answer.overview).toMatchObject({ users: 3, disabledUsers: 1, sites: 2, anonymousSites: 0, takenDownSites: 0, deletedSites: 1 });
});

it.each(names)("%s: a new field passes; a missing or retyped one fails", async name => {
  const { changes } = await people();
  const { answer } = await call(name, (await changes())[name]);
  const schema = body(operation(name).responses[200]);
  const verdict = (change: (object: Record<string, unknown>, field: string) => void, field: string, key: string[]) => {
    const copy = structuredClone(answer);
    change(key.reduce((value, step) => value[step], copy), field);
    return check(schema, copy).valid;
  };
  let fields = 0;
  const visit = (part: Schema, key: string[]) => {
    const { properties, items } = resolve(part);
    if (items && properties === undefined) return visit(items, [...key, "0"]);
    if (!properties) return;
    expect(verdict(object => { object.added = 1; }, "", key)).toBe(true);
    for (const [field, inner] of Object.entries(properties)) {
      fields++;
      expect(verdict((object, name) => { delete object[name]; }, field, key), "without " + field).toBe(false);
      expect(verdict((object, name) => { object[name] = { other: 1 }; }, field, key), field + " of another type").toBe(false);
      visit(inner, [...key, field]);
    }
  };
  visit(schema, []);
  expect(fields).toBeGreaterThan(1);
});

it.each(["log", "users"] as const)("%s: takes each parameter up to its documented limit", async name => {
  const { parameters = [] } = operation(name);
  expect(parameters.length).toBeGreaterThan(1);
  if (name === "users") expect((await call(name)).answer.limit).toBe(parameters.find(({ name: key }) => key === "limit")!.schema.default);
  for (const { name: key, schema: { enum: choices, minimum, maximum, maxLength } } of parameters) {
    const allowed = [...choices ?? [], minimum, maximum, maxLength && "x".repeat(maxLength)].filter(value => value !== undefined);
    const refused = [choices && "other", minimum !== undefined && minimum - 1, maximum && maximum + 1, maxLength && "x".repeat(maxLength + 1)]
      .filter(value => value !== undefined && value !== false);
    expect([allowed.length, refused.length], key).not.toContain(0);
    for (const value of allowed) expect(await status(name, { query: `?${key}=${value}` }), `${key}=${value}`).toBe(200);
    for (const value of refused) expect(await status(name, { query: `?${key}=${value}` }), `${key}=${value}`).toBe(400);
  }
});

it("limits how often each address can be asked, except for the default workspace", async () => {
  for (const [key, value] of [["", "on"], ["_BURST", "1"], ["_PER_MIN", "1"]]) vi.stubEnv("RESLOPE_RATE_LIMIT" + key, value);
  for (const name of names) {
    const asked = { id: "nobody", data: operations[name][0] === "GET" ? undefined : {} };
    await status(name, asked);
    const again = await call(name, { ...asked, fresh: false });
    expect(again.status, name).toBe(name === "workspace" ? 400 : 429);
  }
});

it("filters, sorts and pages as documented", async () => {
  const { desk, author, other } = await people();
  const ids = async (query: string) => (await call("users", { query })).answer.users.map((user: { id: string }) => user.id);
  expect(await ids("?q=AUTHOR@")).toEqual([author.id]);
  expect(await ids("?disabled=1")).toEqual([author.id]);
  await rbacQuery("UPDATE users SET last_login_at=$2 WHERE id=$1", [desk.id, Date.now() + 1000]);
  for (const query of ["", "?sort=recent"]) expect(await ids(query)).toEqual([desk.id, author.id, other.id]);
  for (const sort of ["storage", "sites"]) expect((await ids("?sort=" + sort))[0], sort).toBe(author.id);
  expect(await ids("?limit=1&offset=1")).toEqual([author.id]);
  expect((await call("users", { query: "?limit=1" })).answer.total).toBe(3);
  expect((await call("users", { query: "?offset=3" })).answer).toMatchObject({ users: [], total: 0 });

  const entry = { actorKind: "system", actorUserId: null, action: "maintenance.reconcile", targetKind: "system", targetId: "reconcile", reason: null, ip: null } as const;
  for (let n = 0; n <= 100; n++) await insertAdminLog({ ...entry, id: "adm_" + n, createdAt: n });
  const entries = async (query = "") => (await call("log", { query })).answer.entries;
  expect(await entries()).toHaveLength(100);
  expect((await call("overview")).answer.recent).toHaveLength(20);
  expect((await entries("?limit=2")).map((row: { targetId: string }) => row.targetId)).toEqual([author.id, "reconcile"]);
  expect((await entries("?target=reconcile&limit=1"))[0].createdAt).toBe(100);
  expect(await entries("?target=reconcil")).toEqual([]);
});

it("takes the documented bodies and refuses others", async () => {
  const { author, other, publish } = await people(), slug = await publish();
  const send = async (name: Name, id: string, data: unknown) => {
    const fits = check(body(operation(name).requestBody!), data).valid;
    return [fits, await status(name, { id, data })];
  };
  expect(await send("account", author.id, { disabled: false })).toEqual([true, 200]);
  expect(await send("account", author.id, { disabled: true, reason: "x".repeat(500) })).toEqual([true, 200]);
  expect(await send("workspace", other.id, { tenantId: "init" })).toEqual([true, 200]);
  for (const data of [{}, { reason: "Left" }, { disabled: "true", reason: "Left" }, { disabled: false, reason: "x".repeat(501) }, { disabled: false, reason: 1 }]) {
    expect(await send("account", author.id, data), JSON.stringify(data).slice(0, 60)).toEqual([false, 400]);
  }
  for (const data of [{}, { tenantId: "" }, { tenantId: 1 }, { tenantId: "x".repeat(201) }, { tenantId: "init", reason: "Moved" }]) {
    expect(await send("workspace", other.id, data), JSON.stringify(data).slice(0, 60)).toEqual([false, 400]);
  }
  for (const data of [{}, { reason: "Spam" }, { takenDown: 1, reason: "Spam" }, { deleted: true, reason: "Spam" }, { takenDown: true, reason: "x".repeat(501) }]) {
    expect(await send("artifact", slug, data), JSON.stringify(data).slice(0, 60)).toEqual([false, 400]);
  }
  for (const data of [{}, { reason: "" }, { reason: 1 }, { reason: "x".repeat(501) }]) {
    expect(await send("deletion", slug, data), JSON.stringify(data).slice(0, 60)).toEqual([false, 400]);
  }
  // What only the server can tell.
  for (const data of [{ takenDown: true }, { takenDown: false }, { deleted: false }]) expect(await send("artifact", slug, data)).toEqual([true, 400]);
  expect(await send("deletion", slug, { reason: "x".repeat(500) })).toEqual([true, 200]);
  expect(await send("deletion", slug, { reason: "Spam" })).toEqual([true, 400]);
  for (const id of [slug, "nothing"]) expect(await send("artifact", id, { takenDown: true, reason: "Spam" })).toEqual([true, 400]);
  expect(await send("artifact", slug, { deleted: false, reason: "x".repeat(500) })).toEqual([true, 200]);
  expect(await send("account", other.id, { disabled: true })).toEqual([true, 400]);
  expect(await send("account", other.id, { disabled: false })).toEqual([true, 400]);
  expect(await send("account", "nobody", { disabled: true, reason: "Left" })).toEqual([true, 400]);
  expect(await send("workspace", "nobody", { tenantId: "init" })).toEqual([true, 400]);
  for (const tenantId of ["unknown", "anonymous"]) expect(await send("workspace", other.id, { tenantId })).toEqual([true, 400]);
});

it("serves the operator token and administrators in the browser, and nobody else", async () => {
  const { desk, author, changes: prepare } = await people();
  const member = await signIn("member");
  let changes = await prepare();
  const asked = (name: Name, who: Credentials) => status(name, { ...changes[name], who });
  const { cookie } = desk.headers;
  for (const name of names) {
    for (const who of [{}, member.headers]) expect(await asked(name, who), name + " " + Object.keys(who)).toBe(401);
    for (const [id, scopes, code] of [[member.id, null, "insufficient_scope"], [desk.id, null, "insufficient_scope"],
      [desk.id, "sign-ins workspaces", "insufficient_scope"], [member.id, "admin", "role_required"]] as const) {
      const refused = await call(name, { ...changes[name], who: await personalToken(id, scopes) });
      expect([refused.status, refused.answer.code, refused.answer.scope], name).toEqual([403, code, "admin"]);
    }
    const write = name in changes;
    expect(await asked(name, { cookie }), name + " without Origin").toBe(write ? 401 : 200);
    expect(await asked(name, { cookie, origin: "https://elsewhere.example" }), name + " from another site").toBe(write ? 401 : 200);
    expect(await asked(name, { cookie, origin }), name).toBe(200);
  }
  // Tokens of an administrator's apps, and one that nobody has.
  const app = { authorization: "Bearer " + OAUTH_ACCESS_TOKEN_PREFIX + "fixture" }, unknown = { authorization: "Bearer ahp_unknown" };
  const access = vi.spyOn(connections, "access");
  for (const name of names) {
    access.mockResolvedValue({ id: "app", userId: desk.id, scope: "artifacts:read artifacts:write" } as OauthToken);
    expect(await asked(name, app), name).toBe(401);
    access.mockResolvedValue({ id: "app", userId: desk.id, scope: "artifacts:read" } as OauthToken);
    expect(await asked(name, app), name).toBe(name in changes ? 403 : 401);
    expect(await asked(name, unknown), name).toBe(401);
  }
  expect((await call("account", { ...changes.account, who: app })).answer.code).toBe("insufficient_scope");
  await call("account", { id: author.id, data: { disabled: true, reason: "Left" } });
  changes = await prepare();
  for (const name of names) expect(await asked(name, operator), name).toBe(200);
  await call("account", { id: author.id, data: { disabled: true, reason: "Left" } });
  changes = await prepare();
  const token = await personalToken(desk.id, "admin");
  for (const name of names) expect(await asked(name, token), name).toBe(200);
});

it("names every documented field and parameter in docs/API.md", async () => {
  const text = await readFile(new URL("../docs/API.md", import.meta.url), "utf8");
  const section = text.split("\n## ").find(part => part.startsWith("Administer a server\n"))!;
  const fields = names.flatMap(name => {
    const { parameters = [], responses, requestBody } = operation(name);
    const request = requestBody ? documented(body(requestBody)) : [];
    return [...parameters.filter(({ name }) => name !== "id" && name !== "slug").map(({ name }) => name),
      ...[...documented(body(responses[200])), ...request].flatMap(field => field.split(": ")[0].split(".").slice(1).map(part => part.replace("[]", "")))];
  });
  const missing = [...new Set(fields)].filter(field => !section.includes("`" + field) && !section.includes(`"${field}"`));
  expect(missing).toEqual([]);
});
