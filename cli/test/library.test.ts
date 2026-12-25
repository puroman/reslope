import { afterEach, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";

afterEach(() => vi.unstubAllEnvs());

function session(replies: Record<string, unknown> = {}) {
  vi.stubEnv("RESLOPE_TOKEN", "ahp_catalog");
  const history: { method: string; path: string; body: unknown }[] = [];
  const serve: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    const path = new URL(request.url).pathname;
    const body = request.method === "PUT" ? await request.json() : undefined;
    history.push({ method: request.method, path, body });
    if (path === "/api/v1/me/folders/assignments") return Response.json({ ok: true, ...body });
    const data = replies[path];
    if (data instanceof Response) return data;
    if (!data) throw new Error("Unexpected route " + path);
    return Response.json(data);
  };
  async function command(status: number, ...args: string[]) {
    const printed: string[] = [], errors: string[] = [];
    const cli = await run(["--base", "https://catalog.example.test", ...args], {
      stdin: async () => "", out: text => printed.push(text), err: text => errors.push(text),
    }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: serve, retries: 0 }));
    expect(cli, errors.join("\n")).toBe(status);
    return printed.join("\n");
  }
  return { history, command };
}

it("maps filing and unfiling to explicit assignments", async () => {
  const folder = { id: "fld_maps", name: "Atlases" };
  const { command, history } = session({ "/api/v1/me/folders": { folders: [{ ...folder, createdAt: 7 }], assign: { chart: folder.id } },
    "/api/v1/me/artifacts": { owned: [{ slug: "chart", title: "Chart" }, { slug: "tide", title: "Tide" }], collaborating: [] },
    "/api/v1/me/sharing/summary": { states: {}, sharedFolders: [folder.id], allShared: false } });
  expect(JSON.parse(await command(0, "--json", "folders", "list"))).toEqual({ scope: "mine", folders: [{ ...folder, createdAt: 7, artifactCount: 1, shared: true }], unfiled: 1, libraryShared: false });
  await command(0, "--json", "move", "chart", "--folder", folder.id);
  await command(0, "move", "chart", "--unfiled");
  expect(history.slice(3)).toEqual([folder.id, null].map(folderId => ({
    path: "/api/v1/me/folders/assignments", method: "PUT", body: { slug: "chart", folderId },
  })));
});

it.each([
  { reason: "no destination", flags: [] },
  { reason: "two destinations", flags: ["--folder", "fld_maps", "--unfiled"] },
  { reason: "blank destination", flags: ["--folder", ""] },
])("rejects $reason before contacting the catalog", async ({ flags }) => {
  const { history, command } = session();
  await command(2, "move", "chart", ...flags);
  expect(history).toEqual([]);
});

it("never falls back to public results when personal listing requires login", async () => {
  const denied = Response.json({ error: "sign in" }, { status: 401 });
  const { history, command } = session({ "/api/v1/me/artifacts": denied });
  await command(3, "find");
  // The second request asks whether the server accepts the token.
  expect(history.map(entry => entry.path)).toEqual(["/api/v1/me/artifacts", "/api/v1/auth/me"]);
});

it("lists public pages only when explicitly requested", async () => {
  const sites = [{ slug: "tide", title: "Tide chart", kind: "single" }];
  const { command } = session({ "/api/v1/artifacts": { sites } });
  expect(JSON.parse(await command(0, "--json", "find", "--public"))).toMatchObject({ scope: "public", sites });
});

it("rejects a public listing combined with keywords", async () => {
  await session().command(2, "find", "chart", "--public");
});

it("labels each relationship in a mixed search", async () => {
  const results = ["owned", "public"].map(relationship => ({
    relationship, title: "Chart", slug: relationship, kind: "single", url: "/s/" + relationship, snippet: "chart", visibility: "public",
  }));
  const { command } = session({ "/api/v1/search": { query: "chart", results } });
  const text = await command(0, "find", "chart");
  expect(text).toContain("[owned]");
  expect(text).toContain("[public]");
});

it("recognizes an operator using read requests alone", async () => {
  const { history, command } = session({ "/api/v1/auth/me": { user: null, operator: true, oidcEnabled: true } });
  expect(JSON.parse(await command(0, "--json", "whoami"))).toMatchObject({ tokenStatus: "operator", operator: true, user: null });
  expect(history.every(request => request.method === "GET")).toBe(true);
});
