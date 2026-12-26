import { expect, it, vi } from "vitest";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { bearer, home, member, separateAccounts } from "./fixtures/agent-account";
import { appToken, call, covered } from "./fixtures/openapi-call";
import { administers, send, serverAdmins, token, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();

const paste = { mode: "paste", title: "Survey", html: "<title>Survey</title><h1>Harbour depths</h1>" };
const elsewhere = { origin: "http://elsewhere.example.org" };
const one = "workspaces/{workspaceId}", members = one + "/members", defaults = one + "/sharing-defaults", viewers = one + "/viewer-access";

it("answers of workspace operations match their description", async () => {
  const [root, boss, user] = [await member(), await member(), await member()];
  serverAdmins(root);
  const fields = { slug: "maps", name: "Maps", adminUserId: boss.id };
  const { id } = await call("POST", "workspaces", [], { as: root, body: fields, status: 201 });
  await call("POST", "workspaces", [], { as: root, body: fields, status: 409 });
  await call("POST", "workspaces", [], { as: root, body: { ...fields, slug: "init" }, status: 400 });
  await call("POST", "workspaces", [], { as: root, headers: elsewhere, body: fields, status: 401 });
  await call("POST", "workspaces", [], { headers: (await token(root, "workspaces")).headers, body: fields, status: 403 });
  expect((await call("GET", "workspaces", [], { as: root })).tenants[0].role).toBe("platform-admin");
  expect((await call("GET", "workspaces", [], { as: user })).tenants).toHaveLength(1);
  await call("GET", "workspaces", [], { status: 401 });

  await call("PUT", members, [id], { as: boss, body: { email: user.email, role: "member" } });
  await call("PUT", members, [id], { as: boss, body: { email: user.email, role: "member" }, status: 409 });
  await call("PUT", members, [id], { as: boss, body: { email: "nobody@example.org", role: "member" }, status: 404 });
  await call("PUT", members, [id], { as: boss, body: { userId: user.id, role: "admin" } });
  await call("PUT", members, [id], { as: boss, body: { userId: user.id, role: null } });
  await call("PUT", members, [id], { as: boss, body: { userId: user.id, role: "member" }, status: 404 });
  await call("PUT", members, [id], { as: boss, body: { userId: boss.id, role: null }, status: 403 });
  await call("PUT", members, [id], { as: boss, body: { email: user.email, role: null }, status: 400 });
  await call("PUT", members, [id], { as: boss, headers: elsewhere, body: { userId: user.id, role: null }, status: 401 });
  expect((await call("GET", members, [id], { as: boss })).members).toHaveLength(1);

  await call("PATCH", one, [id], { as: boss, body: { name: "Charts" } });
  await call("PATCH", one, [id], { as: boss, body: { slug: "charts" }, status: 400 });
  await call("PATCH", one, [id], { as: boss, body: { disabled: true }, status: 401 });
  await call("PATCH", one, [id], { headers: (await token(boss, "workspaces")).headers, body: { disabled: true }, status: 403 });
  await call("PATCH", one, [id], { as: boss, headers: elsewhere, body: { name: "Depths" }, status: 401 });
  const detail = await call("GET", one, [id], { headers: (await token(boss, "workspaces")).headers });
  expect(detail.audit.some((entry: { token: unknown }) => entry.token === null)).toBe(true);
  await call("GET", one, [id], { as: user, status: 403 });
  await call("GET", one, ["absent"], { as: root, status: 404 });
  await call("GET", members, ["absent"], { as: root, status: 404 });

  await call("GET", defaults, [id], { as: boss });
  await call("PUT", defaults, [id], { as: boss, body: { audience: "tenant", comments: false } });
  await call("PUT", defaults, [id], { as: boss, body: { audience: "passcode", comments: false }, status: 400 });
  await call("PUT", defaults, [id], { as: boss, headers: elsewhere, body: { audience: "tenant", comments: false }, status: 403 });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const operator = bearer("operator-of-this-test");
  await call("GET", defaults, [id], { headers: operator, status: 401 });
  await call("GET", viewers, [id], { headers: operator, status: 401 });
  await call("GET", viewers, [id], { as: boss });
  await call("PUT", viewers, [id], { as: boss, body: { viewerAccess: "view" } });
  await call("PUT", viewers, [id], { as: boss, body: { viewerAccess: "none" }, status: 400 });
});

it("answers a connected app as described", async () => {
  const boss = await member();
  await administers(boss);
  const reader = (await appToken(boss, "artifacts:read")).headers, writer = (await appToken(boss, "artifacts:read artifacts:write")).headers;
  await call("GET", "workspaces", [], { headers: reader });
  await call("GET", one, ["init"], { headers: writer, status: 403 });
  await call("PATCH", one, ["init"], { headers: writer, body: { name: "Shared" }, status: 403 });
  await call("PUT", defaults, ["init"], { headers: reader, body: { audience: "tenant", comments: true }, status: 403 });
  await call("GET", "authorization/effective", [], { headers: reader, query: "?resourceType=tenant&resourceId=init" });
  await call("GET", "authorization/subjects", [], { headers: reader, query: "?resourceType=tenant&resourceId=init", status: 403 });
});

const bindings = "authorization/bindings", binding = bindings + "/{id}";

it("answers of authorization operations match their description", async () => {
  const [root, boss, user, colleague] = [await member(), await member(), await member(), await member()];
  serverAdmins(root);
  await administers(boss);
  const { slug } = await call("POST", "artifacts", [], { as: user, body: paste });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as: user });
  const site = { type: "site", id: siteId }, query = `?resourceType=site&resourceId=${siteId}`, tenant = "?resourceType=tenant&resourceId=init";
  const grant = { resource: site, subject: { type: "user", id: colleague.id }, roleId: "viewer" };

  const saved = await call("POST", bindings, [], { as: user, body: grant });
  expect(await call("POST", bindings, [], { as: user, body: grant })).toMatchObject({ id: saved.id });
  await call("POST", bindings, [], { as: user, body: { ...grant, roleId: "editor" }, status: 409 });
  await call("POST", bindings, [], { as: user, body: { ...grant, roleId: "tenant-admin" }, status: 400 });
  await call("POST", bindings, [], { as: user, headers: elsewhere, body: grant, status: 401 });
  await call("POST", bindings, [], { as: user, body: { ...grant, resource: { type: "site", id: "absent" } }, status: 404 });
  await call("POST", bindings, [], { as: user, body: { resource: site, subject: { type: "everyone" }, roleId: "viewer" } });
  expect((await call("GET", bindings, [], { as: user, query })).bindings.length).toBeGreaterThan(1);
  await call("GET", bindings, [], { as: boss, query: tenant });
  await call("GET", bindings, [], { as: user, status: 400 });
  await call("GET", bindings, [], { as: user, query: query + "&cursor=next", status: 400 });
  await call("GET", bindings, [], { as: colleague, query, status: 403 });
  await call("GET", bindings, [], { as: colleague, query: tenant, status: 403 });
  await call("PATCH", binding, [saved.id], { as: user, body: { roleId: "editor", expectedRevision: 9 }, status: 409 });
  await call("PATCH", binding, [saved.id], { as: user, body: { roleId: "editor" }, status: 400 });
  await call("PATCH", binding, [saved.id], { as: user, body: { roleId: "editor", expectedRevision: 1 } });

  await call("GET", "authorization/effective", [], { as: colleague, query });
  await call("GET", "authorization/effective", [], { query: tenant });
  await call("GET", "authorization/effective", [], { as: boss, query: tenant });
  await call("GET", "authorization/effective", [], { as: user, query: "?resourceType=site&resourceId=absent", status: 404 });
  expect((await call("GET", "authorization/resources", [], { as: user })).resources).toHaveLength(1);
  await call("GET", "authorization/resources", [], { as: boss, query: "?type=tenant" });
  await call("GET", "authorization/resources", [], { status: 401 });
  await call("GET", "authorization/resources", [], { headers: (await token(boss)).headers, query: "?type=tenant", status: 403 });
  await call("GET", "authorization/roles", [], { as: user, query });
  await call("GET", "authorization/roles", [], { as: user, query: query + "&subjectType=group", status: 400 });
  await call("GET", "authorization/subjects", [], { as: user, query });
  await call("GET", "authorization/subjects", [], { as: user, query: query + "&type=tenant" });

  await call("DELETE", binding, [saved.id], { as: user, body: { expectedRevision: 2 } });
  await call("DELETE", binding, [saved.id], { as: user, body: { expectedRevision: 2 }, status: 404 });
});

/** Every operation here, with the person who may use it, the scope its token needs and a body that is accepted. */
const operations = Object.entries(document.paths as Record<string, Record<string, { operationId: string; security: Record<string, string[]>[] }>>)
  .filter(([path]) => /^\/api\/v1\/(tenants|authorization)/.test(path) && !path.endsWith("/artifacts"))
  .flatMap(([path, item]) => Object.entries(item).map(([method, operation]) => ({ method: method.toUpperCase(), path, ...operation })));

it("has sent a request for every operation on workspaces and authorization", () => {
  expect(operations.filter(({ operationId }) => !covered.has(operationId)).map(({ method, path }) => method + " " + path)).toEqual([]);
});

it("names the credentials that each of these operations accepts", async () => {
  const boss = await member();
  serverAdmins(boss);
  await administers(boss);
  const { slug } = await call("POST", "artifacts", [], { as: boss, body: paste });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as: boss });
  const published: { cookie?: string } = {};
  await call("POST", "artifacts", [], { body: paste, sent: published });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const ways: Record<string, [string[], Headers]> = {
    cookie: [["DevelopmentSessionCookie"], { cookie: boss.headers.cookie }],
    token: [["UserBearer"], (await token(boss, "admin workspaces")).headers],
    operator: [["OperatorBearer"], bearer("operator-of-this-test")],
    browser: [["DevelopmentAnonymousCookie"], { cookie: published.cookie! }],
    nothing: [[], {}],
  };
  const query = `?resourceType=site&resourceId=${siteId}`;
  const bodies: Record<string, object> = {
    "POST /api/v1/tenants": { slug: "atlas", name: "Atlas", adminUserId: boss.id },
    "PATCH /api/v1/tenants/{tenantId}": { name: "Shared" },
    "PUT /api/v1/tenants/{tenantId}/members": { email: "nobody@example.org", role: "member" },
    "PUT /api/v1/tenants/{tenantId}/sharing-defaults": { audience: "tenant", comments: true },
    "PUT /api/v1/tenants/{tenantId}/viewer-access": { viewerAccess: "inherit" },
    "POST /api/v1/authorization/bindings": { resource: { type: "site", id: siteId }, subject: { type: "everyone" }, roleId: "viewer" },
    "PATCH /api/v1/authorization/bindings/{id}": { roleId: "viewer", expectedRevision: 1 },
    "DELETE /api/v1/authorization/bindings/{id}": { expectedRevision: 1 },
  };
  const found: string[] = [];
  for (const { method, path, security } of operations) {
    for (const [kind, [held, headers]] of Object.entries(ways)) {
      // A role that is there: about one that is not, everybody is told 404.
      const id = path.endsWith("{id}") ? (await call("POST", bindings, [], {
        as: boss, body: { resource: { type: "site", id: siteId }, subject: { type: "everyone" }, roleId: "viewer" } })).id : "";
      const address = path.replace("{tenantId}", "init").replace("{id}", id) + (path.startsWith("/api/v1/authorization/") ? query : "");
      const { status } = await send(method, address, { origin: home, ...headers }, bodies[method + " " + path]);
      const listed = security.some(entry => Object.keys(entry).every(scheme => held.includes(scheme)));
      if ((status !== 401 && status !== 403) !== listed) found.push([method, path, kind, status].join(" "));
    }
  }
  expect(found).toEqual([]);
}, 60_000);
