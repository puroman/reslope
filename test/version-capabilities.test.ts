import { afterEach, expect, it, vi } from "vitest";
import { POST as publish } from "@/lib/application/site-collection";
import { POST as update } from "@/lib/application/versions";
import * as publication from "@/lib/publication-service";
import { POST as edit } from "@/lib/application/edit";
import { POST as rollback } from "@/lib/application/rollback";
import { POST as fork } from "@/lib/application/fork";
import { GET as getSite } from "@/lib/application/site";
import { GET as exportSite } from "@/lib/application/export";
import { randomUUID } from "node:crypto";
import { unzipSync } from "fflate";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { GET as me } from "@/lib/application/identity";
import { details as tenantDetails } from "@/lib/application/account/organisations";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug, listAudit, listVersions } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import * as access from "@/lib/rbac-access";
import { putTenantAdmin } from "@/lib/role-bindings";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { currentServer } from "./fixtures/current-server";

const connectors = {
  status: {
    type: "http", host: "status.example.com", every: "1h",
    requests: { status: { get: "/summary", keep: ["uptime"], into: "live/status" } },
  },
};
const declaration = { db: { rules: [{ path: "votes", write: "admin" }], future: "kept" }, sample: [1, null], connectors };
const warnings = [
  { capability: "db", option: "future", code: "inert_option" },
  { capability: "sample", code: "inert_capability" },
];
const token = "version-capabilities-token";
function req(path: string, body?: unknown, key?: string): Request {
  const headers = new Headers({ authorization: `Bearer ${token}` });
  if (key) headers.set("idempotency-key", key);
  if (body instanceof FormData) return new Request(`http://localhost${path}`, { method: "POST", headers, body });
  if (body === undefined) return new Request(`http://localhost${path}`, { headers });
  headers.set("content-type", "application/json");
  return new Request(`http://localhost${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const sitePath = (slug: string) => `/api/v1/artifacts/${slug}`;
const declarationAction = "site.data.declaration.change";
const declarationAudits = (siteId: string) => rbacQuery(
  "SELECT actor_id,target_id,action,reason FROM rbac_audit WHERE target_id=$1 AND action=$2", [siteId, declarationAction],
);
async function success(response: Response, status = 200) {
  const data = await response.json();
  expect(response.status, JSON.stringify(data)).toBe(status);
  return data;
}
async function assertVersion(slug: string, versionId: string, capabilities: unknown, content: string) {
  const path = sitePath(slug);
  const manifest = await success(await exportSite(req(`${path}/export?version_id=${versionId}&manifest=1`), params(slug)));
  expect(manifest).toMatchObject({ versionId, files: ["index.html"] });
  expect(manifest.capabilities).toEqual(capabilities);
  const zip = await exportSite(req(`${path}/export?version_id=${versionId}`), params(slug));
  expect(zip.status).toBe(200);
  expect(zip.headers.get("x-artifact-version")).toBe(versionId);
  expect(Buffer.from(unzipSync(new Uint8Array(await zip.arrayBuffer()))["index.html"]).toString()).toBe(content);
}
afterEach(() => vi.unstubAllEnvs());

it("publishes, inherits, replaces, clears, rolls back and forks capabilities with the actual content version", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  const first = await success(await publish(req("/api/v1/artifacts", { mode: "paste", html: "<p>original</p>", capabilities: declaration })));
  expect(first.capabilityWarnings).toEqual(warnings);
  const { slug } = first;
  const path = sitePath(slug);
  const inherited = await success(await update(req(`${path}/versions?expected_version=${first.versionId}`, { mode: "paste", html: "<p>update</p>" }), params(slug)));
  const same = await success(await edit(req(`${path}/edit?expected_version=${inherited.versionId}`, {
    content: "<p>same declaration</p>",
    capabilities: { connectors, sample: [1, null], db: { future: "kept", rules: [{ write: "admin", path: "votes" }] } },
  }), params(slug)));
  const edited = await success(await edit(req(`${path}/edit?expected_version=${same.versionId}`, { content: "<p>edited</p>", capabilities: { user: {} } }), params(slug)));
  const multipart = new FormData();
  multipart.set("mode", "file");
  multipart.set("file", new File(["<p>cleared</p>"], "index.html"));
  multipart.set("capabilities", "{}");
  const cleared = await success(await update(req(`${path}/versions?expected_version=${edited.versionId}`, multipart), params(slug)));
  const restored = await success(await rollback(req(`${path}/rollback`, { versionId: first.versionId }), params(slug)));
  const sameRollback = await success(await rollback(req(`${path}/rollback`, { versionId: first.versionId }), params(slug)));
  const copied = await success(await fork(req(`${path}/fork`, {}), params(slug)));
  const details = await success(await getSite(req(path), params(slug)));
  const copyDetails = await success(await getSite(req(sitePath(copied.slug)), params(copied.slug)));
  expect(details.version).toMatchObject({ id: sameRollback.versionId, capabilities: declaration });
  expect(details.version.capabilityWarnings).toEqual(warnings);
  await assertVersion(slug, first.versionId, declaration, "<p>original</p>");
  await assertVersion(slug, inherited.versionId, declaration, "<p>update</p>");
  await assertVersion(slug, edited.versionId, { user: {} }, "<p>edited</p>");
  await assertVersion(slug, cleared.versionId, {}, "<p>cleared</p>");
  await assertVersion(slug, restored.versionId, declaration, "<p>original</p>");
  await assertVersion(copied.slug, copyDetails.version.id, declaration, "<p>original</p>");

  const sourceId = (await getSiteBySlug(slug))!.id;
  const copyId = (await getSiteBySlug(copied.slug))!.id;
  const row = (targetId: string, versionId: string, previousVersionId: string | null) => ({
    actor_id: null, target_id: targetId, action: declarationAction,
    reason: JSON.stringify({ versionId, previousVersionId, actorKind: "admin" }),
  });
  const audit = await declarationAudits(sourceId);
  expect(audit).toHaveLength(4);
  expect(audit).toEqual(expect.arrayContaining([
    row(sourceId, first.versionId, null),
    row(sourceId, edited.versionId, same.versionId),
    row(sourceId, cleared.versionId, edited.versionId),
    row(sourceId, restored.versionId, cleared.versionId),
  ]));
  expect(await declarationAudits(copyId)).toEqual([row(copyId, copyDetails.version.id, null)]);
});

it("rejects invalid connectors at publication", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  const capabilities = { connectors: { status: { ...connectors.status, host: "https://status.example.com" } } };
  const multipart = new FormData();
  multipart.set("mode", "file");
  multipart.set("file", new File(["<p>status</p>"], "index.html"));
  multipart.set("capabilities", JSON.stringify(capabilities));
  const connectorPath = ["connectors", "status", "host"];
  for (const { body, path } of [
    { body: { mode: "paste", html: "<p>status</p>", capabilities }, path: ["capabilities", ...connectorPath] },
    { body: multipart, path: connectorPath },
  ]) {
    const result = await publish(req("/api/v1/artifacts", body));
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ issues: [{ path }] });
  }
});

it("shows the attributed declaration change in the workspace audit and rolls back if the audit fails", async () => {
  const origin = "https://capability-audit.test";
  const owner = await upsertUser({ authProvider: "test", providerSubject: createId("owner") });
  const manager = await upsertUser({ authProvider: "test", providerSubject: createId("manager") });
  await putTenantAdmin(rbacQuery, "init", manager.id, true, null);
  const ownerSession = await mintSession(new Request(origin), owner.id);
  const managerSession = await mintSession(new Request(origin), manager.id);
  const post = (path: string, body: unknown) => new Request(origin + path, {
    method: "POST",
    headers: { cookie: ownerSession.cookie.split(";")[0], origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const tenantContext = { params: Promise.resolve({ workspaceId: "init" }) };
  const workspace = (cookie: string) => tenantDetails(new Request(origin + "/api/v1/tenants/init", {
    headers: { cookie: cookie.split(";")[0] },
  }), tenantContext);
  const body = { mode: "paste", html: "<p>private content</p>" };
  const created = await success(await publish(post("/api/v1/artifacts", { ...body, capabilities: {} })));
  const site = (await getSiteBySlug(created.slug))!;
  expect(await declarationAudits(site.id)).toEqual([]);
  const path = `${sitePath(created.slug)}/versions?expected_version=${created.versionId}`;
  const withDeclaration = { ...body, capabilities: { db: { future: "private configuration" } } };
  const updated = await success(await update(post(path, withDeclaration), params(created.slug)));
  const event = {
    actor_id: owner.id, target_id: site.id, action: declarationAction,
    reason: JSON.stringify({ versionId: updated.versionId, previousVersionId: created.versionId, actorKind: "user" }),
  };
  expect((await workspace(ownerSession.cookie)).status).toBe(403);
  const log = await success(await workspace(managerSession.cookie));
  expect(log.audit.filter((row: { target_id: string; action: string }) =>
    row.target_id === site.id && row.action === declarationAction,
  )).toEqual([{ ...event, created_at: expect.anything(), token: null }]);

  const committedAudit = await listAudit(site.id);
  const original = access.recordRbacAudit;
  const spy = vi.spyOn(access, "recordRbacAudit").mockImplementationOnce(async (...args) => {
    await original(...args);
    throw new Error("Audit unavailable");
  });
  const silence = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const failure = await update(post(`${sitePath(site.slug)}/versions?expected_version=${updated.versionId}`, {
      ...body, capabilities: {},
    }), params(site.slug));
    expect(failure.status).toBe(500);
    expect(spy).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
    silence.mockRestore();
  }
  expect((await getSiteBySlug(site.slug))!.currentVersionId).toBe(updated.versionId);
  expect((await listVersions(site.id)).map(version => version.id)).toEqual([updated.versionId, created.versionId]);
  expect(await listAudit(site.id)).toEqual(committedAudit);
  expect(await declarationAudits(site.id)).toEqual([event]);
});

it("rejects invalid declarations, binds retry keys to them and commits only the winning edit", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  const body = { mode: "paste", html: "<p>original</p>" };
  expect((await publish(req("/api/v1/artifacts", { ...body, capabilities: null }))).status).toBe(400);
  const key = randomUUID();
  const first = await success(await publish(req("/api/v1/artifacts", body, key)));
  const { slug } = first;
  await assertVersion(slug, first.versionId, {}, body.html);
  expect((await publish(req("/api/v1/artifacts", { ...body, capabilities: {} }, key))).status).toBe(409);
  expect(await success(await publish(req("/api/v1/artifacts", body, key)))).toEqual(first);
  const siteId = (await getSiteBySlug(slug))!.id;
  expect(await declarationAudits(siteId)).toEqual([]);

  const editPath = `${sitePath(slug)}/edit?expected_version=${first.versionId}`;
  const invalid = await edit(req(editPath, { content: "rejected", capabilities: { db: { rules: [{ path: "votes", read: "self" }] } } }), params(slug));
  expect(invalid.status).toBe(400);
  const candidates = [
    { content: "<p>first candidate</p>", capabilities: declaration },
    { content: "<p>second candidate</p>", capabilities: {} },
  ];
  const results = await Promise.all(candidates.map(body => edit(req(editPath, body), params(slug))));
  expect(results.map(response => response.status).sort()).toEqual([200, 409]);
  const winner = results.findIndex(response => response.status === 200);
  const saved = await success(results[winner]);
  await assertVersion(slug, saved.versionId, candidates[winner].capabilities, candidates[winner].content);
  expect(await declarationAudits(siteId)).toHaveLength(winner === 0 ? 1 : 0);
});

it("keeps the current declaration when an edit uses historical content", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  const first = await success(await publish(req("/api/v1/artifacts", { mode: "paste", html: "historical", capabilities: declaration })));
  const { slug } = first;
  const path = sitePath(slug);
  const cleared = await success(await edit(req(`${path}/edit?expected_version=${first.versionId}`, { content: "current", capabilities: {} }), params(slug)));
  const basedOnHistory = await success(await edit(req(`${path}/edit?expected_version=${cleared.versionId}`, {
    content: "edited from historical version", baseVersionId: first.versionId,
  }), params(slug)));
  await assertVersion(slug, basedOnHistory.versionId, {}, "edited from historical version");
});

it("inherits the policy committed while an unguarded content edit was being prepared", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  const first = await success(await publish(req("/api/v1/artifacts", { mode: "paste", html: "first", capabilities: declaration })));
  const path = sitePath(first.slug);
  const commit = publication.commitVersion;
  const interleave = vi.spyOn(publication, "commitVersion").mockImplementationOnce(async (...args) => {
    await success(await edit(req(`${path}/edit?expected_version=${first.versionId}`, {
      content: "policy change", capabilities: {},
    }), params(first.slug)));
    return commit(...args);
  });
  try {
    const last = await success(await edit(req(`${path}/edit`, { content: "unguarded edit" }), params(first.slug)));
    expect(interleave).toHaveBeenCalledTimes(2); // the unguarded edit and the one it interleaves
    await assertVersion(first.slug, last.versionId, {}, "unguarded edit");
  } finally {
    interleave.mockRestore();
  }
});

it("runs CLI publish, update, edit and export with a JSON declaration file", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  vi.stubEnv("RESLOPE_URL", "http://localhost");
  vi.stubEnv("RESLOPE_TOKEN", token);
  const dir = await mkdtemp(join(tmpdir(), "cli-capabilities-"));
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "config"));
  const page = join(dir, "index.html");
  const capabilitiesFile = join(dir, "declaration.json");
  const app = publicationRoutes(new AbortController().signal);
  const client = new ReslopeClient({ baseUrl: "http://localhost", token, retries: 0, fetch: currentServer(async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/api/v1/auth/me") return me(request);
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      return app.fetch(new Request(request.url, { method: request.method, headers: request.headers, body: await request.arrayBuffer() }));
    }
    return app.fetch(request);
  }) });
  async function cli(args: string[], expectedCode = 0, json = true) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(json ? ["--json", ...args] : args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "unused" }, () => client);
    expect(code, err.join("\n")).toBe(expectedCode);
    return expectedCode === 0 && json ? JSON.parse(out.join("\n")) : err.join("\n");
  }
  const slugGenerator = vi.spyOn(await import("@/lib/metadata-model"), "createSlug").mockReturnValueOnce("-tabcdefghij");
  try {
    await writeFile(page, "<p>published by CLI</p>");
    await writeFile(capabilitiesFile, JSON.stringify(declaration));
    const created = await cli(["publish", page, "--capabilities", capabilitiesFile, "--visibility", "private"]);
    expect(created).toMatchObject({ capabilities: declaration, capabilityWarnings: warnings });
    await writeFile(page, "<p>updated by CLI</p>");
    const updated = await cli(["update", "--expected-version", created.versionId, "--", created.slug, page]);
    await assertVersion(created.slug, updated.versionId, declaration, "<p>updated by CLI</p>");
    await writeFile(capabilitiesFile, '{"user":{}}');
    const replaced = await cli(["update", "--expected-version", updated.versionId, "--capabilities", capabilitiesFile, "--", created.slug, page]);
    await assertVersion(created.slug, replaced.versionId, { user: {} }, "<p>updated by CLI</p>");
    await writeFile(capabilitiesFile, "{}");
    await writeFile(page, "<p>edited by CLI</p>");
    const edited = await cli(["edit", "--file", "index.html", "--expected-version", replaced.versionId, "--capabilities", capabilitiesFile, "--", created.slug, page]);
    expect(await cli(["export", "--manifest", "--", created.slug])).toMatchObject({ capabilities: {}, versionId: edited.versionId });
    await assertVersion(created.slug, edited.versionId, {}, "<p>edited by CLI</p>");
    const rows = await declarationAudits((await getSiteBySlug(created.slug))!.id);
    expect(rows.map(row => JSON.parse(String(row.reason)).versionId).sort())
      .toEqual([created.versionId, replaced.versionId, edited.versionId].sort());
    const largePage = "<p>" + "x".repeat(2 * 1024 * 1024) + "</p>";
    const large = await createSite({ mode: "paste", html: largePage });
    const slug = large.site.slug;
    const updateBody = { slug, capabilities: declaration };
    expect((await app.fetch(req("/api/v1/publications", updateBody))).status).toBe(400);
    const changed = await success(await app.fetch(req("/api/v1/publications", {
      ...updateBody, expected_version: large.version.id,
    })));
    expect(changed.versionId).not.toBe(large.version.id);
    expect((await app.fetch(req("/api/v1/publications", { ...updateBody, expected_version: large.version.id }))).status).toBe(409);
    const cleared = await cli(["update", "--capabilities", capabilitiesFile, "--expected-version", changed.versionId, "--", slug]);
    await assertVersion(slug, large.version.id, {}, largePage);
    await assertVersion(slug, changed.versionId, declaration, largePage);
    await assertVersion(slug, cleared.versionId, {}, largePage);
    const fast = { connectors: { status: { ...connectors.status, every: "9m" } } };
    await writeFile(capabilitiesFile, JSON.stringify(fast));
    const warning = { capability: "connectors", option: "status", code: "connector_interval_short",
      message: expect.stringContaining("10m or longer") };
    const warned = await cli(["update", "--capabilities", capabilitiesFile, "--expected-version", cleared.versionId, "--", slug]);
    expect(warned).toMatchObject({ capabilities: fast, capabilityWarnings: [warning] });
    const advisory = await cli(["update", "--capabilities", capabilitiesFile, "--expected-version", warned.versionId, "--", slug], 0, false);
    expect(advisory).toContain("Connector \"status\" refreshes every 9m.");
    expect(advisory).toContain("connectors.run()");
    await writeFile(capabilitiesFile, "null");
    expect(await cli(["publish", page, "--capabilities", capabilitiesFile], 2)).toContain("--capabilities");
  } finally {
    slugGenerator.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});
