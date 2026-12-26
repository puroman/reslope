import assert from "node:assert/strict";
import test from "node:test";
import { until } from "./fixture.mts";
import { openMcp, readJson, startPublicationFixture } from "./publication-fixture.mts";

test("standalone shared readers authorize the snapshot and keep protected cards generic", { timeout: 75_000 }, async t => {
  const fixture = await startPublicationFixture(t);
  const { http, actors, pool } = fixture;
  const owner = await openMcp(t, fixture.base, actors.owner.token);
  const first = await readJson(await http("/api/v1/publications", {
    method: "POST", body: { title: "Private report", html: '<head><meta name="description" content="Authorized details"></head><h1>First snapshot</h1>', visibility: "private" },
  }), 200);
  const publicLink = await owner("share", { slug: first.slug, policy: "public", versionId: first.versionId });
  const latest = await readJson(await http("/api/v1/publications", {
    method: "POST", body: { slug: first.slug, expected_version: first.versionId, html: "<h1>Newest snapshot</h1>" },
  }), 200);
  const shareToken = (link: any) => new URL(link.url).pathname.split("/").at(-1);
  const publicToken = shareToken(publicLink);
  const read = async (token: string, { version, headers, bearer = null }: { version?: any; headers?: any; bearer?: any } = {}) => {
    const query = version ? `?version=${encodeURIComponent(version)}` : "";
    const response = await http(`/api/v1/shares/${token}${query}`, { token: bearer, headers });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("vary"), "Cookie, Authorization");
    assert.equal(response.status, 200, fixture.log().split("\n").slice(-16).join("\n"));
    return readJson(response, 200);
  };
  assert.deepEqual(await read(publicToken!, { headers: { "sec-purpose": "prefetch", "x-real-ip": "127.0.0.4" } }), {
    kind: "read", slug: first.slug, title: first.title, description: "Authorized details",
    artifactKind: "single", uses: [], mode: "view", version: { id: first.versionId }, publicCard: true, cardImageKey: null,
    status: {
      lifecycle: { state: "active" }, official: null, recommended: null, draft: false,
      selected: { versionId: first.versionId, role: "other", number: 1 },
    },
  });
  const views = async () => (await pool.query("SELECT ip FROM share_views WHERE share_id=$1", [publicLink.share.id])).rows;
  assert.deepEqual(await views(), []);
  const probe = await http(`/api/v1/shares/${publicToken}`, { method: "HEAD", token: null, headers: { "x-real-ip": "127.0.0.5" } });
  assert.equal(probe.status, 200);
  assert.equal(await probe.text(), "");
  assert.deepEqual(await read(publicToken!, { version: latest.versionId }), { kind: "gone" });
  const ownerReading = await read(publicToken!, { version: latest.versionId, bearer: actors.owner.token });
  assert.equal(ownerReading.version.id, latest.versionId);
  assert.equal(ownerReading.publicCard, false);
  const browser = { "x-real-ip": "127.0.0.3", "user-agent": "Share reader acceptance" };
  await read(publicToken!, { headers: browser });
  await read(publicToken!, { headers: browser });
  await until(async () => (await views()).some(view => view.ip === browser["x-real-ip"]), "share opening audit");
  assert.equal((await views()).filter(view => view.ip === browser["x-real-ip"]).length, 1);
  assert.equal((await views()).some(view => view.ip === "127.0.0.4"), false);
  assert.equal((await views()).some(view => view.ip === "127.0.0.5"), false, "a HEAD probe does not open a share");

  const loginLink = await owner("share", { slug: first.slug, policy: "login" });
  const loginToken = shareToken(loginLink);
  assert.deepEqual(await read(loginToken!), { kind: "login" });
  assert.deepEqual(await read(loginToken!, { bearer: actors.guest.token }), { kind: "forbidden" });
  const admitted = await read(loginToken!, { bearer: actors.team.token });
  assert.equal(admitted.kind, "read");
  assert.equal(admitted.publicCard, false);

  const locked = await owner("share", { slug: first.slug, policy: "passcode", passcode: "ALPHA-29", versionId: first.versionId });
  const lockedToken = shareToken(locked);
  assert.deepEqual(await read(lockedToken!, { bearer: actors.owner.token }), { kind: "passcode" });
  const origin = new URL(locked.url).origin;
  const unlockPath = `/api/v1/shares/${lockedToken}/unlock`;
  const postCode = (passcode: string, headers = {}) => http(unlockPath, { token: null, method: "POST", body: { passcode }, headers });
  const crossSite = await postCode("ALPHA-29", { origin: "https://unrelated.example.test" });
  assert.equal(crossSite.status, 401);
  assert.deepEqual(crossSite.headers.getSetCookie(), []);
  const wrong = await postCode("incorrect", { origin });
  assert.equal(wrong.status, 403);
  assert.deepEqual(wrong.headers.getSetCookie(), []);
  const jsonGrant = await postCode("ALPHA-29", { origin });
  assert.deepEqual(await readJson(jsonGrant, 200), { ok: true, url: locked.url });
  assert.ok(jsonGrant.headers.getSetCookie().some(cookie => cookie.startsWith("ah_pass_")));
  const cookie = jsonGrant.headers.getSetCookie()[0].split(";", 1)[0];
  const snapshot = await read(lockedToken!, { version: first.versionId, headers: { cookie } });
  const textPath = `/api/v1/artifacts/${snapshot.slug}/text?version_id=${snapshot.version.id}`;
  const shareHeaders = { "x-artifact-share": lockedToken! };
  assert.equal((await http(textPath, { token: null, headers: shareHeaders })).status, 404);
  const text = await readJson(await http(textPath, { token: null, headers: { ...shareHeaders, cookie } }), 200);
  assert.equal(text.versionId, first.versionId);
  assert.match(text.text, /First snapshot/);
  const query = new URLSearchParams({ version: first.versionId, return_to: "https://unrelated.example.test" });
  const versionedJson = await http(`${unlockPath}?${query}`, { token: null, method: "POST", body: { passcode: "ALPHA-29" }, headers: { origin } });
  assert.deepEqual(await readJson(versionedJson, 200), { ok: true, url: locked.url });
  const emptyForm = await fetch(`${fixture.base}${unlockPath}?${query}`, {
    method: "POST", headers: { origin }, body: new URLSearchParams({ passcode: "" }), redirect: "manual",
  });
  assert.equal(emptyForm.status, 303);
  const emptyLocation = new URL(emptyForm.headers.get("location")!);
  assert.equal(emptyLocation.origin + emptyLocation.pathname, locked.url);
  assert.deepEqual(Object.fromEntries(emptyLocation.searchParams), { version: first.versionId, e: "empty" });
  const wrongForm = await fetch(fixture.base + unlockPath, {
    method: "POST", headers: { origin }, body: new URLSearchParams({ passcode: "wrong" }), redirect: "manual",
  });
  assert.equal(wrongForm.status, 303);
  assert.equal(new URL(wrongForm.headers.get("location")!).searchParams.get("e"), "wrong");
  const unlocked = await fetch(fixture.base + unlockPath, {
    method: "POST", headers: { origin }, body: new URLSearchParams({ passcode: "ALPHA-29" }), redirect: "manual",
  });
  assert.equal(unlocked.status, 303);
  assert.equal(unlocked.headers.get("location"), locked.url);
  const passcodeCookie = unlocked.headers.getSetCookie()[0];
  assert.match(passcodeCookie, /^ah_pass_.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/);
  const headers = { cookie: passcodeCookie.split(";", 1)[0] };
  const unlockedReader = await read(lockedToken!, { headers });
  assert.equal(unlockedReader.version.id, first.versionId);
  assert.equal(unlockedReader.publicCard, false);
  assert.deepEqual(await read(lockedToken!, { headers, version: latest.versionId }), { kind: "gone" });
  await owner("revoke_share", { slug: first.slug, share_id: locked.share.id });
  assert.deepEqual(await read(lockedToken!, { headers }), { kind: "gone" });
  assert.deepEqual(await read("missing-share-token"), { kind: "gone" });
  assert.equal((await postCode("ALPHA-29", { origin })).status, 404);
});
