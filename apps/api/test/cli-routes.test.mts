import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync } from "fflate";
import { readJson, startPublicationFixture } from "./publication-fixture.mts";

test("standalone API serves the CLI artifact and agent-document routes", async t => {
  const { http } = await startPublicationFixture(t);
  const title = "Local CLI report";
  const content = "<h1>Publication from the command line</h1>";
  const { slug, versionId } = await readJson(await http("/api/v1/publications", {
    method: "POST", body: { title, html: content, tags: ["report"], visibility: "private" },
  }), 200);
  const site = "/api/v1/artifacts/" + slug;
  assert.deepEqual((await readJson(await http(site + "/official"), 200)).officialVersionId, null);
  await readJson(await http(site + "/official", { method: "PUT", body: { versionId } }), 200);
  const text = await readJson(await http(site + "/text"), 200);
  assert.match(text.text, /Publication from the command line/);
  const found = await readJson(await http("/api/v1/search?q=Local%20CLI"), 200);
  assert.ok(found.results.some((item: any) => item.slug === slug));
  assert.ok((await readJson(await http("/api/v1/tags"), 200)).tags.some((item: any) => item.tag === "report"));
  const share = await readJson(await http(site + "/shares", { method: "POST", body: { policy: "public", versionId } }), 201);
  assert.ok((await readJson(await http(site + "/shares"), 200)).shares.some((item: any) => item.id === share.share.id));
  await readJson(await http(site + "/shares/" + share.share.id, { method: "DELETE" }), 200);
  for (const allowCopy of [false, true]) {
    await readJson(await http(site + "/fork", { method: "PATCH", body: { allowCopy } }), 200);
    assert.equal((await readJson(await http(site + "/fork"), 200)).allowCopy, allowCopy);
  }
  const fork = await readJson(await http(site + "/fork", { method: "POST" }), 200);
  assert.notEqual(fork.slug, slug);
  const download = await http(site + "/download?version_id=" + versionId);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("x-artifact-version"), versionId);
  const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
  assert.equal(new TextDecoder().decode(files["index.html"]), content);
  assert.equal((await http(site + "/download", { token: null })).status, 404);
  assert.equal((await http(site + "/comments/agent-list")).status, 200);
  const guide = await http("/for-agents.md", { token: null });
  assert.equal(guide.status, 200);
  assert.match(guide.headers.get("content-type")!, /text\/markdown/);
  assert.match(await guide.text(), /publication\.example\.test\/hub/);
});
