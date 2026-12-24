import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { zipSync } from "fflate";
import { until } from "./fixture.mts";
import { loseReply, mount, openMcp, readJson, startPublicationFixture } from "./publication-fixture.mts";

const route = "/api/v1/publications";
const html = (label: string) => `<!doctype html><html><head><title>Publication fixture</title></head><body><h1>${label}</h1></body></html>`;
const details = (label: string) => ({
  description: `${label} description`,
  tags: [`fixture-${label.toLowerCase().replaceAll(" ", "-")}`, "type:report"],
  preview: { headline: `${label} preview` },
});
const artifactPath = (slug: string) => `/api/v1/artifacts/${encodeURIComponent(slug)}`;

function assertLocation(result: any, slug = result.slug) {
  assert.equal(typeof slug, "string");
  assert.ok(slug.length > 0);
  assert.equal(result.slug, slug);
  assert.equal(new URL(result.url, "http://publication.example.test").pathname, `${mount}/s/${slug}`);
  assert.equal(typeof result.versionId, "string");
  assert.ok(result.versionId.length > 0);
}

async function assertPublication(fixture: any, { slug, title, body, access, versions, officialVersionId, file }: {
  slug: string; title: string; body: any; access: any; versions: any; officialVersionId: any; file?: string;
}) {
  const path = artifactPath(slug);
  const { http } = fixture;
  const source = file ? `${path}?${new URLSearchParams({ file })}` : path;
  const [site, history, tagList, visibility] = await Promise.all([
    http(source).then((response: any) => readJson(response, 200)),
    http(path + "/versions").then((response: any) => readJson(response, 200)),
    http(path + "/tags").then((response: any) => readJson(response, 200)),
    http(path + "/sharing").then((response: any) => readJson(response, 200)),
  ]);
  assert.equal(site.slug, slug);
  assert.equal(site.title, title);
  assert.equal(site.content, body.html);
  assert.equal(site.sourceAccess, true);
  assert.equal(site.description, body.description);
  assert.equal(site.preview.source, "card");
  assert.equal(site.preview.card.headline, body.preview.headline);
  assert.deepEqual(tagList.tags.toSorted(), body.tags.toSorted());
  assert.equal(site.access, access);
  assert.equal(visibility.access, access);
  assert.equal(history.currentVersionId, versions[0]);
  assert.deepEqual(history.versions.map((version: any) => version.id), versions);
  if (officialVersionId) {
    assert.equal(history.versions.find((version: any) => version.official)?.id, officialVersionId);
  }
  assert.deepEqual(await fixture.durableVersions(slug, title), versions);
  return site.preview.revision;
}

async function assertReaderAccess(fixture: any, slug: string, versionId: string, body: any, file?: string) {
  const { http, actors } = fixture;
  const path = artifactPath(slug);
  const source = file ? `${path}?${new URLSearchParams({ file })}` : path;
  const reader = await readJson(await http(source, { token: actors.team.token }), 200);
  assert.equal(reader.version.id, versionId);
  assert.equal(reader.access, "team");
  assert.equal(reader.description, body.description);
  assert.equal(reader.preview.card.headline, body.preview.headline);
  assert.equal(reader.sourceAccess, true);
  assert.equal(reader.content, body.html);
  assert.equal(reader.site.ownerId, undefined);
  await readJson(await http(path, { token: null }), 404);
  await readJson(await http(path, { token: actors.guest.token }), 404);
}

async function changePreview(fixture: any, state: any) {
  const preview = { headline: "Later approved preview" };
  const response = await fixture.http(artifactPath(state.slug) + "/preview", {
    method: "PUT", body: { card: preview },
  });
  const updated = await readJson(response, 200);
  assert.equal(updated.card.headline, preview.headline);
  return { ...state, access: "team", body: { ...state.body, preview } };
}

function assertStale(result: any, versionId: string) {
  assert.equal(result.code, "version_conflict");
  assert.equal(result.currentVersionId, versionId);
}

test("standalone HTTP and MCP publication against PostgreSQL", { timeout: 90_000 }, async (t) => {
  const fixture = await startPublicationFixture(t);
  const { http, actors, base } = fixture;

  await t.test("HTTP recovers a lost publication, rejects a stale write, and retries access alone", async (t) => {
    const title = "HTTP publication fixture";
    const first = { title, html: html("HTTP first version"), ...details("HTTP first"), visibility: "private", official: true };
    const key = randomUUID();
    const options = await http(route, { method: "OPTIONS", token: null });
    assert.equal(options.status, 204);
    await readJson(await http(route, { method: "POST", body: first, key, token: null }), 401);
    const fault = await loseReply(t, base, (req) =>
      req.method === "POST" && req.url === mount + route && req.headers["idempotency-key"] === key);
    await assert.rejects(http(route, { method: "POST", body: first, key, base: fault.base }), TypeError);
    assert.equal(fault.lost()?.status, 200);
    const operation = "/api/v1/operations/" + key;
    const recovery = await readJson(await http(operation), 200);
    assert.equal(recovery.status, "completed");
    await readJson(await http(operation, { token: actors.guest.token }), 404);

    const ownerMcp = await openMcp(t, base, actors.owner.token);
    const result = await ownerMcp("publish", { ...first, operation_key: key });
    assertLocation(result);
    const replay = await readJson(await http(route, { method: "POST", body: first, key }), 200);
    assert.equal(replay.versionId, result.versionId);
    assert.equal(recovery.result.slug, result.slug);
    assert.equal(recovery.result.versionId, result.versionId);
    const { slug, versionId } = result;

    const original = { slug, title, body: first, access: "private", versions: [versionId], officialVersionId: versionId };
    await assertPublication(fixture, original);
    await readJson(await http(artifactPath(slug), { token: actors.team.token }), 404);
    await fixture.grantEditor(slug);

    const update = {
      slug, expected_version: versionId, html: html("HTTP editor version"), visibility: "team",
    };
    const editor = { method: "POST", token: actors.collaborator.token, key: randomUUID(), body: update };
    const partial = await readJson(await http(route, editor), 200);
    assertLocation(partial, slug);
    assert.match(partial.visibilityError, /content was saved/i);
    assert.notEqual(partial.versionId, versionId);
    const saved = { ...original, body: { ...first, html: update.html }, versions: [partial.versionId, versionId] };
    const savedRevision = await assertPublication(fixture, saved);
    await readJson(await http(artifactPath(slug), { token: actors.team.token }), 404);

    const stale = { ...update, html: html("Must not save HTTP stale content"), ...details("HTTP stale") };
    assertStale(await readJson(await http(route, { method: "POST", body: stale, key: randomUUID() }), 409), partial.versionId);
    assert.equal(await assertPublication(fixture, saved), savedRevision);

    await fixture.promoteEditor(slug);
    const readOnly = await fixture.readOnlyCredential(actors.collaborator);
    const receipt = await readJson(await http("/api/v1/operations/" + editor.key, { token: readOnly }), 200);
    assert.equal(receipt.result.versionId, partial.versionId);
    const denied = await readJson(await http(route, { ...editor, token: readOnly }), 403);
    assert.equal(denied.code, "insufficient_scope");
    assert.equal(await assertPublication(fixture, saved), savedRevision);
    const resumed = await readJson(await http(route, editor), 200);
    assert.equal(resumed.versionId, partial.versionId);
    assert.equal(resumed.visibilityError, undefined);
    assert.equal(await assertPublication(fixture, { ...saved, access: "team" }), savedRevision);

    const access = await readJson(await http(artifactPath(slug) + "/sharing", { method: "PUT", body: { visibility: "team" } }), 200);
    assert.equal(access.access, "team");
    assert.equal(await assertPublication(fixture, { ...saved, access: "team" }), savedRevision);
    await assertReaderAccess(fixture, slug, partial.versionId, saved.body);

    const later = await changePreview(fixture, saved);
    const laterRevision = await assertPublication(fixture, later);
    assert.equal((await ownerMcp("publish", { ...first, operation_key: key })).versionId, versionId);
    assert.equal(await assertPublication(fixture, later), laterRevision);
  });

  await t.test("MCP recovers a lost publication, rejects a stale write, and retries access alone", async (t) => {
    const title = "MCP publication fixture";
    const first = {
      title, html: html("MCP first version"), ...details("MCP first"), visibility: "private", official: true, operation_key: randomUUID(),
    };
    const owner = await openMcp(t, base, actors.owner.token);
    const editor = await openMcp(t, base, actors.collaborator.token);
    const reader = await openMcp(t, base, actors.team.token);
    const fault = await loseReply(t, base, (req, body, result) => {
      if (req.method !== "POST" || req.url !== mount + "/mcp") return false;
      const call = JSON.parse(body.toString());
      if (call.method !== "tools/call" || call.params.arguments.operation_key !== first.operation_key) return false;
      const reply = JSON.parse(result.toString()).result;
      return reply && !reply.isError;
    });
    const interrupted = await openMcp(t, fault.base, actors.owner.token);
    await assert.rejects(interrupted("publish", first));
    assert.equal(fault.lost()?.status, 200);
    const recovery = await owner("operation_status", { key: first.operation_key });
    assert.equal(recovery.status, "completed");
    const { operation_key: firstKey, ...firstBody } = first;
    const preceding = await readJson(await http("/api/v1/operations/" + firstKey), 200);
    assert.equal(preceding.result.versionId, recovery.result.versionId);
    const result = await readJson(await http(route, { method: "POST", body: firstBody, key: firstKey }), 200);
    assertLocation(result);
    assert.equal((await owner("publish", first)).versionId, result.versionId);
    assert.equal(recovery.result.slug, result.slug);
    assert.equal(recovery.result.versionId, result.versionId);
    const { slug, versionId } = result;
    const original = { slug, title, body: first, access: "private", versions: [versionId], officialVersionId: versionId };
    await assertPublication(fixture, original);
    await reader("get_artifact", { slug }, { error: true });
    await fixture.grantEditor(slug);

    const update = {
      slug, expected_version: versionId, html: html("MCP editor version"), visibility: "team",
      operation_key: randomUUID(),
    };
    const partial = await editor("update", update);
    assertLocation(partial, slug);
    assert.match(partial.visibilityError, /content was saved/i);
    assert.notEqual(partial.versionId, versionId);
    const saved = { ...original, body: { ...first, html: update.html }, versions: [partial.versionId, versionId] };
    const savedRevision = await assertPublication(fixture, saved);
    assert.equal((await editor("update", update)).versionId, partial.versionId);
    await reader("get_artifact", { slug }, { error: true });

    const stale = {
      ...update, html: html("Must not save MCP stale content"), ...details("MCP stale"), operation_key: randomUUID(),
    };
    assertStale(await owner("update", stale, { error: true }), partial.versionId);
    assert.equal(await assertPublication(fixture, saved), savedRevision);

    await fixture.promoteEditor(slug);
    const readOnly = await fixture.readOnlyCredential(actors.collaborator);
    const readOnlyMcp = await openMcp(t, base, readOnly);
    const receipt = await readOnlyMcp("operation_status", { key: update.operation_key });
    assert.equal(receipt.result.versionId, partial.versionId);
    const denied = await readJson(await http("/mcp", {
      method: "POST", token: readOnly, headers: { accept: "application/json, text/event-stream" },
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "reslope_update", arguments: update } },
    }), 403);
    assert.equal(denied.code, "insufficient_scope");
    assert.equal(await assertPublication(fixture, saved), savedRevision);
    const resumed = await editor("update", update);
    assert.equal(resumed.versionId, partial.versionId);
    assert.equal(resumed.visibilityError, undefined);
    assert.equal(await assertPublication(fixture, { ...saved, access: "team" }), savedRevision);

    assert.equal((await owner("set_visibility", { slug, visibility: "team" })).access, "team");
    assert.equal(await assertPublication(fixture, { ...saved, access: "team" }), savedRevision);
    const info = await reader("get_artifact", { slug });
    assert.equal(info.version.id, partial.versionId);
    assert.equal(info.sourceAccess, true);
    assert.equal(info.access, "team");
    assert.equal(info.description, saved.body.description);
    assert.equal(info.preview.card.headline, saved.body.preview.headline);
    await assertReaderAccess(fixture, slug, partial.versionId, saved.body);

    const later = await changePreview(fixture, saved);
    const laterRevision = await assertPublication(fixture, later);
    const replay = await readJson(await http(route, { method: "POST", body: firstBody, key: firstKey }), 200);
    assert.equal(replay.versionId, versionId);
    assert.equal(await assertPublication(fixture, later), laterRevision);
  });

  await t.test("commits a staged Draft with its requested audience", async () => {
    const title = "Staged draft fixture";
    const { versionId } = await readJson(await http("/api/v1/uploads", {
      method: "POST", body: { title },
    }), 201);
    await readJson(await http(`/api/v1/uploads/${versionId}/files/index.html`, {
      method: "PUT", bytes: Buffer.from(html("Staged draft")),
    }), 200);
    const { slug } = await readJson(await http(route, {
      method: "POST", body: { title, upload_id: versionId, visibility: "public", draft: true }, key: randomUUID(),
    }), 200);
    const artifact = await readJson(await http(artifactPath(slug)), 200);
    assert.equal(artifact.status.draft, true);
    const catalog = await readJson(await http("/api/v1/artifacts", { token: null }), 200);
    assert.ok(!catalog.sites.some((site: any) => site.slug === slug));
  });

  await t.test("polling an archive job applies metadata and access before keyed replay", async () => {
    const title = "Archive publication fixture";
    const entry = html("Archive version");
    const attachment = "Archive fixture attachment\n";
    const archive = zipSync({
      "index.html": Buffer.from(entry),
      "attachment.txt": Buffer.from(attachment),
    });
    const opened = await readJson(await http("/api/v1/uploads", {
      method: "POST", body: { title, package: { source: "archive", name: "fixture.zip" } },
    }), 201);
    const { versionId } = opened;
    const upload = "/api/v1/uploads/" + versionId;
    const uploaded = await readJson(await http(upload + "/files/original", { method: "PUT", bytes: archive }), 200);
    assert.equal(uploaded.bytes, archive.length);

    const body = { title, upload_id: versionId, ...details("Archive"), visibility: "team", official: true };
    const key = randomUUID();
    const publish = () => http(route, { method: "POST", body, key });
    const submitted = await readJson(await publish(), 202);
    assert.equal(submitted.versionId, versionId);
    assert.match(submitted.status, /^(queued|processing)$/);

    const finished = await until(async () => {
      const job = await readJson(await http(upload), 200);
      assert.notEqual(job.status, "failed", `${JSON.stringify(job)}\n${fixture.log()}`);
      return job.status === "completed" && job.result;
    }, "the publication archive to finish");
    assertLocation(finished);
    assert.equal(finished.versionId, versionId);
    const { slug } = finished;

    const saved = {
      slug, title, body: { ...body, html: entry }, access: "team", versions: [versionId],
      officialVersionId: versionId, file: "index.html",
    };
    const savedRevision = await assertPublication(fixture, saved);
    const extracted = await readJson(await http(artifactPath(slug) + "?file=attachment.txt"), 200);
    assert.equal(extracted.content, attachment);
    await assertReaderAccess(fixture, slug, versionId, saved.body, saved.file);
    const operation = await readJson(await http("/api/v1/operations/" + key), 200);
    assert.equal(operation.status, "completed");
    assert.equal(operation.result.versionId, versionId);

    const later = { ...await changePreview(fixture, saved), access: "private" };
    const sharing = await readJson(await http(artifactPath(slug) + "/sharing", {
      method: "PUT", body: { visibility: later.access },
    }), 200);
    assert.equal(sharing.access, later.access);
    const laterRevision = await assertPublication(fixture, later);
    assert.notEqual(laterRevision, savedRevision);
    const replay = await readJson(await publish(), 200);
    assertLocation(replay, slug);
    assert.equal(replay.versionId, versionId);
    assert.equal(await assertPublication(fixture, later), laterRevision);
    await readJson(await http(artifactPath(slug), { token: actors.team.token }), 404);
  });
});
