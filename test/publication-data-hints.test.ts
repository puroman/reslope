import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { GET as identity } from "@/lib/application/identity";
import { POST as openUpload } from "@/lib/application/uploads";
import { PUT as putFile } from "@/lib/application/upload-file";
import { GET as uploadStatus } from "@/lib/application/upload-status";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { approveConnectorDeclaration, readSiteConnectors } from "@/lib/site-connectors";
import { createRemoteMcpServer } from "@/lib/mcp/server";
import { runNextPackageJob } from "@/lib/package-jobs";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { getStorage } from "@/lib/storage";

const token = "publication-hints-test-token";
const root = "http://localhost";
const publication = publicationRoutes(new AbortController().signal);
const publishPath = "/api/v1/publications";
const useDb = "<script>window.claude?.use('db')</script>";
const largeJson = JSON.stringify({ records: "é".repeat(100_000) });

function request(path: string, body?: unknown, key?: string) {
  const headers = new Headers({ authorization: `Bearer ${token}` });
  if (key) headers.set("idempotency-key", key);
  if (body instanceof Uint8Array) {
    headers.set("content-type", "application/octet-stream");
    return new Request(root + path, { method: "PUT", headers, body: Buffer.from(body) });
  }
  if (body === undefined) return new Request(root + path, { headers });
  headers.set("content-type", "application/json");
  return new Request(root + path, { method: "POST", headers, body: JSON.stringify(body) });
}

async function success(response: Response | Promise<Response>, status = 200) {
  const res = await response;
  const body = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(status);
  return body;
}
const codes = (data: { dataNextSteps?: { code: string }[] }) => data.dataNextSteps?.map(step => step.code) ?? [];
const publish = (body: unknown, key?: string) => success(publication.fetch(request(publishPath, body, key)));

beforeEach(() => {
  __resetRateLimitForTests();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("reports actionable source hints on the HTTP result and on keyed replay", async () => {
  const html = `<script type="application/json">${largeJson}</script>
    <script>localStorage.setItem('sharedTasks', JSON.stringify(tasks))</script>${useDb}`;
  const key = "hint-publish-fixture";
  const saved = await publish({ html }, key);
  expect(codes(saved)).toEqual(["large_inline_json", "shared_local_storage", "missing_db_declaration"]);
  for (const hint of saved.dataNextSteps) {
    expect(hint).toMatchObject({
      tool: "reslope_guide", arguments: { topic: "data" }, message: expect.any(String),
    });
  }
  expect((await publish({ html }, key)).dataNextSteps).toEqual(saved.dataNextSteps);
});

it("ignores the exact JSON threshold, browser preferences, comments, and quoted examples", async () => {
  const exact = JSON.stringify("x".repeat(200_000 - 2));
  const html = `<!-- ${useDb} --><script type="application/json">${exact}</script>
    <script>
      localStorage.setItem("tablePreferences", JSON.stringify({ theme: "dark" }));
      localStorage.setItem("theme", "dark");
      localStorage.setItem("selectedItems", JSON.stringify([1, 2]));
      localStorage.setItem("itemsPerPage", "10");
      localStorage.setItem("state", JSON.stringify({ theme: "dark" }));
      const example = "claude.use('db')";
      // localStorage.setItem('sharedTasks', JSON.stringify(tasks));
      /* window.claude.use('db'); */
    </script>`;
  expect(codes(await publish({ html }))).toEqual([]);
  expect(codes(await publish({ html: `<script>const data = ${largeJson};</script>` }))).toEqual(["large_inline_json"]);
});

it("uses the saved declaration for runtime capability guidance", async () => {
  let saved = await publish({ html: useDb, capabilities: { db: {}, user: {} } });
  expect(codes(saved)).toEqual([]);
  saved = await publish({ slug: saved.slug, expected_version: saved.versionId, html: useDb });
  expect(codes(saved)).toEqual([]);
  expect(codes(await publish({ html: useDb.replace("claude", "reslope"), capabilities: { db: {} } }))).toEqual([]);
  expect(codes(await publish({ html: "<p>static</p>", capabilities: { assets: { upload: "admin" } } }))).toEqual(["capability_unavailable"]);
});

it("recognizes a server-side connector declaration without a db declaration", async () => {
  const capabilities = {
    connectors: {
      status: {
        type: "http", host: "status.example.com", every: "1d",
        requests: { summary: { get: "/summary", keep: ["uptime"], into: "live/status" } },
      },
    },
  };
  const result = await publish({ html: "<p>Status</p>", capabilities });
  expect(result.capabilities).toEqual(capabilities);
  expect(result.capabilityWarnings).toBeUndefined();
  expect(codes(result)).toEqual([]);
  expect(result.liveNextSteps).toMatchObject({ code: "live_setup", setupUrl: `/s/${result.slug}?panel=live` });
  expect((await publish({ html: "<p>Static</p>" })).liveNextSteps).toBeUndefined();
});

it("gives the agent a setup link and the connectors still missing a key or approval", async () => {
  const declaration = (every: "1h" | "1d") => ({
    status: {
      type: "http", host: "status.example.com", every,
      requests: { summary: { get: "/summary", keep: ["uptime"], into: "live/status" } },
    },
    metrics: {
      type: "http", host: "metrics.example.com", every,
      requests: { summary: { get: "/summary", keep: ["total"], into: "live/metrics" } },
    },
  });
  const first = await publish({ html: "<p>Status</p>" });
  let saved = await publish({ slug: first.slug, expected_version: first.versionId, html: "<p>Status</p>", capabilities: { connectors: declaration("1d") } });
  expect(saved.liveNextSteps).toEqual({
    code: "live_setup", message: expect.stringContaining("Never ask for a key in chat"),
    setupUrl: `/s/${first.slug}?panel=live`,
    connectors: [
      { name: "status", host: "status.example.com", state: "needs_key" },
      { name: "metrics", host: "metrics.example.com", state: "needs_key" },
    ],
  });
  expect(JSON.stringify(saved)).not.toMatch(/sealed|wrapped_key|"key"/);

  const site = (await getSiteBySlug(first.slug))!;
  const { declarationHash } = (await readSiteConnectors(rbacQuery, site.id))!;
  await approveConnectorDeclaration(rbacQuery, site.id, "status", "status.example.com", declarationHash);
  await rbacQuery("UPDATE site_connectors SET sealed='\\x00', state='live' WHERE site_id=$1 AND name='status'", [site.id]);
  saved = await publish({ slug: first.slug, expected_version: saved.versionId, html: "<p>Status</p>", capabilities: { connectors: declaration("1h") } });
  expect(saved.liveNextSteps.connectors).toEqual([
    { name: "status", host: "status.example.com", state: "needs_approval" },
    { name: "metrics", host: "metrics.example.com", state: "needs_key" },
  ]);

  const reviewed = (await readSiteConnectors(rbacQuery, site.id))!.declarationHash;
  await approveConnectorDeclaration(rbacQuery, site.id, "status", "status.example.com", reviewed);
  await approveConnectorDeclaration(rbacQuery, site.id, "metrics", "metrics.example.com", reviewed);
  await rbacQuery("UPDATE site_connectors SET sealed='\\x00', state='live' WHERE site_id=$1", [site.id]);
  const { liveNextSteps: done } = await publish({ slug: first.slug, expected_version: saved.versionId, html: "<p>Status</p>" });
  expect(done).toBeUndefined();
});

it("recognizes both self-publishing declarations", async () => {
  const html = '<script>window.reslope.use("self")</script>';
  expect(codes(await publish({ html, capabilities: { self: {} } }))).toEqual([]);
  expect(codes(await publish({ html, capabilities: { artifact: { publish: false } } }))).toEqual([]);
});

it("recognizes generated download declarations", async () => {
  const html = '<script>window.reslope.use("downloads")</script>';
  for (const downloads of [true, {}]) expect(codes(await publish({ html, capabilities: { downloads } }))).toEqual([]);
});

it("recognizes composer-only and full comment declarations", async () => {
  const html = '<script>window.reslope.use("comments")</script>';
  expect(codes(await publish({ html, capabilities: { comments: "composer_only" } }))).toEqual([]);
  expect(codes(await publish({ html, capabilities: { comments: {} } }))).toEqual([]);
});

it("suggests an exact data describe call when the artifact already declares db", async () => {
  const html = `<script>window.__DATA__ = ${largeJson};</script>`;
  const saved = await publish({ html, capabilities: { db: {} } });
  expect(saved.dataNextSteps).toEqual([expect.objectContaining({
    code: "large_inline_json", tool: "reslope_data_read", arguments: { action: "describe", slug: saved.slug },
  })]);
  const description = await success(publication.fetch(request(`/api/v1/artifacts/${saved.slug}/data`)));
  expect(description.collections).toEqual([]);
});

it("passes server hints through the CLI JSON and text publication outputs", async () => {
  const client = new ReslopeClient({ baseUrl: root, token, retries: 0, fetch: async (input, init) => {
    const incoming = new Request(input, init);
    return new URL(incoming.url).pathname === "/api/v1/auth/me" ? identity(incoming) : publication.fetch(incoming);
  } });
  const configDir = await mkdtemp(join(tmpdir(), "data-hints-cli-"));
  vi.stubEnv("RESLOPE_CONFIG_DIR", configDir);
  vi.stubEnv("RESLOPE_URL", root);
  vi.stubEnv("RESLOPE_TOKEN", token);
  try {
    for (const asJson of [true, false]) {
      const out: string[] = [], err: string[] = [];
      const args = [...(asJson ? ["--json"] : []), "publish", "-", "--visibility", "private",
        "--title", asJson ? "Machine output" : "Text output"];
      const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => useDb }, () => client);
      expect(code, err.join("\n")).toBe(0);
      if (asJson) expect(codes(JSON.parse(out.join("\n")))).toEqual(["missing_db_declaration"]);
      else expect(err.join("\n")).toContain('reslope_guide {"topic":"data"}');
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

it("counts the third committed whole-page replacement inside the rolling day", async () => {
  let saved = await publish({ html: "<p>initial</p>" });
  const { slug } = saved;
  const replace = (html: string) => publish({ slug, expected_version: saved.versionId, html });
  const old = await replace("<p>old</p>");
  const site = (await getSiteBySlug(slug))!;
  await rbacQuery("UPDATE audit_log SET created_at=$1 WHERE site_id=$2 AND version_id=$3", [Date.now() - 25 * 60 * 60 * 1_000, site.id, old.versionId]);
  saved = old;
  for (const html of ["<p>recent 1</p>", "<p>recent 2</p>"]) {
    saved = await replace(html);
    expect(codes(saved)).toEqual([]);
  }
  expect(codes(await publish({ slug, title: "New title" }))).toEqual([]);
  const third = await success(publication.fetch(request(`/api/v1/artifacts/${slug}/edit?expected_version=${saved.versionId}`,
    { content: "<p>recent 3</p>" })));
  expect(codes(third)).toEqual(["frequent_whole_page_updates"]);
});

it("discovers hints through MCP and returns them in both structured and text results", async () => {
  const server = createRemoteMcpServer(request("/mcp"));
  const client = new Client({ name: "publication-hints", version: "1" });
  const [remote, local] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(remote), client.connect(local)]);
  try {
    const { tools } = await client.listTools();
    expect(tools.find(tool => tool.name === "reslope_publish")?.outputSchema).toMatchObject({
      properties: { dataNextSteps: { type: "array" } },
    });
    const result = await client.callTool({ name: "reslope_publish", arguments: { html: useDb } });
    expect(result.isError).not.toBe(true);
    const text = (result.content as { text: string }[])[0].text;
    expect(result.structuredContent).toMatchObject({ dataNextSteps: JSON.parse(text).dataNextSteps });
    expect(codes(JSON.parse(text))).toEqual(["missing_db_declaration"]);
    const [hint] = JSON.parse(text).dataNextSteps;
    const guidance = await client.callTool({ name: hint.tool, arguments: hint.arguments });
    expect(guidance.isError).not.toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});

it("returns the hints only after a staged package completes", async () => {
  const opened = await success(openUpload(request("/api/v1/uploads", { package: { source: "folder" } })), 201);
  const uploadPath = `/api/v1/uploads/${opened.versionId}`;
  const put = (file: string, content: string) => putFile(request(`${uploadPath}/files/${file}`, Buffer.from(content)), {
    params: Promise.resolve({ versionId: opened.versionId, relpath: [file] }),
  });
  await success(put("index.html", '<script src="./app.js"></script>'));
  await success(put("app.js", "claude.use('db')"));
  const queued = await success(publication.fetch(request(publishPath, { upload_id: opened.versionId })), 202);
  expect(codes(queued)).toEqual([]);
  expect(await runNextPackageJob()).toBe(true);
  const completed = await success(uploadStatus(request(uploadPath), { params: Promise.resolve({ versionId: opened.versionId }) }));
  expect(completed.status).toBe("completed");
  expect(codes(completed.result)).toEqual(["missing_db_declaration"]);
});

it("keeps a committed publish successful when source inspection fails", async () => {
  const read = vi.spyOn(getStorage(), "readRange").mockRejectedValueOnce(new Error("inspection unavailable"));
  const saved = await publish({ html: useDb, capabilities: { assets: {} } });
  expect(read).toHaveBeenCalled();
  expect(saved.versionId).toBeTruthy();
  expect(codes(saved)).toEqual(["capability_unavailable"]);
});
