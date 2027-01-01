import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { postgresCommitProxy } from "./fixtures/postgres-commit-proxy";
import { closeDbForTests } from "@/lib/db";
import { restoreDeletedSite, softDeleteSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { PostgresStore } from "@/lib/db-postgres";
import { insertSite } from "./fixtures/stored";
import { closeSiteEventsForTests, notifySiteData, siteVersionListenerReady, subscribeSiteData, subscribeSiteVersion } from "@/lib/site-events";
import { pruneDataSnapshots, runDataRetentionBatch } from "@/lib/data/retention";
import type { RbacQuery } from "@/lib/rbac-store";
import { refreshSettings } from "@/lib/settings";
import { getCleanup, newDataGenerationKey } from "@/lib/storage";
import { dataStoreFixture, deferred } from "./fixtures/artifact-data-store";

describe.skipIf(!process.env.RESLOPE_DATABASE_URL)("artifact data coordinator with two real Postgres pools", () => {
  // The retention sweep and deferred failure triggers must see only this suite's sites.
  vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  isolatePostgres();

  let id: string;
  let primary: PostgresStore;
  let peer: PostgresStore;
  let a: ReturnType<typeof dataStoreFixture>;
  let b: ReturnType<typeof dataStoreFixture>;

  beforeEach(async () => {
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "local");
    vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
    await refreshSettings();
    id = createId("site");
    primary = new PostgresStore();
    peer = new PostgresStore();
    await primary.init();
    await peer.init();
    await insertSite({ id, slug: id, title: "Data", kind: "single", editToken: "t", visibility: "private" }, primary.rbacQuery);
    a = dataStoreFixture({ pointer: primary, onCommit: notifySiteData });
    b = dataStoreFixture({ pointer: peer, onCommit: notifySiteData });
  });

  afterEach(async () => {
    await closeSiteEventsForTests();
    a?.store.clearCache();
    b?.store.clearCache();
    if (a) await getCleanup().removeSite(id);
    try {
      await primary?.rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
    } finally {
      await Promise.all([primary?.close(), peer?.close(), closeDbForTests()]);
      vi.unstubAllEnvs();
    }
  });

  const set = (name: string, value = 1) => ({
    writes: [{ action: "set" as const, path: "docs/" + name, data: { value } }],
  });

  it("serializes concurrent first writes and only notifies about committed data", async () => {
    const uploaded = deferred();
    const finish = deferred();
    const confirmed = deferred();
    const settlements: Promise<unknown>[] = [];
    const versions = vi.fn();
    const unsubscribeVersion = subscribeSiteVersion(id, versions);
    const readBack = vi.fn(async (generation: number) => {
      const pointer = await readSiteDataPointer(peer.rbacQuery, id);
      expect(pointer!.generation).toBeGreaterThanOrEqual(generation);
    });
    const generations: number[] = [];
    const unsubscribeData = subscribeSiteData(id, (event) => {
      if (!event) return;
      generations.push(event.generation);
      void readBack(event.generation).then(() => {
        if (generations.length === 2) confirmed.resolve();
      }, confirmed.reject);
    });
    a.storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      await a.objects.writeDataGeneration(...args);
      uploaded.resolve();
      await finish.promise;
    });

    try {
      expect(await siteVersionListenerReady()).toBe(true);
      const first = a.store.write(id, set("one"));
      const sameTick = a.store.write(id, set("two"));
      settlements.push(first, sameTick);
      await Promise.race([uploaded.promise, first]);
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toBeNull();
      expect(await b.store.get(id, "docs/one")).toBeNull();
      expect(a.onCommit).not.toHaveBeenCalled();

      const concurrent = b.store.write(id, set("three"));
      settlements.push(concurrent);
      await vi.waitFor(async () => {
        const blocked = await primary.rbacQuery(
          `SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'
            AND query LIKE 'SELECT pg_advisory_xact_lock(4127716,%'`,
        );
        expect(blocked).toHaveLength(1);
      });
      expect(b.storage.writeDataGeneration).not.toHaveBeenCalled();
      finish.resolve();

      expect((await Promise.all([first, sameTick, concurrent])).map(result => result.generation)).toEqual([1, 1, 2]);
      await confirmed.promise;
      expect(generations.sort()).toEqual([1, 2]);
      expect(versions).not.toHaveBeenCalled();
      expect((await a.store.list(id, "docs")).documents.map(doc => doc.path)).toEqual(["docs/one", "docs/three", "docs/two"]);
      const pointer = await readSiteDataPointer(peer.rbacQuery, id);
      expect(pointer).toMatchObject({ generation: 2, docCount: 3 });
      const stored = await b.inspect(id);
      expect(stored.journalMode).toBe("delete");
      expect(stored.docs).toHaveLength(3);
      expect(stored.bytes.byteLength).toBe(pointer!.byteSize);
      expect(stored.metadata.history).toMatchObject([{ generation: 1, docCount: 2 }]);
    } finally {
      finish.resolve();
      await Promise.allSettled(settlements);
      unsubscribeData();
      unsubscribeVersion();
    }
  });

  it("skips retention between a first put and commit on a different replica", async () => {
    const uploaded = deferred();
    const finish = deferred();
    const list = vi.fn(b.objects.listDataGenerations.bind(b.objects));
    const storage = { ...b.storage, listDataGenerations: list };
    const lock = peer.siteDataTransaction.bind(peer);
    a.storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      await a.objects.writeDataGeneration(...args);
      uploaded.resolve();
      await finish.promise;
    });
    const write = a.store.write(id, set("one"));
    try {
      await Promise.race([uploaded.promise, write]);
      const provisional = await list(id);
      expect(provisional).toHaveLength(1);
      list.mockClear();
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toBeNull();
      expect(await pruneDataSnapshots(id, { storage, lock })).toBe(0);
      expect(list).not.toHaveBeenCalled();
      expect(await b.objects.listDataGenerations(id)).toEqual(provisional);
      finish.resolve();

      await expect(write).resolves.toMatchObject({ generation: 1 });
      const committed = await readSiteDataPointer(peer.rbacQuery, id);
      expect(committed?.objectKey).toBe(provisional[0].key);
      expect(await pruneDataSnapshots(id, { storage, lock })).toBe(0);
      expect(list).toHaveBeenCalledTimes(1);
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toEqual(committed);
      expect(await b.objects.listDataGenerations(id)).toEqual(provisional);
    } finally {
      finish.resolve();
      await Promise.allSettled([write]);
    }
  });

  it("discovers a failed first COMMIT's orphan even if the site never writes again", async () => {
    await primary.rbacQuery(`CREATE FUNCTION test_data_store_reject_first_commit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'test first commit failure'; END; $$ LANGUAGE plpgsql`);
    try {
      await primary.rbacQuery(`CREATE CONSTRAINT TRIGGER test_data_store_reject_first_commit
        AFTER INSERT ON site_data DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION test_data_store_reject_first_commit()`);
      await expect(a.store.write(id, set("one"))).rejects.toMatchObject({
        code: "unavailable", cause: { message: "test first commit failure" },
      });
      expect(await b.objects.listDataGenerations(id)).toHaveLength(1);
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toBeNull();
    } finally {
      await primary.rbacQuery("DROP FUNCTION test_data_store_reject_first_commit() CASCADE");
    }
    expect(await runDataRetentionBatch({
      storage: b.objects, lock: peer.siteDataTransaction.bind(peer),
    })).toMatchObject({ deleted: 1, errors: 0 });
    expect(await b.objects.listDataGenerations(id)).toEqual([]);
    expect(await readSiteDataPointer(peer.rbacQuery, id)).toBeNull();
    expect(await b.store.get(id, "docs/one")).toBeNull();
  });

  it("allows a site update and soft delete during a paused retention listing", async () => {
    await a.store.write(id, set("one"));
    const pointer = await readSiteDataPointer(peer.rbacQuery, id);
    const orphan = newDataGenerationKey(id, 2);
    await a.objects.writeDataGeneration(id, orphan, Buffer.from("abandoned"));
    const listing = deferred();
    const resume = deferred();
    const storage = {
      ...a.storage,
      listDataGenerations: async (siteId: string) => {
        const objects = await a.objects.listDataGenerations(siteId);
        listing.resolve();
        await resume.promise;
        return objects;
      },
    };
    const sweep = pruneDataSnapshots(id, { storage, lock: primary.siteDataTransaction.bind(primary) });
    try {
      await Promise.race([listing.promise, sweep]);
      await peer.rbacTransaction(async q => {
        await q("SET LOCAL lock_timeout = '1s'");
        await q("UPDATE sites SET title=$1 WHERE id=$2", ["Updated during retention", id]);
      });
      await softDeleteSite(id);
      resume.resolve();
      expect(await sweep).toBe(0);
      expect(a.storage.removeDataGeneration).not.toHaveBeenCalled();
      expect(await restoreDeletedSite(id)).toBe(true);
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toEqual(pointer);
      expect(await b.objects.listDataGenerations(id)).toHaveLength(2);
    } finally {
      resume.resolve();
      await Promise.allSettled([sweep]);
    }
  });

  it("does not resurrect a site deleted and purged during upload", async () => {
    await a.store.write(id, set("before"));
    const uploaded = deferred();
    const finish = deferred();
    a.onCommit.mockClear();
    a.storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      uploaded.resolve();
      await finish.promise;
      await a.objects.writeDataGeneration(...args);
    });

    const write = a.store.write(id, set("late"));
    void write.catch(() => {});
    try {
      await Promise.race([uploaded.promise, write]);
      await softDeleteSite(id);
      await peer.rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
      await getCleanup().removeSite(id);
      finish.resolve();

      await expect(write).rejects.toMatchObject({ code: "unavailable" });
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toBeNull();
      expect(await peer.rbacQuery("SELECT site_id FROM site_data WHERE site_id=$1", [id])).toEqual([]);
      expect(await b.objects.listDataGenerations(id)).toEqual([]);
      expect(a.storage.removeDataGeneration).toHaveBeenCalledTimes(1);
      expect(a.onCommit).not.toHaveBeenCalled();
    } finally {
      finish.resolve();
      await Promise.allSettled([write]);
    }
  });

  it("withholds a conflicting version when deletion wins the live-site recheck", async () => {
    await a.store.write(id, set("before"));
    const decided = deferred();
    const finish = deferred();
    const writer = dataStoreFixture({
      pointer: {
        rbacQuery: primary.rbacQuery,
        lockAndAdvanceSiteDataPointer: (siteId, upload) => primary.lockAndAdvanceSiteDataPointer(siteId, async (current, generation) => {
          const snapshot = await upload(current, generation);
          expect(snapshot).toBeNull();
          decided.resolve();
          await finish.promise;
          return snapshot;
        }),
      },
    });
    const write = writer.store.write(id, {
      writes: [{ action: "set", path: "docs/before", data: { value: 2 }, if_version: 99 }],
    });
    try {
      await Promise.race([decided.promise, write]);
      await softDeleteSite(id);
      finish.resolve();
      await expect(write).rejects.toMatchObject({ code: "unavailable" });
      expect(writer.onCommit).not.toHaveBeenCalled();
      expect(await b.objects.listDataGenerations(id)).toHaveLength(1);
    } finally {
      finish.resolve();
      await Promise.allSettled([write]);
      writer.store.clearCache();
    }
  });

  it("fails every grouped write when Postgres rejects COMMIT, then retries from the old pointer", async () => {
    await a.store.write(id, set("before"));
    const before = await readSiteDataPointer(primary.rbacQuery, id);
    a.onCommit.mockClear();

    await primary.rbacQuery(`CREATE FUNCTION test_data_store_reject_commit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'test commit failure'; END; $$ LANGUAGE plpgsql`);
    try {
      await primary.rbacQuery(`CREATE CONSTRAINT TRIGGER test_data_store_reject_commit
        AFTER UPDATE ON site_data DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION test_data_store_reject_commit()`);
      const operations = [a.store.write(id, set("one")), a.store.write(id, set("two"))];
      const outcomes = await Promise.allSettled(operations);
      expect(outcomes).toEqual(operations.map(() => ({
        status: "rejected",
        reason: expect.objectContaining({ code: "unavailable", cause: expect.objectContaining({ message: "test commit failure" }) }),
      })));
      expect(await readSiteDataPointer(peer.rbacQuery, id)).toEqual(before);
      expect(await b.store.get(id, "docs/one")).toBeNull();
      expect(a.onCommit).not.toHaveBeenCalled();
      expect(await b.objects.listDataGenerations(id)).toHaveLength(2);
    } finally {
      await primary.rbacQuery("DROP FUNCTION test_data_store_reject_commit() CASCADE");
    }
    expect(await b.store.write(id, set("one"))).toMatchObject({ generation: 2 });
    expect(await b.store.get(id, "docs/two")).toBeNull();
    expect((await b.inspect(id)).metadata.history).toEqual([before]);
    const latest = await readSiteDataPointer(peer.rbacQuery, id);
    expect(await pruneDataSnapshots(id, { storage: b.objects, lock: peer.siteDataTransaction.bind(peer) })).toBe(1);
    expect((await b.objects.listDataGenerations(id)).map(item => item.key)).toEqual([before!.objectKey, latest!.objectKey]);
    expect(await readSiteDataPointer(peer.rbacQuery, id)).toEqual(latest);
  });

  it("rolls back a restore and its audit together, then serializes a competing restore and writer", async () => {
    await a.store.write(id, set("one", 1));
    await b.store.write(id, set("one", 2));
    const input = {
      generation: 1, ifGeneration: 2, updatedBy: "agent", canWrite: () => true,
      authorizeCommit: async (q: RbacQuery) => {
        await q("INSERT INTO restore_audit_test VALUES ($1)", [id]);
      },
    };
    await primary.rbacQuery("CREATE TABLE restore_audit_test (site_id text)");
    await primary.rbacQuery(`CREATE FUNCTION reject_data_restore() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'restore commit failure'; END; $$ LANGUAGE plpgsql`);
    try {
      await primary.rbacQuery(`CREATE CONSTRAINT TRIGGER reject_data_restore
        AFTER UPDATE ON site_data DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION reject_data_restore()`);
      await expect(a.store.restore(id, input)).rejects.toMatchObject({ code: "unavailable" });
      expect(await peer.rbacQuery("SELECT * FROM restore_audit_test")).toEqual([]);
      expect(a.onCommit).toHaveBeenCalledTimes(1);
      expect((await b.store.snapshots(id)).snapshots.map(row => row.generation)).toEqual([2, 1]);
      expect(await b.store.get(id, "docs/one")).toMatchObject({ data: { value: 2 } });
    } finally {
      await primary.rbacQuery("DROP FUNCTION reject_data_restore() CASCADE");
    }

    const uploaded = deferred();
    const finish = deferred();
    a.storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
      await a.objects.writeDataGeneration(...args);
      uploaded.resolve();
      await finish.promise;
    });
    const first = a.store.restore(id, input);
    const operations: Promise<unknown>[] = [first];
    try {
      await Promise.race([uploaded.promise, first]);
      expect(await pruneDataSnapshots(id, { storage: b.objects, lock: peer.siteDataTransaction.bind(peer) })).toBe(0);
      const second = b.store.restore(id, input);
      operations.push(second, b.store.write(id, set("two")));
      const outcomes = Promise.allSettled(operations);
      finish.resolve();
      expect(await outcomes).toEqual([
        { status: "fulfilled", value: expect.objectContaining({ generation: 3 }) },
        { status: "rejected", reason: expect.objectContaining({ code: "conflict" }) },
        { status: "fulfilled", value: expect.objectContaining({ generation: 4 }) },
      ]);
      expect(await primary.rbacQuery("SELECT * FROM restore_audit_test")).toEqual([{ site_id: id }]);
      expect(await a.store.get(id, "docs/one")).toMatchObject({ data: { value: 1 } });
      expect(await a.store.get(id, "docs/two")).toMatchObject({ data: { value: 1 } });
      expect(await pruneDataSnapshots(id, { storage: b.objects, lock: peer.siteDataTransaction.bind(peer) })).toBe(1);
    } finally {
      finish.resolve();
      await Promise.allSettled(operations);
      await primary.rbacQuery("DROP TABLE restore_audit_test");
    }
  });
});

const database = process.env.RESLOPE_DATABASE_URL && new URL(process.env.RESLOPE_DATABASE_URL);
it.skipIf(!database || database.hostname !== "127.0.0.1" || database.searchParams.get("sslmode") !== "disable")(
  "recovers both idle pools and reports a lost metadata commit acknowledgement", async () => {
    const proxy = await postgresCommitProxy(database as URL);
    const store = new PostgresStore();
    vi.stubEnv("RESLOPE_DATABASE_URL", proxy.url);
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await store.init();
      const missingSite = createId("site");
      await store.lockAndAdvanceSiteDataPointer(missingSite, async () => null);
      proxy.dropConnections();
      await vi.waitFor(() => expect(new Set(log.mock.calls.filter(([message]) =>
        message === "[postgres] pool connection lost").map(([, label]) => label))).toEqual(new Set(["metadata", "artifact-data"])));

      expect(await readSiteDataPointer(store.rbacQuery, missingSite)).toBeNull();
      expect(await store.lockAndAdvanceSiteDataPointer(missingSite, async () => null)).toBeNull();
      proxy.dropNextCommit();
      await expect(store.rbacTransaction(q => q("SELECT 1"))).rejects.toThrow(/connection/i);
      expect(proxy.droppedCommits).toBe(1);
      expect(await store.rbacTransaction(q => q("SELECT 1 AS recovered"))).toEqual([{ recovered: 1 }]);
    } finally {
      await store.close();
      await proxy.close();
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  },
);
