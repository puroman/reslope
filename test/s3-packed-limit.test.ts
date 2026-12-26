import { randomBytes } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { limits } from "@/lib/config";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { runHistoryMaintenance } from "@/lib/s3-history-worker";
import { createSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { __resetStorageForTests, getStorage } from "@/lib/storage";
import { clearCache } from "@/lib/storage/cache";
import type { VersionedS3Storage } from "@/lib/versioned-s3";
import { committed, testAudit } from "./helpers";

type Command = { constructor: { name: string }; input: { Key: string; Body: Uint8Array; Prefix: string; CopySource: string } };

/** A bucket in memory, with the calls that versions need. */
function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  const found = (key: string) => {
    const bytes = objects.get(key);
    if (!bytes) throw Object.assign(new Error("Not found"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
    return bytes;
  };
  vi.spyOn(S3Client.prototype, "send").mockImplementation(async (command: unknown) => {
    const { constructor: { name }, input } = command as Command;
    if (name === "PutObjectCommand") objects.set(input.Key, input.Body);
    else if (name === "DeleteObjectCommand") objects.delete(input.Key);
    else if (name === "CopyObjectCommand") objects.set(input.Key, found(decodeURIComponent(input.CopySource).split("/").slice(1).join("/")));
    else if (name === "HeadObjectCommand") return { ContentLength: found(input.Key).length };
    else if (name === "GetObjectCommand") {
      const bytes = found(input.Key);
      return { Body: { transformToByteArray: async () => bytes, transformToWebStream: () => new Blob([Buffer.from(bytes)]).stream() } };
    } else if (name === "ListObjectsV2Command") {
      const Contents = [...objects].filter(([key]) => key.startsWith(input.Prefix)).map(([Key, { length }]) => ({ Key, Size: length, LastModified: new Date() }));
      return { Contents, KeyCount: Contents.length };
    } else throw new Error("Unexpected call: " + name);
    return {};
  });
}

beforeEach(() => {
  for (const [name, value] of Object.entries({
    STORAGE_DRIVER: "s3", S3_HISTORY: "on", S3_ENDPOINT: "https://s3.example.test", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s",
  })) vi.stubEnv("RESLOPE_" + name, value);
  memoryBucket();
  __resetStorageForTests();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetStorageForTests();
  await closeDbForTests();
});

it("keeps packed files usable after the size limit was lowered, and applies it to new ones", async () => {
  const storage = getStorage() as VersionedS3Storage, page = randomBytes(12000).toString("base64");
  const upload = (n: number) => ({ mode: "folder" as const, files: [{ relpath: "index.html", bytes: Buffer.from(page + n) }] });
  const { site, version: old } = await createSite(upload(1));
  for (const n of [2, 3]) committed(await replaceSiteContent(site.slug, upload(n), testAudit()));
  await rbacQuery("UPDATE s3_version_files SET written_at=1 WHERE site_id=$1", [site.id]);
  await runHistoryMaintenance(storage);
  const packed = () => rbacQuery("SELECT c.pack_id FROM s3_content c JOIN s3_version_files f ON f.site_id=c.site_id AND f.digest=c.digest WHERE f.version_id=$1", [old.id]);
  expect(await packed()).toEqual([{ pack_id: expect.any(String) }]);

  vi.stubEnv("RESLOPE_MAX_FILE_BYTES", "8192");
  expect(limits.maxFileBytes).toBe(8192);
  clearCache();
  const text = async (siteId: string, version: string) => Buffer.from(await storage.read(siteId, version, "index.html")).toString();
  await storage.copyVersionTree(site.id, old.id, "ver_copy", "site_other");
  expect(await text("site_other", "ver_copy")).toBe(page + 1);
  expect(await storage.downloadUrl(site.id, old.id, "index.html", "index.html", "text/html")).toContain("https://");
  const restored = await rollbackTo(site.slug, old.id, testAudit());
  expect(await text(site.id, restored!.version.id)).toBe(page + 1);
  expect(await packed()).toEqual([{ pack_id: null }]);

  const large = Buffer.from(page);
  await expect(storage.writeFileToVersion(site.id, "ver_new", "index.html", large)).rejects.toMatchObject({ statusCode: 400 });
  await expect(storage.writeVersionFiles(site.id, "ver_new", [{ relpath: "index.html", bytes: large }])).rejects.toMatchObject({ statusCode: 400 });
  await expect(replaceSiteContent(site.slug, upload(4), testAudit())).rejects.toMatchObject({ statusCode: 400 });
});
