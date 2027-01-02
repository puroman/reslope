import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { featureNames } from "@reslope/contracts/features";
import { disposableDatabase, root, startApi, until } from "./fixture.mts";
import { feedAccounts, seedFeedFixture, startFeedOidcFixture } from "./feed-fixture.mts";
import type { Page } from "puppeteer-core";
import type { Pool } from "pg";

async function json(response: any, status: any) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

function checkPrivate(response: any) {
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("vary"), "Cookie, Authorization");
}

async function issueOAuthToken(pool: Pool, userId: any, resource: any, scope: string) {
  const token = `aho_${randomBytes(24).toString("base64url")}`;
  const id = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  await pool.query(
    `INSERT INTO oauth_tokens (id, kind, grant_id, user_id, client_id, client_name, scope, resource,
      grant_created_at, created_at, expires_at, absolute_expires_at)
     VALUES ($1, 'access', $1, $2, 'feed-fixture', 'Feed fixture', $3, $4, $5, $5, $6, $6)`,
    [id, userId, scope, resource, now, now + 60_000],
  );
  return token;
}

/** What the built server says about itself. The number comes from the root package.json, not from this workspace. */
const { version: release } = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const build = { apiVersions: ["1"], release, features: featureNames };

const slugs = (page: { sites: any[] }) => page.sites.map((site: any) => site.slug);

test("listening feed preserves the authorized directory and public browse", { timeout: 75_000 }, async t => {
  const mount = "/hub";
  const publicUrl = `https://127.0.0.1${mount}`;
  const dataDir = await mkdtemp(join(tmpdir(), "artifact-api-feed-"));
  let database!: Awaited<ReturnType<typeof disposableDatabase>>;
  let oidc!: Awaited<ReturnType<typeof startFeedOidcFixture>>;
  let api!: Awaited<ReturnType<typeof startApi>>;
  t.after(async () => {
    try { await api?.stop(); }
    finally {
      await oidc?.close();
      await database?.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
  oidc = await startFeedOidcFixture({ publicUrl });
  database = await disposableDatabase();
  const env = {
    RESLOPE_DATABASE_URL: database.url,
    RESLOPE_API_PORT: "0",
    RESLOPE_STORAGE_DRIVER: "local",
    RESLOPE_DATA_DIR: dataDir,
    RESLOPE_CREATE_POLICY: "open",
    RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
    RESLOPE_SIGN_IN_POLICY: "open",
    RESLOPE_INSTANCE_DISPLAY_NAME: "Fixture Hub",
    RESLOPE_OIDC_ISSUER: oidc.issuer,
    RESLOPE_OIDC_CLIENT_ID: oidc.clientId,
    RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
    RESLOPE_OIDC_REDIRECT_PATH: "/v1/access/auth/oauth/callback",
    RESLOPE_RATE_LIMIT: "off",
    RESLOPE_PERF_LOG_MS: "1",
    RESLOPE_PUBLISH_API_TOKEN: "feed-test-operator",
  };
  api = await startApi({ ...env, RESLOPE_BASE_PATH: mount, RESLOPE_PUBLIC_URL: publicUrl });
  const { actors, sites, folder } = await seedFeedFixture(database.pool);
  const request = (path: string, init?: any) => fetch(api.base + path, init);
  const feed = async (token: string, query = "") => {
    const response = await request(`/api/v1/feed${query}`, { headers: { authorization: `Bearer ${token}` } });
    checkPrivate(response);
    return json(response, 200);
  };

  await t.test("card feed reports response stages without exposing content", async () => {
    const page = await feed(actors.owner.token, "?controls=cards");
    assert.deepEqual(Object.keys(page.cards).sort(), slugs(page).sort());
    assert.equal("cardCandidates" in page, false);
    await until(() => api.log().includes('"operation":"feed.response"'), "feed timing");
    const line = api.log().split("\n").find((entry: any) => entry.includes('"operation":"feed.response"'));
    const timing = JSON.parse(line!.split("[performance] ")[1]);
    assert.ok(timing.rbacQueries > 0);
    assert.ok(timing.bunSqlQueries >= timing.rbacQueries);
    for (const stage of ["auth", "directory", "statuses", "cards", "serialize"]) {
      assert.ok(timing.stagesMs[stage] >= 0);
    }
    assert.ok(!line!.includes(actors.owner.token));
  });

  await t.test("collection links apply current per-artifact permissions", async () => {
    const token = randomBytes(24).toString("hex");
    const path = `/api/v1/collections/${token}`;
    await database.pool.query(
      "INSERT INTO sharing_scopes(id,owner_id,folder_id,token,enabled,audience,comments,updated_at) VALUES($1,$2,$3,$4,1,'private',0,$5)",
      [token, actors.owner.id, folder, token, Date.now()],
    );
    const anonymous = await request(path);
    checkPrivate(anonymous);
    assert.deepEqual(await json(anonymous, 200), { state: "login", items: [] });
    const read = async (actor: any) => json(await request(path, { headers: { authorization: `Bearer ${actor.token}` } }), 200);
    const owner = await read(actors.owner);
    assert.equal(owner.state, "ready");
    assert.deepEqual(owner.items.map((item: any) => item.slug), [sites.owned[0]]);
    assert.deepEqual(await read(actors.guest), { state: "empty", items: [] });
    await database.pool.query("UPDATE sharing_scopes SET enabled=0 WHERE token=$1", [token]);
    assert.deepEqual(await read(actors.owner), { state: "unavailable", items: [] });
  });

  await t.test("rejects anonymous and non-user credentials and reports OAuth scope", async () => {
    const response = await request("/api/v1/feed");
    checkPrivate(response);
    await json(response, 401);
    for (const token of ["unrecognized", "ahp_unknown", "feed-test-operator"]) {
      assert.equal((await request("/api/v1/feed", { headers: { authorization: `Bearer ${token}` } })).status, 401);
    }
    const identityOnly = await issueOAuthToken(database.pool, actors.owner.id, `${publicUrl}/mcp`, "openid email");
    const denied = await request("/api/v1/feed", { headers: { authorization: `Bearer ${identityOnly}` } });
    checkPrivate(denied);
    assert.equal((await json(denied, 403)).code, "insufficient_scope");
    const readOnly = await issueOAuthToken(database.pool, actors.owner.id, `${publicUrl}/mcp`, "artifacts:read");
    const page = await feed(readOnly, "?sort=title");
    assert.equal(page.viewer.userId, actors.owner.id);
    assert.equal(page.permissions[sites.collaborator].canEditContent, false);
    assert.equal(page.permissions[sites.collaborator].canReadSource, true);
  });

  await t.test("preserves feed scopes, roles, folder facets, query normalization, and order", async () => {
    const owner = await feed(actors.owner.token);
    const ordered = [sites.unlisted, sites.public, sites.team, sites.collaborator, ...sites.owned.toReversed()];
    assert.deepEqual(slugs(owner), ordered.slice(0, 12));
    assert.equal(owner.total, 18);
    assert.deepEqual(owner.tagCounts, [
      { tag: "review", count: 4 },
      { tag: "project:alpha", count: 2 },
      { tag: "project:beta", count: 1 },
    ]);
    assert.equal(owner.query.page, 0);
    assert.equal(owner.query.scope, "feed");
    assert.deepEqual(owner.scopeCounts, { all: 18, owned: 18, shared: 0, pinned: 1 });
    assert.deepEqual(owner.counts, { all: 18, unfiled: 17, byId: { [folder]: 1 } });
    assert.equal(owner.permissions[sites.collaborator].canDelete, true);
    assert.deepEqual(owner.pinnedSites.map((site: any) => site.slug), [sites.owned[0]]);
    assert.equal(Object.hasOwn(owner, "pinnedSlugs"), false);
    assert.doesNotMatch(JSON.stringify(owner), /fixture-private-edit-token|fixture-revoked-pin/);
    const over = await feed(actors.owner.token, "?page=999");
    assert.equal(over.query.page, 1);
    assert.deepEqual(slugs(over), ordered.slice(12));
    const pin = await feed(actors.owner.token, "?scope=pinned");
    assert.deepEqual(slugs(pin), [sites.owned[0]]);
    assert.equal(pin.total, 1);
    const filed = await feed(actors.owner.token, `?scope=owned&folder=${folder}`);
    assert.deepEqual(slugs(filed), [sites.owned[0]]);
    assert.equal(filed.folders.assign[sites.owned[0]], folder);
    const missingFolder = await feed(actors.owner.token, "?folder=unknown");
    assert.equal(missingFolder.query.folder, "all");
    const filtered = await feed(actors.owner.token, "?tab=owned&sort=title&tag=project:alpha&tag=project:beta&tag=review&sharing=private");
    assert.deepEqual(slugs(filtered), sites.owned.slice(0, 2));
    assert.deepEqual(filtered.query.tags, ["project:alpha", "project:beta", "review"]);
    assert.deepEqual(filtered.kindCounts, { single: 1, folder: 1, document: 0 });
    assert.deepEqual(filtered.sharingCounts, { all: 2, private: 2, shared: 0 });

    const collaborator = await feed(actors.collaborator.token);
    assert.deepEqual(slugs(collaborator), [sites.team, sites.collaborator]);
    assert.equal(collaborator.total, 2);
    assert.deepEqual(collaborator.tagCounts, [{ tag: "review", count: 1 }]);
    assert.deepEqual(collaborator, await feed(actors.collaborator.token, "?scope=feed"));
    assert.equal(collaborator.permissions[sites.collaborator].canEditContent, true);
    assert.equal(collaborator.permissions[sites.collaborator].canDelete, false);
    const team = await feed(actors.team.token);
    assert.deepEqual(slugs(team), [sites.team]);
    assert.equal(team.permissions[sites.team].canEditContent, false);
    const guest = await feed(actors.guest.token);
    assert.deepEqual(slugs(guest), [sites.guestOwned]);
    assert.deepEqual(guest.viewer, { userId: actors.guest.id, displayName: feedAccounts.guest.displayName, guest: true });
    assert.equal(guest.total, 1);
  });

  await t.test("distinguishes public discovery from a collaboration grant, including pins", async () => {
    const token = actors.collaborator.token;
    const publicPage = await feed(token, "?scope=public");
    assert.deepEqual(publicPage.sites.map((site: any) => [site.slug, site.relationship]), [[sites.public, "public"]]);
    assert.deepEqual((await feed(actors.owner.token, "?scope=public")).sites.map((site: any) => site.relationship), ["owned"]);
    await database.pool.query(
      "INSERT INTO user_site_pins (user_id, site_id, pinned_at) SELECT $1, id, $2 FROM sites WHERE slug=$3",
      [actors.collaborator.id, Date.now(), sites.public],
    );
    const pinned = await feed(token, "?scope=pinned");
    assert.deepEqual(pinned.sites.map((site: any) => [site.slug, site.relationship]), [[sites.public, "public"]]);
    assert.equal(pinned.total, 1);
    const home = await feed(token);
    assert.deepEqual(home.sites.map((site: any) => [site.slug, site.relationship]), [[sites.team, "shared"], [sites.collaborator, "shared"]]);
    assert.deepEqual(home.pinnedSites.map((site: any) => [site.slug, site.relationship]), [[sites.public, "public"]]);
  });

  await t.test("keeps Explore and legacy GET /api/v1/artifacts public-only for every caller", async () => {
    const credentials = { headers: { authorization: `Bearer ${actors.owner.token}` } };
    for (const path of ["/api/v1/explore", "/api/v1/artifacts"]) {
      const stranger = await json(await request(path), 200);
      const signedIn = await json(await request(`${path}?scope=owned`, credentials), 200);
      assert.deepEqual(slugs(stranger), [sites.public]);
      assert.deepEqual(stranger, signedIn);
      assert.doesNotMatch(JSON.stringify(stranger), /fixture-private-edit-token|fixture-unlisted|fixture-team-doc/);
      if (path.endsWith("/explore")) {
        assert.equal(stranger.query.scope, "public");
        assert.equal(stranger.total, 1);
        assert.equal(Object.hasOwn(stranger, "viewer"), false);
        assert.equal(Object.hasOwn(stranger.sites[0], "authorName"), false);
      }
    }
    assert.deepEqual(await json(await request("/api/v1/instance", credentials), 200),
      { displayName: "Fixture Hub", signInEnabled: true, guestSignInEnabled: true, signInDomains: ["team.example.test"], ...build });
    assert.equal((await fetch(new URL("/api/v1/feed", api.base))).status, 404);
  });

  await t.test("signs in through the mounted OIDC callback and matches a separate credential", async () => {
    const externalScheme = { "x-forwarded-proto": "https" };
    const start = await request(`/api/auth/login?return_to=${encodeURIComponent(`${mount}/?sort=title`)}`,
      { headers: externalScheme, redirect: "manual" });
    assert.equal(start.status, 302);
    const flowCookie = start.headers.getSetCookie().find(cookie => cookie.startsWith("__Host-oidc_flow="));
    assert.match(flowCookie!, /; HttpOnly; SameSite=Lax.*; Secure/);
    const authorize = start.headers.get("location")!;
    const form = await fetch(authorize);
    assert.equal(form.status, 200);
    const flow = (await form.text()).match(/name="flow" value="([\w-]+)"/)?.[1];
    assert.ok(flow);
    const chosen = await fetch(authorize, { method: "POST", redirect: "manual", body: new URLSearchParams({ flow, account: "owner" }) });
    assert.equal(chosen.status, 302);
    const callback = new URL(chosen.headers.get("location")!);
    assert.equal(callback.pathname, `${mount}/v1/access/auth/oauth/callback`);
    const finish = await request(callback.pathname.slice(mount.length) + callback.search, {
      headers: { ...externalScheme, cookie: flowCookie!.split(";", 1)[0] }, redirect: "manual",
    });
    assert.equal(finish.status, 302, await finish.clone().text());
    assert.equal(finish.headers.get("location"), `${publicUrl}/?sort=title&welcome=0`);
    const cookies = finish.headers.getSetCookie();
    const session = cookies.find(cookie => cookie.startsWith("__Host-reslope_session="));
    assert.match(session!, /; HttpOnly; SameSite=Lax.*; Secure/);
    assert.ok(cookies.some(cookie => cookie.startsWith("__Host-reslope_auth_change=")));
    assert.equal(oidc.exchanges, 1);
    const authenticated = await request("/api/v1/feed?sort=title", {
      headers: { ...externalScheme, cookie: session!.split(";", 1)[0] },
    });
    checkPrivate(authenticated);
    const browserFeed = await json(authenticated, 200);
    const credentialFeed = await feed(actors.owner.token, "?sort=title");
    assert.deepEqual(browserFeed, credentialFeed);
    assert.equal(browserFeed.viewer.userId, actors.owner.id);
    assert.equal((await request("/api/auth/callback")).status, 400);
    const replay = await request(callback.pathname.slice(mount.length) + callback.search, {
      headers: { ...externalScheme, cookie: flowCookie!.split(";", 1)[0] }, redirect: "manual",
    });
    assert.equal(replay.status, 400);
    assert.equal(oidc.exchanges, 1);
  });

  await t.test("starts at the root and reports sign-in unavailable without a public URL", async () => {
    assert.deepEqual(await api.stop(), [0, null], api.log());
    const mark = "M2 2H22L12 22Z";
    api = await startApi({ ...env, RESLOPE_INSTANCE_COLOR: "#1E3A8A", RESLOPE_INSTANCE_THEME: "warm", RESLOPE_INSTANCE_MARK: mark });
    assert.equal((await request("/healthz")).status, 200);
    assert.deepEqual(await json(await request("/api/v1/instance"), 200),
      { displayName: "Fixture Hub", color: "#1e3a8a", theme: "warm", mark, signInEnabled: false, guestSignInEnabled: false, ...build });
    const login = await request("/api/auth/login", { redirect: "manual" });
    assert.match((await json(login, 400)).error, /Set RESLOPE_PUBLIC_URL to configure the callback/);
  });

  assert.deepEqual(await api.stop(), [0, null], api.log());
});
