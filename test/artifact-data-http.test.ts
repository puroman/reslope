import { run } from "../cli/src/cli";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
import { ReslopeClient } from "../cli/src/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { cardTimeBudget, readFeed } from "../apps/api/src/directory";
import { accountRoutes } from "../apps/api/src/http/account-routes";
import { listenBun } from "../apps/api/src/http/bun";
import { pageFetch } from "./fixtures/csrf";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { DocumentEngine } from "@/lib/data/engine";
import { opaqueViewerId } from "@/lib/data/levels";
import { readSnapshotMetadata } from "@/lib/data/snapshot";
import { ArtifactDataUnavailableError, getDataStore } from "@/lib/data/store";
import { prepareArtifactDataExport } from "@/lib/application/artifact-data";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, insertPublishToken, revokeOauthToken, upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSiteBySlug, getVersion, listAudit, countVersions, getSite } from "@/lib/db-sites";
import { createId, type QuotaOwner } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { readOwnerUsage } from "@/lib/quota-usage";
import { SCOPE_READ, SCOPE_WRITE } from "@/lib/delegation/scopes";
import { createPublishTokenSecret, hashTokenSecret, personalTokenIdOf, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { putUserSiteRole } from "./site-role";
import { mintSession } from "@/lib/session";
import { hashToken } from "@/lib/share";
import { closeSiteEventsForTests } from "@/lib/site-events";
import * as siteEvents from "@/lib/site-events";
import { createSite, editSite } from "@/lib/sites";
import { getGenerations, getStorage, getUploads } from "@/lib/storage";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { deferred } from "./fixtures/artifact-data-store";

const ownerUsage = (owner: QuotaOwner) => readOwnerUsage(rbacQuery, owner);

const origin = "https://data-http.test";
const app = publicationRoutes(new AbortController().signal);
const set = (path: string, data = { value: 1 }) => ({ action: "set" as const, path, data });
isolatePostgres();
// Enough for a busy machine. Only the test of the limit itself lowers it.
beforeEach(() => { cardTimeBudget.ms = 20_000; });
afterEach(async () => {
  await closeSiteEventsForTests();
  __resetRateLimitForTests();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

async function account(domain = "team.test", sessionOrigin = origin) {
  const user = await upsertUser({
    authProvider: "data-http", providerSubject: createId("identity"),
    email: `${createId("account")}@${domain}`, emailVerified: true,
  });
  const { cookie } = await mintSession(new Request(sessionOrigin), user.id);
  return { user, cookie: cookie.split(";")[0] };
}

async function fixture(capabilities: CapabilityDeclaration = { db: {} }, sessionOrigin = origin) {
  const owner = await account("team.test", sessionOrigin);
  const { site, version } = await createSite({ mode: "paste", html: "data", capabilities }, {
    ownerId: owner.user.id, tenantId: owner.user.tenantId ?? undefined,
  });
  function request(suffix = "", body?: unknown, cookie = owner.cookie, extra: Record<string, string> = {}) {
    const method = body === undefined ? "GET" : "POST";
    const headers = { origin, cookie, "content-type": "application/json", ...extra };
    return app.request(`${origin}/api/v1/artifacts/${site.slug}/data${suffix}`, { method, headers, body: JSON.stringify(body) });
  }
  async function publish(next: CapabilityDeclaration) {
    return editSite(site.slug, { content: "update", capabilities: next }, {
      actor: { kind: "user", userId: owner.user.id, anonId: null }, method: "api", ip: null, userAgent: null,
    });
  }
  async function share(mode: "view" | "edit", versionId: string | null = null) {
    const token = createId("share");
    const row = await createShare({
      id: createId("link"), siteId: site.id, tokenHash: hashToken(token), policy: "public",
      mode, versionId, expiresAt: null, passcodeHash: null, label: null, createdBy: owner.user.id, createdAnonId: null,
    });
    return { row, headers: { "x-artifact-share": token } };
  }
  function fork(method = "POST", body?: unknown, cookie = owner.cookie, extra: Record<string, string> = {}, query = "") {
    return app.request(`${origin}/api/v1/artifacts/${site.slug}/fork${query}`, {
      method, headers: { origin, cookie, "content-type": "application/json", ...extra }, body: JSON.stringify(body),
    });
  }
  return { site, version, owner, request, publish, share, fork };
}

async function json(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return body;
}

const dataAudits = (siteId: string) => rbacQuery(
  "SELECT actor_id,action,target_id,reason FROM rbac_audit WHERE target_id=$1 AND action LIKE 'site.data.%'", [siteId],
);

it("answers 404 for artifact data routes without a db declaration", async () => {
  const withoutData = await fixture({});
  const endpoints = [["", undefined], ["/read", set("docs/one")], ["/write", set("docs/one")], ["/export", undefined],
    ["/snapshots", undefined], ["/restore", { generation: 1, if_generation: 2 }]] as const;
  for (const [suffix, body] of endpoints) {
    expect((await withoutData.request(suffix, body)).status).toBe(404);
  }
});

it.each(["current", "retained"] as const)("refuses a restore containing another user's private row in the %s generation", async location => {
  const f = await fixture();
  const other = await account();
  await putUserSiteRole(rbacQuery, f.site.id, other.user.id, "editor", null);
  const privatePath = `data/users/${await opaqueViewerId(f.site.tenantId, other.user.id)}/settings`;
  if (location === "current") {
    await json(await f.request("/write", set("docs/shared")));
    await json(await f.request("/write", set(privatePath), other.cookie));
  } else {
    const saved = await json(await f.request("/write", set(privatePath), other.cookie));
    await json(await f.request("/write", { action: "delete", path: privatePath, if_version: saved.writes[0].version }, other.cookie));
  }

  const before = await readSiteDataPointer(rbacQuery, f.site.id);
  const upload = vi.spyOn(getGenerations(), "writeDataGeneration");
  await json(await f.request("/restore", { generation: 1, if_generation: 2 }), 400);
  expect(upload).not.toHaveBeenCalled();
  expect(await readSiteDataPointer(rbacQuery, f.site.id)).toEqual(before);
  expect((await dataAudits(f.site.id)).map(row => row.action)).not.toContain("site.data.restore");
});

it("limits snapshot management to the current entry and restores without publishing content", async () => {
  const f = await fixture();
  const member = await account();
  const pinned = await f.share("edit", f.version.id);
  expect(await json(await f.request("/snapshots"))).toEqual({ generation: 0, snapshots: [] });
  const first = await json(await f.request("/write", set("docs/one"), f.owner.cookie, { "idempotency-key": "first" }));
  const second = await json(await f.request("/write", {
    ...set("docs/one", { value: 2 }), if_version: first.writes[0].version,
  }));
  const restore = { generation: 1, if_generation: 2 };
  for (const [cookie, headers] of [[member.cookie, {}], [f.owner.cookie, pinned.headers]] as const) {
    await json(await f.request("/snapshots", undefined, cookie, headers), 403);
    await json(await f.request("/restore", restore, cookie, headers), 403);
  }
  await json(await f.request("/restore", restore, f.owner.cookie, { origin: "https://cross-site.test" }), 403);
  await json(await f.request("/restore", { generation: 1 }), 400);
  const current = await f.publish({ db: { rules: [{ path: "docs", write: "owner" }] } });
  await putUserSiteRole(rbacQuery, f.site.id, member.user.id, "editor", null);
  expect(await json(await f.request("/snapshots", undefined, member.cookie))).toEqual({
    generation: 2, snapshots: [
      { generation: 2, updated_at: expect.any(Number) }, { generation: 1, updated_at: expect.any(Number) },
    ],
  });
  await json(await f.request("/restore?version_id=" + f.version.id, restore, member.cookie), 400);
  expect(await json(await f.request("/restore?version_id=" + f.version.id, restore))).toEqual({
    generation: 3, restored_from: 1, updated_at: expect.any(Number),
  });
  await json(await f.request("/restore", restore), 409);
  const { document } = await json(await f.request("/read", { action: "get", path: "docs/one" }));
  expect(document.data).toEqual({ value: 1 });
  expect(document.version).toBeGreaterThan(second.writes[0].version);
  expect(await countVersions(f.site.id)).toBe(2);
  if (!current || !("version" in current)) throw new Error("Expected content publication");
  expect((await getSite(f.site.id))?.currentVersionId).toBe(current.version.id);
  const audit = (await dataAudits(f.site.id)).filter(row => row.action === "site.data.restore");
  expect(audit).toEqual([{ actor_id: f.owner.user.id, action: "site.data.restore",
    target_id: f.site.id, reason: "Restored data generation 1 as 3" }]);
});

it.runIf(process.env.RESLOPE_DB_DRIVER === "postgres").each(["policy", "manager"] as const)(
  "rechecks %s after a restore uploads", async (change) => {
    const f = await fixture();
    const editor = await account();
    await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
    await json(await f.request("/write", set("docs/old")));
    await json(await f.request("/write", set("docs/new")));
    const storage = getGenerations();
    const upload = storage.writeDataGeneration.bind(storage);
    const uploaded = deferred();
    const finish = deferred();
    vi.spyOn(storage, "writeDataGeneration").mockImplementationOnce(async (...args) => {
      await upload(...args);
      uploaded.resolve();
      await finish.promise;
    });
    const pending = Promise.resolve(f.request("/restore", { generation: 1, if_generation: 2 }, editor.cookie));
    try {
      await Promise.race([uploaded.promise, pending.then(async result => {
        throw new Error(`Restore ended before its upload: ${result.status} ${await result.clone().text()}`);
      })]);
      if (change === "policy") await f.publish({ db: { rules: [{ path: "docs", write: "owner" }] } });
      else await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "viewer", null);
      finish.resolve();
      await json(await pending, change === "policy" ? 400 : 403);
      expect((await json(await f.request("/snapshots"))).generation).toBe(2);
      expect((await dataAudits(f.site.id)).map(row => row.action)).not.toContain("site.data.restore");
      expect((await storage.listDataGenerations(f.site.id)).map(({ key }) => key)).toHaveLength(2);
    } finally {
      finish.resolve();
      await pending;
    }
  },
);

it("intersects policies before get, list, query and describe and rechecks a pinned link", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/old", read: "admin" }] } });
  const historical = await f.share("edit", f.version.id);
  await json(await f.request("/write", {
    action: "batch", writes: ["old", "new", "visible"].map(id => set(`docs/${id}`)),
  }));
  await f.publish({ db: { rules: [{ path: "docs/new", read: "admin" }] } });

  for (const path of ["docs/old", "docs/new", "docs/missing"]) {
    expect(await json(await f.request("/read", { action: "get", path }, f.owner.cookie, historical.headers)))
      .toEqual({ document: null });
  }
  for (const action of ["list", "query"]) {
    const result = await json(await f.request("/read", { action, path: "docs", limit: 1 }, f.owner.cookie, historical.headers));
    expect(result).toMatchObject({ documents: [{ path: "docs/visible" }], cursor: null });
  }
  const description = await json(await f.request("", undefined, f.owner.cookie, historical.headers));
  expect(description.collections).toEqual([{ path: "docs", count: 1 }]);
  expect(description).not.toHaveProperty("total_bytes");
  expect(await json(await f.request("/write", set("docs/block"), f.owner.cookie, historical.headers), 400))
    .toMatchObject({ code: "invalid_argument" });
  expect((await f.request("/export", undefined, f.owner.cookie, historical.headers)).status).toBe(403);
  expect((await f.request("/read", { action: "get", path: "docs/visible", as_level: "owner" }, f.owner.cookie, historical.headers)).status).toBe(400);
  await f.publish({});
  expect((await f.request("/read", { action: "get", path: "docs/visible" }, f.owner.cookie, historical.headers)).status).toBe(404);
  await f.publish({ db: {} });
  await revokeShare(historical.row.id);
  expect((await f.request("/read", { action: "get", path: "docs/visible" }, f.owner.cookie, historical.headers)).status).toBe(404);
});

it("keeps role discovery independent of db and reports live page permissions", async () => {
  const f = await fixture({});
  const runtime = (body: unknown, cookie = f.owner.cookie, extra?: Record<string, string>) =>
    f.request("/runtime?version_id=" + f.version.id, body, cookie, extra);
  expect(await json(await runtime({ action: "roles" })))
    .toEqual({ isOwner: true, canEdit: true });
  expect(await json(await runtime({ action: "me" }))).toBeNull();
  expect((await runtime({ action: "me" }, f.owner.cookie, { origin: "null" })).status).toBe(404);
  expect((await runtime({ action: "me", userId: f.owner.user.id })).status).toBe(400);
  expect(await json(await runtime({ action: "can", operation: "write", path: "docs/one" }))).toBe(false);
  expect(await json(await runtime({ action: "permissions" }))).toEqual({ user: "granted", permissions: "granted" });
  const share = await f.share("view", f.version.id);
  expect(await json(await runtime({ action: "roles" }, f.owner.cookie, share.headers)))
    .toEqual({ isOwner: false, canEdit: false });
  await revokeShare(share.row.id);
  expect((await runtime({ action: "permissions" }, f.owner.cookie, share.headers)).status).toBe(404);
});

it("returns only ordered, artifact-visible workspace profiles and withdraws scope from pinned views", async () => {
  const f = await fixture({ user: { scopes: ["profile", "email"] } });
  const member = await account();
  const hidden = await account();
  const outsider = await account("outsider.test");
  const tenant = f.site.tenantId;
  await rbacQuery("INSERT INTO tenants(id, name) VALUES($1,$2)", ["other", "Other"]);
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1 AND tenant_id=$2", [outsider.user.id, tenant]);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", ["other", outsider.user.id]);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", ["other", member.user.id]);
  for (const [who, name] of [[member, "Visible member"], [hidden, "Visible only in directory"], [outsider, "Visible outsider"]] as const) {
    await rbacQuery("UPDATE users SET display_name=$1,avatar_url=$2 WHERE id=$3",
      [name, "https://avatars.example.test/picture.png", who.user.id]);
  }
  await putUserSiteRole(rbacQuery, f.site.id, member.user.id, "viewer", f.owner.user.id);
  await updateSiteVisibility(f.site.id, "private");
  const pin = await f.share("view", f.version.id);
  const read = (body: unknown, cookie = f.owner.cookie) => f.request("/read", body, cookie, pin.headers);
  const runtime = (body: unknown, cookie = f.owner.cookie) =>
    f.request("/runtime?version_id=" + f.version.id, body, cookie, pin.headers);
  const ids = await Promise.all([member, hidden, outsider].map(who => opaqueViewerId(tenant, who.user.id)));
  const otherSite = await createSite({ mode: "paste", html: "other", capabilities: { user: {} } }, {
    ownerId: member.user.id, tenantId: "other",
  });
  const { id: otherId } = await json(await app.request(
    `${origin}/api/v1/artifacts/${otherSite.site.slug}/data/runtime?version_id=${otherSite.version.id}`,
    { method: "POST", headers: { origin, cookie: member.cookie }, body: JSON.stringify({ action: "me" }) },
  ));
  expect(otherId).not.toBe(ids[0]);
  const ordered = [ids[0], ids[1], ids[2], otherId, member.user.id, ids[0]];
  const profile = { id: ids[0], name: "Visible member", avatarUrl: "https://avatars.example.test/picture.png", email: member.user.email };
  expect(await json(await read({ action: "profiles", ids: ordered })))
    .toEqual({ profiles: [profile, null, null, null, null, profile] });
  expect(await json(await runtime({ action: "search", query: "Vis" }))).toEqual([profile]);
  expect(await json(await runtime({ action: "me" }, outsider.cookie)))
    .toEqual({ id: ids[2], name: "Visible outsider", avatarUrl: "https://avatars.example.test/picture.png" });
  expect(await json(await runtime({ action: "search", query: "Vis" }, outsider.cookie))).toBeNull();
  expect(await json(await runtime({ action: "me" }, ""))).toBeNull();
  expect(await json(await read({ action: "profiles", ids: ordered }, ""))).toEqual({ profiles: null });

  await f.publish({ user: { scopes: ["profile"] } });
  expect(await json(await runtime({ action: "search", query: member.user.email }))).toEqual([]);
  expect(await json(await runtime({ action: "profiles", ids: [ids[0]] })))
    .toEqual([{ id: ids[0], name: profile.name, avatarUrl: profile.avatarUrl }]);
  await f.publish({ user: { scopes: ["email"] } });
  expect(await json(await runtime({ action: "me" })))
    .toEqual({ id: await opaqueViewerId(tenant, f.owner.user.id), email: f.owner.user.email });
  expect(await json(await runtime({ action: "search", query: "Vis" }))).toBeNull();
  expect(await json(await read({ action: "profiles", ids: ordered }))).toEqual({ profiles: null });
  await f.publish({});
  expect(await json(await runtime({ action: "me" }))).toBeNull();
});

it("continues streaming content versions when data freshness is unavailable", async () => {
  const f = await fixture();
  const activity = vi.spyOn(getDataStore(), "activity").mockRejectedValue(new ArtifactDataUnavailableError());
  const controller = new AbortController();
  const response = await app.request(`${origin}/api/v1/artifacts/${f.site.slug}/events`, {
    headers: { cookie: f.owner.cookie }, signal: controller.signal,
  });
  const reader = response.body!.getReader();
  const frame = async () => new TextDecoder().decode((await reader.read()).value);
  try {
    expect(await frame()).toContain("event: hello");
    expect(activity).toHaveBeenCalledTimes(1);
    await f.publish({ db: { rules: [{ path: "docs", read: "admin" }] } });
    expect(await frame()).toContain("event: version");
    expect(activity).toHaveBeenCalledTimes(2);
  } finally {
    controller.abort();
    await reader.cancel();
  }
});

it("streams only authorized changes and keeps version events off a pinned feed", async () => {
  const f = await fixture();
  await updateSiteVisibility(f.site.id, "private");
  const { row, headers } = await f.share("view", f.version.id);
  const url = `${origin}/api/v1/artifacts/${f.site.slug}/events`;
  const pinned = `${url}?version_id=${f.version.id}`;
  const signal = AbortSignal.timeout(4000);
  expect((await app.request(url, { headers, signal })).status).toBe(403);
  expect((await app.request(pinned, { signal })).status).toBe(404);
  expect((await app.request(`${url}?version_id=another-version`, { headers, signal })).status).toBe(404);
  const live = await app.request(url, { headers: { cookie: f.owner.cookie }, signal });
  const fixed = await app.request(pinned, { headers, signal });
  expect(live.status).toBe(200);
  expect(fixed.status).toBe(200);
  const readers = [live, fixed].map(response => response.body!.getReader());
  const frame = async (reader: ReadableStreamDefaultReader<Uint8Array>) =>
    new TextDecoder().decode((await reader.read()).value);
  try {
    const [open, pin] = readers;
    expect(await frame(open)).toContain("event: hello");
    expect(await frame(pin)).toContain("event: hello");
    await json(await f.request("/write", set("docs/live", { value: 99 })));
    expect((await json(await f.request("/read", { action: "get", path: "docs/live" }))).document.data).toEqual({ value: 99 });
    for (const reader of readers) {
      const data = await frame(reader);
      expect(data).toBe("event: data\ndata: {}\n\n");
    }
    await f.publish({ db: {} });
    expect(await frame(open)).toContain("event: version");
    await json(await f.request("/write", set("docs/same-policy")));
    expect(await frame(pin)).toContain("event: data");
    expect(await frame(open)).toContain("event: data");
    await f.publish({ db: { rules: [{ path: "docs/live", read: "admin" }] } });
    expect(await frame(pin)).toBe("event: policy\ndata: {}\n\n");
    expect(await frame(open)).toContain("event: version");
    await revokeShare(row.id);
    siteEvents.notifySiteVersion(f.site.id, f.version.id);
    await json(await f.request("/write", set("docs/after")));
    expect(await frame(pin)).toBe("event: revoke\ndata: {}\n\n");
    expect((await pin.read()).done).toBe(true);
    expect(await frame(open)).toContain("event: data");
  } finally {
    await Promise.all(readers.map(reader => reader.cancel()));
  }
});

it("coalesces committed changes and cancels the pending batch on disconnect", async () => {
  const f = await fixture();
  const abort = new AbortController();
  const unsubscribe = vi.fn();
  let notify!: (event: siteEvents.SiteDataEvent) => void;
  vi.spyOn(siteEvents, "subscribeSiteData").mockImplementation((_siteId, callback) => {
    notify = callback;
    return unsubscribe;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  try {
    const url = `${origin}/api/v1/artifacts/${f.site.slug}/events?version_id=${f.version.id}`;
    const res = await app.request(url, { headers: { cookie: f.owner.cookie }, signal: abort.signal });
    const reader = res.body!.getReader();
    const decode = new TextDecoder();
    expect(decode.decode((await reader.read()).value)).toContain("event: hello");
    const delivered = vi.fn();
    const pending = reader.read().then(delivered);
    const generation = (value: number) => notify({ siteId: f.site.id, generation: value, updatedAt: value + 100 });
    generation(1);
    await vi.advanceTimersByTimeAsync(100);
    await json(await f.request("/write", set("docs/live")));
    generation(3);
    await vi.advanceTimersByTimeAsync(100);
    generation(2);
    await vi.advanceTimersByTimeAsync(49);
    expect(delivered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(decode.decode(delivered.mock.calls[0][0].value)).toBe("event: data\ndata: {}\n\n");
    const before = vi.getTimerCount();
    generation(4);
    expect(vi.getTimerCount()).toBe(before + 1);
    abort.abort();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(before - 1);
    expect((await reader.read()).done).toBe(true);
  } finally {
    abort.abort();
    vi.useRealTimers();
  }
});

it("projects freshness and stream activity through the reader and feed audience", async () => {
  const f = await fixture({ db: { rules: [
    { path: "docs/owner", read: "owner" }, { path: "profiles/{self}", read: "self" },
  ] } });
  await updateSiteVisibility(f.site.id, "private");
  const reader = await account();
  await putUserSiteRole(rbacQuery, f.site.id, reader.user.id, "viewer", null);
  const gid = await opaqueViewerId(f.site.tenantId, f.owner.user.id);
  const read = (cookie = reader.cookie) => f.request("/freshness", undefined, cookie);
  const feed = async (cookie = reader.cookie) => {
    const response = await readFeed(new Request(`${origin}/api/v1/feed?controls=cards`, { headers: { cookie } }));
    return (await json(response)).sites.find((site: { slug: string }) => site.slug === f.site.slug);
  };
  const ctl = new AbortController();
  const url = `${origin}/api/v1/artifacts/${f.site.slug}/events?version_id=${f.version.id}`;
  expect(await json(await read())).toEqual({ updatedAt: null });
  expect(await feed()).not.toHaveProperty("dataUpdatedAt");
  expect((await read("")).status).toBe(404);
  const res = await app.request(url, { headers: { cookie: reader.cookie }, signal: ctl.signal });
  const unscoped = await app.request(url.split("?")[0], { headers: { cookie: reader.cookie }, signal: ctl.signal });
  const stream = res.body!.getReader();
  const mainStream = unscoped.body!.getReader();
  const frame = async (reader = stream) => new TextDecoder().decode((await reader.read()).value);
  try {
    expect(await frame()).toContain("event: hello");
    expect(await frame(mainStream)).toContain("event: hello");
    const first = vi.fn();
    const mainFirst = vi.fn();
    const pending = frame().then(first);
    const mainPending = frame(mainStream).then(mainFirst);
    await json(await f.request("/write", set(`profiles/${gid}`)));
    const self = await json(await read(f.owner.cookie));
    expect(self.updatedAt).toEqual(expect.any(Number));
    expect(await feed(f.owner.cookie)).not.toHaveProperty("dataUpdatedAt");
    await json(await f.request("/write", set(`data/users/${gid}/private`)));
    await json(await f.request("/write", set("docs/owner")));
    await new Promise(resolve => setTimeout(resolve, 325));
    expect(first).not.toHaveBeenCalled();
    expect(mainFirst).not.toHaveBeenCalled();
    expect(await json(await read())).toEqual({ updatedAt: null });
    expect(await feed()).not.toHaveProperty("dataUpdatedAt");

    const key = createId("fresh");
    const write = () => f.request("/write", set("docs/visible"), f.owner.cookie, { "idempotency-key": key });
    const saved = await json(await write());
    await Promise.all([pending, mainPending]);
    expect(first).toHaveBeenCalledWith("event: data\ndata: {}\n\n");
    expect(mainFirst).toHaveBeenCalledWith("event: data\ndata: {}\n\n");
    const visible = await json(await read());
    expect(visible.updatedAt).toBeGreaterThan(f.version.createdAt);
    expect(await feed()).toMatchObject({ updatedAt: f.site.updatedAt, dataUpdatedAt: visible.updatedAt });
    expect(await json(await write())).toEqual(saved);
    await json(await f.request("/write", { action: "batch", writes: [
      { ...set("docs/visible"), if_version: saved.writes[0].version }, { action: "set", path: "docs/other", data: {}, if_version: 99 },
    ] }), 409);
    expect(await json(await read())).toEqual(visible);
    await json(await f.request("/write", { action: "delete", path: "docs/visible", if_version: saved.writes[0].version }));
    expect(await frame()).toBe("event: data\ndata: {}\n\n");
    const deleted = await json(await read());
    expect(deleted.updatedAt).toBeGreaterThan(visible.updatedAt);
    await f.publish({ db: { rules: [{ path: "docs", read: "owner" }, { path: "profiles/{self}", read: "self" }] } });
    expect(await json(await read())).toEqual({ updatedAt: null });
    expect(await feed(f.owner.cookie)).not.toHaveProperty("dataUpdatedAt");
    await rbacQuery("DELETE FROM role_permissions WHERE role_id='viewer' AND permission_code='site.data.read'");
    try {
      expect((await read()).status).toBe(404);
      expect(await feed()).not.toHaveProperty("dataUpdatedAt");
    } finally {
      await rbacQuery("INSERT INTO role_permissions(role_id,permission_code) VALUES('viewer','site.data.read')");
    }
  } finally {
    ctl.abort();
    await Promise.all([stream.cancel(), mainStream.cancel()]);
  }
});

it("checks every batch item and every precondition before committing, including simultaneous writers", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/private", read: "owner", write: "owner" }] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const first = await json(await f.request("/write", set("docs/live")));
  const version = first.writes[0].version;
  const blocked = { action: "batch", writes: [set("docs/other"), set("docs/private")] };
  const stale = { action: "batch", writes: [set("docs/other"), { ...set("docs/live"), if_version: version + 1 }] };
  expect((await f.request("/write", blocked, editor.cookie)).status).toBe(400);
  expect((await f.request("/write", set("docs/live"), editor.cookie)).status).toBe(400);
  expect(await json(await f.request("/write", stale, editor.cookie), 409))
    .toMatchObject({ code: "conflict", current_version: version });
  expect(await json(await f.request("/read", { action: "get", path: "docs/other" }))).toEqual({ document: null });

  const candidates = [2, 3].map(value => f.request("/write", { ...set("docs/live", { value }), if_version: version }, editor.cookie));
  expect((await Promise.all(candidates)).map(r => r.status).sort()).toEqual([200, 409]);
  expect(await json(await f.request())).toMatchObject({ generation: 2, collections: [{ path: "docs", count: 1 }] });
});

it("gates host writes separately, requires same-origin sessions and keeps agent guards", async () => {
  const f = await fixture();
  const describe = `?version_id=${f.version.id}`;
  const route = "/write" + describe;
  const page = { "x-artifact-data-page-write": "1", "idempotency-key": "page-operation" };
  const first = await json(await f.request("/write", set("docs/live")));
  expect(await json(await f.request(route, set("docs/live", { value: 2 }), f.owner.cookie, page), 403))
    .toMatchObject({ code: "not_granted", refresh_binding: true });
  expect(await json(await f.request("/read", { action: "get", path: "docs/live" })))
    .toMatchObject({ document: { data: { value: 1 } } });

  const binding = (await f.request(describe)).headers.get("x-artifact-data-page-write");
  expect(binding).toMatch(/^[a-f0-9]{64}$/);
  page["x-artifact-data-page-write"] = binding!;
  for (const origin of ["null", "", "https://other.test"]) {
    expect(await json(await f.request(route, set("docs/live"), f.owner.cookie, { ...page, origin }), 403))
      .toMatchObject({ code: "not_granted" });
  }
  const token = createPublishTokenSecret();
  await insertPublishToken({ id: hashTokenSecret(token), userId: f.owner.user.id, name: "Agent", createdAt: Date.now() });
  const authorization = `Bearer ${token}`;
  expect((await f.request("/runtime?version_id=" + f.version.id, { action: "roles" }, "", { authorization })).status).toBe(200);
  expect((await f.request(route, set("docs/live"), "", { ...page, authorization })).status).toBe(403);
  expect((await f.request("/write", set("docs/live"), "", { authorization })).status).toBe(400);
  expect((await f.request("/write", set("docs/live"), f.owner.cookie, page)).status).toBe(400);
  const other = await account();
  await putUserSiteRole(rbacQuery, f.site.id, other.user.id, "editor", null);
  expect(await json(await f.request(route, set("docs/live"), other.cookie, page), 403))
    .toMatchObject({ code: "not_granted", refresh_binding: true });
  const otherBinding = (await f.request(describe, undefined, other.cookie)).headers.get("x-artifact-data-page-write");
  expect(otherBinding).toMatch(/^[a-f0-9]{64}$/);
  expect(otherBinding).not.toBe(binding);
  expect((await f.request(route, { ...set("docs/live"), if_version: 0 }, f.owner.cookie, page)).status).toBe(400);
  expect((await f.request(route, { action: "batch", writes: [{ ...set("docs/live"), as_level: "owner" }] }, f.owner.cookie, page)).status).toBe(400);

  const update = { action: "update", path: "docs/live", data: { other: true } };
  const committed = await json(await f.request(route, update, f.owner.cookie, page));
  expect(committed.writes).toEqual([{ path: "docs/live", version: first.writes[0].version + 1 }]);
  expect(await json(await f.request(route, update, f.owner.cookie, page))).toEqual(committed);
  expect(await json(await f.request(route, set("docs/live"), f.owner.cookie, page), 400))
    .toMatchObject({ code: "invalid_argument" });
  expect(await json(await f.request("/read", { action: "get", path: "docs/live" })))
    .toMatchObject({ document: { data: { value: 1, other: true } } });
});

it("applies every page guard and permission atomically and checks them again on replay", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/private", write: "owner" }] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const at = `?version_id=${f.version.id}`;
  const binding = (await f.request(at, undefined, editor.cookie)).headers.get("x-artifact-data-page-write")!;
  const send = (body: unknown, key: string) => f.request("/write" + at, body, editor.cookie,
    { "x-artifact-data-page-write": binding, "idempotency-key": "page:" + key });
  // A page cannot claim a receipt created by an agent for the same person.
  await json(await f.request("/write", set("docs/agent"), editor.cookie, { "idempotency-key": "page:first" }));
  const first = await json(await send(set("docs/live"), "first"));
  const version = first.writes[0].version;
  const update = { action: "update", path: "docs/live", data: { value: 2 }, if_version: version };
  const batch = (last: unknown) => ({ action: "batch", writes: [set("runs/one"), last] });
  expect((await send(batch(set("docs/private")), "blocked")).status).toBe(403);
  expect((await send(batch(set("docs/live")), "already-exists")).status).toBe(400);
  expect((await send(batch({ action: "delete", path: "docs/live" }), "unguarded")).status).toBe(400);
  expect((await send(batch({ ...update, if_version: version + 1 }), "stale")).status).toBe(409);
  expect(await json(await f.request("/read", { action: "get", path: "runs/one" }))).toEqual({ document: null });
  const saved = await json(await send(batch(update), "run"));
  expect(saved.writes).toMatchObject([{ path: "runs/one" }, { path: "docs/live", version: version + 1 }]);
  expect(await json(await send(batch(update), "run"))).toEqual(saved);
  expect((await send(batch(set("docs/other")), "run")).status).toBe(400);
  expect((await send({ action: "delete", path: "docs/live", if_version: version }, "remove")).status).toBe(409);
  await f.publish({ db: { rules: [{ path: "runs", write: "owner" }] } });
  expect((await send(batch(update), "run")).status).toBe(403);
});

it("lets an open page write on after the same person's session was renewed, and repeats a write only once", async () => {
  const f = await fixture(), at = `?version_id=${f.version.id}`;
  const page = { "x-artifact-data-page-write": (await f.request(at)).headers.get("x-artifact-data-page-write")!, "idempotency-key": "before-renewal" };
  const written = await json(await f.request("/write" + at, set("docs/live"), f.owner.cookie, page));
  await rbacQuery("UPDATE sessions SET revoked_at=$1 WHERE user_id=$2", [Date.now(), f.owner.user.id]);
  const { cookie } = await mintSession(new Request(origin), f.owner.user.id), renewed = cookie.split(";")[0];
  expect((await f.request("/write" + at, set("docs/live"), f.owner.cookie, page)).status).toBe(403);
  expect(await json(await f.request("/write" + at, set("docs/live"), renewed, page))).toEqual(written);
  expect((await f.request("/write" + at, set("docs/next"), renewed, { ...page, "idempotency-key": "after-renewal" })).status).toBe(200);
});

it("binds page writes to the served artifact and share and checks both versions' rules", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "team.test");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const f = await fixture({ db: { rules: [{ path: "docs/served", write: "owner" }] } });
  const editor = await account();
  const guest = await account("outsider.test");
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const edit = await f.share("edit"), view = await f.share("view"), pinned = await f.share("edit", f.version.id);
  const route = `?version_id=${f.version.id}`;
  const transport = "x-artifact-data-page-write";
  const binding = (await f.request(route, undefined, editor.cookie)).headers.get(transport);
  expect(binding).toMatch(/^[a-f0-9]{64}$/);
  const write = (path: string, cookie = editor.cookie, extra: Record<string, string> = {}) =>
    f.request("/write" + route, set(path), cookie, { [transport]: binding!, "idempotency-key": path, ...extra });

  for (const [cookie, link] of [[guest.cookie, edit], ["", edit], [f.owner.cookie, view], [f.owner.cookie, pinned]] as const) {
    expect((await f.request(route, undefined, cookie, link.headers)).headers.get(transport)).toBeNull();
    expect((await write("docs/one", cookie, link.headers)).status).toBe(403);
  }
  expect((await write("docs/one", editor.cookie, edit.headers)).status).toBe(403);
  const rotated = await f.publish({ db: { rules: [{ path: "docs/current", write: "owner" }] } });
  if (!rotated || !("version" in rotated)) throw new Error("Expected a published version");
  expect((await f.request(`/write?version_id=${rotated.version.id}`, set("docs/one"), editor.cookie,
    { [transport]: binding!, "idempotency-key": "changed-context" })).status).toBe(403);
  for (const path of ["docs/current", "docs/served"]) {
    const refused = await json(await write(path), 403);
    expect(refused).toMatchObject({ code: "not_granted" });
    expect(refused).not.toHaveProperty("refresh_binding");
  }
  expect(await json(await write("docs/one"))).toMatchObject({ writes: [{ path: "docs/one" }] });

  const member = await account();
  const main = `${origin}/api/v1/artifacts/${f.site.slug}/main-sharing`;
  const headers = { origin, "content-type": "application/json" };
  const configured = await app.request(main, {
    method: "PUT", headers: { ...headers, cookie: f.owner.cookie },
    body: JSON.stringify({ action: "custom", policy: { audience: "passcode", comments: true } }),
  });
  expect(configured.status).toBe(200);
  const { passcode } = await configured.json();
  const unlocked = await app.request(main + "/unlock", { method: "POST", headers, body: JSON.stringify({ passcode }) });
  expect(unlocked.status).toBe(200);
  const codeCookie = unlocked.headers.get("set-cookie")!.split(";")[0];
  const entry = `?version_id=${rotated.version.id}`;
  for (const cookie of [codeCookie, `${member.cookie}; ${codeCookie}`]) {
    const description = await f.request(entry, undefined, cookie);
    expect(description.status).toBe(200);
    expect(description.headers.get(transport)).toBeNull();
    expect((await f.request("/write" + entry, set("docs/one"), cookie,
      { [transport]: binding!, "idempotency-key": "code-only" })).status).toBe(403);
  }
});

it("serializes HTTP acquire, renews the winner and replays grant and busy receipts", async () => {
  const listener = listenBun("127.0.0.1", 0, "");
  try {
    const base = listener.origin;
    const f = await fixture({ db: {} }, base);
    const editor = await account("team.test", base);
    await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const path = "docs/lease";
    const attempts = [f.owner, editor].map(({ cookie }, index) => ({
      cookie, body: { action: "acquire", path, ttl_ms: 1_000, data: { nested: { first: index } } },
    }));
    const post = (route: string, cookie: string, body: unknown, key?: string) =>
      pageFetch()(`${base}/api/v1/artifacts/${f.site.slug}/data/${route}`, {
        method: "POST", body: JSON.stringify(body),
        headers: { origin: base, cookie, "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
      });
    const acquire = ({ cookie, body }: { cookie: string; body: unknown }, key?: string) => post("write", cookie, body, key);
    const results = await Promise.all(attempts.map(async attempt => json(await acquire(attempt, "first-attempt"))));
    const winner = results.findIndex(result => result.acquired === true);
    expect(winner).toBeGreaterThanOrEqual(0);
    const loser = 1 - winner;
    expect(results[winner]).toMatchObject({ acquired: true, writes: [{ path, version: 1 }] });
    expect(results[loser]).toMatchObject({ acquired: false, writes: [] });

    clock.mockReturnValue(start + 500);
    const renew = { ...attempts[winner], body: { ...attempts[winner].body, data: { nested: { renewed: true } } } };
    const renewed = await json(await acquire(renew, "renew"));
    expect(renewed).toMatchObject({ acquired: true, writes: [{ path, version: 2 }] });
    expect(await json(await acquire(renew, "renew"))).toEqual(renewed);
    expect(await json(await acquire(attempts[winner], "renew"), 400)).toMatchObject({ code: "invalid_argument" });

    clock.mockReturnValue(start + 1_499);
    expect(await json(await acquire(attempts[loser])))
      .toEqual({ acquired: false, generation: renewed.generation, writes: [] });
    expect(await json(await post("read", f.owner.cookie, { action: "get", path }))).toMatchObject({
      document: { version: 2, data: { nested: { first: winner, renewed: true } } },
    });
    clock.mockReturnValue(start + 1_500);
    expect(await json(await acquire(attempts[loser], "first-attempt"))).toEqual(results[loser]);
    expect(await json(await acquire(attempts[loser]))).toMatchObject({ acquired: true, writes: [{ path, version: 3 }] });
    expect(await json(await acquire(attempts[winner], "first-attempt"))).toEqual(results[winner]);
    expect(await json(await post("read", f.owner.cookie, { action: "get", path }))).toMatchObject({
      document: { version: 3, data: { nested: { first: loser, renewed: true } } },
    });
    expect(await json(await post("write", f.owner.cookie, { action: "acquire", path, if_version: 1 }), 409))
      .toMatchObject({ code: "conflict", current_version: 3 });
  } finally {
    await listener.close();
  }
});

it("applies both version policies and rechecks access when replaying acquire", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/served", write: "owner" }] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const write = { action: "acquire", path: "docs/live" };
  const headers = { "idempotency-key": "acquire-before-policy-change" };
  const grant = await json(await f.request("/write", write, editor.cookie, headers));
  expect(grant).toMatchObject({ acquired: true, writes: [{ path: write.path, version: 1 }] });
  await f.publish({ db: { rules: [{ path: "docs/live", read: "owner" }] } });
  expect(await json(await f.request("/write", write, editor.cookie, headers)))
    .toEqual({ acquired: true, generation: grant.generation, writes: [{ path: write.path }] });
  await f.publish({ db: { rules: [{ path: "docs/live", write: "owner" }] } });
  const historical = `/write?version_id=${f.version.id}`;
  for (const operation of [write, { ...write, path: "docs/served" }]) {
    expect(await json(await f.request(historical, operation, editor.cookie, headers), 400))
      .toMatchObject({ code: "invalid_argument", error: "Data write is not allowed." });
  }
  const pinned = await f.share("edit", f.version.id);
  expect((await f.request("/write", write, f.owner.cookie, pinned.headers)).status).toBe(400);
});

it("uses the same lease holder for a browser session and its user's version-guarded token", async () => {
  const f = await fixture();
  const secret = createPublishTokenSecret();
  await insertPublishToken({ id: hashTokenSecret(secret), userId: f.owner.user.id, name: "Agent", createdAt: Date.now() });
  const headers = { authorization: `Bearer ${secret}` };
  const write = { action: "acquire", path: "docs/lease" };
  const first = await json(await f.request("/write", write));
  const version = first.writes[0].version;
  expect(await json(await f.request("/write", write, "", headers), 400))
    .toMatchObject({ code: "invalid_argument", error: "if_version is required for existing documents." });
  expect(await json(await f.request("/write", { ...write, if_version: version }, "", headers)))
    .toMatchObject({ acquired: true, writes: [{ path: write.path, version: version + 1 }] });
});

it("rechecks replay and redacts hidden versions from conflicts and successful write outcomes", async () => {
  const f = await fixture();
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const headers = { "idempotency-key": "write-first-request" };
  const write = set("docs/one");
  const saved = await json(await f.request("/write", write, editor.cookie, headers));
  expect(await json(await f.request("/write", write, editor.cookie, headers))).toEqual(saved);

  await f.publish({ db: { rules: [{ path: "docs", read: "owner" }] } });
  expect(await json(await f.request("/write", write, editor.cookie, headers)))
    .toEqual({ generation: saved.generation, writes: [{ path: "docs/one" }] });
  const error = await json(await f.request("/write", { ...write, if_version: saved.writes[0].version + 1 }, editor.cookie), 409);
  expect(error).toMatchObject({ code: "conflict" });
  expect(error).not.toHaveProperty("current_version");
  await f.publish({ db: { rules: [{ path: "docs", write: "owner" }] } });
  expect((await f.request("/write", write, editor.cookie, headers)).status).toBe(400);
  await f.publish({ db: {} });
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "viewer", null);
  expect((await f.request("/write", write, editor.cookie, headers)).status).toBe(400);
});

it("rejects cookie writes from another origin and view-only, guest and anonymous writes", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "team.test");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const f = await fixture();
  const guest = await account("outsider.test");
  const edit = await f.share("edit"), view = await f.share("view");
  for (const write of [set("docs/one"), { action: "acquire", path: "docs/one" }]) {
    expect((await f.request("/write", write, "", edit.headers)).status).toBe(400);
    expect((await f.request("/write", write, guest.cookie, edit.headers)).status).toBe(400);
    expect((await f.request("/write", write, f.owner.cookie, view.headers)).status).toBe(400);
    expect((await f.request("/write", write, f.owner.cookie, { origin: "null" })).status).toBe(403);
    expect((await f.request("/write", { ...write, as_level: "view" })).status).toBe(400);
  }
  expect(await json(await f.request())).toMatchObject({ generation: 0 });
});

it("exports only rule-visible rows in JSON and freshly materialized SQLite", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/hidden-old", read: "owner" }] } });
  await json(await f.request("/write", {
    action: "batch", writes: ["hidden-old", "hidden-new", "visible"].map(id => set(`docs/${id}`)),
  },
    f.owner.cookie, { "idempotency-key": "export-fixture" }));
  await f.publish({ db: { rules: [{ path: "docs/hidden-new", read: "owner" }] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const version = `version_id=${f.version.id}`;
  const exported = await json(await f.request(`/export?format=json&collection=docs&${version}`, undefined, editor.cookie));
  expect(exported.documents.map((doc: { path: string }) => doc.path)).toEqual(["docs/visible"]);
  expect(exported.generation).toBe(1);
  const archiveRequest = new Request(`${origin}/api/v1/artifacts/${f.site.slug}/export`, {
    headers: { cookie: editor.cookie },
  });
  const archiveData = await prepareArtifactDataExport(archiveRequest, f.site.id, {
    versionId: f.version.id, format: "json", collection: "docs",
  });
  expect(JSON.parse(archiveData.bytes.toString())).toEqual(exported);

  const sqlite = await f.request(`/export?${version}`, undefined, editor.cookie);
  expect(sqlite.status).toBe(200);
  expect(sqlite.headers.get("cache-control")).toBe("private, no-store");
  expect(sqlite.headers.get("etag")).toBeNull();
  const temp = mkdtempSync(join(tmpdir(), "data-http-export-"));
  try {
    const filename = join(temp, "export.sqlite");
    writeFileSync(filename, Buffer.from(await sqlite.arrayBuffer()));
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      expect(db.prepare("SELECT id FROM docs").all()).toEqual([{ id: "visible" }]);
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toEqual([{ name: "docs" }]);
      expect(db.prepare("PRAGMA table_info(docs)").all().map(row => row.name)).not.toContain("lease_holder");
    } finally { db.close(); }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

it("bundles fresh current data under both policies in an explicitly requested source ZIP", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/old-policy", read: "owner" }] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  await json(await f.request("/write", {
    action: "batch", writes: ["old-policy", "live-policy", "removed", "visible"].map(id => set(`docs/${id}`)),
  }, f.owner.cookie, { "idempotency-key": "zip-receipt" }));
  const removed = await json(await f.request("/read", { action: "get", path: "docs/removed" }));
  await json(await f.request("/write", { action: "delete", path: "docs/removed", if_version: removed.document.version }));
  await f.publish({ db: { rules: [{ path: "docs/live-policy", read: "owner" }] } });

  const path = `${origin}/api/v1/artifacts/${f.site.slug}`;
  const archived = `version_id=${f.version.id}`;
  const cookie = editor.cookie;
  const zip = (query: string, headers = {}) => app.request(`${path}/export?${query}`, { headers: { cookie, ...headers } });
  const bundled = async (response: Response) => {
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-artifact-version")).toBe(f.version.id);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Buffer.from(files["index.html"]).toString()).toBe("data");
    expect(Object.keys(files).sort()).toEqual([".artifact-data/snapshot.sqlite", "index.html"]);
    const directory = mkdtempSync(join(tmpdir(), "artifact-zip-test-"));
    try {
      const filename = join(directory, "export.sqlite");
      writeFileSync(filename, files[".artifact-data/snapshot.sqlite"]);
      const db = new DatabaseSync(filename, { readOnly: true });
      try {
        expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toEqual([{ name: "docs" }]);
        expect(db.prepare("PRAGMA table_info(docs)").all().map(row => row.name)).not.toContain("lease_holder");
        return db.prepare("SELECT id FROM docs ORDER BY id").all().map(row => row.id);
      } finally { db.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  };

  const original = zipSync({ "index.html": Buffer.from("data") });
  await getUploads("package").writeFileToVersion(f.site.id, f.version.id, PACKAGE_ORIGINAL, original);
  await rbacQuery("UPDATE versions SET package_meta=$1 WHERE id=$2", [
    JSON.stringify({
      source: "archive", files: [{ path: "index.html", size: 4 }], directories: [], ignored: [],
      archive: { name: "source.zip", format: "zip", size: original.length, sha256: "a".repeat(64) },
    }), f.version.id,
  ]);
  expect(new Uint8Array(await (await zip(archived)).arrayBuffer())).toEqual(original);
  expect(await bundled(await zip(`${archived}&include_data=1`))).toEqual(["visible"]);

  await json(await f.request("/write", set("docs/fresh")));
  const download = await app.request(`${path}/download?${archived}&delivery=direct&include_data=1`, { headers: { cookie } });
  expect(await bundled(download)).toEqual(["fresh", "visible"]);
  const event = { actor_id: editor.user.id, action: "site.data.export", target_id: f.site.id, reason: "Data export" };
  expect(await dataAudits(f.site.id)).toEqual([event, event]);

  const pinned = await f.share("edit", f.version.id);
  expect((await zip(`${archived}&include_data=1`, { cookie: f.owner.cookie, ...pinned.headers })).status).toBe(403);
  const store = getDataStore();
  const exportSqlite = store.exportSqlite.bind(store);
  vi.spyOn(store, "exportSqlite").mockImplementationOnce(async (...args) => {
    const bytes = await exportSqlite(...args);
    await rbacQuery("DELETE FROM role_permissions WHERE permission_code='site.source.export' AND role_id IN (SELECT id FROM roles WHERE code='editor')");
    return bytes;
  });
  try {
    expect((await zip(`${archived}&include_data=1`)).status).toBe(403);
    expect(await dataAudits(f.site.id)).toEqual([event, event]);
    expect((await f.request("/export", undefined, cookie)).status).toBe(200);
    expect((await zip(`${archived}&include_data=1`)).status).toBe(403);
    expect(await dataAudits(f.site.id)).toEqual([event, event, event]);

  } finally {
    await rbacQuery("INSERT INTO role_permissions (role_id,permission_code) VALUES ('editor','site.source.export') ON CONFLICT DO NOTHING");
  }
});

it("retains the whole-artifact delete and restore audit for an artifact containing live data", async () => {
  const f = await fixture();
  const admin = await account();
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.user.email!);
  const saved = await json(await f.request("/write", { action: "set", path: "docs/private", data: { value: "private value" } }, f.owner.cookie, {
    "idempotency-key": "private-receipt",
  }));
  const routes = accountRoutes();
  const url = `${origin}/api/v1/admin/artifacts/${f.site.slug}`;
  const headers = { cookie: admin.cookie, origin, "content-type": "application/json" };
  const remove = () => routes.request(url, { method: "DELETE", headers, body: JSON.stringify({ reason: "Test deletion" }) });
  const restore = () => routes.request(url, { method: "PATCH", headers, body: JSON.stringify({ deleted: false }) });
  expect((await remove()).status).toBe(200);
  expect((await remove()).status).toBe(400);
  expect((await f.request("/read", { action: "get", path: "docs/private" })).status).toBe(404);
  expect((await restore()).status).toBe(200);
  expect((await restore()).status).toBe(400);
  expect(await json(await f.request())).toMatchObject({ generation: saved.generation });
  const response = await routes.request(`${origin}/api/v1/admin/log?target=${f.site.id}`, { headers });
  expect(response.status).toBe(200);
  const log = await response.json();
  expect(log.entries).toHaveLength(2);
  expect(log.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ actorUserId: admin.user.id, targetId: f.site.id, action: "site.delete", reason: "Test deletion" }),
    expect.objectContaining({ actorUserId: admin.user.id, targetId: f.site.id, action: "site.undelete", reason: null }),
  ]));
  expect(await dataAudits(f.site.id)).toEqual([]);
});

it("omits the caller's own self-gated records from an artifact ZIP", async () => {
  const f = await fixture({ db: { rules: [{ path: "private/{self}", read: "self", write: "self" }] } });
  const saved = await json(await f.request("/write", set("docs/visible")));
  const row = await json(await f.request("/read", { action: "get", path: "docs/visible" }));
  const viewerId = row.document.updated_by;
  expect(saved.generation).toBe(1);
  await json(await f.request("/write", { action: "batch", writes: [
    set(`private/${viewerId}`), set(`data/users/${viewerId}/personal`),
  ] }));
  const response = await app.request(`${origin}/api/v1/artifacts/${f.site.slug}/export?include_data=1`, { headers: { cookie: f.owner.cookie } });
  expect(response.status).toBe(200);
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const temp = mkdtempSync(join(tmpdir(), "private-zip-test-"));
  try {
    const file = join(temp, "data.sqlite");
    writeFileSync(file, files[".artifact-data/snapshot.sqlite"]);
    const db = new DatabaseSync(file, { readOnly: true });
    try { expect(db.prepare("SELECT collection, id FROM docs").all()).toEqual([{ collection: "docs", id: "visible" }]); }
    finally { db.close(); }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

it("reports quota exhaustion through the data write route without applying the write", async () => {
  const f = await fixture();
  const used = await ownerUsage({ userId: f.owner.user.id });
  vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(used.bytes + 1));
  expect(await json(await f.request("/write", set("docs/one")), 413)).toMatchObject({ code: "quota_exceeded" });
  expect(await getDataStore().get(f.site.id, "docs/one")).toBeNull();
  expect(await ownerUsage({ userId: f.owner.user.id })).toEqual(used);
});

it("binds a cursor to its entry, effective level and both policy versions", async () => {
  const f = await fixture();
  const pinned = await f.share("view", f.version.id);
  await json(await f.request("/write", { action: "batch", writes: [set("docs/first"), set("docs/second")] }));
  const list = { action: "list", path: "docs", limit: 1, as_level: "view" };
  const page = await json(await f.request("/read", list, f.owner.cookie, pinned.headers));
  expect(page.cursor).toEqual(expect.any(String));
  const next = { ...list, cursor: page.cursor };
  expect(await json(await f.request("/read", next, f.owner.cookie, pinned.headers)))
    .toMatchObject({ documents: [{ path: "docs/second" }], cursor: null });
  expect((await f.request("/read", next)).status).toBe(400);
  const main = await json(await f.request("/read", list));
  expect((await f.request("/read", { ...list, cursor: main.cursor, as_level: "owner" })).status).toBe(400);
  await f.publish({ db: {} });
  expect((await f.request("/read", next, f.owner.cookie, pinned.headers)).status).toBe(400);
});

it("accepts a read-only OAuth token on the POST read route and rechecks revocation", async () => {
  const f = await fixture({ db: {}, user: { scopes: ["profile", "email"] } });
  await json(await f.request("/write", set("docs/one")));
  const secret = OAUTH_ACCESS_TOKEN_PREFIX + createId("oauth"), now = Date.now();
  const id = hashTokenSecret(secret);
  await insertOauthTokens([{
    id, kind: "access", grantId: createId("grant"), userId: f.owner.user.id,
    clientId: "https://client.test", clientName: "Reader", scope: SCOPE_READ, resource: origin + "/api",
    grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000,
    lastUsedAt: null, revokedAt: null,
  }]);
  const headers = { authorization: "Bearer " + secret };
  const read = { action: "get", path: "docs/one" };
  const opaque = await opaqueViewerId(f.site.tenantId, f.owner.user.id);
  const profiles = { action: "profiles", ids: [opaque] };
  expect(await json(await f.request("/read", read, "", headers))).toMatchObject({ document: { path: "docs/one" } });
  expect(await json(await f.request("/read", profiles, "", headers)))
    .toEqual({ profiles: [{ id: opaque, name: "", avatarUrl: "", email: f.owner.user.email }] });
  const runtime = () => f.request("/runtime?version_id=" + f.version.id, profiles, "", headers);
  expect(await json(await runtime())).toEqual([{ id: opaque, name: "", avatarUrl: "", email: f.owner.user.email }]);
  expect((await f.request("/write", set("docs/two"), "", headers)).status).toBe(400);
  expect((await f.request("/snapshots", undefined, "", headers)).status).toBe(403);
  expect((await f.request("/restore", { generation: 1, if_generation: 2 }, "", headers)).status).toBe(403);
  await revokeOauthToken(id);
  expect((await f.request("/read", read, f.owner.cookie, headers)).status).toBe(404);
  expect((await runtime()).status).toBe(404);
  expect((await f.request("/read", profiles, f.owner.cookie, headers)).status).toBe(404);
});

it("bounds actual body bytes and budgets writes by caller and by artifact", async () => {
  const f = await fixture();
  const huge = { ...set("docs/one"), data: { value: "x".repeat(1024 * 1024) } };
  expect(await json(await f.request("/write", huge), 413)).toMatchObject({ code: "quota_exceeded" });
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
  await json(await f.request("/write", set("docs/one")));
  const limited = await f.request("/write", set("docs/two"));
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await json(limited, 429)).toMatchObject({ code: "resource_exhausted" });
  for (let i = 0; i < 4; i++) {
    const editor = await account();
    await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
    expect((await f.request("/write", set(`docs/editor-${i}`), editor.cookie)).status).toBe(i === 3 ? 429 : 200);
  }
  const read = { action: "get", path: "docs/one" };
  expect((await f.request("/read", read, "", { "x-real-ip": "192.0.2.12" })).status).toBe(200);
  expect((await f.request("/read", read, "", { "x-real-ip": "192.0.2.12" })).status).toBe(429);
  expect((await f.request("/read", read, "", { "x-real-ip": "192.0.2.13" })).status).toBe(200);
});

it("round-trips CLI data through mounted HTTP with guarded imports, receipts and exports", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/old", read: "owner" }] } });
  await f.publish({ db: { rules: [{ path: "docs/new", read: "owner" }] } });
  const temp = mkdtempSync(join(tmpdir(), "data-cli-http-"));
  const listener = listenBun("127.0.0.1", 0, "/mounted");
  try {
    const baseUrl = listener.origin + "/mounted";
    vi.stubEnv("RESLOPE_PUBLIC_URL", baseUrl);
    vi.stubEnv("RESLOPE_BASE_PATH", "/mounted");
    vi.stubEnv("RESLOPE_SHARE_TOKEN", "");
    vi.stubEnv("RESLOPE_TENANT", "");
    vi.stubEnv("RESLOPE_RATE_LIMIT", "off");
    vi.stubEnv("LC_ALL", "C");
    const secret = OAUTH_ACCESS_TOKEN_PREFIX + createId("oauth"), now = Date.now();
    await insertOauthTokens([{
      id: hashTokenSecret(secret), kind: "access", grantId: createId("grant"), userId: f.owner.user.id,
      clientId: "https://client.test", clientName: "CLI", scope: `${SCOPE_READ} ${SCOPE_WRITE}`, resource: baseUrl + "/api",
      grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000,
      lastUsedAt: null, revokedAt: null,
    }]);
    vi.stubEnv("RESLOPE_TOKEN", secret);
    const c = new ReslopeClient({ baseUrl, token: secret, retries: 0 });
    const slug = f.site.slug;
    const dataFile = join(temp, "input.jsonl");
    writeFileSync(dataFile, '{"id":"one","value":1,"zero":-0}\n{"id":"old","value":2}\n{"id":"new","value":3}\n');
    const importArgs = ["import", slug, "docs", dataFile, "--id-field", "id"];
    const calls: { body: BodyInit | null | undefined; key: string | null }[] = [];
    let dropWriteBody = true;
    let concurrentVersion: number | undefined;
    const send: typeof fetch = async (input, init) => {
      const writing = String(input).endsWith("/data/write");
      if (writing) calls.push({ body: init?.body, key: new Headers(init?.headers).get("idempotency-key") });
      if (writing && concurrentVersion !== undefined) {
        const guard = concurrentVersion;
        concurrentVersion = undefined;
        await c.dataWrite(slug, { action: "set", path: "docs/one", data: { value: 99 }, if_version: guard });
      }
      const response = await fetch(input, init);
      if (writing && dropWriteBody && response.ok) {
        dropWriteBody = false;
        await response.arrayBuffer();
        return new Response('{"generation":', { status: response.status });
      }
      return response;
    };
    async function cli(...args: string[]) {
      const out: string[] = [], err: string[] = [];
      const code = await run(["--base", baseUrl, "--json", "data", ...args], {
        out: s => out.push(s), err: s => err.push(s), stdin: async () => "",
      }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
      return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err };
    }
    expect(await cli(...importArgs)).toMatchObject({
      code: 0, value: { written: 3, unchanged: 0, batches: [{ generation: 1 }] }, err: [],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].key).toBeTruthy();
    expect(calls[0]).toEqual(calls[1]);
    expect(await cli(...importArgs)).toMatchObject({ code: 0, value: { written: 0, unchanged: 3, batches: [] } });
    expect(calls).toHaveLength(2);
    expect(await cli("ls", slug)).toMatchObject({ code: 0, value: { generation: 1, collections: [{ path: "docs", count: 3 }] } });

    const narrowed = ["--as", "view", "--version-id", f.version.id];
    expect(await cli("ls", slug, ...narrowed)).toMatchObject({ code: 0, value: { collections: [{ path: "docs", count: 1 }] } });
    expect(await cli("get", slug, "docs/old", ...narrowed)).toMatchObject({ code: 0, value: { document: null } });
    expect(await cli("query", slug, "docs", "--where", '[{"field":"value","op":">","value":0}]', ...narrowed))
      .toMatchObject({ code: 0, value: { documents: [{ path: "docs/one", version: 1 }], cursor: null } });

    concurrentVersion = 1;
    writeFileSync(dataFile, '{"id":"fresh","value":4}\n{"id":"one","value":5}\n');
    const failure = await cli(...importArgs);
    expect(failure).toMatchObject({ code: 4, value: { written: 0, unconfirmed_batch: 1, batches: [] } });
    expect(failure.err.join("\n")).toContain("current document version 2");
    expect(await cli("get", slug, "docs/fresh")).toMatchObject({ code: 0, value: { document: null } });
    expect(await cli("get", slug, "docs/one")).toMatchObject({ code: 0, value: { document: { data: { value: 99 }, version: 2 } } });
    expect(await cli("set", slug, "docs/one", '{"value":6}', "--if-version", "1")).toMatchObject({ code: 4 });
    expect(await cli("set", slug, "docs/one", '{"value":6}', "--if-version", "2")).toMatchObject({ code: 0 });

    const exported = await cli("export", slug, "--format", "json", "--collection", "docs", "--as", "admin", "--version-id", f.version.id);
    expect(exported).toMatchObject({ code: 0, value: {
      collection: "docs", generation: 3, documents: [{ path: "docs/one", data: { value: 6 }, version: 3 }],
    } });
    expect(exported.value.documents).toHaveLength(1);
    const file = join(temp, "output.sqlite");
    expect(await cli("export", slug, "-o", file)).toMatchObject({ code: 0, value: { file, format: "sqlite" } });
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(db.prepare("SELECT id FROM docs ORDER BY id").all()).toEqual([{ id: "new" }, { id: "old" }, { id: "one" }]);
    } finally { db.close(); }
    const event = { actor_id: f.owner.user.id, action: "site.data.export", target_id: f.site.id, reason: "Data export" };
    expect(await dataAudits(f.site.id)).toEqual([event, event]);
  } finally {
    await listener.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

const postgresWriteTest = it.runIf(process.env.RESLOPE_DB_DRIVER === "postgres");
postgresWriteTest.each([
  { action: "set", page: false }, { action: "acquire", page: false }, { action: "set", page: true },
])("rejects $action (page: $page) if the current policy changes while its snapshot uploads", async ({ action, page }) => {
  const f = await fixture();
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", null);
  const storage = getGenerations();
  const upload = storage.writeDataGeneration.bind(storage);
  let started!: () => void, finish!: () => void;
  const uploading = new Promise<void>(resolve => { started = resolve; });
  const resume = new Promise<void>(resolve => { finish = resolve; });
  vi.spyOn(storage, "writeDataGeneration").mockImplementationOnce(async (...args) => {
    started();
    await resume;
    return upload(...args);
  });
  const version = page ? `?version_id=${f.version.id}` : "";
  const headers: Record<string, string> = {};
  if (page) {
    headers["x-artifact-data-page-write"] = (await f.request(version, undefined, editor.cookie)).headers.get("x-artifact-data-page-write")!;
    headers["idempotency-key"] = "policy-changes-during-page-write";
  }
  const writing = f.request("/write" + version, { ...set("docs/one"), action }, editor.cookie, headers);
  await uploading;
  try {
    await f.publish({ db: { rules: [{ path: "docs", write: "owner" }] } });
  } finally { finish(); }
  expect((await writing).status).toBe(page ? 403 : 400);
  expect(await json(await f.request("/read", { action: "get", path: "docs/one" }))).toEqual({ document: null });
});

it("forks with no data by default and applies both version policies to an explicit copy", async () => {
  const f = await fixture({ db: { rules: [
    { path: "docs/old", read: "owner" },
    { path: "drafts/{self}", write: "self" },
    { path: "personal/{self}" },
  ] } });
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", f.owner.user.id);
  const self = await opaqueViewerId(f.site.tenantId, f.owner.user.id);
  const store = getDataStore();
  await store.write(f.site.id, { writes: [
    ...["old", "new", "ok", "deleted"].map(id => set(`docs/${id}`)),
    set("data/users"),
    set(`data/users/${self}/settings`),
    set(`drafts/${self}/notes/one`),
    set("private/protected/notes/one"),
    set("personal/unknown/notes/one"),
  ] });
  await store.write(f.site.id, {
    acquire: { action: "acquire", path: "docs/leased", data: { value: 42 } },
    updatedBy: self, idempotency: { callerId: self, key: "source-lease-receipt" },
  });
  await store.write(f.site.id, { writes: [{ action: "delete", path: "docs/deleted" }] });
  const latest = { db: { rules: [
    { path: "docs/new", read: "owner" as const },
    { path: "private/{self}", read: "self" as const },
  ] } };
  await f.publish(latest);

  const version_id = f.version.id;
  expect(await json(await f.fork("GET", undefined, editor.cookie, {}, `?version_id=${version_id}`)))
    .toEqual({ data: { state: "ready", documents: 2, collections: 1 } });
  for (const input of [undefined, { data: "empty" }]) {
    const response = await f.fork("POST", input, editor.cookie);
    expect(response.status).toBe(200);
    const empty = (await getSiteBySlug((await response.json()).slug))!;
    expect(await readSiteDataPointer(rbacQuery, empty.id)).toBeNull();
    expect((await getVersion(empty.currentVersionId))?.capabilities).toEqual(latest);
  }

  const response = await f.fork("POST", { data: "copy", version_id }, editor.cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  const copy = (await getSiteBySlug((await response.json()).slug))!;
  const pointer = (await readSiteDataPointer(rbacQuery, copy.id))!;
  expect(pointer).toMatchObject({ generation: 1, docCount: 2, updatedBy: null });
  expect((await getVersion(copy.currentVersionId))?.capabilities).toEqual(latest);
  expect((await listAudit(copy.id)).map(row => row.action)).toContain("fork");
  const usage = await ownerUsage({ userId: editor.user.id });
  const versions = await rbacQuery("SELECT SUM(v.byte_size) AS bytes FROM versions v JOIN sites s ON v.site_id=s.id WHERE s.owner_id=$1", [editor.user.id]);
  expect(usage.bytes).toBe(Number(versions[0].bytes) + pointer.byteSize);

  const path = join(tmpdir(), `${copy.id}.sqlite`);
  const bytes = await getGenerations().readDataGeneration(copy.id, pointer.objectKey);
  expect(bytes).not.toBeNull();
  writeFileSync(path, bytes!);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("SELECT collection, id, updated_by, lease_holder, lease_until FROM docs ORDER BY id").all())
      .toEqual(["leased", "ok"].map(id => ({ collection: "docs", id, updated_by: null, lease_holder: null, lease_until: null })));
    expect(db.prepare("SELECT * FROM write_receipts").all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'data_deletions'").get()).toBeUndefined();
    expect(readSnapshotMetadata(db)).toEqual({ identity: { siteId: copy.id, generation: 1, objectKey: pointer.objectKey }, history: [] });
  } finally {
    db.close();
    rmSync(path);
  }
  await store.write(copy.id, { writes: [set("docs/ok", { value: 99 })] });
  expect((await store.get(f.site.id, "docs/ok"))?.data).toEqual({ value: 1 });
});

it("allows only the source owner to disable copies and leaves empty forks available", async () => {
  const f = await fixture();
  const editor = await account();
  await putUserSiteRole(rbacQuery, f.site.id, editor.user.id, "editor", f.owner.user.id);
  await json(await f.request("/write", set("docs/shared")));
  expect(await json(await f.fork("GET"))).toEqual({ allowCopy: true, data: { state: "ready", documents: 1, collections: 1 } });
  expect((await f.fork("PATCH", { allowCopy: false }, editor.cookie)).status).toBe(403);
  expect((await f.fork("PATCH", { allowCopy: false }, f.owner.cookie, { origin: "https://elsewhere.test" })).status).toBe(401);
  const restricted = await f.share("view", f.version.id);
  expect((await f.fork("PATCH", { allowCopy: false }, f.owner.cookie, restricted.headers)).status).toBe(403);
  expect(await json(await f.fork("PATCH", { allowCopy: false }))).toEqual({ allowCopy: false });
  expect(await json(await f.fork("GET", undefined, editor.cookie))).toEqual({ data: { state: "disabled" } });
  expect(await json(await f.fork("POST", { data: "copy" }, editor.cookie), 403)).toMatchObject({ code: "data_copy_disabled" });
  expect((await f.fork("POST", { data: "empty" }, editor.cookie)).status).toBe(200);
  expect((await f.fork("POST", { data: true }, editor.cookie)).status).toBe(400);
  const viewer = await account();
  expect(await json(await f.fork("POST", { data: "copy" }, viewer.cookie), 403)).toMatchObject({ code: "data_copy_disabled" });
  expect((await f.fork("POST", { data: "empty" }, viewer.cookie)).status).toBe(200);
  expect(await json(await f.fork("PATCH", { allowCopy: true }))).toEqual({ allowCopy: true });
  expect((await dataAudits(f.site.id)).filter(row => row.action === "site.data.copy_policy.change")).toHaveLength(2);
});

it.each(["generation", "version", "revocation", "policy", "upload", "document quota", "owner quota"] as const)(
  "leaves no partial fork when staging races or fails: %s", async failure => {
    const f = await fixture();
    const scoped = await f.share("view", f.version.id);
    await json(await f.request("/write", set("docs/one")));
    await json(await f.request("/write", set("docs/two")));
    const store = getGenerations();
    const write = store.writeDataGeneration.bind(store);
    const before = await ownerUsage({ userId: f.owner.user.id });
    const upload = vi.spyOn(store, "writeDataGeneration").mockImplementationOnce(async (...args) => {
      await write(...args);
      if (failure === "generation") await json(await f.request("/write", set("docs/concurrent")));
      if (failure === "version") await f.publish({ db: {} });
      if (failure === "revocation") await revokeShare(scoped.row.id);
      if (failure === "policy") await json(await f.fork("PATCH", { allowCopy: false }));
      if (failure === "upload") throw new Error("Upload acknowledgement lost");
      if (failure === "owner quota") vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(before.bytes + f.version.byteSize));
    });
    if (failure === "document quota") vi.stubEnv("RESLOPE_DATA_MAX_DOCS", "1");

    const expected = { generation: 409, version: 409, revocation: 403, policy: 403, upload: 503, "document quota": 413, "owner quota": 403 };
    const response = await f.fork("POST", { data: "copy" }, f.owner.cookie, failure === "revocation" ? scoped.headers : {});
    expect(response.status, await response.clone().text()).toBe(expected[failure]);
    expect((await ownerUsage({ userId: f.owner.user.id })).sites).toBe(before.sites);
    const destinationId = upload.mock.calls[0]?.[0];
    if (destinationId) {
      expect(await store.listDataGenerations(destinationId)).toEqual([]);
      expect(await readSiteDataPointer(rbacQuery, destinationId)).toBeNull();
    }
  },
);

postgresWriteTest("preserves the fork files and snapshot when a lost commit acknowledgement precedes visibility", async () => {
  const f = await fixture();
  await json(await f.request("/write", set("docs/kept")));
  const db = await import("@/lib/db");
  const publication = await import("@/lib/authorized-commit");
  const create = publication.commitAuthorizedCreation;
  const transaction = db.rbacTransaction;
  const staged = deferred();
  const release = deferred();
  let commit: Promise<void> | undefined;
  let destinationId = "";

  vi.spyOn(publication, "commitAuthorizedCreation").mockImplementationOnce((site, ...args) => {
    destinationId = site.id;
    const transactions = vi.spyOn(db, "rbacTransaction");
    transactions.mockImplementationOnce(async work => {
      commit = transaction(async q => {
        await work(q);
        staged.resolve();
        await release.promise;
      });
      await Promise.race([staged.promise, commit]);
      transactions.mockImplementationOnce(check => {
        release.resolve();
        return transaction(check);
      });
      throw new Error("Fork commit acknowledgement lost");
    });
    return create(site, ...args);
  });
  try {
    expect((await f.fork("POST", { data: "copy" })).status).toBe(500);
  } finally {
    release.resolve();
    await commit;
  }
  const destination = (await getSite(destinationId))!;
  const storage = getGenerations();
  expect(await getStorage().read(destinationId, destination.currentVersionId, f.version.entry))
    .toEqual(await getStorage().read(f.site.id, f.version.id, f.version.entry));
  const pointer = (await readSiteDataPointer(rbacQuery, destinationId))!;
  expect(await storage.readDataGeneration(destinationId, pointer.objectKey)).not.toBeNull();
});

it("fails closed if the current source snapshot cannot be read", async () => {
  const f = await fixture();
  await getDataStore().write(f.site.id, { writes: [set("docs/one")] });
  const { objectKey } = (await readSiteDataPointer(rbacQuery, f.site.id))!;
  getDataStore().clearCache();
  await getGenerations().removeDataGeneration(f.site.id, objectKey);
  const before = await ownerUsage({ userId: f.owner.user.id });
  expect(await json(await f.fork("POST", { data: "copy" }), 503)).toMatchObject({ code: "unavailable" });
  expect(await ownerUsage({ userId: f.owner.user.id })).toEqual(before);
  expect((await f.fork()).status).toBe(200);
});

it("serializes concurrent copies against the destination owner's shared byte quota", async () => {
  const f = await fixture();
  await json(await f.request("/write", set("docs/shared")));
  const before = await ownerUsage({ userId: f.owner.user.id });
  const storage = getGenerations();
  const write = storage.writeDataGeneration.bind(storage);
  const bothStaged = deferred();
  const destinations: string[] = [];
  vi.spyOn(storage, "writeDataGeneration").mockImplementation(async (...args) => {
    const [siteId, , bytes] = args;
    await write(...args);
    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(before.bytes + f.version.byteSize + bytes.byteLength));
    destinations.push(siteId);
    if (destinations.length === 2) bothStaged.resolve();
    await bothStaged.promise;
  });
  const results = await Promise.all([f.fork("POST", { data: "copy" }), f.fork("POST", { data: "copy" })]);
  expect(results.map(response => response.status).sort()).toEqual([200, 403]);
  expect((await ownerUsage({ userId: f.owner.user.id })).sites).toBe(2);
  const counts = await Promise.all(destinations.map(async id => (await storage.listDataGenerations(id)).length));
  expect(counts.sort()).toEqual([0, 1]);
});

it("returns cards when an optional cold snapshot is still loading", async () => {
  const f = await fixture();
  const store = getDataStore();
  await store.write(f.site.id, { writes: [set("docs/one")] });
  store.clearCache();
  const storage = getGenerations();
  const read = storage.readDataGeneration.bind(storage);
  const started = deferred();
  const release = deferred();
  vi.spyOn(storage, "readDataGeneration").mockImplementationOnce(async (...args) => {
    started.resolve();
    await release.promise;
    return read(...args);
  });
  const feed = () => readFeed(new Request(`${origin}/api/v1/feed?controls=cards`, { headers: { cookie: f.owner.cookie } }));
  vi.stubEnv("ARTIFACT_PERF_LOG_MS", "250");
  cardTimeBudget.ms = 50;
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const pending = feed();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await started.promise;
    const result = await Promise.race([pending, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 10_000); })]);
    expect(result).not.toBeNull();
    expect((await json(result!)).sites[0]).not.toHaveProperty("dataUpdatedAt");
  } finally {
    clearTimeout(timer);
    release.resolve();
    await pending;
    await drainAfterResponseWork();
  }
  const entry = log.mock.calls.find(([prefix, line]) => prefix === "[performance]" && line.includes("feed.cardTimes"));
  expect(JSON.parse(entry![1])).toMatchObject({ candidates: 1, completed: 0, deadlineMisses: 1, timestamps: 0 });
  cardTimeBudget.ms = 20_000;
  expect((await json(await feed())).sites[0]).toHaveProperty("dataUpdatedAt");
});

it("reuses card activity only for the same generation and readable policy", async () => {
  const f = await fixture({ db: { rules: [{ path: "docs/owner", read: "owner" }] } });
  const reader = await account();
  await putUserSiteRole(rbacQuery, f.site.id, reader.user.id, "viewer", null);
  const feed = async (cookie: string) => {
    const res = await readFeed(new Request(`${origin}/api/v1/feed?controls=cards`, { headers: { cookie } }));
    return (await json(res)).sites.find((s: { slug: string }) => s.slug === f.site.slug)?.dataUpdatedAt;
  };
  await json(await f.request("/write", set("docs/owner")));
  const scan = vi.spyOn(DocumentEngine.prototype, "activity");
  const first = await feed(f.owner.cookie);
  expect(first).toEqual(expect.any(Number));
  expect(await feed(f.owner.cookie)).toBe(first);
  expect(scan).toHaveBeenCalledTimes(1);
  expect(await feed(reader.cookie)).toBeUndefined();
  await json(await f.request("/write", set("docs/open")));
  expect(await feed(reader.cookie)).toBeGreaterThan(first);
  await f.publish({ db: {} });
  getDataStore().clearCache();
  const read = vi.spyOn(getGenerations(), "readDataGeneration");
  expect(await feed(f.owner.cookie)).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it("offers app alerts only to signed-in direct readers while both versions declare them", async () => {
  const f = await fixture({ alerts: true });
  const permissions = async (cookie = f.owner.cookie, headers?: Record<string, string>) =>
    json(await f.request("/runtime?version_id=" + f.version.id, { action: "permissions" }, cookie, headers));
  expect(await permissions()).toHaveProperty("alerts", "granted");
  expect(await permissions("")).not.toHaveProperty("alerts");
  expect(await permissions(f.owner.cookie, (await f.share("view")).headers)).not.toHaveProperty("alerts");
  await f.publish({});
  expect(await permissions()).not.toHaveProperty("alerts");
});

const sharing = [{ collection: "activities", target: "scores", fields: ["day", "sport", "minutes"] }];
const sharedDb: CapabilityDeclaration = { db: { sharing, rules: [{ path: "scores/{self}", write: "interact" }] } };

it("personal data controls bind consent to the exact person, app version, record and fields", async () => {
  const f = await fixture(sharedDb);
  const player = await account();
  const id = await opaqueViewerId(f.site.tenantId, player.user.id);
  const path = `data/users/${id}/private/activities/run`;
  const score = `scores/${id}/activities/run`;
  const summary = { day: "Monday", sport: "Run", minutes: 23 };
  const data = { ...summary, notes: "private", weight: 82 };
  const personal = async (body: object, status = 200) => json(await f.request("/personal", body, player.cookie), status);
  const review = async () => (await personal({ action: "review" })).records[0];
  await json(await f.request("/write", { action: "set", path, data }, player.cookie));
  expect((await json(await f.request("/personal", { action: "export" }))).documents).toEqual([]);
  expect((await personal({ action: "export" })).documents).toMatchObject([{ path, data }]);
  const record = await review();
  expect(record).toMatchObject({ path, shared: null, preview: { path: score, data: summary } });
  expect(JSON.stringify(record)).not.toContain("notes");
  const approval = { action: "share", path, review: record.review };
  await json(await f.request("/personal", approval), 409);
  await json(await f.request("/personal", approval, player.cookie, { origin: "https://other.test" }), 403);
  await personal({ ...approval, data }, 400);
  await json(await f.request("/write", { action: "set", path: score, data }, player.cookie), 400);
  await personal(approval);
  expect((await json(await f.request("/read", { action: "get", path: score }))).document.data).toEqual(summary);
  const shared = await review();
  expect(shared.shared.data).toEqual(summary);
  await f.publish({ db: { ...sharedDb.db, sharing: [{ ...sharing[0], fields: ["day", "notes"] }] } });
  await personal({ ...approval, review: shared.review }, 409);
  expect((await review()).shared.data).toEqual(summary);
  await f.publish({ db: {} });
  await json(await f.request("/write", { action: "update", path: score, data, if_version: 2 }, player.cookie), 400);
  await personal({ action: "withdraw", path, review: (await review()).review });
  expect((await json(await f.request("/read", { action: "get", path: score }))).document).toBeNull();
  expect((await review()).shared).toBeNull();
  await personal(approval, 409);
});

it("answers the runtime and personal data for a token as for its person, and keeps page-only operations closed to it", async () => {
  const f = await fixture({ ...sharedDb, user: {}, connectors: { prices: { type: "http", host: "api.example.test", every: "1h", run: "view", requests: { day: { get: "/day", into: "prices/day", keep: ["price"] } } } } });
  const id = await opaqueViewerId(f.site.tenantId, f.owner.user.id), path = `data/users/${id}/private/activities/run`;
  const [full, reader] = [createPublishTokenSecret(), createPublishTokenSecret("read")];
  for (const token of [full, reader]) await insertPublishToken({ id: personalTokenIdOf(token), userId: f.owner.user.id, name: "Agent", createdAt: Date.now(), ...token === reader && { scopes: "read" } });
  const ask = (token: string, suffix: string, body: object, extra = {}) => f.request(suffix, body, "", { origin: "", authorization: "Bearer " + token, ...extra });
  await json(await f.request("/write", { action: "set", path, data: { day: "Monday", sport: "Run", minutes: 23 } }));

  for (const token of [full, reader]) expect(await json(await ask(token, "/runtime", { action: "me" }))).toEqual({ id });
  for (const [token, allowed] of [[full, true], [reader, false]] as const) {
    expect(await json(await ask(token, "/runtime", { action: "can", operation: "write", path }))).toBe(allowed);
    expect(await json(await ask(token, "/personal", { action: "review" }))).toMatchObject({ writable: allowed, records: [{ path }] });
  }
  expect((await json(await ask(reader, "/personal", { action: "export" }))).documents).toMatchObject([{ path }]);
  await json(await ask(full, "/runtime", { action: "connector_run", name: "prices" }), 403);
  // Without a token the origin and the exact version still count.
  expect((await f.request("/runtime", { action: "me" })).status).toBe(404);
  expect((await f.request("/runtime?version_id=" + f.version.id, { action: "me" }, f.owner.cookie, { origin: "", authorization: "Bearer unknown" })).status).toBe(404);

  const [record] = (await json(await ask(full, "/personal", { action: "review" }))).records, share = { action: "share", path, review: record.review };
  await json(await ask(reader, "/personal", share), 403);
  await json(await ask(full, "/personal", share, { "x-artifact-data-page-write": "0".repeat(64) }), 403);
  await json(await ask(full, "/personal", share, (await f.share("edit")).headers), 403);
  await json(await ask(full, "/personal", share));
  await json(await ask(full, "/personal", share), 409);
  expect((await getDataStore().get(f.site.id, `scores/${id}/activities/run`))?.data).toEqual({ day: "Monday", sport: "Run", minutes: 23 });
});

it("personal data corrections, deletion and withdrawal remove scores atomically and preserve other accounts", async () => {
  const f = await fixture(sharedDb);
  const id = await opaqueViewerId(f.site.tenantId, f.owner.user.id);
  const path = `data/users/${id}/private/activities/run`;
  const other = await account();
  const otherPath = `data/users/${await opaqueViewerId(f.site.tenantId, other.user.id)}/settings`;
  const personal = async (body: object, status = 200) => json(await f.request("/personal", body), status);
  const review = async () => (await personal({ action: "review" })).records[0];
  const data = { day: "Monday", sport: "Run", minutes: 23 };
  await json(await f.request("/write", set(otherPath), other.cookie));
  const saved = await json(await f.request("/write", { action: "set", path, data }));
  const stale = await review();
  await personal({ action: "share", path, review: stale.review });
  const correction = { action: "update", path, data: { minutes: 24 }, if_version: saved.writes[0].version };
  await json(await f.request("/write", { action: "batch", writes: [correction, { action: "delete", path: "missing/item" }] }), 400);
  expect((await review()).shared.data).toEqual(data);
  const result = await json(await f.request("/write", correction));
  expect(result.writes).toHaveLength(1);
  expect((await review()).shared).toBeNull();
  await personal({ action: "share", path, review: stale.review }, 409);
  await personal({ action: "share", path, review: (await review()).review });
  await personal({ action: "delete", path, review: (await review()).review });
  expect((await personal({ action: "review" })).records).toEqual([]);
  expect(await getDataStore().get(f.site.id, `scores/${id}/activities/run`)).toBeNull();
  expect(await getDataStore().get(f.site.id, otherPath)).not.toBeNull();
});

it("personal data rejects nested fields, read-only writes and unbound host requests", async () => {
  const f = await fixture(sharedDb);
  const path = `data/users/${await opaqueViewerId(f.site.tenantId, f.owner.user.id)}/private/activities/run`;
  await json(await f.request("/write", { action: "set", path, data: { sport: { note: "hidden" }, minutes: 3, day: "Today" } }));
  const [record] = (await json(await f.request("/personal", { action: "review" }))).records;
  expect(record.preview).toBeNull();
  await json(await f.request("/personal", { action: "share", path, review: record.review }), 409);
  const link = await f.share("view");
  await json(await f.request("/personal", { action: "delete", path, review: record.review }, f.owner.cookie, link.headers), 403);
  await json(await f.request("/personal", { action: "export" }, ""), 403);
});

it("deletes a whole personal journal beyond the public batch limit and blocks replay after withdrawal", async () => {
  const f = await fixture(sharedDb);
  const id = await opaqueViewerId(f.site.tenantId, f.owner.user.id);
  const path = `data/users/${id}/private/activities/first`;
  const personal = async (body: object, status = 200) => json(await f.request("/personal", body), status);
  await json(await f.request("/write", { action: "set", path, data: { day: "Friday", sport: "Run", minutes: 5 } }));
  const first = (await personal({ action: "review" })).records[0];
  const share = { action: "share", path, review: first.review };
  await personal(share);
  await personal({ action: "withdraw", path, review: (await personal({ action: "review" })).records[0].review });
  await personal(share, 409);
  await personal({ ...share, review: (await personal({ action: "review" })).records[0].review });
  const old = await personal({ action: "review" });
  await json(await f.request("/write", { action: "batch", writes: Array.from({ length: 50 }, (_, i) => set(`data/users/${id}/draft-${i}`)) }));
  await personal({ action: "delete_all", review: old.review }, 409);
  expect((await personal({ action: "export" })).documents).toHaveLength(51);
  await personal({ action: "delete_all", review: (await personal({ action: "review" })).review });
  expect((await personal({ action: "export" })).documents).toEqual([]);
  expect(await getDataStore().get(f.site.id, first.preview.path)).toBeNull();
  await json(await f.request("/restore", { generation: 4, if_generation: 6 }), 400);
});
