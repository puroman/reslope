import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const pages = {
  "AGENTS.md": ["markdown", "# Working with artifacts"],
  "llms.txt": ["plain", "# Artifact library"],
  "for-agents.md": ["markdown", "---\nname:"],
};

export async function assertAgentDocuments(base, request = fetch) {
  const visit = (url, options) => request(url, { redirect: "manual", ...options });
  const destinations = new Set();
  for (const [name, [format, prefix]] of Object.entries(pages)) {
    const address = base + "/" + name;
    const get = await visit(address, { headers: { "accept-language": "zh-CN" } });
    assert.equal(get.status, 200, address);
    const headers = get.headers;
    assert.equal(headers.get("content-type"), "text/" + format + "; charset=utf-8");
    for (const forbidden of ["location", "set-cookie"]) assert.equal(headers.get(forbidden), null);
    assert.equal(headers.get("cache-control"), "public, max-age=3600");
    for (const field of [/host/i, /x-forwarded-proto/i]) assert.match(headers.get("vary"), field);
    const text = await get.text();
    assert(text.startsWith(prefix), address);
    assert(text.includes(base), "Missing canonical base in " + name);
    assert.doesNotMatch(text, /\{\{BASE_URL\}\}|reslope\.example\.com/, "Unresolved placeholder in " + name);
    if (name !== "for-agents.md") for (const [, href] of text.matchAll(/\]\((https?:\/\/[^)]+)\)/g)) {
      assert(href.startsWith(base + "/"), "Link escaped canonical mount: " + href);
      destinations.add(href);
    }
    const head = await visit(address, { method: "HEAD" });
    assert.equal(head.status, 200, "HEAD " + address);
    assert.equal(await head.text(), "");
    for (const field of ["content-type", "cache-control", "vary"]) assert.equal(head.headers.get(field), headers.get(field));
  }
  assert(destinations.size >= 5, "Expected the guide, connection page, CLI and MCP links");
  for (const href of destinations) {
    const page = await visit(href);
    assert.equal(page.status, 200, "Broken documentation link: " + href);
    const anchor = new URL(href).hash.substring(1);
    if (anchor) assert((await page.text()).includes('id="' + anchor + '"'), "Missing anchor: " + href);
  }
}

const [, executable, address] = process.argv;
if (executable && pathToFileURL(executable).href === import.meta.url) {
  assert(address, "Usage: node scripts/test-agent-documents.mjs <base-url>");
  await assertAgentDocuments(address);
  console.log("PASS: anonymous agent documents, GET/HEAD headers, canonical links and anchors");
}
