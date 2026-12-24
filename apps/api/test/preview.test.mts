import assert from "node:assert/strict";
import test from "node:test";
import { until } from "./fixture.mts";
import { readJson, startPublicationFixture } from "./publication-fixture.mts";

test("the standalone artifact page can read metadata and sandboxed preview bytes", async t => {
  const { http } = await startPublicationFixture(t);
  const published = await http("/api/v1/artifacts", {
    method: "POST",
    body: {
      title: "Private preview",
      mode: "folder",
      files: [
        { path: "index.html", content: "<h1>Fixture page</h1>" },
        { path: "assets/sample.mp4", content: "0123456789" },
        { path: "reports/index.html", content: "<h1>Nested report</h1>" },
      ],
    },
  });
  assert.equal(published.status, 200, await published.clone().text());
  const { slug, versionId } = await published.json();
  const site = "/api/v1/artifacts/" + slug + "?view=metadata";
  const metadata = await http(site);
  assert.equal(metadata.status, 200);
  const body = await metadata.json();
  assert.deepEqual(Object.keys(body).sort(), ["description", "kind", "slug", "status", "title", "version"]);
  assert.deepEqual(body.version, { id: versionId });
  assert.equal(body.status.lifecycle.state, "active");
  assert.deepEqual(body.status.selected, { versionId, role: "latest", number: 1 });
  assert.equal((await http(site, { token: null })).status, 404);
  assert.equal((await http(site + "&version=absent")).status, 404);

  const preview = "/api/preview/" + slug;
  assert.equal((await http(preview + "/", { token: null })).status, 404);
  for (const path of [preview, preview + "/"]) {
    const html = await http(path + "?__artifact_version=" + versionId);
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-security-policy")!, /sandbox\b/);
    assert.doesNotMatch(html.headers.get("content-security-policy")!, /allow-same-origin/);
    assert.match(await html.text(), /Fixture page/);
  }
  const directory = await http(preview + "/reports/");
  assert.equal(directory.status, 200);
  assert.match(await directory.text(), /Nested report/);

  const library = await http("/vendor/pdfjs/pdf.min.mjs", { method: "HEAD", token: null });
  assert.equal(library.status, 200);
  assert.match(library.headers.get("content-type")!, /javascript/);
  assert.equal(library.headers.get("access-control-allow-origin"), "*");
  assert.equal(library.headers.get("cache-control"), "public, max-age=3600");

  const partial = await http(preview + "/assets/sample.mp4", { headers: { range: "bytes=0-3" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("content-range"), "bytes 0-3/10");
  assert.equal(await partial.text(), "0123");
});

test("only authorized human reader projections record a direct opening", { timeout: 75_000 }, async t => {
  const { http, pool, actors } = await startPublicationFixture(t);
  const published = await readJson(await http("/api/v1/publications", {
    method: "POST", body: { title: "Reader audit fixture", html: "<p>Raw fixture content</p>", visibility: "private" },
  }), 200);
  const path = `/api/v1/artifacts/${published.slug}`;
  const reader = `${path}?view=reader&version=${published.versionId}`;
  const metadata = await readJson(await http(`${path}?view=metadata`, { headers: { "user-agent": "Metadata lookup" } }), 200);
  assert.equal((await http(reader, { method: "HEAD", headers: { "user-agent": "Head check" } })).status, 200);
  assert.equal((await http(reader, { token: null })).status, 404);
  assert.equal((await http(`${path}?view=reader&version=missing`)).status, 404);
  for (const headers of [
    { "user-agent": "Slackbot-LinkExpanding 1.0" },
    { "sec-purpose": "prefetch;prerender" },
    { "next-router-prefetch": "1" },
  ] as Record<string, string>[]) {
    assert.equal((await http(reader, { headers })).status, 200);
  }
  const openings = async () => (await pool.query(
    "SELECT user_id, anon_id, ip, user_agent FROM site_views WHERE site_id=(SELECT id FROM sites WHERE slug=$1)",
    [published.slug],
  )).rows;
  assert.deepEqual(await openings(), []);
  const human = await readJson(await http(reader, {
    headers: { "user-agent": "Mozilla/5.0 Example browser", "x-real-ip": "192.0.2.15" },
  }), 200);
  assert.deepEqual(human, metadata);
  assert.equal(human.version.id, published.versionId);
  await until(async () => (await openings()).length, "the authorized direct reader view");
  assert.equal((await http(reader, { headers: { "user-agent": "Mozilla/5.0 Refresh" } })).status, 200);
  assert.deepEqual(await openings(), [{
    user_id: actors.owner.id, anon_id: null, ip: "192.0.2.15", user_agent: "Mozilla/5.0 Example browser",
  }]);
});
