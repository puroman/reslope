import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { batchImport } from "../src/data-import.js";
import type { DataSet } from "../src/data-contract.js";

const base = "https://example.test/mounted";
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "artifact-cli-data-"));
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "config"));
  vi.stubEnv("RESLOPE_TOKEN", "fixture-token");
  vi.stubEnv("RESLOPE_TENANT", "");
  vi.stubEnv("RESLOPE_SHARE_TOKEN", "");
  vi.stubEnv("LC_ALL", "");
  vi.stubEnv("LC_MESSAGES", "");
  vi.stubEnv("LANG", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function cli(args: string[], send: typeof fetch, input = "", json = true) {
  const out: string[] = [], err: string[] = [];
  const code = await run(["--base", base, ...(json ? ["--json"] : []), "data", ...args], {
    out: line => out.push(line), err: line => err.push(line), stdin: async () => input,
  }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  return { code, out, err };
}

it("uses English for data help, human output and diagnostics while preserving JSON and request fields", async () => {
  const query = ["query", "slug", "docs", "--as", "view"];
  const cursor = "opaque{cursor}";
  const doc = { path: "docs/one", data: { title: "Document not found." }, version: 1 };
  const send: typeof fetch = async (url, opts) => {
    expect(new URL(String(url)).pathname).toBe("/mounted/api/v1/artifacts/slug/data/read");
    const body = JSON.parse(String(opts?.body));
    if (body.action === "get") return Response.json({ document: null });
    expect(body).toEqual({ action: "query", path: "docs", as_level: "view" });
    return Response.json({ documents: [doc], cursor });
  };
  const englishHelp = await cli(["query", "--help"], send);
  expect(englishHelp.out.join("\n")).toContain("Query documents within a collection");
  expect((await cli(query, send, "", false)).err).toEqual([`Next page: --cursor ${cursor}`]);
  const englishJson = await cli(query, send);
  expect(JSON.parse(englishJson.out[0])).toEqual({ documents: [doc], cursor });

  vi.stubEnv("LANG", "en_US.UTF-8");
  vi.stubEnv("LC_MESSAGES", "zh_CN.UTF-8");
  const help = await cli(["query", "--help"], send);
  expect(help.out.join("\n")).toContain("Usage: reslope data query");
  expect(help.out.join("\n")).toContain("Query documents within a collection");
  expect(help.out.join("\n")).toMatch(/--as <level>\s+narrow your data access/);
  expect((await cli(query, send, "", false))).toEqual({
    code: 0, out: [JSON.stringify(doc)], err: [`Next page: --cursor ${cursor}`],
  });
  expect(await cli(query, send)).toEqual(englishJson);
  expect((await cli(["get", "slug", "docs/missing"], send, "", false)).out).toEqual(["Document not found."]);
  expect(await cli(["import", "slug", "docs", "-", "--id-field", "id"], send, '{"id":"one"}\ninvalid'))
    .toMatchObject({ code: 2, err: [expect.stringContaining("Line 2 must contain valid JSON.")] });
  expect(await cli(["export", "slug", "--format", "json"], send))
    .toMatchObject({ code: 2, err: [expect.stringContaining("JSON export requires --collection")] });

  vi.stubEnv("LC_ALL", "C");
  expect((await cli(["get", "slug", "docs/missing"], send, "", false)).out).toEqual(["Document not found."]);
});

it("prints partial import diagnostics in English and keeps the server's error text", async () => {
  vi.stubEnv("LANG", "zh-CN");
  const rows = JSON.stringify(Array.from({ length: 51 }, (_, id) => ({ id })));
  let batches = 0;
  const serverError = "Document version does not match if_version.";
  const result = await cli(["import", "slug", "docs", "-", "--id-field", "id"], async (_url, opts) => {
    const body = JSON.parse(String(opts?.body));
    if (body.action === "list") return Response.json({ documents: [], cursor: null });
    if (++batches === 2) return Response.json({ error: serverError, current_version: 81 }, { status: 409 });
    return Response.json({ generation: 9, writes: body.writes.map(({ path }: DataSet) => ({ path })) });
  }, rows, false);
  expect(result).toEqual({
    code: 5, out: [], err: [
      "50 documents confirmed in 1 batches, 0 unchanged.",
      "Batch 1: 50 documents, generation 9.",
      "Batch 2 was not confirmed. Check the current data before restarting the import.",
      `error 409: ${serverError} (current document version 81)`,
    ],
  });
});

it("lists retained snapshots and requires a current-generation guard to restore", async () => {
  const send = vi.fn<typeof fetch>(async (url, opts) => {
    const endpoint = new URL(String(url));
    if (endpoint.pathname.endsWith("/data/snapshots")) {
      expect(opts?.method).toBe("GET");
      return Response.json({ generation: 8, snapshots: [{ generation: 8, updated_at: 2 }, { generation: 3, updated_at: 1 }] });
    }
    expect(endpoint.pathname).toBe("/mounted/api/v1/artifacts/slug/data/restore");
    expect(endpoint.searchParams.get("version_id")).toBe("served");
    expect(endpoint.searchParams.get("as_level")).toBe("admin");
    expect(opts?.method).toBe("POST");
    expect(JSON.parse(String(opts?.body))).toEqual({ generation: 3, if_generation: 8 });
    return Response.json({ generation: 9, restored_from: 3, updated_at: 3 });
  });
  expect((await cli(["restore", "--help"], send)).out.join("\n")).toContain("--if-generation <n>");
  expect((await cli(["restore", "slug", "3"], send)).code).toBe(2);
  expect((await cli(["restore", "slug", "3", "--if-generation", "0"], send)).code).toBe(2);
  expect(send).not.toHaveBeenCalled();
  expect(JSON.parse((await cli(["snapshots", "slug"], send)).out[0])).toMatchObject({
    generation: 8, snapshots: [{ generation: 8 }, { generation: 3 }],
  });
  vi.stubEnv("LANG", "zh-CN");
  const restored = await cli(["restore", "slug", "3", "--if-generation", "8", "--version-id", "served", "--as", "admin"], send, "", false);
  expect(restored).toEqual({ code: 0, out: ["Restored data generation 3 as 9"], err: [] });
});

it("chunks a JSON-array import at 50 and reports exact confirmed batches when a later one fails", async () => {
  const file = join(dir, "rows.json");
  await writeFile(file, JSON.stringify(Array.from({ length: 51 }, (_, index) => ({ id: index, score: index }))));
  const sent: DataSet[][] = [];
  const result = await cli(["import", "slug", "docs", file, "--id-field", "id", "--version-id", "served"], async (url, opts) => {
    const req = new Request(url, opts);
    expect(req.headers.get("authorization")).toBe("Bearer fixture-token");
    expect(new URL(req.url).searchParams.get("version_id")).toBe("served");
    const body = await req.json();
    if (req.url.includes("/data/read")) return Response.json({ documents: [], cursor: null });
    sent.push(body.writes);
    if (sent.length === 2) return Response.json({ error: "Document version does not match if_version.", current_version: 81 }, { status: 409 });
    return Response.json({ generation: 9, writes: body.writes.map(({ path }: DataSet) => ({ path })) });
  });
  expect(sent.map(batch => batch.length)).toEqual([50, 1]);
  expect(sent[0][0]).toEqual({ action: "set", path: "docs/0", data: { id: 0, score: 0 } });
  expect(result.code).toBe(5);
  expect(result.err[0]).toContain("current document version 81");
  expect(JSON.parse(result.out[0])).toMatchObject({
    rows: 51, written: 50, unchanged: 0, unconfirmed_batch: 2,
    batches: [{ generation: 9, writes: Array.from({ length: 50 }, (_, index) => ({ path: `docs/${index}` })) }],
  });
});

it("counts UTF-8 bytes and includes guards and the batch envelope", () => {
  const writes: DataSet[] = Array.from({ length: 4 }, (_, index) => ({
    action: "set", path: `docs/${index}`, if_version: 23456, data: { text: "é".repeat(131_000) },
  }));
  const limit = 1024 * 1024;
  for (const write of writes) write.data.padding = "";
  const extra = limit - Buffer.byteLength(JSON.stringify(writes));
  for (const write of writes) write.data.padding = "x".repeat(Math.floor(extra / writes.length));
  const first = writes[0].data.padding as string;
  writes[0].data.padding = first + "x".repeat(extra % writes.length);
  const measure = (writes: DataSet[]) => Buffer.byteLength(JSON.stringify({ action: "batch", writes }));
  expect(measure(writes)).toBeGreaterThan(limit);
  expect(batchImport(writes).map(batch => batch.length)).toEqual([3, 1]);
  writes[0].data.padding = (writes[0].data.padding as string).slice(0, limit - measure(writes));
  expect(measure(writes)).toBe(limit);
  expect(batchImport(writes)).toEqual([writes]);
});

it("fails input and credential errors before any request", async () => {
  const send = vi.fn<typeof fetch>();
  const args = ["import", "slug", "docs", "-", "--id-field", "id"];
  expect(await cli(args, send, '{"id":"ok"}\n\nno-json')).toMatchObject({ code: 2, err: [expect.stringContaining("Line 3 must contain valid JSON.")] });
  expect(await cli(args, send, '[{"id":"ok"},{"id":"ok"}]')).toMatchObject({ code: 2, err: [expect.stringContaining("Row 2: duplicate document ID ok.")] });
  expect(await cli(args, send, '{"id":"a/b"}')).toMatchObject({ code: 2 });
  expect(await cli(["set", "slug", "docs/one", "[]"], send)).toMatchObject({ code: 2 });
  expect(await cli(["get", "slug", "docs/one", "--as", "owner"], send)).toMatchObject({ code: 2 });
  expect(await cli(["export", "slug", "--format", "json"], send)).toMatchObject({ code: 2 });
  expect(await cli(["import", "slug", "docs", join(dir, "missing"), "--id-field", "id"], send)).toMatchObject({ code: 1 });
  vi.stubEnv("RESLOPE_TOKEN", "");
  expect(await cli(args, send, '{"id":"ok"}')).toMatchObject({ code: 3 });
  expect(send).not.toHaveBeenCalled();
});

it("writes JSON exports as JSON and refuses failed, mislabeled and pre-existing output files", async () => {
  const file = join(dir, "out.json");
  const collection = { collection: "docs", generation: 0, documents: [] };
  const respond = async () => Response.json(collection);
  const args = ["export", "slug", "--format", "json", "--collection", "docs", "-o", file];
  expect(await cli(args, respond)).toMatchObject({ code: 0 });
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(collection);
  const link = join(dir, "link.sqlite");
  await symlink(file, link);
  const binary = Buffer.alloc(100);
  binary.write("SQLite format 3\0", "ascii");
  expect(await cli(["export", "slug", "-o", link], async () => new Response(binary, {
    headers: { "content-type": "application/vnd.sqlite3" },
  }))).toMatchObject({ code: 1 });
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(collection);
  const missing = join(dir, "missing.sqlite");
  for (const response of [
    new Response("Forbidden", { status: 403 }),
    Response.json(collection),
    new Response("HTML masquerading as SQLite", { headers: { "content-type": "application/vnd.sqlite3" } }),
  ]) {
    expect(await cli(["export", "slug", "-o", missing], async () => response)).toMatchObject({ code: 1 });
    await expect(readFile(missing)).rejects.toMatchObject({ code: "ENOENT" });
  }
});

it("lists named actions and forwards a JSON input and operation key", async () => {
  const requests: unknown[] = [];
  const send: typeof fetch = async (url, opts) => {
    requests.push([String(url), new Headers(opts?.headers).get("Idempotency-Key"), opts?.body && JSON.parse(String(opts.body))]);
    return Response.json(opts?.body ? { generation: 1, writes: [] } : { actions: {} });
  };
  for (const args of [["ls", "log"], ["run", "log", "logWorkout", "--input", '{"id":"a"}', "--operation-key", "workout-1"]]) {
    const code = await run(["--base", base, "--json", "actions", ...args], { out() {}, err() {}, stdin: async () => "" },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send }));
    expect(code).toBe(0);
  }
  const url = base + "/api/v1/artifacts/log/actions";
  expect(requests).toEqual([[url, null, undefined], [url + "/run", "workout-1", { name: "logWorkout", input: { id: "a" } }]]);
});
