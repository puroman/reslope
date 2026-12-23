import { afterEach, expect, it, vi } from "vitest";
import { insertSite } from "./fixtures/stored";
import { closeDbForTests, lockAndAdvanceSiteDataPointer, rbacQuery, rbacTransaction } from "@/lib/db";
import { restoreDeletedSite, purgeDeletedSite, softDeleteSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { readSiteDataPointer, type UploadSiteDataSnapshot } from "@/lib/site-data-pointer";

afterEach(closeDbForTests);

it("retries a failed first upload and serializes data pointer writes in SQLite", async () => {
  const id = createId("site");
  await insertSite({ id, slug: id, title: "Data", kind: "single", editToken: "t", visibility: "private" });
  const tryUpload = vi.fn(async () => {
    await Promise.resolve();
    throw new Error("upload failed");
  });
  const stats = { sha256: "a".repeat(64), byteSize: 4096, docCount: 0, updatedBy: null };
  const key = (generation: number) => `sites/${id}/_data/${generation}-snapshot.sqlite`;
  const upload = vi.fn<UploadSiteDataSnapshot>(async (_current, generation) => ({
    objectKey: key(generation), ...stats,
  }));
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();
  await expect(lockAndAdvanceSiteDataPointer(id, tryUpload)).rejects.toThrow("upload failed");
  expect(await rbacQuery("SELECT site_id FROM site_data WHERE site_id=$1", [id])).toEqual([]);

  const [first, second] = await Promise.all([
    lockAndAdvanceSiteDataPointer(id, upload),
    lockAndAdvanceSiteDataPointer(id, upload),
  ]);
  expect(first).toEqual({ siteId: id, generation: 1, objectKey: key(1), updatedAt: expect.any(Number), ...stats });
  expect(second).toEqual({ siteId: id, generation: 2, objectKey: key(2), updatedAt: expect.any(Number), ...stats });
  expect(upload.mock.calls).toEqual([[null, 1], [first, 2]]);

  for (const [invalid, message] of [
    [{ sha256: "invalid" }, "SHA-256"],
    [{ byteSize: 2 ** 53 }, "byte size"],
    [{ docCount: 2 ** 31 }, "document count"],
    [{ objectKey: key(2) }, "key"],
    [{ objectKey: "sites/other/_data/3-snapshot.sqlite" }, "key"],
  ] as const) {
    await expect(lockAndAdvanceSiteDataPointer(id, async () => ({ ...stats, objectKey: key(3), ...invalid })))
      .rejects.toThrow(`Invalid site data snapshot ${message}`);
  }
  await expect(rbacTransaction(() => lockAndAdvanceSiteDataPointer(id, upload)))
    .rejects.toThrow("Site data writes cannot run inside a metadata transaction");


  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(second);
});

it("hides deleted sites and keeps their pointers until permanent purge", async () => {
  const id = createId("site");
  const upload = vi.fn(async () => ({
    objectKey: `sites/${id}/_data/1-snapshot.sqlite`, sha256: "a".repeat(64), byteSize: 4096, docCount: 1, updatedBy: "agent",
  }));
  expect(await lockAndAdvanceSiteDataPointer(id, upload)).toBeNull();
  expect(upload).not.toHaveBeenCalled();
  await insertSite({ id, slug: id, title: "Data", kind: "single", editToken: "t", visibility: "private" });
  const saved = await lockAndAdvanceSiteDataPointer(id, upload);
  await softDeleteSite(id);
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();
  expect(await lockAndAdvanceSiteDataPointer(id, upload)).toBeNull();
  expect(upload).toHaveBeenCalledTimes(1);

  expect(await restoreDeletedSite(id)).toBe(true);
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(saved);
  await softDeleteSite(id);
  await purgeDeletedSite(id, Date.now(), Date.now(), async () => {});
  expect(await rbacQuery("SELECT site_id FROM site_data WHERE site_id=$1", [id])).toEqual([]);
});
