import { afterEach, expect, it, vi } from "vitest";
import { insertSite } from "./fixtures/stored";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { restoreDeletedSite, softDeleteSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { purgeDeletedSites } from "@/lib/admin";
import { pruneDataSnapshots, runDataRetentionBatch, startDataRetentionWorker } from "@/lib/data/retention";
import { openImmutableSnapshot, selectRetainedSnapshots, SnapshotCache } from "@/lib/data/snapshot";
import { getCleanup, newDataGenerationKey } from "@/lib/storage";
import { dataStoreFixture, deferred } from "./fixtures/artifact-data-store";

const DAY = 86_400_000;
const today = Date.parse("2026-12-07T00:00:00Z");
const set = { writes: [{ action: "set" as const, path: "docs/one", data: { value: 1 } }] };

const fixtureSites: string[] = [];

afterEach(async () => {
  for (const id of fixtureSites.splice(0)) {
    await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
    await getCleanup().removeSite(id);
  }
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

async function fixture() {
  const id = createId("site");
  await insertSite({ id, slug: id, title: "Retention", kind: "single", editToken: "t", visibility: "private" });
  fixtureSites.push(id);
  return { id, ...dataStoreFixture() };
}

it("takes the union of the recent count and newest commits per UTC day", () => {
  const times = [today + 1, today, today - 1, today - DAY, today - 29 * DAY, today - 29 * DAY - 1];
  const commits = times.map((updatedAt, index) => ({ generation: 6 - index, updatedAt }));
  const selected = (now: number, recent: number) => selectRetainedSnapshots(commits, now, recent).map(p => p.generation);
  expect(selected(today + 2, 1)).toEqual([6, 4, 2]);
  expect(selected(today + 2, 2)).toEqual([6, 5, 4, 2]);
  expect(selected(today + DAY, 1)).toEqual([6, 4]);
  expect(selected(today + 31 * DAY, 2)).toEqual([6, 5]);
  const old = Array.from({ length: 21 }, (_, index) => ({ updatedAt: today - 31 * DAY - index }));
  expect(selectRetainedSnapshots(old, today, 20)).toEqual(old.slice(0, 20));
});

it("expires an inactive site's deleted document recovery copy at the UTC cutoff", async ({ onTestFinished }) => {
  const { id, store, objects } = await fixture();
  const cache = new SnapshotCache();
  onTestFinished(() => { cache.clear(); store.clearCache(); });
  vi.stubEnv("RESLOPE_DATA_KEEP_GENERATIONS", "1");
  vi.setSystemTime(today - 29 * DAY);
  await store.write(id, set);
  const recovery = (await readSiteDataPointer(rbacQuery, id))!;
  vi.setSystemTime(today);
  await store.write(id, { writes: [{ action: "delete", path: "docs/one" }] });
  const current = await readSiteDataPointer(rbacQuery, id);
  await rbacQuery("UPDATE sites SET has_data_upload=FALSE WHERE id=$1", [id]);
  expect(await store.get(id, "docs/one")).toBeNull();
  expect(await runDataRetentionBatch({ now: today + DAY - 1 })).toMatchObject({ deleted: 0, errors: 0 });
  await cache.withFile(objects, id, recovery, file => {
    const db = openImmutableSnapshot(file);
    try {
      expect(db.prepare("SELECT id FROM docs").get()).toEqual({ id: "one" });
    } finally {
      db.close();
    }
  });
  expect(await runDataRetentionBatch({ now: today + DAY })).toMatchObject({ deleted: 1, errors: 0 });
  expect(await objects.readDataGeneration(id, recovery.objectKey)).toBeNull();
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(current);
  expect(await store.get(id, "docs/one")).toBeNull();
});

it("refetches the fresh pointer when a reader's superseded snapshot is pruned with KEEP=1", async ({ onTestFinished }) => {
  const { id, store, objects } = await fixture();
  const reader = dataStoreFixture();
  const started = deferred();
  const resume = deferred();
  onTestFinished(() => { reader.store.clearCache(); store.clearCache(); });
  vi.stubEnv("RESLOPE_DATA_KEEP_GENERATIONS", "1");
  vi.setSystemTime(today);
  await store.write(id, set);
  const first = (await readSiteDataPointer(rbacQuery, id))!;
  reader.storage.readDataGeneration.mockImplementationOnce(async (...args) => {
    started.resolve();
    await resume.promise;
    return objects.readDataGeneration(...args);
  });

  const pending = reader.store.get(id, "docs/one");
  try {
    await Promise.race([started.promise, pending]);
    await store.write(id, { writes: [{ action: "set", path: "docs/one", data: { value: 2 } }] });
    const latest = (await readSiteDataPointer(rbacQuery, id))!;
    expect(await pruneDataSnapshots(id, { now: today })).toBe(1);
    expect(await objects.readDataGeneration(id, first.objectKey)).toBeNull();
    resume.resolve();

    expect(await pending).toMatchObject({ data: { value: 2 } });
    expect(reader.storage.readDataGeneration.mock.calls.map(([, key]) => key))
      .toEqual([first.objectKey, first.objectKey, first.objectKey, latest.objectKey]);
    expect(await readSiteDataPointer(rbacQuery, id)).toEqual(latest);
  } finally {
    resume.resolve();
    await Promise.allSettled([pending]);
  }
});

it("keeps a soft-deleted site's snapshots until restore or purge", async ({ onTestFinished }) => {
  const { id, store, objects } = await fixture();
  onTestFinished(() => store.clearCache());
  vi.stubEnv("RESLOPE_DATA_KEEP_GENERATIONS", "1");
  vi.setSystemTime(today - DAY);
  await store.write(id, set);
  vi.setSystemTime(today);
  await store.write(id, { writes: [{ action: "delete", path: "docs/one" }] });
  const current = await readSiteDataPointer(rbacQuery, id);
  await softDeleteSite(id);
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();
  expect(await pruneDataSnapshots(id, { now: today + 31 * DAY })).toBe(0);
  expect(await purgeDeletedSites({ now: today, retentionMs: DAY })).toEqual({ purged: 0, errors: 0 });
  expect(await objects.listDataGenerations(id)).toHaveLength(2);
  expect(await restoreDeletedSite(id)).toBe(true);
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(current);
  await softDeleteSite(id);
  expect(await purgeDeletedSites({ now: today + DAY, retentionMs: DAY })).toEqual({ purged: 1, errors: 0 });
  expect(await objects.listDataGenerations(id)).toEqual([]);
  expect(await restoreDeletedSite(id)).toBe(false);
});

it("bounds deletions and visits in repeatable batches without changing the pointer", async ({ onTestFinished }) => {
  const first = await fixture();
  const second = await fixture();
  onTestFinished(() => { first.store.clearCache(); second.store.clearCache(); });
  await first.store.write(first.id, set);
  await second.store.write(second.id, set);
  const pointers = await Promise.all([readSiteDataPointer(rbacQuery, first.id), readSiteDataPointer(rbacQuery, second.id)]);
  for (let i = 0; i < 5; i++) {
    await first.objects.writeDataGeneration(first.id, newDataGenerationKey(first.id, 1), Buffer.from("abandoned"));
  }
  const expectedCursor = [first.id, second.id].sort()[0];
  expect(await runDataRetentionBatch({ limit: 1, deleteLimit: 2 })).toMatchObject({ next: expectedCursor, errors: 0 });
  expect(await runDataRetentionBatch({ limit: 1, after: expectedCursor, deleteLimit: 2 })).toMatchObject({ next: null, errors: 0 });
  expect(await pruneDataSnapshots(first.id, { deleteLimit: 2 })).toBe(2);
  expect(await pruneDataSnapshots(first.id, { deleteLimit: 2 })).toBe(1);
  expect(await pruneDataSnapshots(first.id, { deleteLimit: 2 })).toBe(0);
  expect(await Promise.all([readSiteDataPointer(rbacQuery, first.id), readSiteDataPointer(rbacQuery, second.id)])).toEqual(pointers);
});

it("queues committed writes for the background worker", async ({ onTestFinished }) => {
  const { id, store, objects } = await fixture();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const worker = startDataRetentionWorker();
  const list = vi.spyOn(objects, "listDataGenerations");
  onTestFinished(async () => {
    await worker.stop();
    store.clearCache();
    list.mockRestore();
  });
  await vi.advanceTimersByTimeAsync(5_000);
  await readSiteDataPointer(rbacQuery, id);
  const orphan = newDataGenerationKey(id, 1);
  await objects.writeDataGeneration(id, orphan, Buffer.from("abandoned"));
  const result = await store.write(id, set);
  expect(result.generation).toBe(1);
  expect(list).not.toHaveBeenCalled();
  expect(await objects.readDataGeneration(id, orphan)).not.toBeNull();

  await vi.advanceTimersByTimeAsync(5_000);
  await worker.stop();
  expect(list).toHaveBeenCalledOnce();
  expect(await objects.readDataGeneration(id, orphan)).toBeNull();
});

it("fails closed against unavailable or inconsistent listing and corrupt current bytes", async ({ onTestFinished }) => {
  const { id, store, objects } = await fixture();
  onTestFinished(() => store.clearCache());
  await store.write(id, set);
  const current = (await readSiteDataPointer(rbacQuery, id))!;
  const orphan = newDataGenerationKey(id, 1);
  await objects.writeDataGeneration(id, orphan, Buffer.from("abandoned"));
  const listing = await objects.listDataGenerations(id);
  const storage = {
    readDataGeneration: objects.readDataGeneration.bind(objects),
    listDataGenerations: vi.fn(async () => listing),
    removeDataGeneration: vi.fn(objects.removeDataGeneration.bind(objects)),
  };
  storage.listDataGenerations.mockRejectedValueOnce(new Error("listing unavailable"));
  await expect(pruneDataSnapshots(id, { storage })).rejects.toThrow("listing unavailable");
  storage.listDataGenerations.mockResolvedValueOnce(listing.filter(item => item.key !== current.objectKey));
  await expect(pruneDataSnapshots(id, { storage })).rejects.toThrow("Current snapshot missing from storage listing");
  await objects.removeDataGeneration(id, current.objectKey);
  await objects.writeDataGeneration(id, current.objectKey, Buffer.alloc(current.byteSize));
  await expect(pruneDataSnapshots(id, { storage })).rejects.toThrow("Missing or invalid committed SQLite snapshot");
  expect(storage.removeDataGeneration).not.toHaveBeenCalled();
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(current);
  expect(await objects.readDataGeneration(id, orphan)).not.toBeNull();
});
