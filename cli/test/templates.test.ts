import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it } from "./workspace.js";

function catalog(features = ["template-library"], loseReply = false, retained = false) {
  vi.stubEnv("RESLOPE_URL", "https://example.test/reports");
  vi.stubEnv("RESLOPE_TOKEN", "fixture");
  const requests: { path: string; method: string; body?: unknown; query: object }[] = [];
  const detail = { id: "library-1", title: "CRM\n\x1b[2J", kind: "single", scope: "personal", description: "Pipeline",
    matches: ["title"], capabilities: ["db"], aliases: ["sales"], instructions: "Change the labels", entry: "index.html", files: ["index.html"],
    versionId: "v1", sourceSlug: "sales-board", authorName: "Bob\x1b[2J", versionCreatedAt: 86_400_000, byteSize: 90, fileCount: 1, canManage: true, previewHtml: "<html>untrusted</html>" };
  const workspace = { workspaceName: "Sample", workspaceId: "w1", canPublishWorkspace: false };
  const send = (async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/reports/api/v1/instance") return Response.json({ features });
    const method = init.method!, body = init.body && JSON.parse(String(init.body));
    requests.push({ path: pathname, method, body, query: Object.fromEntries(searchParams) });
    if (loseReply && method === "POST") throw new TypeError("Lost response");
    if (method === "GET" && pathname.endsWith("/stale")) return Response.json({ error: "Source missing" }, { status: 404 });
    if (method === "GET" && pathname.endsWith("/unavailable")) return Response.json({ error: "Unavailable" }, { status: 503 });
    if (pathname.endsWith("/use")) return Response.json({ slug: "copy", versionId: "v1", title: "Accounts", templateId: detail.id, url: "/s/copy" });
    if (pathname.endsWith("/templates") && method === "GET") return Response.json({ ...workspace, templates: [detail], total: 3,
      workspaces: [workspace, { workspaceId: "w2", workspaceName: "Sales" }] });
    if (method === "DELETE") return Response.json({ ok: true, ...retained && { grantRetained: true } });
    return Response.json({ ...detail, ...workspace, ...retained && { scope: "workspace" }, ...body });
  }) as typeof fetch;
  async function command(...args: string[]) {
    const out: string[] = [], err: string[] = [];
    const code = await run(["templates", ...args], { out: s => out.push(s), err: s => err.push(s), stdin: async () => "" },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, retries: 0 }));
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  return { command, requests };
}

it("searches by task with filters, inspects, and creates a private copy on a prefixed server", async ({ dir }) => {
  const { command, requests } = catalog();
  const search = await command("search", "manage", "sales", "--kind", "single", "--scope", "personal", "--capability", "db", "--limit", "1", "--offset", "1");
  expect(search).toMatchObject({ code: 0, out: expect.stringContaining("library-1") });
  expect(search.out).not.toContain("\x1b");
  expect(search.out).toContain("Sales (w2)");
  expect(search.out).toMatch(/Saved version by Bob[^\n]*, 1970-01-02T/);
  expect(search.out).toContain("--tenant");
  expect(requests[0]).toMatchObject({ method: "GET", path: "/reports/api/v1/templates", query: { q: "manage sales", scope: "personal", capability: "db", kind: "single", limit: "1", offset: "1" } });
  const show = await command("show", "library-1", "--json");
  expect(JSON.parse(show.out)).toMatchObject({ entry: "index.html", instructions: "Change the labels" });
  expect(show.out).not.toContain("previewHtml");
  expect(JSON.parse(show.out)).toMatchObject({ sourceSlug: "sales-board", versionCreatedAt: 86_400_000, workspaceId: "w1" });
  expect((await command("show", "library-1")).out).toContain("Workspace Sample (w1)");
  const use = await command("use", "library-1", "--title", "Accounts", "--request-id", "copy-1234", "--json");
  expect(JSON.parse(use.out)).toMatchObject({ slug: "copy", versionId: "v1" });
  expect(requests.at(-1)).toMatchObject({ path: "/reports/api/v1/templates/library-1/use", method: "POST", body: { title: "Accounts", requestId: "copy-1234" } });
});

it("requires an inspected version and file confirmation, edits metadata and confirms removal", async ({ dir }) => {
  const { command, requests } = catalog();
  const save = ["save", "mine", "--title", "My CRM", "--request-id", "save-1234", "--json"];
  expect((await command(...save, "--confirm-files")).code).toBe(2);
  expect((await command(...save, "--version-id", "v1")).code).toBe(2);
  expect((await command("update", "library-1")).code).toBe(2);
  expect((await command("delete", "library-1", "--json")).code).toBe(2);
  expect(requests).toEqual([]);
  expect((await command("source", "mine")).out).toContain("index.html");
  expect(requests[0].path).toBe("/reports/api/v1/templates/source/mine");
  const saved = await command(...save, "--version-id", "v1", "--confirm-files", "--alias", "sales", "--alias", "deals");
  expect(saved.code, saved.err).toBe(0);
  expect(requests.at(-1)).toMatchObject({ method: "POST", body: { scope: "personal", title: "My CRM", slug: "mine", versionId: "v1", confirmFiles: true, requestId: "save-1234", aliases: ["sales", "deals"] } });
  expect((await command("update", "library-1", "--description", "New")).code).toBe(0);
  expect(requests.at(-1)?.body).toEqual({ description: "New" });
  expect((await command("delete", "library-1", "--yes")).code).toBe(0);
  expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/reports/api/v1/templates/library-1", query: {} });
});

it("sends the requested scope on deletion only when source inspection returned 404", async ({ dir }) => {
  const { command, requests } = catalog();
  expect((await command("delete", "unavailable", "--yes")).code).not.toBe(0);
  expect((await command("delete", "library-1", "--scope", "workspace", "--yes")).code).toBe(2);
  expect(requests.some(r => r.method === "DELETE")).toBe(false);
  for (const scope of ["personal", "workspace"]) {
    const result = await command("delete", "stale", "--scope", scope, "--yes");
    expect(result.code, result.err).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/reports/api/v1/templates/stale", query: { scope } });
  }
});

it("warns that removing an entry left the changed workspace grant in place", async ({ dir }) => {
  const { command } = catalog(undefined, false, true);
  const args = ["delete", "library-1", "--scope", "workspace", "--yes"];
  const plain = await command(...args);
  expect(plain.code, plain.err).toBe(0);
  expect(plain.out).toContain("Review snapshot access");
  const result = await command(...args, "--json");
  expect(JSON.parse(result.out)).toMatchObject({ ok: true, grantRetained: true, warning: expect.stringContaining("Review snapshot access") });
});

it("explains the older tagged workflow without creating anything on a server with no catalog", async ({ dir }) => {
  const { command, requests } = catalog([]);
  const result = await command("use", "builtin-crm");
  expect(result).toMatchObject({ code: 1, err: expect.stringContaining("find --tag type:template") });
  expect(requests).toEqual([]);
});

it("returns the generated retry ID after an uncertain use and never silently makes a second copy", async ({ dir }) => {
  const { command, requests } = catalog(undefined, true);
  const result = await command("use", "builtin-crm", "--json");
  expect(result.code).toBe(1);
  expect(requests).toHaveLength(1);
  const { requestId } = requests[0].body as { requestId: string };
  expect(requestId).toMatch(/^[\w-]{8,100}$/);
  expect(JSON.parse(result.err).error.message).toContain("--request-id " + requestId);
});
