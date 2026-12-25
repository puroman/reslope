import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { dataMcpTools, mcpTools } from "@reslope/contracts/mcp-tools";
import { GET as sharingSummary } from "@/lib/application/account/sharing-summary";
import { GET as folders, POST as create } from "@/lib/application/account/filing";
import { DELETE } from "@/lib/application/identity/tokens";
import { getSiteBySlug } from "@/lib/db-sites";
import { callApi, type Operation } from "@/lib/mcp/api";
import { GET, POST } from "@/lib/mcp/transport";
import { isolatePostgres } from "../fixtures/isolated-postgres";
import { currentServer } from "../fixtures/current-server";
import { updateSiteVisibility } from "../fixtures/stored";
import { review } from "./feedback";
import { account, directory, member, open, origin, rpc, tokenUrl } from "./session";

const filingUrl = origin + "/api/v1/me/folders";
const admin = "operator-shelf";
async function folder(headers: HeadersInit, name: string) {
  const reply = await create(new Request(filingUrl, { method: "POST", headers, body: JSON.stringify({ name }) }));
  return (await reply.json()).folder.id;
}

async function collection() {
  const owner = await member();
  const id = await folder(owner.headers, "Charts");
  const { slug } = await owner.ok("publish", { html: "<h1>Nautical atlas</h1>", share: false });
  return { owner, id, slug };
}

it("files and unfiles one page idempotently without changing sharing", async () => {
  const { owner, slug, id } = await collection();
  expect((await owner.ok("folders")).folders).toEqual([expect.objectContaining({ name: "Charts", id })]);
  const other = await member("guest");
  expect((await other.ok("folders")).folders).toEqual([]);
  const original = await getSiteBySlug(slug);
  const move = (folder_id: string | null) => owner.ok("move", { slug, folder_id });
  for (const target of [id, id, null]) {
    expect(await move(target)).toMatchObject({ slug, ok: true, folderId: target });
    expect(await getSiteBySlug(slug)).toEqual(original);
  }
});

it.each(["another user's folder", "missing folder", "another user's page"])("refuses to file with %s", async reason => {
  const { owner, slug, id } = await collection();
  const guest = await member("visitor");
  const actor = reason === "another user's page" ? guest : owner;
  const destination = reason.startsWith("missing") ? "unknown" : actor === guest ? id : await folder(guest.headers, "Private");
  await actor.refused("move", { slug, folder_id: destination });
});

it.each(["folders", "move"])("denies operator use of personal %s", async action => {
  const { slug, id } = await collection();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", admin);
  const operator = await open(admin);
  await operator.refused(action, action === "move" ? { slug, folder_id: id } : {});
});

const paths: Record<string, Operation> = {
  "/api/v1/artifacts": "public_list", "/api/v1/me/artifacts": "list", "/api/v1/me/folders": "folders",
  "/api/v1/me/folders/assignments": "move", "/api/v1/auth/me": "whoami",
};
const actions: Record<string, Operation> = {
  edit: "edit", text: "read", "agent-list": "comments_list", "agent-context": "comment_context", messages: "comment_messages",
};
const dispatch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/api/v1/me/sharing/summary") return sharingSummary(request);
  const [, , , group, slug, feature, threadId, action] = pathname.split("/");
  const siteOp = actions[action ?? threadId ?? feature] ?? (feature === "comments" ? "comment_read" : "get");
  const name = paths[pathname] ?? (group === "operations" ? "operation_status" : siteOp);
  try {
    const body = request.method === "GET" ? undefined : await request.json();
    return Response.json(await callApi(request, name, {
      slug, threadId, key: slug && decodeURIComponent(slug), body, query: Object.fromEntries(searchParams),
    }));
  } catch (cause) {
    const { statusCode, data } = cause as { statusCode?: number; data?: unknown };
    return Response.json(data ?? { error: String(cause) }, { status: statusCode ?? 500 });
  }
};

async function cli(credential: string) {
  const { run } = await import("../../cli/src/cli");
  const { ReslopeClient } = await import("../../cli/src/client");
  vi.stubEnv("RESLOPE_TOKEN", credential);
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(directory, "connection"));
  return async (status: number, ...args: string[]) => {
    const lines: string[] = [], errors: string[] = [];
    const code = await run(["--json", "--base", origin, ...args], {
      out: text => lines.push(text), err: text => errors.push(text), stdin: async () => "",
    }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: currentServer(dispatch), retries: 0 }));
    expect(code, errors.join("\n")).toBe(status);
    return JSON.parse((status ? errors : lines).at(-1)!);
  };
}

describe("personal and public catalogs", () => {
  isolatePostgres();

  it("keeps a public page out of a visitor's personal catalog", async () => {
    const { slug, owner } = await collection();
    await updateSiteVisibility((await getSiteBySlug(slug))!.id, "public");
    const guest = await member("visitor");
    expect(await guest.ok("find")).toMatchObject({ scope: "mine", owned: [], collaborating: [] });
    expect(await guest.ok("find", { scope: "public" })).toMatchObject({ scope: "public", sites: [expect.objectContaining({ slug })] });
    expect(await (await cli(owner.token))(0, "find", "--public")).toMatchObject({ scope: "public" });
  });

  it("rejects combining public listing with a keyword", async () => {
    await (await member()).refused("find", { scope: "public", query: "nautical" });
  });

  it("shows CLI assignments over HTTP and returns the same folders over MCP", async () => {
    const { slug, id, owner } = await collection();
    const run = await cli(owner.token);
    const same = await owner.ok("folders"), counted = same.folders.map((row: object) => ({ ...row, artifactCount: expect.any(Number), shared: false }));
    // The command also counts what is in each folder and in none, and says what is shared.
    expect(await run(0, "folders", "list")).toEqual({ ...same, folders: counted, unfiled: expect.any(Number), libraryShared: false });
    const move = (...args: string[]) => run(0, "move", ...(slug.startsWith("-") ? [...args, "--", slug] : [slug, ...args]));
    await move("--folder", id);
    const result = await folders(new Request(filingUrl, { headers: owner.headers }));
    expect((await result.json()).assign[slug]).toBe(id);
    expect((await move("--unfiled")).folderId).toBeNull();
  });

  it("returns exit one for an unknown destination", async () => {
    const { slug, owner } = await collection();
    await (await cli(owner.token))(1, "move", "--folder", "unknown", "--", slug);
  });

  it.each([["folders", "list"], ["find"]])("returns exit one and asks an operator for a personal sign-in at %s", async (...args) => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", admin);
    const run = await cli(admin);
    expect(await run(0, "whoami")).toMatchObject({ user: null, operator: true, tokenStatus: "operator" });
    expect(await run(1, ...args)).toMatchObject({ error: { code: "personal_sign_in_required" } });
  });
});

it("uses a dashed slug to page through CLI feedback and revise the same historical source", async () => {
  const { main, slug, owner, versionId, original } = await review("-nautical");
  const subject = "Adjust label";
  const { thread_id } = await main.post(subject);
  const replies = await main.replies(thread_id, 31);
  const run = await cli(owner.token);
  expect((await run(0, "comments", "list", "--", slug)).items[0].threadId).toBe(thread_id);
  const focus = ["--", slug, thread_id];
  expect((await run(0, "comments", "context", ...focus)).artifact.originalVersionId).toBe(versionId);
  const { messages } = await run(0, "comments", "read", ...focus);
  expect(messages.nextCursor).toBeTruthy();
  const rest = await run(0, "comments", "read", "--cursor", messages.nextCursor, ...focus);
  expect(rest.nextCursor).toBeNull();
  const all = [...messages.items, ...rest.items];
  expect(all).toHaveLength(32);
  expect(new Set(all.map(item => item.id)).size).toBe(32);
  expect(all.map(item => item.content.body).sort()).toEqual([subject, ...replies].sort());
  const historical = () => run(0, "read", "--file", "index.html", "--version-id", versionId, "--", slug);
  expect((await historical()).text).toContain(original);
  const file = join(directory, "channel.html");
  writeFileSync(file, "<p>Corrected label</p>");
  const save = (code: number, key: string) => run(code, "update", "--expected-version", versionId, "--operation-key", key, "--", slug, file);
  const result = await save(0, "correction:north");
  expect(result.slug).toBe(slug);
  expect(result.versionId).not.toBe(versionId);
  expect((await save(0, "correction:north")).versionId).toBe(result.versionId);
  await save(4, "correction:east");
  expect((await owner.ok("find")).owned).toHaveLength(1);
  expect((await historical()).text).toContain(original);
});

async function bridge(token: string, check: (client: Client) => Promise<void>) {
  const { createLocalMcpServer } = await import("../../cli/src/mcp");
  const headers: (string | null)[] = [];
  const relay = await createLocalMcpServer({
    baseUrl: origin, token, version: "fixture", log: () => {},
    fetch: async (input, init) => {
      const request = new Request(input, init);
      headers.push(request.headers.get("authorization"));
      return request.method === "POST" ? POST(request) : GET();
    },
  });
  const peer = new Client({ name: "shelf", version: "1" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([relay.server.connect(remote), peer.connect(local)]);
    await check(peer);
    expect(headers.length).toBeGreaterThan(0);
    expect(headers.every(value => value === "Bearer " + token)).toBe(true);
  } finally {
    await peer.close();
    await relay.close();
  }
}

it("relays catalog metadata, instructions, a resource and live data through the local server", async () => {
  const { token } = await account();
  await bridge(token, async peer => {
    expect(peer.getInstructions()).toMatch(/^Reslope /);
    expect(peer.getInstructions()).toContain("Reslope is the connected remote library");
    const { tools } = await peer.listTools();
    expect(tools.map(t => t.name).sort()).toEqual([...mcpTools, ...dataMcpTools].map(([name]) => name).sort());
    for (const [name, readOnly] of [["reslope_data_read", true], ["reslope_data_write", false]] as const) {
      expect(tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(readOnly);
    }
    const tool = async (action: string, fields = {}) => {
      const result = await peer.callTool(rpc(action, fields).params);
      expect(result.isError).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const { slug } = await tool("publish", { html: "<p>Currents</p>", capabilities: { db: {} }, share: false });
    expect((await tool("find")).owned).toContainEqual(expect.objectContaining({ slug }));
    const path = "stations/pier", data = { speed: 4 };
    await tool("data_write", { slug, path, data, action: "set" });
    expect(await tool("data_read", { slug, path, action: "get" })).toMatchObject({ document: { data, path }, dataTrust: "untrusted" });
    const instructions = await peer.readResource({ uri: "reslope://skill" });
    expect(JSON.stringify(instructions.contents[0])).toContain(origin);
  });
});

it("points a revoked local connection to login", async () => {
  const { id, headers, token } = await account();
  await bridge(token, async peer => {
    expect((await peer.callTool(rpc("find").params)).isError).not.toBe(true);
  });
  const request = new Request(tokenUrl + "/" + id, { method: "DELETE", headers });
  expect((await DELETE(request, { params: Promise.resolve({ id }) })).status).toBe(200);
  await bridge(token, async peer => {
    const result = await peer.callTool(rpc("find").params);
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0].text).toMatch(/rejected the token.*reslope login/);
  });
});
