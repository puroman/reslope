import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { unzipSync } from "fflate";
import { describe, expect, it as test } from "vitest";
import { mcpTools, dataMcpTools } from "@reslope/contracts/mcp-tools";

const { MCP_E2E_URL: address, MCP_E2E_TOKEN: credential } = process.env;
const endpoint = address + "/mcp";
const authorization = "Bearer " + credential;
const block = 256 * 1024;

async function connect() {
  const peer = new Client({ name: "release-probe", version: "2" });
  await peer.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { authorization } } }));
  async function invoke(action: string, args: Record<string, unknown> = {}) {
    const answer = await peer.callTool({ name: "reslope_" + action, arguments: args });
    expect(answer.isError, action).not.toBe(true);
    const [first] = answer.content as { type: string; text: string }[];
    expect(first.type).toBe("text");
    return JSON.parse(first.text);
  }
  return { peer, invoke };
}

async function command(home: string, args: string[], stdin = "", chunked = false) {
  const child = spawn(process.execPath, ["cli/bin/reslope.js", "--json", ...args], {
    env: {
      ...process.env, HOME: home, XDG_CONFIG_HOME: undefined, RESLOPE_CONFIG_DIR: undefined,
      RESLOPE_URL: address, RESLOPE_TOKEN: credential, RESLOPE_ONE_SHOT_LIMIT: chunked ? "1048576" : undefined,
    },
    timeout: 60_000,
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", part => { output += part; });
  child.stderr.resume();
  child.stdin.end(stdin);
  const [status] = await once(child, "close");
  expect(status, args[0]).toBe(0);
  return JSON.parse(output);
}

type Session = Awaited<ReturnType<typeof connect>> & {
  track: (slug: string) => string;
  forget: (slug: string) => void;
};
const it = test.extend<{ session: Session; directory: string }>({
  session: async ({}, exercise) => {
    const { peer, invoke } = await connect();
    const owned = new Set<string>();
    const track = (slug: string) => {
      expect(slug).toBeTruthy();
      owned.add(slug);
      return slug;
    };
    try { await exercise({ peer, invoke, track, forget: slug => owned.delete(slug) }); }
    finally {
      try { await Promise.all(Array.from(owned, slug => invoke("delete", { slug }))); }
      finally { await peer.close(); }
    }
  },
  directory: async ({}, exercise) => {
    const path = mkdtempSync(join(tmpdir(), "catalog-probe-"));
    try { await exercise(path); } finally { rmSync(path, { recursive: true, force: true }); }
  },
});

describe.skipIf(!address || !credential)("installed API and CLI", () => {
  test("denies discovery with an unknown token", async () => {
    const result = await fetch(endpoint, { method: "POST", headers: { authorization: "Bearer not-issued" }, body: "{}" });
    expect(result.status).toBe(401);
  });

  test.each(["visitor", "operator"])("the retired claim route refuses a %s", async role => {
    const response = await fetch(address + "/api/v1/artifacts/unused/claim", {
      method: "POST", headers: role === "operator" ? { authorization } : {},
    });
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ code: "claim_disabled" });
  });

  it("reports the operator identity, storage limits and advertised tool order", async ({ session }) => {
    expect(await session.invoke("connection")).toMatchObject({
      operator: true, dataLimits: { maxBytes: expect.any(Number), maxDocs: expect.any(Number) },
    });
    const list = await session.peer.listTools();
    expect(list.tools.map(({ name, title }) => [name, title])).toEqual([...mcpTools, ...dataMcpTools]);
  });

  it("keeps the official reference pinned across a replacement and supports clearing and restoring it", async ({ session }) => {
    const { invoke, track } = session;
    const html = "<html><body>Departures at noon</body></html>";
    const published = await invoke("publish", { official: true, html, share: false });
    const slug = track(published.slug);
    const { versionId } = await invoke("export", { slug });
    expect(published.officialVersionId).toBe(versionId);
    const page = await invoke("export", { slug, version_id: versionId, path: "index.html" });
    expect(Buffer.from(page.base64, "base64").toString()).toBe(html);
    await invoke("update", { slug, expected_version: versionId, html: "<html><body>Evening departures</body></html>" });
    expect((await invoke("read", { slug })).text).toContain("Evening departures");
    const snapshot = () => invoke("get_artifact", { slug });
    const current = await snapshot();
    expect(current.officialVersionId).toBe(versionId);
    await invoke("clear_official", { slug, expected_revision: current.officialRevision });
    expect((await snapshot()).officialVersionId).toBeNull();
    await invoke("set_official", { slug, version_id: versionId, expected_revision: current.officialRevision + 1 });
    expect((await snapshot()).officialVersionId).toBe(versionId);
  });

  it("reassembles the bytes of each page in a pinned multi-file export", async ({ session }) => {
    const { invoke, track } = session;
    const { versionId: upload_id } = await invoke("upload_start", { title: "Survey samples" });
    const binary = randomBytes(12 * block + 7);
    const asset = "samples/river.bin";
    const files = new Map([["index.html", Buffer.from("<h1>River survey</h1>")], [asset, binary]]);
    for (const [path, bytes] of files) {
      for (let start = 0; start < bytes.length; start += block) {
        const part = bytes.subarray(start, start + block);
        await invoke("upload_write", { path, upload_id, index: start / block, base64: part.toString("base64"), final: start + part.length === bytes.length });
      }
    }
    const slug = track((await invoke("publish", { upload_id, share: false })).slug);
    let offset = 0;
    while (offset < binary.length) {
      const page = await invoke("export", { slug, version_id: upload_id, path: asset, offset });
      const chunk = Buffer.from(page.base64, "base64");
      expect(chunk.length).toBeGreaterThan(0);
      expect(page.nextOffset).toBe(offset + chunk.length);
      expect(chunk.equals(binary.subarray(offset, page.nextOffset))).toBe(true);
      expect(page.done).toBe(page.nextOffset === binary.length);
      offset = page.nextOffset;
    }
  }, 120_000);

  it("uses the CLI to edit, designate, copy, find and retire a page that MCP can inspect", async ({ session, directory }) => {
    const cli = (args: string[], input?: string) => command(directory, args, input);
    const first = await cli(["publish", "-", "--share", "none", "--official"], "<html><body>Morning tide</body></html>");
    const slug = session.track(first.slug ?? first.site?.slug);
    expect((await cli(["read", "--", slug])).text).toContain("Morning tide");
    await cli(["update", "--title", "Tide chart", "--", slug]);
    const info = await cli(["info", "--shares", "--", slug]);
    expect(info.title).toBe("Tide chart");
    expect(info.currentVersionId).toBe(first.officialVersionId);
    const term = "tide" + randomBytes(6).toString("hex");
    const result = await cli(["edit", "--expected-version", info.currentVersionId, "--file", info.files[0], "--", slug, "-"], "<html><body>Quayside Afternoon " + term + "</body></html>");
    expect(result.versionId).not.toBe(info.currentVersionId);
    const target = slug.startsWith("-") ? ["--", slug] : [slug];
    expect((await cli(["official", "set", ...target, result.versionId])).officialVersionId).toBe(result.versionId);
    await cli(["official", "clear", ...target]);
    expect((await cli(["info", ...target])).officialVersionId).toBeNull();
    expect((await cli(["read", "--", slug])).text).toContain("Afternoon " + term);
    const copy = session.track((await cli(["fork", "--", slug])).slug);
    expect(copy).not.toBe(slug);
    // An operator has no personal library. Make this synthetic page discoverable for the query.
    if (first.visibility !== "public") await cli(["visibility", "--", slug, "public"]);
    const matches = await cli(["find", "Afternoon", term]);
    expect(matches.results).toContainEqual(expect.objectContaining({ slug }));
    await cli(["rename", "--", slug, "Tide chart"]);
    expect((await session.invoke("get_artifact", { slug })).title).toBe("Tide chart");
    await cli(["rename", "--", slug, "Shoreline observations"]);
    expect((await session.invoke("get_artifact", { slug })).title).toBe("Shoreline observations");
    await cli(["delete", "--", slug]);
    session.forget(slug);
  }, 120_000);

  it("exports a folder losslessly and uses its version for the next chunked CLI update", async ({ session, directory }) => {
    const cli = (...args: string[]) => command(directory, args, "", true);
    const folder = join(directory, "survey");
    mkdirSync(folder);
    const bytes = randomBytes(12 * block + 7);
    const page = join(folder, "index.html");
    writeFileSync(page, "<p>Spring observations</p>");
    writeFileSync(join(folder, "tide.bin"), bytes);
    const result = await cli("publish", folder, "--share", "none");
    const slug = session.track(result.slug ?? result.site?.slug);
    const archive = join(directory, "dataset.zip");
    const { versionId } = await cli("export", "--out", archive, "--", slug);
    expect(bytes.equals(unzipSync(readFileSync(archive))["tide.bin"])).toBe(true);
    writeFileSync(page, "<p>Autumn observations</p>");
    await cli("update", "--expected-version", versionId, "--", slug, folder);
    expect((await cli("read", "--", slug)).text).toContain("Autumn observations");
  }, 120_000);
});
