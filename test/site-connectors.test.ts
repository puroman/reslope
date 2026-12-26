import { afterEach, expect, it, vi } from "vitest";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { purgeDeletedSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { SCOPE_READ, SCOPE_WRITE } from "@/lib/delegation/scopes";
import { createPublishTokenSecret, hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { putUserSiteRole } from "./site-role";
import { open } from "@/lib/secret-box";
import { mintSession } from "@/lib/session";
import { closeSiteEventsForTests } from "@/lib/site-events";
import { createSite, deleteSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();
afterEach(async () => {
  await closeSiteEventsForTests();
  await closeDbForTests();
  vi.unstubAllEnvs();
});

const origin = "https://connectors.test";
const app = publicationRoutes(new AbortController().signal);
const key = "provider-secret-abcd";
const events = {
  type: "posthog",
  host: "us.posthog.com",
  project: "123",
  every: "1h",
  requests: { summary: { endpoint: "summary", into: "live/summary" } },
} as const;
const capabilities: CapabilityDeclaration = { connectors: { events } };

async function account() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("identity") });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, cookie: cookie.split(";")[0] };
}

async function fixture() {
  vi.stubEnv("RESLOPE_SECRET_KEYS", "active:" + "38".repeat(32));
  vi.stubEnv("RESLOPE_RATE_LIMIT", "off");
  const owner = await account();
  const { site } = await createSite({ mode: "paste", html: "Connectors", capabilities }, { ownerId: owner.user.id });
  const request = (method = "GET", path = "/connectors", body?: unknown, headers: HeadersInit = {}, slug = site.slug) =>
    app.request(`${origin}/api/v1/artifacts/${slug}${path}`, {
      method,
      headers: { origin, cookie: owner.cookie, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { site, owner, request };
}

async function status(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response.json();
}

it("stores only sealed keys, exposes status metadata, audits mutations, and purges rows without copying them to forks", async () => {
  const f = await fixture();
  const { declarationHash, connectors } = await status(await f.request());
  expect(connectors).toEqual([{
    name: "events", host: events.host, declaration: events, state: "needs_key",
    hint: null, addedBy: null, addedAt: null, stoppedReason: null, lastRunAt: null, lastResult: null, nextRunAt: null, lastTrigger: null,
  }]);

  const path = "/connectors/events/secret";
  const response = await f.request("PUT", path, { key, declarationHash });
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  const [stored] = await rbacQuery("SELECT sealed, wrapped_key, key_version, approved_hash FROM site_connectors WHERE site_id=$1", [f.site.id]);
  const sealed = {
    sealed: Buffer.from(stored.sealed as Uint8Array),
    wrappedKey: Buffer.from(stored.wrapped_key as Uint8Array),
    keyVersion: stored.key_version as string,
  };
  expect(stored.approved_hash).toBe(declarationHash);
  expect(sealed.sealed.includes(Buffer.from(key))).toBe(false);
  const context = { artifactId: f.site.id, connectorName: "events", host: events.host };
  expect(open(sealed, context)).toBe(key);
  expect(() => open(sealed, { ...context, host: "eu.posthog.com" })).toThrow();

  const lastRunAt = "2026-12-01T12:00:00.000Z";
  await rbacQuery("UPDATE site_connectors SET state='stopped', stopped_reason='key refused', last_run_at=$2, last_result='refused' WHERE site_id=$1", [f.site.id, lastRunAt]);
  const current = await status(await f.request());
  expect(current.connectors[0]).toMatchObject({
    state: "stopped", hint: "abcd", addedBy: f.owner.user.id, addedAt: expect.any(Number),
    stoppedReason: "key refused", lastRunAt: Date.parse(lastRunAt), lastResult: "refused",
  });
  expect(JSON.stringify(current)).not.toContain(key);
  expect(Object.keys(current.connectors[0]).sort()).toEqual(Object.keys(connectors[0]).sort());

  expect((await f.request("PUT", path, { key: "example-connector-9876", declarationHash })).status).toBe(204);
  expect((await status(await f.request())).connectors[0]).toMatchObject({ hint: "9876", state: "live", stoppedReason: null });

  const fork = await f.request("POST", "/fork", {});
  expect(fork.ok, await fork.clone().text()).toBe(true);
  const { slug } = await fork.json();
  expect((await status(await f.request("GET", "/connectors", undefined, {}, slug))).connectors[0])
    .toMatchObject({ state: "needs_key", hint: null, lastRunAt: null });
  expect(await rbacQuery("SELECT site_id FROM site_connectors")).toEqual([{ site_id: f.site.id }]);

  expect((await f.request("DELETE", path)).status).toBe(204);
  expect((await f.request("DELETE", path)).status).toBe(204);
  expect((await status(await f.request())).connectors[0]).toMatchObject({
    state: "needs_key", hint: null, addedBy: null, addedAt: null, lastResult: "refused",
  });
  const actions = await rbacQuery("SELECT action, actor_id, reason FROM rbac_audit WHERE target_id=$1 AND action LIKE 'site.connector.%'", [f.site.id]);
  expect(actions).toHaveLength(3);
  expect(actions).toEqual(expect.arrayContaining(["added", "replaced", "removed"].map(action => ({
    action: `site.connector.key.${action}`, actor_id: f.owner.user.id, reason: JSON.stringify({ name: "events" }),
  }))));
  expect(await deleteSite(f.site.slug)).toBe(true);
  expect(await rbacQuery("SELECT site_id FROM site_connectors WHERE site_id=$1", [f.site.id])).toHaveLength(1);
  const now = Date.now() + 1000;
  expect(await purgeDeletedSite(f.site.id, now, now, async () => {})).toBe(true);
  expect(await rbacQuery("SELECT site_id FROM site_connectors WHERE site_id=$1", [f.site.id])).toEqual([]);
});

it("allows editors to view status and refuses agent credentials and cross-site owner mutations", async () => {
  const f = await fixture();
  const editor = await account();
  const viewer = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "admin", f.owner.user.id);
  await putUserSiteRole(rbacQuery, f.site.id, viewer.user.id, "viewer", f.owner.user.id);
  const { declarationHash } = await status(await f.request("GET", "/connectors", undefined, { cookie: editor.cookie }));
  expect((await f.request("GET", "/connectors", undefined, { cookie: viewer.cookie })).status).toBe(403);

  const personal = createPublishTokenSecret();
  const now = Date.now();
  await insertPublishToken({ id: hashTokenSecret(personal), userId: f.owner.user.id, name: "publish", createdAt: now });
  const mcp = OAUTH_ACCESS_TOKEN_PREFIX + createId("mcp");
  const cli = OAUTH_ACCESS_TOKEN_PREFIX + createId("cli");
  await insertOauthTokens([["mcp", mcp], ["api", cli]].map(([audience, token]) => ({
    id: hashTokenSecret(token), kind: "access" as const, grantId: createId("grant"), userId: f.owner.user.id,
    clientId: audience, clientName: audience, scope: `${SCOPE_READ} ${SCOPE_WRITE}`, resource: origin + "/" + audience,
    grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000,
    lastUsedAt: null, revokedAt: null,
  })));

  const mutations = [
    ["PUT", "/connectors/events/secret", { key, declarationHash }],
    ["DELETE", "/connectors/events/secret", undefined],
    ["POST", "/connectors/events/approve", { declarationHash }],
  ] as const;
  for (const [method, path, body] of mutations) {
    for (const token of [personal, mcp, cli]) {
      const authorization = "Bearer " + token;
      await status(await f.request("GET", "/connectors", undefined, { authorization, cookie: "" }));
      const refused = method === "DELETE" && token === personal ? 403 : 401; // It names the scope that is missing.
      expect((await f.request(method, path, body, { authorization, cookie: "" })).status).toBe(refused);
      expect((await f.request(method, path, body, { authorization })).status).toBe(refused);
    }
    expect((await f.request(method, path, body, { origin: "null" })).status).toBe(401);
    expect((await f.request(method, path, body, { origin: "https://untrusted.test" })).status).toBe(401);
    expect((await f.request(method, path, body, { origin: "" })).status).toBe(401);
    expect((await f.request(method, path, body, { cookie: editor.cookie })).status).toBe(403);
  }

  expect((await f.request("GET", "/connectors", undefined, {}, "missing-site")).status).toBe(404);
  expect(await rbacQuery("SELECT name FROM site_connectors")).toEqual([]);
});

it("invalidates approval for the entire declaration, checks the reviewed hash, and drops keys on host changes", async () => {
  const f = await fixture();
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", f.owner.user.id);
  const headers = { cookie: editor.cookie };
  const { declarationHash: initialHash } = await status(await f.request());
  const secret = "/connectors/events/secret";
  const approve = "/connectors/events/approve";
  const put = (declarationHash: string) => f.request("PUT", secret, { key, declarationHash });
  const publish = async (capabilities?: CapabilityDeclaration) => {
    const response = await f.request("POST", "/edit", { content: "new content", capabilities }, headers);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()).versionId;
  };
  const discardedKeys = () => rbacQuery(
    "SELECT actor_id, reason FROM rbac_audit WHERE target_id=$1 AND action='site.connector.key.discarded'",
    [f.site.id],
  );

  expect((await put(initialHash)).status).toBe(204);
  await publish();
  await publish({ db: {}, connectors: { events: { requests: events.requests, every: "1h", project: "123", host: "us.posthog.com", type: "posthog" } } });
  expect((await status(await f.request())).connectors[0].state).toBe("live");

  await publish({ connectors: { events, other: { ...events, project: "456" } } });
  const changed = await status(await f.request());
  expect(changed.declarationHash).not.toBe(initialHash);
  expect(changed.connectors.map((connector: { state: string }) => connector.state)).toEqual(["needs_approval", "needs_key"]);
  expect((await f.request("POST", approve, { declarationHash: initialHash })).status).toBe(409);
  expect((await put(initialHash)).status).toBe(409);
  await rbacQuery("UPDATE site_connectors SET state='stopped' WHERE site_id=$1 AND name='events'", [f.site.id]);
  expect((await put(changed.declarationHash)).status).toBe(204);
  expect((await status(await f.request())).connectors[0].state).toBe("needs_approval");
  expect(await rbacQuery("SELECT state, approved_hash FROM site_connectors WHERE site_id=$1", [f.site.id]))
    .toEqual([{ state: "needs_approval", approved_hash: initialHash }]);
  expect((await f.request("POST", approve, { declarationHash: changed.declarationHash })).status).toBe(204);
  expect((await f.request("POST", approve, { declarationHash: changed.declarationHash })).status).toBe(204);
  expect((await status(await f.request())).connectors[0].state).toBe("live");
  expect(await rbacQuery("SELECT approved_hash FROM site_connectors WHERE site_id=$1", [f.site.id]))
    .toEqual([{ approved_hash: changed.declarationHash }]);
  expect(await rbacQuery("SELECT actor_id FROM rbac_audit WHERE target_id=$1 AND action='site.connector.change.approved'", [f.site.id]))
    .toEqual([{ actor_id: f.owner.user.id }]);

  expect(await discardedKeys()).toEqual([]);
  expect((await f.request("POST", "/connectors/other/approve", { declarationHash: changed.declarationHash })).status).toBe(204);
  const hostVersionId = await publish({ connectors: { events: { ...events, host: "eu.posthog.com" } } });
  const hostDiscard = {
    actor_id: editor.user.id,
    reason: JSON.stringify({ name: "events", reason: "host_changed", versionId: hostVersionId }),
  };
  expect(await discardedKeys()).toEqual([hostDiscard]);
  const newHost = await status(await f.request());
  expect(newHost.connectors[0]).toMatchObject({ state: "needs_approval", hint: null, host: "eu.posthog.com" });
  expect((await f.request("POST", approve, { declarationHash: newHost.declarationHash })).status).toBe(204);
  expect((await status(await f.request())).connectors[0].state).toBe("needs_key");
  expect((await put(newHost.declarationHash)).status).toBe(204);
  const removedVersionId = await publish({});
  expect(await discardedKeys()).toEqual(expect.arrayContaining([hostDiscard, {
    actor_id: editor.user.id,
    reason: JSON.stringify({ name: "events", reason: "connector_removed", versionId: removedVersionId }),
  }]));
  expect(await discardedKeys()).toHaveLength(2);
  expect((await status(await f.request())).connectors).toEqual([]);
  expect(await rbacQuery("SELECT name FROM site_connectors")).toEqual([]);
  expect((await put(newHost.declarationHash)).status).toBe(404);
});

it("redacts invalid bodies and rejects keys shorter than 16 characters", async () => {
  const f = await fixture();
  const path = "/connectors/events/secret";
  const { declarationHash } = await status(await f.request());
  const url = `${origin}/api/v1/artifacts/${f.site.slug}${path}`;
  const malformed = await app.request(url, { method: "PUT", headers: { origin, cookie: f.owner.cookie }, body: key });
  expect(malformed.status).toBe(400);
  expect(await malformed.text()).not.toContain(key);
  expect((await f.request("PUT", path, { key: "x".repeat(15), declarationHash })).status).toBe(400);
  expect((await f.request("PUT", path, { key: "x".repeat(33_000), declarationHash })).status).toBe(413);
  vi.stubEnv("RESLOPE_SECRET_KEYS", "");
  expect((await f.request("PUT", path, { key, declarationHash })).status).toBe(503);
  expect(await rbacQuery("SELECT name FROM site_connectors")).toEqual([]);
});

it("offers the Live panel in reader metadata to the owner while the current version has a connector", async () => {
  const f = await fixture();
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "admin", f.owner.user.id);
  const reader = async (cookie: string, version = "") => {
    const response = await f.request("GET", "?view=reader&controls=reader" + version, undefined, { cookie });
    expect(response.status).toBe(200);
    return (await response.json()).liveSetup;
  };
  expect(await reader(f.owner.cookie)).toBe(true);
  expect(await reader(editor.cookie)).toBeUndefined();
  vi.stubEnv("RESLOPE_LIVE", "off");
  expect(await reader(f.owner.cookie)).toBe(true);
  // The panel lists the connectors of the current version, whichever version is open.
  const publish = async (declared: CapabilityDeclaration) =>
    expect((await f.request("POST", "/edit", { content: "new content", capabilities: declared })).ok).toBe(true);
  const withConnector = `&version_id=${f.site.currentVersionId}`;
  await publish({});
  expect([await reader(f.owner.cookie), await reader(f.owner.cookie, withConnector)]).toEqual([undefined, undefined]);
  await publish(capabilities);
  expect([await reader(f.owner.cookie), await reader(editor.cookie)]).toEqual([true, undefined]);
});

it("lets the owner set up a connector behind a proxy whose password the browser sends along", async () => {
  const f = await fixture(), authorization = "Basic " + btoa("office:door");
  const { declarationHash } = await status(await f.request());
  expect((await f.request("PUT", "/connectors/events/secret", { key, declarationHash }, { authorization })).status).toBe(204);
  expect((await f.request("DELETE", "/connectors/events/secret", undefined, { authorization })).status).toBe(204);
});
