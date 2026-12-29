import assert from "node:assert/strict";
import test from "node:test";
import { readJson, startPublicationFixture } from "./publication-fixture.mts";

test("reader sharing exposes the owner's policy, independent grants and view history", async t => {
  const { http, actors } = await startPublicationFixture(t);
  const { slug } = await readJson(await http("/api/v1/publications", {
    method: "POST", body: { html: "<p>Shared locally</p>", title: "Owner workflow", visibility: "private" },
  }), 200);
  const site = "/api/v1/artifacts/" + slug;
  const reader = site + "?view=metadata&controls=sharing";
  const owner = await readJson(await http(reader), 200);
  assert.equal(owner.management.visibility, "private");
  const controls = site + "?view=metadata&controls=reader";
  const ownerControls = await readJson(await http(controls), 200);
  assert.deepEqual(ownerControls.permissions, {
    canRename: true, canDelete: true, needsLogin: false, canEditContent: true,
    canRollback: true, canReadSource: true, canReadAudit: true, canManageLifecycle: true,
    canSaveTemplate: true,
  });
  assert.equal(ownerControls.details.visibility, "private");
  assert.equal(ownerControls.details.pinned, false);
  assert.ok(ownerControls.details.participants.some((person: any) => person.role === "author"));
  for (const person of ownerControls.details.participants) {
    assert.deepEqual(Object.keys(person).sort(), ["avatarUrl", "name", "role", "tone"]);
  }
  assert.equal(Object.hasOwn(owner, "details"), false);
  const deniedControls = await http(controls, { token: null });
  assert.match(deniedControls.headers.get("cache-control") ?? "", /no-store/);
  assert.match(deniedControls.headers.get("Artifact-Agent-Help") ?? "", /http:\/\/publication\.example\.test\/hub\/mcp/);
  assert.deepEqual(await readJson(deniedControls, 403), { error: "Access denied", code: "reader_forbidden" });
  assert.equal((await http(site, { token: null })).status, 404);
  assert.deepEqual(owner.management.emailDomains, ["team.example.test"]);
  assert.equal((await http(reader, { token: null })).status, 404);
  const main = site + "/main-sharing";
  const policy = await readJson(await http(main), 200);
  assert.equal(policy.policy.audience, "private");
  for (const path of [main, site + "/views", site + "/comment-settings"]) {
    const response = await http(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.ok([401, 403, 404].includes((await http(path, { token: null })).status));
  }
  const changed = await readJson(await http(main, { method: "PUT", body: {
    action: "custom", expectedRevision: policy.revision, policy: { audience: "anyone", comments: true },
  } }), 200);
  assert.equal(changed.policy.audience, "anyone");
  assert.ok([401, 403].includes((await http(main, { token: null })).status));
  for (const token of [null, actors.team.token]) {
    const external = await readJson(await http(reader, { token }), 200);
    assert.equal(Object.hasOwn(external, "management"), false);
  }
  const publicControls = await readJson(await http(controls, { token: null }), 200);
  assert.deepEqual(publicControls.permissions, {
    canRename: false, canDelete: false, needsLogin: false, canEditContent: false,
    canRollback: false, canReadSource: false, canReadAudit: false, canManageLifecycle: false,
    canSaveTemplate: false,
  });
  assert.equal(Object.hasOwn(publicControls, "management"), false);
  const { share } = await readJson(await http(site + "/shares", {
    method: "POST", body: { policy: "people", label: "Review" },
  }), 201);
  const grants = site + "/shares/" + share.id + "/grants";
  const invite = { email: "reader-unregistered@example.test" };
  assert.equal((await http(grants, { method: "POST", body: invite })).status, 200);
  assert.equal((await http(grants + "?" + new URLSearchParams(invite), { method: "DELETE" })).status, 200);
  assert.equal((await http("/api/v1/users/search?q=Ow", { token: null })).status, 401);
});
