import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import fs, { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { extractZip, inspect, zipFiles } from "../src/archive.js";
import { ReslopeClient } from "../src/client.js";
import { run } from "../src/cli.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { publishPath, updateFromPath } from "../src/publish.js";
import { zipSync } from "fflate";

vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const baseUrl = "https://example.test";
let dir: string, file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "transfer-"));
  file = join(dir, "index.html");
  await writeFile(file, "initial");
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
  vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "4");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it("keeps config private and never reuses a stale temporary token", async () => {
  const profile = join(dir, "profile");
  await mkdir(join(profile, "tokens"), { recursive: true });
  const token = join(profile, "tokens/example.test");
  const stale = token + "." + process.pid + ".tmp";
  await writeFile(stale, "old");
  await fs.chmod(stale, 0o644);
  await writeFile(join(profile, "config.json"), "{}");
  await fs.chmod(join(profile, "config.json"), 0o644);
  writeToken(baseUrl, "new");
  writeStoredConfig({ baseUrl });
  for (const path of [join(profile, "config.json"), token]) expect.soft((await stat(path)).mode & 0o777).toBe(0o600);
});

it("redacts reflected credentials from CLI errors and saved recovery diagnostics", async () => {
  vi.stubEnv("RESLOPE_TOKEN", "sample-bearer");
  vi.stubEnv("RESLOPE_SHARE_TOKEN", "sample-share");
  const errors: string[] = [];
  const code = await run(["--base", baseUrl, "publish", file], {
    out: () => {}, err: s => errors.push(s), stdin: async () => "",
  }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: async url =>
    String(url).endsWith("/me") ? Response.json({ user: { id: "owner" } }) :
      Response.json({ error: "refused sample-bearer and sample-share" }, { status: 403 }) }));
  expect(code).toBe(1);
  const uploads = join(dir, "profile/uploads");
  const [journal] = await fs.readdir(uploads);
  expect(errors.join("") + await readFile(join(uploads, journal), "utf8")).not.toMatch(/sample-bearer|sample-share/);
});

async function listen(handle: RequestListener) {
  const server = createServer(handle).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing address");
  return { url: "http://127.0.0.1:" + address.port, close: () => server.close() };
}

it("never sends the share token or upload to a redirected origin", async () => {
  const seen: unknown[] = [];
  const other = await listen((req, res) => { seen.push(req.headers["x-artifact-share"]); res.end("{}"); });
  const source = await listen((_, res) => res.writeHead(307, { location: other.url }).end());
  try {
    const c = new ReslopeClient({ baseUrl: source.url, shareToken: "sample-share", retries: 0 });
    const result = await c.createPaste("private").catch(e => e);
    expect(seen).toEqual([]);
    expect(result).toBeInstanceOf(Error);
  } finally { source.close(); other.close(); }
});

it("rejects traversal before sending bytes and on legacy ZIP extraction", async () => {
  const send = vi.fn(async () => Response.json({}));
  const c = new ReslopeClient({ baseUrl, fetch: send });
  const zip = join(dir, "unsafe.zip");
  await writeFile(zip, zipSync({ "../index.html": Buffer.from("unsafe") }));
  await expect(extractZip(zip)).rejects.toThrow(/path/);
  await expect(c.uploadBytes("v", "../other", new Uint8Array())).rejects.toThrow(/path/);
  expect(send).not.toHaveBeenCalled();
});

it("follows a link the user names, and keeps the name they gave", async () => {
  const link = join(dir, "link.html"), site = join(dir, "site"), alias = join(dir, "dist");
  await symlink(file, link);
  expect(await inspect(link)).toMatchObject({ type: "html", file: await realpath(file), name: "link.html" });
  await mkdir(site);
  await writeFile(join(site, "index.html"), "linked folder");
  await symlink(site, alias, "dir");
  const tree = await inspect(alias);
  if (tree.type !== "dir") throw new Error("Expected directory");
  expect(tree.files.map(f => f.relpath)).toEqual(["index.html"]);
  await expect(zipFiles(tree.files)).resolves.toBeInstanceOf(Uint8Array);
});

it("does not pack a file replaced by a symlink after walking", async () => {
  const folder = join(dir, "site");
  await mkdir(folder);
  const page = join(folder, "index.html");
  await writeFile(page, "allowed");
  const tree = await inspect(folder);
  if (tree.type !== "dir") throw new Error("Expected directory");
  await rm(page);
  await symlink(file, page);
  await expect(zipFiles(tree.files)).rejects.toThrow();
});

function transport(onPut: (body: string) => Promise<void>) {
  return new ReslopeClient({ baseUrl, token: "sample-token", sleep: async () => {}, fetch: async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.startsWith("/api/v1/artifacts/")) return Response.json({ kind: "single" });
    if (path === "/api/v1/auth/me") return Response.json({ user: { id: "owner" } });
    if (path.startsWith("/api/v1/operations/")) return Response.json({ code: "operation_not_found" }, { status: 404 });
    if (init?.method === "PUT") await onPut(await new Request(url, init).text());
    return Response.json({ slug: "sample", versionId: "v", url: "/s/sample", files: [] });
  } });
}

it("streams large single-page replacements without reading the whole file first", async () => {
  const reads = vi.mocked(readFile);
  const sent: string[] = [];
  await updateFromPath(transport(async body => { sent.push(body); }), "sample", file);
  expect(sent).toEqual(["initial"]);
  expect(reads.mock.calls.filter(([path]) => path === file)).toHaveLength(0);
});

it("does not commit changed bytes after a dropped PUT with a same-size local edit", async () => {
  const sent: string[] = [];
  const c = transport(async body => {
    sent.push(body);
    if (sent.length === 1) {
      await writeFile(file, "changed");
      throw new TypeError("lost response");
    }
  });
  await expect(publishPath(c, file, { operationKey: "repeat" })).rejects.toThrow(/changed|differ/);
  await expect(publishPath(c, file, { operationKey: "repeat" })).rejects.toThrow(/different files/);
});

it.each(["edited!", "a longer edit", ""])("refuses a file changed to %j while the server accepts it", async text => {
  const c = transport(async () => { await writeFile(file, text); });
  await expect(publishPath(c, file, { operationKey: "accepted" })).rejects.toThrow(/changed/);
});

// A total deadline would fail a large upload that is slow but still moving. Bun ends stalled requests itself.
it("sets no total deadline on an upload", async () => {
  const signals: unknown[] = [];
  const c = new ReslopeClient({ baseUrl, fetch: async (_, init) => {
    signals.push(init?.signal);
    return Response.json({});
  } });
  await c.uploadFile("v", "index.html", file);
  expect(signals).toEqual([undefined]);
});

it("retries a dropped GET body but never repeats an uncertain POST", async () => {
  const calls: string[] = [];
  const c = new ReslopeClient({ baseUrl, sleep: async () => {}, fetch: async (_, init) => {
    calls.push(init!.method!);
    if (calls.length === 2) return Response.json({ user: null });
    return new Response(new ReadableStream({ start(controller) { controller.error(new TypeError("lost body")); } }));
  } });
  await expect(c.me()).resolves.toEqual({ user: null });
  await expect(c.createPaste("test")).rejects.toThrow("lost body");
  expect(calls).toEqual(["GET", "GET", "POST"]);
});

it("refuses an ancestor swapped for a link after walking a package", async () => {
  const root = join(dir, "site"), child = join(root, "assets");
  await mkdir(child, { recursive: true });
  await writeFile(join(child, "index.html"), "allowed");
  const tree = await inspect(root, true);
  if (tree.type !== "dir") throw new Error("Expected directory");
  await rm(child, { recursive: true });
  await symlink(dir, child, "dir");
  await expect(zipFiles(tree.files)).rejects.toThrow();
});

it("retains authentication across a redirect within one server, and sends nothing to another on the same host", async () => {
  const seen: string[] = [];
  let location = "/a/canonical/me";
  const source = await listen((req, res) => {
    seen.push(req.url!);
    if (req.url === "/a/api/v1/auth/me") res.writeHead(307, { location }).end();
    else res.end(JSON.stringify({ operator: req.headers.authorization === "Bearer fixture" }));
  });
  try {
    const c = new ReslopeClient({ baseUrl: source.url + "/a", token: "fixture" });
    await expect(c.me()).resolves.toEqual({ operator: true });
    for (location of ["/b/me", "/ab", "/a/../b", "/a/%2e%2e/b", source.url.replace("//", "//user@") + "/a/canonical/me"]) await expect(c.me(), location).rejects.toThrow("307");
    expect(new Set(seen)).toEqual(new Set(["/a/api/v1/auth/me", "/a/canonical/me"]));
  } finally { source.close(); }
});

it("uses one authenticated transport for MCP and preserves SDK response semantics", async () => {
  let count = 0;
  const { signal } = new AbortController();
  const c = new ReslopeClient({
    baseUrl, token: "sample-bearer", tenantId: "tenant", fetch: async (url, init) => {
      count++;
      const request = new Request(url, init);
      expect(request.url).toBe(baseUrl + "/mcp");
      expect(request.headers.get("authorization")).toBe("Bearer sample-bearer");
      expect(request.headers.get("x-artifact-tenant")).toBe("tenant");
      expect(request.headers.get("mcp-session-id")).toBe("session");
      expect(init?.signal).toBe(signal);
      return new Response("busy sample-bearer", { status: 503 });
    },
  });
  const res = await c.mcpFetch(baseUrl + "/mcp", { method: "POST", signal, headers: { "mcp-session-id": "session" } });
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("sample-bearer");
  await expect(c.mcpFetch("https://elsewhere.test/mcp")).rejects.toThrow();
  expect(count).toBe(1);
});
