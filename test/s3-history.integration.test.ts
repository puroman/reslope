import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { getStorage, __resetStorageForTests } from "@/lib/storage";
import { rbacQuery } from "@/lib/db";
import { createSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { clearCache } from "@/lib/storage/cache";
import { VersionedS3Storage } from "@/lib/versioned-s3";
import { runHistoryMaintenance } from "@/lib/s3-history-worker";
import { testAudit, committed } from "./helpers";

it.skipIf(process.env.RESLOPE_TEST_S3_HISTORY !== "1")(
  "publishes normal snapshots, shares binaries and restores packed legacy bytes",
  async () => {
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "s3");
    vi.stubEnv("RESLOPE_S3_HISTORY", "off");
    __resetStorageForTests();
    const storage = getStorage() as VersionedS3Storage;
    const payload = randomBytes(16000).toString("base64");
    const image = randomBytes(1024);
    const files = (n: number) => [
      { relpath: "index.html", bytes: Buffer.from(payload + n) },
      { relpath: "image.png", bytes: image },
    ];
    expect(await rbacQuery("SELECT id FROM sites LIMIT 1")).toHaveLength(0);
    const first = await createSite({ mode: "folder", files: files(1) });
    const site = first.site.id;
    try {
      vi.stubEnv("RESLOPE_S3_HISTORY", "on");
      const second = committed(
        await replaceSiteContent(
          first.site.slug,
          { mode: "folder", files: files(2) },
          testAudit(),
          first.version.id,
        ),
      );
      const third = committed(
        await replaceSiteContent(
          first.site.slug,
          { mode: "folder", files: files(3) },
          testAudit(),
          second.version.id,
        ),
      );
      await rbacQuery("UPDATE s3_version_files SET written_at=1 WHERE site_id=$1 AND version_id=$2", [
        site,
        second.version.id,
      ]);
      await runHistoryMaintenance(storage);
      expect(await storage.objects.list(site, "blobs")).toHaveLength(4);
      expect(await storage.objects.list(site, "packs")).toHaveLength(1);
      await rbacQuery("UPDATE s3_content SET cleanup_after=1 WHERE site_id=$1 AND pack_id IS NOT NULL", [site]);
      await rbacQuery("UPDATE s3_indexed_versions SET cleanup_after=1 WHERE site_id=$1", [site]);
      await runHistoryMaintenance(storage);
      await runHistoryMaintenance(storage);
      expect(await storage.objects.list(site, "blobs")).toHaveLength(2);
      clearCache();
      expect(Buffer.from(await storage.read(site, first.version.id, "index.html"))).toEqual(files(1)[0].bytes);
      expect(Buffer.from((await storage.readRange(site, second.version.id, "index.html", 9, 21)).bytes)).toEqual(
        files(2)[0].bytes.subarray(9, 22),
      );
      await expect(
        storage.readRange(site, second.version.id, "index.html", payload.length + 1, payload.length + 2),
      ).rejects.toThrow(/range/i);
      const url = await storage.downloadUrl(site, third.version.id, "image.png", "image.png", "image/png");
      expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(image);
      expect(await storage.measureVersion(site, first.version.id)).toEqual({
        fileCount: 2,
        byteSize: files(1)[0].bytes.length + image.length,
      });
      const rollback = await rollbackTo(first.site.slug, first.version.id, testAudit());
      expect(rollback).toBeTruthy();
      const out = await fetch(
        await storage.downloadUrl(site, rollback!.version.id, "index.html", "index.html", "text/html"),
      );
      expect(Buffer.from(await out.arrayBuffer())).toEqual(files(1)[0].bytes);
      const stale = await replaceSiteContent(
        first.site.slug,
        { mode: "folder", files: files(2) },
        testAudit(),
        third.version.id,
      );
      expect(stale).toMatchObject({ conflict: true, currentVersionId: rollback!.version.id });
      const direct = await storage.downloadUrl(site, second.version.id, "index.html", "history.html", "text/html");
      expect(Buffer.from(await (await fetch(direct)).arrayBuffer())).toEqual(files(2)[0].bytes);
      const staged = "ver_stream_test";
      const stream = () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(image);
            c.close();
          },
        });
      await Promise.all(
        ["one.png", "two.png"].map((path) => storage.writeStreamToVersion(site, staged, path, stream())),
      );
      expect(await storage.measureVersion(site, staged)).toEqual({ fileCount: 2, byteSize: image.length * 2 });
      expect(await storage.list(site, staged)).toEqual(["one.png", "two.png"]);
      await storage.removeVersion(site, staged);
      expect(await storage.read(site, third.version.id, "image.png")).toEqual(new Uint8Array(image));
    } finally {
      await storage.removeSite(site);
      __resetStorageForTests();
      vi.unstubAllEnvs();
    }
  },
);
