import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { reconcileOrphans } from "@/lib/reconcile";
import { createSite } from "@/lib/sites";
import { getPublisher, getCleanup, getGenerations, newDataGenerationKey } from "@/lib/storage";
import { generations } from "@/lib/storage/rules/assets";
import type { RemoteVersions } from "@/lib/storage/rules/downloads";

export async function checkDataGenerations(remote?: RemoteVersions) {
  const storage = remote ? generations(remote.bucket) : getGenerations();
  const versions = remote ?? getPublisher(), cleanup = remote ?? getCleanup();
  const site = `site_${randomUUID()}`;
  const other = `${site}_other`;
  const version = "ver_fixture";
  const first = newDataGenerationKey(site, 1);
  const second = newDataGenerationKey(site, 1);
  const otherKey = newDataGenerationKey(other, 1);
  const filename = first.split("/").at(-1)!;
  const source = Buffer.from("version source");
  const candidates = [Buffer.alloc(512 * 1024, 1), Buffer.alloc(512 * 1024, 2)];

  try {
    expect(first).toMatch(new RegExp(`^sites/${site}/_data/1-[a-z0-9-]+\\.sqlite$`));
    expect(second).not.toBe(first);
    expect(await storage.listDataGenerations(site)).toEqual([]);
    expect(await storage.readDataGeneration(site, first)).toBeNull();

    const outcomes = await Promise.allSettled(
      candidates.map(bytes => storage.writeDataGeneration(site, first, bytes)),
    );
    expect(outcomes.map(outcome => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    const winner = candidates[outcomes.findIndex(outcome => outcome.status === "fulfilled")];
    await expect(storage.writeDataGeneration(site, first, Buffer.from("overwrite"))).rejects.toThrow();
    expect(Buffer.from((await storage.readDataGeneration(site, first))!)).toEqual(winner);

    await storage.writeDataGeneration(site, second, source);
    await storage.writeDataGeneration(other, otherKey, source);
    expect(await storage.listDataGenerations(site)).toEqual(
      [
        { key: first, byteSize: winner.length, modifiedAt: expect.any(Number) },
        { key: second, byteSize: source.length, modifiedAt: expect.any(Number) },
      ].sort((a, b) => a.key < b.key ? -1 : 1),
    );

    await versions.writeVersionFiles(site, version, [{ relpath: `_data/${filename}`, bytes: source }]);
    expect(await versions.list(site, version)).toEqual([`_data/${filename}`]);
    expect(Buffer.from(await versions.read(site, version, `_data/${filename}`))).toEqual(source);
    expect((await cleanup.listStoredVersions()).filter(tree => tree.siteId === site).map(tree => tree.versionId))
      .toEqual([version]);

    for (const key of [otherKey, `sites/${site}/${version}/_data/${filename}`, `sites/${site}/_data/../${version}/${filename}`]) {
      await expect(storage.readDataGeneration(site, key)).rejects.toThrow();
      await expect(storage.writeDataGeneration(site, key, source)).rejects.toThrow();
      await expect(storage.removeDataGeneration(site, key)).rejects.toThrow();
    }
    await expect(storage.listDataGenerations(`${site}/_data`)).rejects.toThrow();
    await expect(versions.list(site, "_data")).rejects.toThrow();
    await expect(versions.read(site, "_data", filename)).rejects.toThrow();
    await expect(versions.readRange(site, "_data", filename, 0, 1)).rejects.toThrow();
    await expect(versions.writeVersionFiles(site, "_data", [{ relpath: filename, bytes: source }])).rejects.toThrow();
    await expect(versions.copyVersionTree(site, "_data", version)).rejects.toThrow();
    await expect(versions.read(`${site}/_data`, "..", filename)).rejects.toThrow();
    await expect(versions.removeVersion(site, "./_data")).rejects.toThrow();
    if (remote) {
      await expect(remote.downloadUrl(site, "_data", filename, filename, "application/octet-stream")).rejects.toThrow();
      await expect(remote.exportDownloadUrl(site, "_data", "source.zip", async () => source)).rejects.toThrow();
    }

    await versions.removeVersion(site, version);
    expect(await storage.listDataGenerations(site)).toHaveLength(2);
    await storage.removeDataGeneration(site, first);
    await storage.removeDataGeneration(site, first);
    expect(await storage.readDataGeneration(site, first)).toBeNull();
    expect((await storage.listDataGenerations(site)).map(entry => entry.key)).toEqual([second]);
    await cleanup.removeSite(site);
    expect(await storage.readDataGeneration(site, second)).toBeNull();
    expect(await storage.listDataGenerations(site)).toEqual([]);
    expect(Buffer.from((await storage.readDataGeneration(other, otherKey))!)).toEqual(source);
  } finally {
    await Promise.all([cleanup.removeSite(site), cleanup.removeSite(other)]);
  }
}

export async function checkDataGenerationReconcile() {
  const storage = getGenerations(), versions = getPublisher(), cleanup = getCleanup();
  const active = await createSite({ mode: "folder", files: [
    { relpath: "index.html", bytes: Buffer.from("<h1>Active version</h1>") },
  ] });
  const site = active.site.id;
  const version = "ver_orphan_fixture";
  const key = newDataGenerationKey(site, 1);
  const snapshot = Buffer.from("active snapshot");

  try {
    await storage.writeDataGeneration(site, key, snapshot);
    await versions.writeVersionFiles(site, version, [{ relpath: "index.html", bytes: snapshot }]);
    const orphan = (await cleanup.listStoredVersions()).find(tree => tree.siteId === site && tree.versionId === version);
    expect(orphan).toBeDefined();
    const sweepClock = vi.spyOn(Date, "now").mockReturnValue(Math.ceil(orphan!.newestMtime) + 1);
    try {
      expect(await reconcileOrphans({ graceMs: 0 })).toMatchObject({ deletedVersions: 1, errors: 0 });
    } finally {
      sweepClock.mockRestore();
    }
    expect(await versions.list(site, version)).toEqual([]);
    expect(await versions.list(site, active.version.id)).toEqual(["index.html"]);
    expect(Buffer.from((await storage.readDataGeneration(site, key))!)).toEqual(snapshot);
    await cleanup.removeSite(site);
    expect(await storage.readDataGeneration(site, key)).toBeNull();
  } finally {
    await cleanup.removeSite(site);
  }
}
