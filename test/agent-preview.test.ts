import { afterEach, beforeEach, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { closeDbForTests } from "@/lib/db";
import { createSite } from "@/lib/sites";
import { detectEntry } from "@/lib/upload";
import { createRemoteMcpServer } from "@/lib/mcp/server";
import { GET } from "@/lib/application/preview-file";

const bytes = (s: string) => new TextEncoder().encode(s);
const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}<script>window.ran = true</script></body></html>`;
const get = (slug: string, query = "") => GET(new Request(`https://preview.test/api/preview/${slug}${query}`), { params: Promise.resolve({ slug }) });
const folder = async (files: Record<string, string>) => (await createSite({ mode: "folder", files: Object.entries(files).map(([relpath, text]) => ({ relpath, bytes: bytes(text) })) }, {})).site;

beforeEach(() => { process.env.RESLOPE_DEFAULT_VISIBILITY = "public"; });
afterEach(async () => { await closeDbForTests(); delete process.env.RESLOPE_DEFAULT_VISIBILITY; });

it("uses a root preview.html for the feed thumbnail and keeps the entry for viewers", async () => {
  const site = await folder({ "index.html": page("Full app"), "preview.html": page("Purpose card") });
  const thumb = await (await get(site.slug, "?thumb=1")).text();
  expect(thumb).toContain("Purpose card");
  expect(thumb).not.toMatch(/<script/i);
  expect(await (await get(site.slug, "?__artifact_thumb=1")).text()).toContain("Purpose card");
  expect(await (await get(site.slug)).text()).toContain("Full app");
});

it("fills the thumbnail with a root preview.png when there is no preview.html", async () => {
  const site = await folder({ "index.html": page("Full app"), "preview.png": "png-bytes" });
  const response = await get(site.slug, "?thumb=1");
  expect(response.headers.get("content-type")).toContain("text/html");
  const html = await response.text();
  expect(html).toContain('<img src="preview.png"');
  expect(html).toContain("<base href=");
  expect(html).not.toContain("Full app");
});

it("prefers preview.html over preview.png and falls back to the entry without either", async () => {
  const both = await folder({ "index.html": page("Full app"), "preview.html": page("Purpose card"), "preview.png": "png-bytes" });
  expect(await (await get(both.slug, "?thumb=1")).text()).toContain("Purpose card");
  const plain = await folder({ "index.html": page("Full app") });
  expect(await (await get(plain.slug, "?thumb=1")).text()).toContain("Full app");
});

it("never picks preview.html as the entry while another page exists", () => {
  expect(detectEntry(["report.html", "preview.html"])).toBe("report.html");
  expect(detectEntry(["preview.html"])).toBe("preview.html");
  expect(detectEntry(["index.html", "preview.html"])).toBe("index.html");
});

async function mcpClient() {
  const server = createRemoteMcpServer(new Request("http://localhost/mcp"));
  const client = new Client({ name: "preview", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

it("guides agents to the preview skill and a blank frame", async () => {
  const { client, close } = await mcpClient();
  try {
    expect(client.getInstructions()).toContain("reslope://preview-skill");
    const { tools } = await client.listTools();
    const publish = tools.find(tool => tool.name === "reslope_publish")?.description ?? "";
    expect(publish).toContain("preview.html");
    expect(publish.indexOf("reslope_set_preview")).toBeLessThan(450);
    const start = tools.find(tool => tool.name === "reslope_upload_start")?.description ?? "";
    expect(start.slice(0, 220)).toContain("preview.png");
    const template = (await client.readResource({ uri: "reslope://preview-template" })).contents[0] as { mimeType: string; text: string };
    expect(template.mimeType).toBe("text/html");
    expect(template.text).toContain("1280");
    expect(template.text).not.toMatch(/<script/i);
    expect(template.text).toContain("reslope://preview-skill");
    const skill = (await client.readResource({ uri: "reslope://preview-skill" })).contents[0] as { mimeType: string; text: string };
    expect(skill.mimeType).toBe("text/markdown");
    const guide = await client.callTool({ name: "reslope_guide", arguments: { topic: "preview" } });
    expect((guide.content as { text: string }[])[0].text).toContain("Choose a form");
    for (const step of ["Find the one idea", "Choose a form", "Inherit", "Compose", "honest", "Build and check"]) expect(skill.text).toContain(step);
  } finally { await close(); }
});
