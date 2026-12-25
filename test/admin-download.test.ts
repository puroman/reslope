import { strFromU8, unzipSync } from "fflate";
import { beforeEach, expect, it, vi } from "vitest";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { rbacQuery } from "@/lib/db";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { ARCHIVE_TYPES } from "@/lib/reading/download";
import contract from "../packages/contracts/routes/account.json";
import { draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { administers, app, brief, library, made, send, serverAdmins, token, type Headers } from "./fixtures/scoped-tokens";

/** Runs in place of the next entry in the server's log. */
const log = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/db-admin", async load => {
  const real = await load<typeof import("@/lib/db-admin")>();
  return { ...real, insertAdminLog: (async entry => {
    if (log.fails) throw new Error("The log is full");
    return real.insertAdminLog(entry);
  }) as typeof real.insertAdminLog };
});
separateAccounts();
beforeEach(() => { log.fails = false; });

const why = managementReasonHeaders("Ada left: сохранить отчёт");
const entries = (slug: string) => rbacQuery(`SELECT l.actor_user_id, l.token_id, l.action, l.reason FROM admin_log l
  JOIN sites s ON s.id=l.target_id WHERE s.slug=$1 ORDER BY l.created_at`, [slug]);
const address = (slug: string) => `/api/v1/admin/artifacts/${slug}/download`;

async function get(path: string, headers: Headers) {
  __resetRateLimitForTests();
  const response = await app.request(home + path, { headers });
  return { status: response.status, version: response.headers.get("x-artifact-version"), bytes: new Uint8Array(await response.arrayBuffer()) };
}
const page = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["index.html"]);

/** A server administrator, and a private artifact of somebody else with two versions. */
async function start() {
  const [ada, ben] = [await member(), await member()], { slug, versionId } = await library(ben.headers);
  serverAdmins(ada);
  const second = await made("POST", `/api/v1/artifacts/${slug}/versions`, ben.headers, { ...draft, html: "<h1>Second</h1>" });
  return { ada, ben, slug, first: versionId, second: (second.versionId ?? second.version?.id) as string, ...await token(ada, "artifacts") };
}
const asked = async (slug: string, headers: Headers) => brief(await send("GET", address(slug), headers));

it("sends any version and records the person, the token and the reason", async () => {
  const { ada, ben, slug, first, second, id, headers } = await start();
  const types = Object.keys(contract.paths["/api/v1/admin/artifacts/{slug}/download"].get.responses[200].content);
  expect(types.sort()).toEqual(Object.values(ARCHIVE_TYPES).sort());
  const current = await get(address(slug), { ...headers, ...why }), older = await get(`${address(slug)}?version=${first}`, { ...headers, ...why });
  expect([current.status, current.version, older.status, older.version]).toEqual([200, second, 200, first]);
  expect(page(current.bytes)).toContain("Second");
  expect(page(older.bytes)).not.toContain("Second");
  const entry = { actor_user_id: ada.id, token_id: id, action: "site.download", reason: "Ada left: сохранить отчёт" };
  expect(await entries(slug)).toEqual([entry, entry]);
  const { entries: seen } = await made("GET", `/api/v1/artifacts/${slug}/admin-activity`, ben.headers);
  expect(seen).toHaveLength(2);
  expect(JSON.stringify(seen)).not.toContain(ada.id);
});

it("sends one that is taken down, and none that is deleted or in a disabled workspace", async () => {
  const { slug, headers } = await start(), sent = { ...headers, ...why };
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [slug]);
  expect((await get(address(slug), sent)).status).toBe(200);
  const before = await entries(slug);
  await rbacQuery("UPDATE sites SET deleted_at=1 WHERE slug=$1", [slug]);
  expect((await get(address(slug), sent)).status).toBe(404);
  await rbacQuery("UPDATE sites SET deleted_at=NULL WHERE slug=$1", [slug]);
  const [site] = await rbacQuery("SELECT tenant_id FROM sites WHERE slug=$1", [slug]), workspace = String(site.tenant_id);
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [workspace]);
  try { expect((await get(address(slug), sent)).status).toBe(404); }
  finally { await rbacQuery("UPDATE tenants SET disabled_at=NULL WHERE id=$1", [workspace]); }
  expect((await get(address("nothing"), sent)).status).toBe(404);
  expect(await entries(slug)).toEqual(before);
  // The record says what was asked for, so it is there although this artifact has no such version.
  const other = await library((await member()).headers);
  for (const version of ["nothing", other.versionId]) expect((await get(`${address(slug)}?version=${version}`, sent)).status, version).toBe(404);
  expect(await entries(slug)).toHaveLength(before.length + 2);
});

it("lists the versions for the same people and on the same terms, with a record", async () => {
  const { ada, ben, slug, first, second, id, headers } = await start(), sent = { ...headers, ...why };
  const list = (who: Headers, name = slug) => send("GET", `/api/v1/admin/artifacts/${name}/versions`, who);
  const { versions, currentVersionId } = (await made("GET", `/api/v1/artifacts/${slug}/versions`, ben.headers));
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [slug]);
  const answer = await list(sent);
  expect([answer.status, answer.json]).toEqual([200, { versions, currentVersionId }]);
  expect(answer.json.versions).toMatchObject([{ id: second, number: 2, current: true, official: false }, { id: first, number: 1, current: false, official: false }]);
  expect(await entries(slug)).toEqual([{ actor_user_id: ada.id, token_id: id, action: "site.versions_view", reason: "Ada left: сохранить отчёт" }]);
  expect(brief(await list(headers))).toEqual([400, "reason_required"]);
  expect((await list(sent, "nothing")).status).toBe(404);
  expect(brief(await list({ ...(await token(ada, "admin")).headers, ...why }))).toEqual([403, "insufficient_scope"]);
  // Not for an administrator of the workspace.
  await administers(ben);
  expect(brief(await list({ ...(await token(ben, "artifacts")).headers, ...why }))).toEqual([403, "role_required"]);
  expect(await entries(slug)).toHaveLength(1);
});

it("needs a usable reason, and says nothing about the artifact without one", async () => {
  const { slug, headers } = await start(), long = "x".repeat(501);
  for (const reason of [{}, { "x-management-reason": "" }, { "x-management-reason": "  " }, { "x-management-reason": long },
    { "x-management-reason": "%", "x-management-reason-encoding": "percent" }, { "x-management-reason": "support", "x-management-reason-encoding": "base64" }] as Headers[]) {
    expect(await asked(slug, { ...headers, ...reason })).toEqual([400, "reason_required"]);
    const [real, missing] = [await send("GET", address(slug), { ...headers, ...reason }), await send("GET", address("nothing"), { ...headers, ...reason })];
    expect([real.status, real.text]).toEqual([missing.status, missing.text]);
  }
  expect(await entries(slug)).toEqual([]);
});

it("serves a token only with this power and only while its person is an administrator", async () => {
  const { ada, ben, slug, id, headers } = await start(), use = async (who: Member, scopes: string | null) => asked(slug, { ...(await token(who, scopes)).headers, ...why });
  // What was approved before this power existed.
  for (const scopes of [null, "admin", "sign-ins workspaces admin"]) expect(await use(ada, scopes), String(scopes)).toEqual([403, "insufficient_scope"]);
  expect(await use(ben, "artifacts")).toEqual([403, "role_required"]);
  await administers(ben);
  expect(await use(ben, "workspaces")).toEqual([403, "insufficient_scope"]);
  expect((await get(address(slug), why)).status).toBe(401);
  serverAdmins(ben);
  expect(await asked(slug, { ...headers, ...why })).toEqual([403, "role_required"]);
  serverAdmins(ada);
  expect((await get(address(slug), { ...headers, ...why })).status).toBe(200);
  await rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]);
  expect((await get(address(slug), { ...headers, ...why })).status).toBe(401);
  expect(await entries(slug)).toHaveLength(1);
});

it("opens only the download: nothing else under /admin/, and no everyday address", async () => {
  const { slug, headers } = await start(), sent = { ...headers, ...why };
  expect((await get(address(slug), sent)).status).toBe(200);
  for (const path of ["/log", "/users", "/overview", "/artifacts", "/settings"]) expect(brief(await send("GET", "/api/v1/admin" + path, sent))).toEqual([403, "insufficient_scope"]);
  for (const path of ["", "/download", "/export", "/text", "/versions", "/sharing"]) expect((await send("GET", `/api/v1/artifacts/${slug}${path}`, sent)).status, path).toBe(404);
});

it("sends nothing if the record cannot be saved", async () => {
  const { slug, headers } = await start();
  vi.spyOn(console, "error").mockImplementation(() => {});
  log.fails = true;
  const answer = await get(address(slug), { ...headers, ...why });
  expect(answer.status).toBe(500);
  expect(answer.version).toBeNull();
  expect(strFromU8(answer.bytes.slice(0, 2))).not.toBe("PK");
});

it("also serves an administrator in the browser and the operator, with a reason", async () => {
  const { ada, slug } = await start();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
  expect((await get(address(slug), { ...ada.headers, ...why })).status).toBe(200);
  expect((await get(address(slug), { authorization: "Bearer operator", ...why })).status).toBe(200);
  expect(await asked(slug, ada.headers)).toEqual([400, "reason_required"]);
  // Both can fall into one millisecond, so in any order.
  expect(new Set((await entries(slug)).map(row => [row.actor_user_id, row.token_id].join()))).toEqual(new Set([ada.id + ",", ","]));
});
