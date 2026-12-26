import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_VERSION, API_VERSION_HEADER } from "../src/api-paths.js";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";

const missing = (body: object) => Response.json(body, { status: 404, headers: { [API_VERSION_HEADER]: API_VERSION } });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "compat-"));
  vi.stubEnv("RESLOPE_CONFIG_DIR", dir);
  vi.stubEnv("RESLOPE_URL", "https://example.test/reports");
  vi.stubEnv("RESLOPE_TOKEN", "sample-credential");
  vi.stubEnv("RESLOPE_TENANT", undefined);
  vi.stubEnv("RESLOPE_SHARE_TOKEN", undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function capture(args: string[]) {
  const out: string[] = [], err: string[] = [];
  const send: typeof fetch = async url => {
    const path = new URL(String(url)).pathname.slice("/reports".length);
    if (path === "/api/v1/auth/me") return Response.json({ user: { id: "owner" } });
    if (path.startsWith("/api/v1/operations/")) return missing({ code: "operation_not_found" });
    if (path === "/api/v1/me/artifacts") return Response.json({ owned: [], collaborating: [] });
    if (path === "/api/v1/artifacts") return Response.json({ slug: "sample", title: "Sample", kind: "single", url: "/s/sample" });
    if (path.endsWith("/rollback")) return Response.json({ error: "stale", currentVersionId: "v2" }, { status: 409 });
    if (path.endsWith("/description")) return Response.json({ error: "refused" }, { status: 403 });
    if (path.endsWith("/text")) return Response.json({ slug: "sample", title: "Sample", kind: "single", url: "/s/sample", text: "Hello", chars: 5, file: null, versionId: "v1" });
    return missing({ error: "missing" });
  };
  const code = await run(args, { out: s => out.push(s), err: s => err.push(s), stdin: async () => "<h1>Sample</h1>" },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send }));
  return { code, out, err };
}

it("keeps help for every command, including hidden aliases", async () => {
  const help: Record<string, string> = {};
  async function visit(command: ReturnType<typeof buildProgram>, args: string[]) {
    const result = await capture([...args, "--help"]);
    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    help[["reslope", ...args].join(" ")] = result.out.join("\n");
    for (const child of command.commands) await visit(child, [...args, child.name()]);
  }
  await visit(buildProgram(), []);
  expect(help).toMatchSnapshot();
});

it("preserves JSON, diagnostics and all six exit statuses", async () => {
  const cases = [
    "whoami", "find", "list", "read sample", "delete sample", "update sample demo.html",
    "rollback sample v1", "publish - --description sample", "logout",
  ];
  const results: Record<string, Awaited<ReturnType<typeof capture>>> = {};
  for (const args of cases) results[args] = await capture(["--json", ...args.split(" ")]);
  vi.stubEnv("RESLOPE_TOKEN", undefined);
  results.signedOut = await capture(["--json", "find"]);
  expect(new Set(Object.values(results).map(r => r.code))).toEqual(new Set([0, 1, 2, 3, 4, 5]));
  expect(results).toMatchSnapshot();
});

it("retains the journal name, fingerprint, operation keys and recovery result", async () => {
  const { publishHtml } = await import("../src/publish.js");
  const { readFile, readdir } = await import("node:fs/promises");
  const keys: string[] = [];
  const saved = { slug: "report", kind: "single", versionId: "v1", url: "/s/report", visibility: "private" };
  const connect = () => new ReslopeClient({
    baseUrl: "https://example.test", token: "fixture", retries: 0,
    fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/me")) return Response.json({ user: { id: "u" } });
      if (path.startsWith("/api/v1/operations/")) {
        if (keys.includes(decodeURIComponent(path.split("/").at(-1)!))) return Response.json({ status: "completed", result: saved });
        return missing({ code: "operation_not_found" });
      }
      keys.push(new Headers(init?.headers).get("idempotency-key")!);
      throw new TypeError("Lost response after saving");
    },
  });
  const publish = () => publishHtml(connect(), "<p>Report</p>", { title: "Report", operationKey: "example" });
  await expect(publish()).rejects.toThrow("Lost response");
  await expect(publish()).resolves.toMatchObject({ replayed: true, site: saved });
  const names = await readdir(join(dir, "uploads"));
  const journal = JSON.parse(await readFile(join(dir, "uploads", names[0]), "utf8"));
  expect(keys).toHaveLength(1);
  expect({ keys, names, journal: { ...journal, createdAt: 0 } }).toMatchSnapshot();
});
