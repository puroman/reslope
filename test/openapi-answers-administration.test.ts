import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { bearer, home, member, separateAccounts } from "./fixtures/agent-account";
import { appToken, call, covered, notOfSites } from "./fixtures/openapi-call";
import { send, serverAdmins, token, type Headers } from "./fixtures/scoped-tokens";

separateAccounts();

const paste = { mode: "paste", title: "Survey", html: "<title>Survey</title><h1>Harbour depths</h1>" };
const elsewhere = { origin: "http://elsewhere.example.org" };
const why = { "x-management-reason": "Support" };
const item = "admin/artifacts/{slug}";

it("answers of server administration match their description", async () => {
  const [root, user] = [await member(), await member()];
  serverAdmins(root);
  await call("POST", "artifacts", [], { as: user, body: paste });
  const listed = await call("GET", "admin/artifacts", [], { as: root });
  expect(listed.total).toBe(1);
  await call("GET", "admin/artifacts", [], { as: root, query: "?state=gone", status: 400 });
  await call("GET", "admin/artifacts", [], { as: user, status: 401 });
  await call("GET", "admin/artifacts", [], { headers: (await token(root)).headers, status: 403 });
  await call("GET", "admin/artifacts", [], { headers: (await appToken(root, "artifacts:read")).headers, status: 401 });

  const key = await call("GET", "admin/preview-key", [], { as: root });
  await call("POST", "admin/preview-key", [], { as: root, body: { revision: key.revision } });
  await call("POST", "admin/preview-key", [], { as: root, body: { revision: key.revision }, status: 409 });
  await call("POST", "admin/preview-key", [], { as: root, body: {}, status: 400 });

  for (const task of ["purge-deleted", "sweep-uploads", "reconcile", "expire-anonymous", "backfill-text", "prune-audit"]) {
    await call("POST", "admin/maintenance", [], { as: root, body: { task } });
  }
  await call("POST", "admin/maintenance", [], { as: root, body: { task: "prune-audit", dryRun: true }, status: 400 });
  await call("POST", "admin/reconcile", [], { as: root, query: "?dryRun=1" });
  await call("POST", "admin/reconcile", [], { as: root, query: "?dryRun=yes", status: 400 });

  await call("GET", "admin/settings", [], { as: root });
  await call("PUT", "admin/settings", [], { as: root, body: { values: { anonSiteTtlDays: "30", signInDomains: "example.org" } } });
  await call("PUT", "admin/settings", [], { as: root, body: { values: { anonSiteTtlDays: "", signInDomains: null } } });
  await call("PUT", "admin/settings", [], { as: root, body: { values: { signInDomains: ["example.org"] } }, status: 400 });
  await call("PUT", "admin/settings", [], { as: root, headers: elsewhere, body: { values: {} }, status: 401 });

  const groups = "admin/tag-groups";
  await call("GET", groups, [], { as: root });
  await call("POST", groups, [], { as: root, body: { name: "region" } });
  await call("POST", groups, [], { as: root, body: { name: "!" }, status: 400 });
  await call("DELETE", groups, [], { as: root, query: "?name=region" });
  await call("DELETE", groups, [], { as: root, query: "?name=region", status: 404 });
  await call("GET", "admin/workspaces/availability", [], { as: root, query: "?slug=atlas" });
  await call("GET", "admin/workspaces/availability", [], { as: root, query: "?slug=init", status: 400 });
});

it("answers of the management of somebody else's artifact match their description", async () => {
  const [root, user, friend] = [await member(), await member(), await member()];
  serverAdmins(root);
  const { slug } = await call("POST", "artifacts", [], { as: user, body: paste });
  const as = { ...root, headers: { ...root.headers, ...why } };
  const links = item + "/shares", link = links + "/{shareId}", grants = link + "/grants", main = item + "/main-sharing", roles = item + "/bindings";

  await call("GET", item + "/sharing", [slug], { as });
  await call("GET", item + "/sharing", [slug], { as, query: "?summary=1" });
  await call("GET", item + "/sharing", [slug], { as, query: "?panel=1" });
  await call("GET", item + "/sharing", [slug], { as: root, status: 400 });
  await call("PUT", item + "/sharing", [slug], { as, body: { visibility: "private" } });
  await call("PUT", item + "/sharing", [slug], { as, body: { viewerAccess: "view" } });
  const state = await call("GET", main, [slug], { as });
  await call("PUT", main, [slug], { as, body: { action: "custom", policy: { audience: "passcode", comments: true }, expectedRevision: state.revision } });
  await call("PUT", main, [slug], { as, body: { action: "custom", policy: { audience: "login", comments: true }, expectedRevision: 0 }, status: 409 });

  const { share } = await call("POST", links, [slug], { as, body: { policy: "people" }, status: 201 });
  await call("GET", links, [slug], { as });
  await call("PATCH", link, [slug, share.id], { as, body: { label: "Depths" } });
  await call("POST", grants, [slug, share.id], { as, body: { userId: friend.id } });
  await call("POST", grants, [slug, share.id], { as, body: { email: "later@example.org" } });
  await call("POST", grants, [slug, share.id], { as, body: {}, status: 400 });
  await call("DELETE", grants, [slug, share.id], { as, query: "?email=later@example.org" });
  await call("DELETE", link, [slug, share.id], { as });

  const role = await call("POST", roles, [slug], { as, body: { subject: { type: "everyone" }, roleId: "viewer" } });
  await call("POST", roles, [slug], { as, body: { subject: { type: "everyone" }, roleId: "editor" }, status: 409 });
  await call("GET", roles, [slug], { as });
  await call("PATCH", roles + "/{id}", [slug, role.id], { as, body: { roleId: "commenter", expectedRevision: 1 } });
  await call("DELETE", roles + "/{id}", [slug, role.id], { as, body: { expectedRevision: 1 }, status: 409 });
  await call("DELETE", roles + "/{id}", [slug, role.id], { as, body: { expectedRevision: 2 } });
  await call("DELETE", roles + "/{id}", [slug, role.id], { as, body: { expectedRevision: 2 }, status: 404 });

  const owner = item + "/owner";
  await call("POST", owner, [slug], { as: root, body: { email: friend.email }, status: 409 });
  await call("POST", owner, [slug], { as: root, body: { email: "x".repeat(5000) }, status: 413 });
  await rbacQuery("UPDATE sites SET owner_id=NULL WHERE slug=$1", [slug]);
  await call("POST", owner, [slug], { as: root, body: { email: "nobody@example.org" }, status: 404 });
  await call("POST", owner, [slug], { as: root, body: { email: friend.email, userId: friend.id } });
  expect((await call("GET", "admin/artifacts", [], { as: root })).sites[0].ownerEmail).toBe(friend.email);

  // The everyday addresses with the same answers, for the owner.
  const mine = "artifacts/{slug}";
  await call("GET", mine + "/main-sharing", [slug], { as: friend });
  await call("PUT", mine + "/main-sharing", [slug], { as: friend, body: { action: "custom", policy: { audience: "login", comments: false } } });
  const own = (await call("POST", mine + "/shares", [slug], { as: friend, body: { policy: "people" }, status: 201 })).share.id;
  await call("POST", mine + "/shares/{shareId}/grants", [slug, own], { as: friend, body: { userId: user.id } });
  await call("POST", mine + "/shares/{shareId}/grants", [slug, own], { as: friend, body: { userId: "absent" }, status: 404 });
  await call("DELETE", mine + "/shares/{shareId}/grants", [slug, own], { as: friend, query: "?userId=" + user.id });
  await call("GET", mine + "/views", [slug], { as: friend, query: "?limit=-1" });
  await call("GET", mine + "/views", [slug], { as: user, status: 403 });
});

type Operation = { operationId: string; security: Record<string, string[]>[] };
/** Those that had no answer described before; accounts, overview, log and the files have their own tests. */
const older = /\/admin\/(users|overview|log)|\/(download|versions)$|artifacts\/\{slug\}$/;
const operations = Object.entries(document.paths as Record<string, Record<string, Operation>>)
  .filter(([path]) => path.startsWith("/api/v1/admin/") && !older.test(path))
  .flatMap(([path, row]) => Object.entries(row).map(([method, operation]) => ({ method: method.toUpperCase(), path, ...operation }))).filter(notOfSites);

it("has sent a request for every operation of the administration", () => {
  expect(operations.filter(({ operationId }) => !covered.has(operationId)).map(({ method, path }) => method + " " + path)).toEqual([]);
});

it("names the credentials that each of these operations accepts", async () => {
  const root = await member();
  serverAdmins(root);
  const published: { cookie?: string } = {};
  const { slug } = await call("POST", "artifacts", [], { body: paste, sent: published });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const ways: Record<string, [string[], Headers]> = {
    cookie: [["DevelopmentSessionCookie"], { cookie: root.headers.cookie }],
    token: [["UserBearer"], (await token(root, "admin artifacts")).headers],
    operator: [["OperatorBearer"], bearer("operator-of-this-test")],
    browser: [["DevelopmentAnonymousCookie"], { cookie: published.cookie! }],
    nothing: [[], {}],
  };
  const found: string[] = [];
  for (const { method, path, security } of operations) {
    for (const [kind, [held, headers]] of Object.entries(ways)) {
      const address = path.replace("{slug}", slug).replace(/\{[^}]+\}/g, "absent");
      const { status } = await send(method, address, { origin: home, ...why, ...headers }, method === "GET" ? undefined : {});
      const listed = security.some(entry => Object.keys(entry).every(scheme => held.includes(scheme)));
      if ((status !== 401 && status !== 403) !== listed) found.push([method, path, kind, status].join(" "));
    }
  }
  expect(found).toEqual([]);
}, 60_000);
