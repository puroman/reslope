import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, onTestFinished, vi } from "vitest";
import { ReslopeClient } from "../cli/src/client";
import { run } from "../cli/src/cli";
import { rbacQuery } from "@/lib/db";
import { MIGRATIONS } from "@/lib/migrations";
import { setSiteTags } from "@/lib/tags";
import { home, member, separateAccounts, signInEnabled, type Member } from "./fixtures/agent-account";
import { appToken, call } from "./fixtures/openapi-call";
import { app, made, send, token } from "./fixtures/scoped-tokens";

separateAccounts();

const folders = "me/folders", one = folders + "/{id}";
const folder = async (as: Member, name: string, tags?: string[]) => {
  const { id } = (await call("POST", folders, [], { as, body: { name }, status: 201 })).folder;
  if (tags) await call("PATCH", one, [id], { as, body: { tags } });
  return id as string;
};
const listed = async (as?: Member) => (await call("GET", "tags", [], { as })).tags as { tag: string; count: number; folders?: number }[];
const inApp = ((url: string | URL | Request, init?: RequestInit) => app.request(new Request(url, init))) as typeof fetch;

async function agent(headers: Record<string, string>) {
  const client = new Client({ name: "folders", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", home), { requestInit: { headers }, fetch: inApp }));
  onTestFinished(() => client.close());
  return async (name: string, args: object = {}) => {
    const { isError, structuredContent, content } = await client.callTool({ name: "reslope_" + name, arguments: { ...args } });
    return isError ? { error: JSON.stringify(content) } : structuredContent ?? JSON.parse((content as { text: string }[])[0].text) as any;
  };
}
async function cli(headers: Record<string, string>, ...args: string[]) {
  const out: string[] = [], err: string[] = [], secret = headers.authorization.slice("Bearer ".length);
  vi.stubEnv("RESLOPE_URL", home);
  vi.stubEnv("RESLOPE_TOKEN", secret);
  const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: inApp, sleep: async () => {} }));
  expect(code, err.join("\n")).toBe(0);
  return JSON.parse(out.join("\n"));
}

it("shows a tag from the API, the command line and MCP in the other two, in the library and in the list of tags", async () => {
  signInEnabled();
  const as = await member(), { headers } = await token(as), tool = await agent(headers), id = await folder(as, "Atlases");
  async function everywhere(tags: string[]) {
    expect((await call("GET", folders, [], { as })).folders).toMatchObject([{ id, tags }]);
    expect((await made("GET", "/api/v1/feed", as.headers)).folders.folders).toMatchObject([{ id, tags }]);
    expect((await cli(headers, "folders", "list")).folders).toMatchObject([{ id, tags }]);
    expect((await cli(headers, "folders", "tags", id)).folder.tags).toEqual(tags);
    expect((await tool("folders")).folders).toMatchObject([{ id, tags }]);
    expect((await tool("tags", { folder_id: id })).tags).toEqual(tags);
    const counted = tags.map(tag => ({ tag, count: 0, folders: 1 }));
    expect([await listed(as), (await cli(headers, "tags")).tags, (await tool("tags")).tags]).toEqual([counted, counted, counted]);
    for (const tag of tags) {
      expect((await call("GET", folders, [], { as, query: "?tag=" + encodeURIComponent(tag) })).folders).toHaveLength(1);
      expect([(await cli(headers, "folders", "list", "--tag", tag)).folders.length, (await tool("folders", { tags: [tag] })).folders.length]).toEqual([1, 1]);
    }
  }
  await everywhere([]);
  expect(await call("PATCH", one, [id], { as, body: { tags: ["Project: Sea", "#Maps", "maps"] } })).toMatchObject({ ok: true, folder: { id, name: "Atlases", tags: ["maps", "project:sea"] } });
  await everywhere(["maps", "project:sea"]);
  expect(await cli(headers, "folders", "tags", id, "type:report", "tides")).toMatchObject({ changed: true, folder: { tags: ["tides", "type:report"] } });
  await everywhere(["tides", "type:report"]);
  expect(await tool("tags", { folder_id: id, tags: ["winds"] })).toMatchObject({ tags: ["winds"], folder: { id } });
  await everywhere(["winds"]);
  await cli(headers, "folders", "tags", id, "--clear");
  await everywhere([]);
});

it("keeps what a change leaves out, and changes nothing if a part of it is wrong", async () => {
  const as = await member(), id = await folder(as, "Atlases", ["maps"]);
  const now = async () => (await call("GET", folders, [], { as })).folders.map(({ name, tags }: { name: string; tags: string[] }) => [name, tags]);
  await call("PATCH", one, [id], { as, body: { name: "Charts" } });
  expect(await now()).toEqual([["Charts", ["maps"]]]);
  const twenty = Array.from({ length: 20 }, (_, i) => "t" + String(i).padStart(2, "0"));
  await call("PATCH", one, [id], { as, body: { name: "Atlases", tags: twenty } });
  expect(await now()).toEqual([["Atlases", twenty]]);
  for (const body of [{}, { name: "Board", tags: ["!!!"] }, { name: "Board", tags: [...twenty, "more"] }, { name: "Board", tags: "maps" }, { name: "Board", tags: [7] }, { name: null, tags: [] }, { name: " ", tags: [] }])
    await call("PATCH", one, [id], { as, body, status: 400 });
  await call("GET", folders, [], { as, query: "?tag=!!!", status: 400 });
  expect(await now()).toEqual([["Atlases", twenty]]);
});

it("finds only folders that have every tag, with what is in them", async () => {
  const as = await member(), both = await folder(as, "Both", ["maps", "sea"]), maps = await folder(as, "Maps", ["maps"]);
  const { slug } = await call("POST", "artifacts", [], { as, body: { mode: "paste", html: "<h1>Quay</h1>" } });
  await call("PUT", folders + "/assignments", [], { as, body: { slug, folderId: maps } });
  expect((await call("GET", folders, [], { as, query: "?tag=maps" })).folders.map((row: { id: string }) => row.id)).toEqual([both, maps]);
  expect(await call("GET", folders, [], { as, query: "?tag=maps&tag=SEA" })).toMatchObject({ folders: [{ id: both }], assign: {} });
  expect((await call("GET", folders, [], { as, query: "?tag=maps" })).assign).toEqual({ [slug]: maps });
});

it("tells nobody else about the tags of a folder, not even where the folder is shared", async () => {
  signInEnabled();
  const as = await member(), other = await member(), id = await folder(as, "Atlases", ["secret-codename"]);
  const { slug } = await call("POST", "artifacts", [], { as, body: { mode: "paste", html: "<h1>Quay</h1>" } });
  const scope = { folderId: id, enabled: true, policy: { audience: "login", comments: false } };
  await call("PUT", folders + "/assignments", [], { as, body: { slug, folderId: id } });
  const { confirmation } = await call("POST", "me/sharing/scopes", [], { as, body: scope });
  await call("POST", "me/sharing/scopes", [], { as, body: { ...scope, confirmation } });
  const shared = (await call("GET", "me/sharing/scopes", [], { as, query: "?folderId=" + id })).url.split("/").at(-1);
  const seen = await send("GET", "/api/v1/collections/" + shared, other.headers);
  expect(seen.json).toMatchObject({ state: "ready", name: "Atlases" });

  // A shared collection page is readable, but its owner's tag cannot affect the reader's feed or cursor.
  const feeds = () => Promise.all(["entries=mixed&tag=secret-codename", "entries=collections&tag=secret-codename",
    "entries=search&q=secret-code"].map(query => made("GET", "/api/v1/feed?" + query, other.headers)));
  const tagged = await feeds();
  for (const page of tagged) expect(page).toMatchObject({ total: 0, entries: [], nextCursor: null });
  await call("PATCH", one, [id], { as, body: { tags: [] } });
  expect(await feeds()).toEqual(tagged);
  await call("PATCH", one, [id], { as, body: { tags: ["secret-codename"] } });

  const theirs = await token(other), tool = await agent(theirs.headers);
  const answers = [seen.text, JSON.stringify([await listed(other), await listed(), await tool("tags"), await tool("folders"), await tool("tags", { folder_id: id })])];
  for (const path of ["/api/v1/feed", "/api/v1/explore", "/api/v1/me/folders?tag=secret-codename", "/api/v1/search?tag=secret-codename"]) answers.push((await send("GET", path, other.headers)).text.replace('"tags":["secret-codename"]', ""));
  // A search repeats the words it was asked for.
  expect(answers.join()).not.toContain("secret-codename");
  await call("PATCH", one, [id], { as: other, body: { tags: ["mine"] }, status: 404 });
  expect(await tool("tags", { folder_id: id, tags: ["mine"] })).toEqual({ error: expect.stringContaining("Folder not found") });
  await call("PATCH", one, [id], { headers: (await appToken(as, "artifacts:read")).headers, body: { tags: ["mine"] }, status: 403 });
  expect(await listed(as)).toEqual([{ tag: "secret-codename", count: 0, folders: 1 }]);
});

it("counts artifacts and folders apart, and drops the tags of a folder with it", async () => {
  const as = await member(), id = await folder(as, "Atlases", ["maps", "rare"]);
  for (let n = 0; n < 2; n++) {
    const { slug } = await call("POST", "artifacts", [], { as, body: { mode: "paste", html: "<h1>Quay</h1>" } });
    const [site] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
    await setSiteTags(String(site.id), ["maps", "quay"], as.id);
  }
  expect(await listed(as)).toEqual([{ tag: "maps", count: 2, folders: 1 }, { tag: "quay", count: 2 }, { tag: "rare", count: 0, folders: 1 }]);
  await call("DELETE", one, [id], { as });
  expect(await listed(as)).toEqual([{ tag: "maps", count: 2 }, { tag: "quay", count: 2 }]);
  expect(await rbacQuery("SELECT * FROM folder_tags WHERE folder_id=$1", [id])).toEqual([]);
});

it("never lets the tag of a folder push the tag of an artifact out of the list", async () => {
  const as = await member(), names = Array.from({ length: 200 }, (_, n) => "map" + String(n).padStart(3, "0"));
  // On PostgreSQL the tests of a file share one database.
  await rbacQuery("DELETE FROM site_tags");
  for (let n = 0; n < names.length; n += 20) {
    const { slug } = await call("POST", "artifacts", [], { as, body: { mode: "paste", html: "<h1>Quay</h1>" } });
    const [site] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
    await setSiteTags(String(site.id), names.slice(n, n + 20), as.id);
  }
  const before = await listed(as);
  expect(before.map(({ tag }) => tag)).toEqual(names);
  await folder(as, "Atlases", ["atlas"]);
  expect(await listed(as)).toEqual(before);
  const { readTagCatalog } = await import("@/lib/tags");
  expect((await readTagCatalog(as.id, 1000)).tags).toContainEqual({ tag: "atlas", count: 0, folders: 1 });
});

it("an import gives tags to a new folder only", async () => {
  const as = await member();
  await folder(as, "Maps", ["mine"]);
  const file = { folders: [{ id: "a", name: "maps", tags: ["theirs"] }, { id: "b", name: "Winds", tags: ["Sea Air", "!!!", 7] }], assign: {} };
  const { folders: after } = await call("POST", folders + "/import", [], { as, body: file });
  expect(after.map(({ name, tags }: { name: string; tags: string[] }) => [name, tags])).toEqual([["Maps", ["mine"]], ["Winds", ["sea-air"]]]);
});

it("adds the table of folder tags again without harm", async () => {
  const as = await member(), { sql } = MIGRATIONS.find(({ id }) => id.endsWith("-folder-tags"))!;
  const id = await folder(as, "Maps", ["mine"]);
  await rbacQuery(sql as string);
  expect((await call("GET", folders, [], { as })).folders).toMatchObject([{ id, tags: ["mine"] }]);
});
