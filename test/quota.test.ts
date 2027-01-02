import { setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { adminOverview, listAdminLog, listUsersAdmin } from "@/lib/db-admin";
import { getSiteBySlug, restoreDeletedSite } from "@/lib/db-sites";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { readOwnerUsage } from "@/lib/quota-usage";
import { createSite, deleteSite, editSite, forkSite, getSiteView, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { anonymousExpiresAt, assertQuotaRoom } from "@/lib/quota";
import { expireAnonymousSitesJob, purgeDeletedSites } from "@/lib/admin";
import { QuotaExceededError } from "@/lib/errors";
import { POST as CREATE } from "@/lib/application/site-collection";
import { GET as SITE_GET } from "@/lib/application/site";
import { POST as OPEN_UPLOAD } from "@/lib/application/uploads";
import { PUT as PUT_FILE } from "@/lib/application/upload-file";
import { POST as COMMIT } from "@/lib/application/upload-commit";
import { maintenance as MAINTENANCE } from "@/lib/application/account/administration";
import { getUploadSession, resetUploadSessionsForTests } from "@/lib/upload-session";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { folderFiles, testAudit } from "./helpers";
import { dataStoreFixture, deferred } from "./fixtures/artifact-data-store";
import { commitVersion } from "@/lib/publication-service";
import { __resetStorageForTests, getStorage, getCleanup, newDataGenerationKey } from "@/lib/storage";

async function resetPostgres(): Promise<void> {
  if (process.env.RESLOPE_DB_DRIVER !== "postgres") return;
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: process.env.RESLOPE_DATABASE_URL, max: 1 });
  try { await pool.query("TRUNCATE users, sites, admin_log, publish_tokens, sessions, upload_sessions CASCADE"); }
  catch (error) { if ((error as { code?: string }).code !== "42P01") throw error; }
  finally { await pool.end(); }
}

beforeEach(async () => {
  await resetPostgres();
  const dir = mkdtempSync(join(tmpdir(), "quota-"));
  vi.stubEnv("RESLOPE_DATA_DIR", dir);
  for (const key of [
    "RESLOPE_QUOTA_SITES_PER_USER", "RESLOPE_QUOTA_BYTES_PER_USER", "RESLOPE_QUOTA_SITES_PER_ANON",
    "RESLOPE_QUOTA_BYTES_PER_ANON", "RESLOPE_ANON_SITE_TTL_DAYS", "RESLOPE_PUBLISH_API_TOKEN",
  ]) vi.stubEnv(key, undefined);
  __resetRateLimitForTests();
  return async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await resetUploadSessionsForTests();
    await closeDbForTests();
    __resetStorageForTests();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  };
});

const html = (size: number) => `<title>q</title><body>${"x".repeat(size)}</body>`;
const paste = (owner: { ownerId?: string; anonOwnerId?: string }, size = 10) =>
  createSite({ mode: "paste", html: html(size) }, owner);
const usage = (userId: string) => readOwnerUsage(rbacQuery, { userId });
const refused = (operation: Promise<unknown>) => expect(operation).rejects.toBeInstanceOf(QuotaExceededError);

async function user(subject = "u1") {
  const account = await upsertUser({
    authProvider: "t", providerSubject: subject, email: `${subject}@example.net`, emailVerified: true,
  });
  return account.id;
}

it("leaves site counts, bytes and anonymous lifetimes unlimited by default", async () => {
  const ownerId = await user();
  for (let i = 0; i < 5; i++) await paste({ ownerId }, 10_000);
  expect((await usage(ownerId)).sites).toBe(5);
  expect(anonymousExpiresAt((await paste({ anonOwnerId: "anon_x" })).site)).toBeNull();
  await expect(assertQuotaRoom({ userId: ownerId }, { sites: 1, bytes: 1e12 })).resolves.toBeUndefined();
});

describe("site slots", () => {
  it("reuses a deleted slot after both create and fork reach the limit", async () => {
    vi.stubEnv("RESLOPE_QUOTA_SITES_PER_USER", "2");
    const ownerId = await user();
    const create = () => paste({ ownerId });
    const { site } = await create();
    await create();
    await refused(create());
    await refused(forkSite(site.slug, { ownerId }));
    expect((await usage(ownerId)).sites).toBe(2);

    await deleteSite(site.slug);
    await expect(create()).resolves.toBeTruthy();
    const failure = await create().catch(error => error);
    expect(failure).toBeInstanceOf(QuotaExceededError);
    expect(failure.details).toEqual({ kind: "sites", limit: 2, used: 2, requested: 1 });
  });

  it("limits one browser until an account claims its site", async () => {
    vi.stubEnv("RESLOPE_QUOTA_SITES_PER_ANON", "1");
    const browser = { anonOwnerId: "anon_a" };
    const { site } = await paste(browser);
    await refused(paste(browser));
    await expect(paste({ anonOwnerId: "anon_b" })).resolves.toBeTruthy();
    expect(await setSiteOwnerIfUnowned(site.id, await user())).toBe(true);
    await expect(paste(browser)).resolves.toBeTruthy();
  });

  it("leaves unowned legacy rows outside both budgets", async () => {
    vi.stubEnv("RESLOPE_QUOTA_SITES_PER_USER", "1");
    vi.stubEnv("RESLOPE_QUOTA_SITES_PER_ANON", "1");
    for (let i = 0; i < 3; i++) await paste({});
  });
});

describe("version bytes", () => {
  it("charges both versions of a deleted site until purge", async () => {
    const ownerId = await user();
    const { site } = await paste({ ownerId }, 1000);
    await editSite(site.slug, { content: html(1000) }, testAudit());
    const { bytes } = await usage(ownerId);
    expect(bytes).toBeGreaterThan(2000);
    await deleteSite(site.slug);
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes });
    await purgeDeletedSites({ retentionMs: 0 });
    expect((await usage(ownerId)).bytes).toBe(0);
  });

  it("charges full versions for edits, replacements, rollbacks, forks and folder changes", async () => {
    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", "3000");
    const first = await user();
    const { site: { slug } } = await paste({ ownerId: first }, 1000);
    await expect(editSite(slug, { content: html(1000) }, testAudit())).resolves.toBeTruthy();
    const { version } = (await getSiteView(slug))!;
    const before = await usage(first);
    const content = html(1500);
    const attempts = [
      () => editSite(slug, { content }, testAudit()),
      () => replaceSiteContent(slug, { mode: "paste", html: content }, testAudit()),
      () => rollbackTo(slug, version.id, testAudit()),
      () => forkSite(slug, { ownerId: first }, testAudit()),
    ];
    for (const attempt of attempts) {
      await refused(attempt());
      expect((await getSiteBySlug(slug))?.currentVersionId).toBe(version.id);
      expect(await usage(first)).toEqual(before);
    }

    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", "100000");
    const ownerId = await user("u2");
    const files = folderFiles({ "index.html": html(40_000), "a.txt": "x" });
    const { site } = await createSite({ mode: "folder", files }, { ownerId });
    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", "60000");
    await refused(editSite(site.slug, { path: "a.txt", content: "y".repeat(10) }, testAudit()));
    expect((await usage(ownerId)).bytes).toBeLessThan(45_000);
    expect(await usage(first)).toEqual(before);
  });

  it("keeps published bytes when retrying the same commit at capacity", async () => {
    const { site, version } = await paste({ ownerId: await user() }, 100);
    const storage = getStorage("website");
    const entry = () => storage.read(site.id, version.id, version.entry);
    const original = await entry();
    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(version.byteSize));
    await refused(commitVersion(site.id, version));
    expect((await getSiteBySlug(site.slug))?.currentVersionId).toBe(version.id);
    expect(await entry()).toEqual(original);
  });
});

const origin = "http://localhost";
function post(path: string, body: object, headers: Record<string, string>) {
  return new Request(origin + path, {
    method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  });
}

it("reports the same storage limit for staged and direct uploads by one browser", async () => {
  vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_ANON", "5000");
  const cookie = "reslope_anon=anon_q";
  await paste({ anonOwnerId: "anon_q" }, 3000);
  const opened = await OPEN_UPLOAD(post("/api/v1/uploads", { title: "big" }, { cookie }));
  expect(opened.status).toBe(201);
  const { versionId } = await opened.json();
  const root = `/api/v1/uploads/${versionId}`;
  const bytes = new TextEncoder().encode(html(4000));
  const upload = new Request(origin + root + "/files/index.html", {
    method: "PUT", body: bytes,
    headers: { origin, cookie, "content-type": "application/octet-stream", "content-length": String(bytes.byteLength) },
  });
  const file = await PUT_FILE(upload, { params: Promise.resolve({ versionId, relpath: ["index.html"] }) });
  expect(file.status).toBe(200);
  const staged = await COMMIT(post(root + "/commit", {}, { cookie }), { params: Promise.resolve({ versionId }) });
  expect(staged.status).toBe(403);
  expect(await staged.json()).toMatchObject({ code: "quota_exceeded", details: { kind: "bytes", limit: 5000 } });
  expect(await getUploadSession(versionId)).toBeNull();

  const response = await CREATE(post("/api/v1/artifacts", { mode: "paste", html: html(4000) }, { cookie }));
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    code: "quota_exceeded", details: { kind: "bytes", limit: 5000 }, error: expect.stringMatching(/Storage limit/),
  });
});

function dataStore() {
  const data = dataStoreFixture();
  onTestFinished(() => data.store.clearCache());
  return data;
}

const change = (path = "docs/one", value = "x", key = "first") => ({
  writes: [{ action: "set" as const, path, data: { value } }],
  idempotency: { callerId: "test", key },
});

const pointer = (id: string) => readSiteDataPointer(rbacQuery, id);
const purge = () => purgeDeletedSites({ retentionMs: 0 });

describe("artifact data", () => {
  it("tracks the active snapshot through deletion, restoration and permanent purge", async () => {
    const ownerId = await user();
    const { site, version } = await paste({ ownerId });
    const { store, objects } = dataStore();
    const first = await store.write(site.id, change());
    await store.write(site.id, change("docs/two", "second", "second"));
    const current = (await pointer(site.id))!;
    const orphan = newDataGenerationKey(site.id, 3);
    await objects.writeDataGeneration(site.id, orphan, new Uint8Array([1]));
    const bytes = version.byteSize + current.byteSize;
    expect(await objects.listDataGenerations(site.id)).toHaveLength(3);
    expect(await usage(ownerId)).toEqual({ sites: 1, bytes });
    expect((await adminOverview()).byteTotal).toBe(bytes);
    const users = await listUsersAdmin({ q: "", sort: "storage", disabledOnly: false, limit: 10, offset: 0 });
    expect(users.rows).toContainEqual(expect.objectContaining({ id: ownerId, byteTotal: bytes }));

    await deleteSite(site.slug);
    expect(await pointer(site.id)).toBeNull();
    expect(await store.get(site.id, "docs/one")).toBeNull();
    await expect(store.write(site.id, change())).rejects.toMatchObject({ code: "unavailable" });
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes });
    expect(await restoreDeletedSite(site.id)).toBe(true);
    expect(await pointer(site.id)).toEqual(current);
    expect(await store.get(site.id, "docs/two")).toMatchObject({ data: { value: "second" } });
    expect(await store.write(site.id, change())).toEqual(first);

    await deleteSite(site.slug);
    expect(await purge()).toEqual({ purged: 1, errors: 0 });
    expect(await objects.listDataGenerations(site.id)).toEqual([]);
    expect(await rbacQuery("SELECT site_id FROM site_data WHERE site_id=$1", [site.id])).toEqual([]);
    expect(await restoreDeletedSite(site.id)).toBe(false);
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes: 0 });
    expect((await adminOverview()).byteTotal).toBe(0);
  });

  it("blocks restoration after a partial purge and releases bytes on retry", async () => {
    const ownerId = await user();
    const { site } = await paste({ ownerId });
    await dataStore().store.write(site.id, change());
    const { bytes } = await usage(ownerId);
    const cleanup = getCleanup();
    const remove = cleanup.removeSite.bind(cleanup);
    vi.spyOn(cleanup, "removeSite").mockImplementationOnce(async id => {
      await remove(id);
      throw new Error("storage connection lost");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await deleteSite(site.slug);
    expect(await purge()).toEqual({ purged: 0, errors: 1 });
    expect(await restoreDeletedSite(site.id)).toBe(false);
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes });
    expect(await purge()).toEqual({ purged: 1, errors: 0 });
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes: 0 });
  });

  it("shares the budget across concurrent writes and releases it on purge", async () => {
    const ownerId = await user();
    const { site: a } = await paste({ ownerId });
    const { site: b } = await paste({ ownerId });
    const left = dataStore(), right = dataStore();
    await left.store.write(a.id, change());
    const snapshotSize = (await pointer(a.id))!.byteSize;
    const limit = (await usage(ownerId)).bytes + snapshotSize;
    vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(limit));
    const [replay, growth, other] = await Promise.allSettled([
      left.store.write(a.id, change()),
      left.store.write(a.id, change("docs/large", "x".repeat(snapshotSize * 2), "growth")),
      right.store.write(b.id, change()),
    ]);
    expect(replay).toMatchObject({ status: "fulfilled", value: { generation: 1 } });
    expect(other).toMatchObject({ status: "fulfilled", value: { generation: 1 } });
    expect(growth).toMatchObject({ status: "rejected", reason: { code: "quota_exceeded" } });
    expect(await usage(ownerId)).toEqual({ sites: 2, bytes: limit });
    expect(await left.store.get(a.id, "docs/large")).toBeNull();
    expect(await left.objects.listDataGenerations(a.id)).toHaveLength(1);
    expect(left.onCommit).toHaveBeenCalledTimes(1);

    await refused(editSite(a.slug, { content: html(10) }, testAudit()));
    await deleteSite(a.slug);
    await purge();
    await expect(editSite(b.slug, { content: html(10) }, testAudit())).resolves.toBeTruthy();
  });
});

describe.runIf(process.env.RESLOPE_DB_DRIVER === "postgres")("concurrent publication", () => {
  function pausedUpload() {
    const ready = deferred(), finish = deferred();
    return {
      ready: ready.promise,
      release: finish.resolve,
      pause: () => { ready.resolve(); return finish.promise; },
    };
  }

  it("rejects the pending data write if another site commits content first", async () => {
    const ownerId = await user();
    const { site: a } = await paste({ ownerId });
    const { site: b, version } = await paste({ ownerId });
    const { bytes } = await usage(ownerId);
    const { storage, objects, store } = dataStore();
    const gate = pausedUpload();
    storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      await objects.writeDataGeneration(...args);
      vi.stubEnv("RESLOPE_QUOTA_BYTES_PER_USER", String(bytes + args[2].byteLength));
      await gate.pause();
    });
    const pending = store.write(a.id, change());
    try {
      await Promise.race([gate.ready, pending]);
      await expect(editSite(b.slug, { content: html(10) }, testAudit())).resolves.toBeTruthy();
      gate.release();
      await expect(pending).rejects.toMatchObject({ code: "quota_exceeded" });
      expect(await usage(ownerId)).toEqual({ sites: 2, bytes: bytes + version.byteSize });
      expect(await objects.listDataGenerations(a.id)).toEqual([]);
      expect(await pointer(a.id)).toBeNull();
    } finally {
      gate.release();
      await Promise.allSettled([pending]);
    }
  });

  async function purgeDuringUpload() {
    const ownerId = await user();
    const { site } = await paste({ ownerId });
    const { storage, objects, store } = dataStore();
    await store.write(site.id, change());
    const gate = pausedUpload();
    storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      await gate.pause();
      await objects.writeDataGeneration(...args);
      throw new Error("upload acknowledgement lost");
    });
    const pending = store.write(site.id, change("docs/late", "late", "late"));
    let purging: ReturnType<typeof purge> | undefined;
    try {
      await Promise.race([gate.ready, pending]);
      await deleteSite(site.slug);
      purging = purge();
      await vi.waitFor(async () => {
        const rows = await rbacQuery("SELECT purge_started_at FROM sites WHERE id=$1", [site.id]);
        expect(rows).toEqual([{ purge_started_at: expect.any(Number) }]);
      });
      const restored = await restoreDeletedSite(site.id);
      gate.release();
      const [upload] = await Promise.allSettled([pending]);
      const result = await purging;
      return { restored, upload, result, objects, site, ownerId };
    } finally {
      gate.release();
      await Promise.allSettled([pending, purging]);
    }
  }

  it("blocks restoration and clears the late upload before finishing the purge", async () => {
    const { restored, upload, result, objects, site, ownerId } = await purgeDuringUpload();
    expect(restored).toBe(false);
    expect(upload).toMatchObject({ status: "rejected", reason: { code: "unavailable" } });
    expect(result).toEqual({ purged: 1, errors: 0 });
    expect(await objects.listDataGenerations(site.id)).toEqual([]);
    expect(await usage(ownerId)).toEqual({ sites: 0, bytes: 0 });
  });
});

describe("anonymous site expiry", () => {
  const day = 86_400_000;
  beforeEach(() => { vi.stubEnv("RESLOPE_ANON_SITE_TTL_DAYS", "1"); });

  it("bounds hosted trials from creation even after edits, leaving claimed and legacy work alone", async () => {
    vi.stubEnv("RESLOPE_ANON_SITE_TTL_DAYS", undefined);
    vi.stubEnv("RESLOPE_CLOUD", "on");
    vi.stubEnv("RESLOPE_HOSTED_TRIALS", undefined);
    const { site } = await paste({ anonOwnerId: "trial" });
    const { site: claimed } = await paste({ anonOwnerId: "claimed" });
    const { site: legacy } = await paste({});
    const deadline = site.createdAt + day;
    expect(anonymousExpiresAt(site)).toBeNull();
    vi.stubEnv("RESLOPE_HOSTED_TRIALS", "on");
    vi.stubEnv("RESLOPE_CLOUD", "off");
    expect(anonymousExpiresAt(site)).toBeNull();
    vi.stubEnv("RESLOPE_CLOUD", "on");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(deadline - 1);
    await editSite(site.slug, { content: html(50) }, testAudit());
    expect(anonymousExpiresAt((await getSiteBySlug(site.slug))!)).toBe(deadline);
    expect(await setSiteOwnerIfUnowned(claimed.id, await user())).toBe(true);
    expect(await expireAnonymousSitesJob({ now: deadline - 1 })).toEqual({ expired: 0 });
    expect(await expireAnonymousSitesJob({ now: deadline })).toEqual({ expired: 1 });
    expect((await getSiteBySlug(site.slug))?.deletedAt).toBe(deadline);
    expect(await expireAnonymousSitesJob({ now: deadline + day })).toEqual({ expired: 0 });
    for (const kept of [claimed, legacy]) expect((await getSiteBySlug(kept.slug))?.deletedAt).toBeNull();
  });

  it("expires only unclaimed sites strictly older than the cutoff and restarts the clock on restore", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ownerId = await user();
    const { site: old } = await paste({ anonOwnerId: "anon_old" });
    vi.setSystemTime(old.updatedAt + 10);
    const { site: claimed } = await paste({ anonOwnerId: "anon_claimed" });
    expect(await setSiteOwnerIfUnowned(claimed.id, ownerId)).toBe(true);
    const { site: owned } = await paste({ ownerId });
    const { site: legacy } = await paste({});
    vi.setSystemTime(legacy.updatedAt + 10);
    const { site: fresh } = await paste({ anonOwnerId: "anon_fresh" });
    expect(anonymousExpiresAt(old)).toBe(old.updatedAt + day);
    expect(anonymousExpiresAt(owned)).toBeNull();

    const request = new Request(origin + "/api/v1/artifacts/" + fresh.slug, { headers: { "x-edit-token": fresh.editToken } });
    const response = await SITE_GET(request, { params: Promise.resolve({ slug: fresh.slug }) });
    const now = fresh.updatedAt + day;
    expect((await response.json()).site.expiresAt).toBe(now);
    expect((await expireAnonymousSitesJob({ now, ttlMs: day })).expired).toBe(1);
    for (const { slug } of [claimed, owned, legacy, fresh]) {
      expect((await getSiteBySlug(slug))?.deletedAt).toBeNull();
    }
    const [entry] = await listAdminLog({ targetId: "expire-anonymous" });
    expect(entry).toMatchObject({ action: "maintenance.expire_anonymous", actorKind: "system" });
    expect(entry.reason).toMatch(/^1 site/);

    const deleted = (await getSiteBySlug(old.slug))!;
    expect(deleted.deletedAt).not.toBeNull();
    expect(deleted.purgedAt).toBeNull();
    expect(await restoreDeletedSite(old.id)).toBe(true);
    const restored = (await getSiteBySlug(old.slug))!;
    expect(restored.deletedAt).toBeNull();
    expect(anonymousExpiresAt(restored)).toBe(restored.updatedAt + day);
    await expireAnonymousSitesJob({ now: restored.updatedAt + day - 1, ttlMs: day });
    expect((await getSiteBySlug(old.slug))?.deletedAt).toBeNull();

    vi.stubEnv("RESLOPE_ANON_SITE_TTL_DAYS", undefined);
    expect(await expireAnonymousSitesJob({ now: now + 100 * day })).toEqual({ expired: 0 });
  });

  it("runs an on-demand maintenance pass with the administrator token", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "api-token");
    await paste({ anonOwnerId: "anon_r" });
    const task = "expire-anonymous";
    const request = post("/api/v1/admin/maintenance", { task }, { authorization: "Bearer api-token" });
    const response = await MAINTENANCE(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ task, result: { expired: 0 } });
  });
});
