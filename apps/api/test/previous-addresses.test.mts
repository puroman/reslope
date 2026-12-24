import assert from "node:assert/strict";
import test from "node:test";
import { mount, readJson, startPublicationFixture } from "./publication-fixture.mts";

// Remove with the old addresses in the next minor release.
test("a 0.2 client publishes, retries across the upgrade and reads on the old addresses", async t => {
  const { http } = await startPublicationFixture(t);
  const body = { mode: "paste", html: "<h1>Kept address</h1>", title: "Kept address" };
  const key = "kept-address-1";
  const first = await http("/api/sites", { method: "POST", body, key });
  assert.equal(first.headers.get("reslope-api-version"), "1");
  assert.equal(first.headers.get("link"), `<${mount}/api/v1/artifacts>; rel="successor-version"`);
  const created = await readJson(first, 200);
  const again = await readJson(await http("/api/v1/artifacts", { method: "POST", body, key }), 200);
  assert.equal(again.versionId, created.versionId, "the same key on the new address returns the saved result");
  assert.equal((await readJson(await http(`/api/operations/${key}`), 200)).result.versionId, created.versionId);
  for (const site of [`/api/sites/${created.slug}`, `/api/v1/artifacts/${created.slug}`]) {
    assert.match((await readJson(await http(site + "/text"), 200)).text, /Kept address/);
    assert.equal((await http(site, { token: null })).status, 404);
  }
  assert.ok((await readJson(await http("/api/me/sites"), 200)).owned.some((item: any) => item.slug === created.slug));

  const { versionId } = await readJson(await http("/api/uploads", { method: "POST", body: { title: "Staged" } }), 201);
  const upload = `/api/uploads/${versionId}`;
  await readJson(await http(`${upload}/files/index.html`, { method: "PUT", bytes: "<h1>Staged</h1>" }), 200);
  assert.ok((await readJson(await http(`${upload}/commit`, { method: "POST" }), 201)).slug);
});
