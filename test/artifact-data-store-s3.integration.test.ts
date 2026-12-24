// Run against a disposable Postgres database and a local S3-compatible service configured
// with access key `artifact-data-test` and secret `artifact-data-test-secret`.
// RESLOPE_DATA_TEST_PG_URL=postgres://t:t@127.0.0.1:<pg-port>/t?sslmode=disable \
// RESLOPE_DATA_TEST_S3_ENDPOINT=http://127.0.0.1:<s3-port> \
// bun --bun vitest run test/artifact-data-store-s3.integration.test.ts
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import { CreateBucketCommand, DeleteBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { expect, it, vi, type TestContext } from "vitest";
import { pruneDataSnapshots } from "@/lib/data/retention";
import { ArtifactDataStore, type DataWriteRequest } from "@/lib/data/store";
import { purgeDeletedSites } from "@/lib/admin";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { restoreDeletedSite } from "@/lib/db-sites";
import { createId, type QuotaOwner } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { readOwnerUsage } from "@/lib/quota-usage";
import { PostgresStore } from "@/lib/db-postgres";
import { insertSite } from "./fixtures/stored";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { mintSession } from "@/lib/session";
import { createSite, deleteSite } from "@/lib/sites";
import { __resetStorageForTests, getStorage, getGenerations, newDataGenerationKey } from "@/lib/storage";
import { VersionedS3Storage } from "@/lib/versioned-s3";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { postgresCommitProxy } from "./fixtures/postgres-commit-proxy";

const ownerUsage = (owner: QuotaOwner) => readOwnerUsage(rbacQuery, owner);

const pgUrl = process.env.RESLOPE_DATA_TEST_PG_URL;
const s3Endpoint = process.env.RESLOPE_DATA_TEST_S3_ENDPOINT;

async function s3Fixture(onTestFinished: TestContext["onTestFinished"]) {
  const database = new URL(pgUrl!);
  const endpoint = new URL(s3Endpoint!);
  expect(database).toMatchObject({ protocol: "postgres:", hostname: "127.0.0.1", search: "?sslmode=disable" });
  expect(database.port).toBeTruthy();
  expect(endpoint).toMatchObject({ protocol: "http:", hostname: "127.0.0.1" });
  expect(endpoint.port).toBeTruthy();

  onTestFinished(async () => {
    await closeDbForTests();
    vi.unstubAllEnvs();
    __resetStorageForTests();
  });
  const bucket = `artifact-data-test-${randomUUID()}`;
  const credentials = { accessKeyId: "artifact-data-test", secretAccessKey: "artifact-data-test-secret" };
  const client = new S3Client({ endpoint: endpoint.origin, region: "us-east-1", forcePathStyle: true, credentials });
  onTestFinished(() => client.destroy());
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  onTestFinished(async () => { await client.send(new DeleteBucketCommand({ Bucket: bucket })); });

  vi.stubEnv("RESLOPE_DATABASE_URL", database.href);
  vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  vi.stubEnv("RESLOPE_STORAGE_DRIVER", "s3");
  vi.stubEnv("RESLOPE_S3_HISTORY", "on");
  vi.stubEnv("RESLOPE_S3_ENDPOINT", endpoint.origin);
  vi.stubEnv("RESLOPE_S3_REGION", "us-east-1");
  vi.stubEnv("RESLOPE_S3_BUCKET", bucket);
  vi.stubEnv("RESLOPE_S3_FORCE_PATH_STYLE", "true");
  vi.stubEnv("RESLOPE_S3_ACCESS_KEY_ID", credentials.accessKeyId);
  vi.stubEnv("RESLOPE_S3_SECRET_ACCESS_KEY", credentials.secretAccessKey);
  __resetStorageForTests();
  const storage = getStorage();
  expect(storage).toBeInstanceOf(VersionedS3Storage);
  return { database, endpoint, client, bucket, versions: storage as VersionedS3Storage, storage: getGenerations() };
}

it.skipIf(!pgUrl || !s3Endpoint)("reads committed S3 snapshots across replicas and replays a lost COMMIT response", async ({ onTestFinished }) => {
  const { database, storage } = await s3Fixture(onTestFinished);
  const id = createId("site");
  const listKeys = async () => (await storage.listDataGenerations(id)).map(({ key }) => key);
  onTestFinished(async () => {
    for (const key of await listKeys()) await storage.removeDataGeneration(id, key);
  });

  const proxy = await postgresCommitProxy(database);
  onTestFinished(() => proxy.close());
  const primary = new PostgresStore();
  const peer = new PostgresStore();
  onTestFinished(async () => { await Promise.all([primary.close(), peer.close()]); });
  await primary.init();
  vi.stubEnv("RESLOPE_DATABASE_URL", proxy.url);
  await peer.init();
  await insertSite({ id, slug: id, title: "Data", kind: "single", editToken: "test", visibility: "private" }, primary.rbacQuery);
  onTestFinished(async () => { await primary.rbacQuery("DELETE FROM sites WHERE id=$1", [id]); });

  const onCommit = vi.fn();
  const a = new ArtifactDataStore({ pointer: primary, onCommit });
  const b = new ArtifactDataStore({ pointer: peer, onCommit });
  onTestFinished(() => { a.clearCache(); b.clearCache(); });
  const request: DataWriteRequest = {
    writes: [{ action: "set", path: "docs/value", data: { value: 2 } }],
    idempotency: { callerId: "writer", key: "update-value" },
  };

  expect(await a.write(id, { writes: [{ action: "set", path: "docs/value", data: { value: 1 } }] }))
    .toMatchObject({ generation: 1 });
  const initial = await readSiteDataPointer(peer.rbacQuery, id);
  expect(initial).toMatchObject({ generation: 1 });
  expect(await b.get(id, "docs/value")).toMatchObject({ version: 1, data: { value: 1 } });
  onCommit.mockClear();

  const put = storage.writeDataGeneration.bind(storage);
  const collision = vi.spyOn(storage, "writeDataGeneration").mockImplementationOnce(async (siteId, key, bytes) => {
    await put(siteId, key, bytes);
    await put(siteId, key, bytes);
  });
  try {
    await expect(b.write(id, request)).rejects.toMatchObject({ code: "unavailable", cause: { $metadata: { httpStatusCode: 412 } } });
  } finally {
    collision.mockRestore();
  }
  expect(await readSiteDataPointer(primary.rbacQuery, id)).toEqual(initial);
  a.clearCache();
  expect(await a.get(id, "docs/value")).toMatchObject({ version: 1, data: { value: 1 } });
  const keysAfterCollision = await listKeys();
  expect(keysAfterCollision).toHaveLength(2);

  proxy.dropNextCommit();
  await expect(b.write(id, request)).rejects.toMatchObject({
    code: "unavailable", cause: { message: "Connection terminated unexpectedly" },
  });
  expect(proxy.droppedCommits).toBe(1);
  expect(onCommit).not.toHaveBeenCalled();
  const committed = await readSiteDataPointer(primary.rbacQuery, id);
  expect(committed).toMatchObject({ generation: 2 });
  a.clearCache();
  expect(await a.get(id, "docs/value")).toMatchObject({ version: 2, data: { value: 2 } });
  const keysAfterCommit = await listKeys();
  expect(keysAfterCommit).toEqual([...keysAfterCollision, committed!.objectKey].sort());

  a.clearCache();
  expect(await a.write(id, request)).toEqual({ generation: 2, writes: [{ path: "docs/value", version: 2 }] });
  expect(await readSiteDataPointer(peer.rbacQuery, id)).toEqual(committed);
  expect(await listKeys()).toEqual(keysAfterCommit);
  expect(await pruneDataSnapshots(id, { storage, lock: primary.siteDataTransaction.bind(primary) })).toBe(1);
  expect(await listKeys()).toEqual([initial!.objectKey, committed!.objectKey]);
  expect(await readSiteDataPointer(primary.rbacQuery, id)).toEqual(committed);
  expect(onCommit).not.toHaveBeenCalled();
});

it.skipIf(!pgUrl || !s3Endpoint)("exports live data and retries a partial artifact purge on versioned S3", async ({ onTestFinished }) => {
  const { endpoint, client, bucket, storage, versions } = await s3Fixture(onTestFinished);

  const origin = "https://artifact-s3.test";
  const owner = await upsertUser({ authProvider: "test", providerSubject: createId("s3"), emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), owner.id);
  const html = "<h1>Indexed source on S3</h1>";
  const { site, version } = await createSite({ mode: "paste", html, capabilities: { db: {} } }, { ownerId: owner.id });
  onTestFinished(async () => {
    await flushAfterResponseForTests();
    await versions.removeSite(site.id);
    await rbacQuery("DELETE FROM sites WHERE id=$1", [site.id]);
  });
  expect(await versions.fileDigest(site.id, version.id, "index.html")).toMatch(/^[a-f0-9]{64}$/);

  const app = publicationRoutes(new AbortController().signal);
  const request = (path: string, body?: object) => app.request(`${origin}/api/v1/artifacts/${site.slug}${path}`, {
    method: body ? "POST" : "GET",
    headers: { origin, cookie: cookie.split(";")[0], "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const write = async (id: string) => {
    const result = await request("/data/write", { action: "set", path: `docs/${id}`, data: { id } });
    expect(result.status, await result.text()).toBe(200);
  };
  const direct = "/download?delivery=direct";
  const source = await request(direct);
  expect(source.status).toBe(200);
  const { url } = await source.json() as { url: string };
  expect(new URL(url).origin).toBe(endpoint.origin);
  const cached = await fetch(url);
  expect(cached.status).toBe(200);
  const sourceBytes = new Uint8Array(await cached.arrayBuffer());
  const original = unzipSync(sourceBytes);
  expect(Object.keys(original)).toEqual(["index.html"]);
  expect(Buffer.from(original["index.html"]).toString()).toBe(html);

  const temp = mkdtempSync(join(tmpdir(), "artifact-s3-zip-"));
  onTestFinished(() => rmSync(temp, { recursive: true, force: true }));
  const exportedIds = async () => {
    const response = await request(`${direct}&include_data=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-artifact-version")).toBe(version.id);
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(zip).sort()).toEqual([".artifact-data/snapshot.sqlite", "index.html"]);
    expect(zip["index.html"]).toEqual(original["index.html"]);
    const path = join(temp, "data.sqlite");
    writeFileSync(path, zip[".artifact-data/snapshot.sqlite"]);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toEqual([{ name: "docs" }]);
      return db.prepare("SELECT id FROM docs ORDER BY id").all().map(row => row.id);
    } finally { db.close(); }
  };

  await write("first");
  expect(await exportedIds()).toEqual(["first"]);
  await write("second");
  expect(await exportedIds()).toEqual(["first", "second"]);
  expect(new Uint8Array(await (await fetch(url)).arrayBuffer())).toEqual(sourceBytes);

  const pointer = (await readSiteDataPointer(rbacQuery, site.id))!;
  const orphan = newDataGenerationKey(site.id, pointer.generation + 1);
  await storage.writeDataGeneration(site.id, orphan, (await storage.readDataGeneration(site.id, pointer.objectKey))!);
  expect(await storage.listDataGenerations(site.id)).toHaveLength(3);
  const bytes = version.byteSize + pointer.byteSize;
  await deleteSite(site.slug);
  expect((await request(`${direct}&include_data=1`)).status).toBe(404);
  expect(await ownerUsage({ userId: owner.id })).toEqual({ sites: 0, bytes });
  expect(await restoreDeletedSite(site.id)).toBe(true);
  expect(await readSiteDataPointer(rbacQuery, site.id)).toEqual(pointer);
  expect(await exportedIds()).toEqual(["first", "second"]);

  await deleteSite(site.slug);
  const removeContent = versions.objects.removeSite.bind(versions.objects);
  const fail = vi.spyOn(versions.objects, "removeSite").mockImplementationOnce(async id => {
    await removeContent(id);
    throw new Error("test S3 purge interruption");
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await purgeDeletedSites({ retentionMs: 0 })).toEqual({ purged: 0, errors: 1 });
  } finally {
    fail.mockRestore();
    log.mockRestore();
  }
  expect(await versions.objects.list(site.id, "blobs")).toEqual([]);
  expect(await storage.listDataGenerations(site.id)).toHaveLength(3);
  expect(await restoreDeletedSite(site.id)).toBe(false);
  expect(await ownerUsage({ userId: owner.id })).toEqual({ sites: 0, bytes });

  expect(await purgeDeletedSites({ retentionMs: 0 })).toEqual({ purged: 1, errors: 0 });
  expect(await rbacQuery("SELECT site_id FROM site_data WHERE site_id=$1", [site.id])).toEqual([]);
  expect(await rbacQuery("SELECT site_id FROM s3_version_files WHERE site_id=$1", [site.id])).toEqual([]);
  for (const prefix of ["sites", "content", "downloads"]) {
    const objects = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}/${site.id}/` }));
    expect(objects.KeyCount).toBe(0);
  }
  expect((await fetch(url)).status).toBe(404);
  expect(await ownerUsage({ userId: owner.id })).toEqual({ sites: 0, bytes: 0 });
  expect(await purgeDeletedSites({ retentionMs: 0 })).toEqual({ purged: 0, errors: 0 });
});

it.skipIf(!pgUrl || !s3Endpoint)("counts orphan blobs and packs before deleting either", async ({ onTestFinished }) => {
  const { versions } = await s3Fixture(onTestFinished);
  const site = createId("site");
  const digest = "a".repeat(64);
  const content = versions.objects;
  try {
    for (const kind of ["blobs", "packs"]) {
      await content.writeFileToVersion(site, kind, digest, Buffer.from("orphan"));
    }
    expect(await versions.reconcileContent(false, 0)).toBe(0);
    expect(await versions.reconcileContent(true, Infinity)).toBe(2);
    for (const kind of ["blobs", "packs"]) expect(await content.list(site, kind)).toEqual([digest]);
    expect(await versions.reconcileContent(false, Infinity)).toBe(2);
    for (const kind of ["blobs", "packs"]) expect(await content.list(site, kind)).toEqual([]);
  } finally {
    await content.removeSite(site);
  }
});
