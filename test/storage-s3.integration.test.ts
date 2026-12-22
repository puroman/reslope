import { randomUUID } from "node:crypto";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { clearCache } from "@/lib/storage/cache";
import { openBucket, remoteVersions } from "@/lib/storage/connect";
import { attachments } from "@/lib/storage/rules/assets";
import { u8 } from "./helpers";

const live = it.skipIf(!process.env.RESLOPE_S3_BUCKET);
afterEach(() => { vi.unstubAllEnvs(); });

function tree(mode: "website" | "package" = "website") {
  const storage = remoteVersions(mode);
  const site = "site_" + randomUUID();
  onTestFinished(() => storage.removeSite(site));
  return { storage, site };
}

async function original() {
  const { storage, site } = tree();
  const file = [site, "ver_signed", "original.zip"] as const;
  await storage.writeFileToVersion(...file, u8("signed original archive"));
  return storage.downloadUrl(...file, "资料.zip", "application/zip");
}

live("serves the original archive under its encoded download name", async () => {
  const response = await fetch(await original());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("signed original archive");
  expect(response.headers.get("content-disposition")).toContain(encodeURIComponent("资料.zip"));
});

live("denies an unsigned request for the same object", async () => {
  const url = new URL(await original());
  url.search = "";
  expect((await fetch(url)).ok).toBe(false);
});

live("reuses a hidden ZIP until its version or site is removed", async () => {
  const { storage, site } = tree();
  const version = "ver_export";
  const build = vi.fn(async () => u8("cached ZIP"));
  const download = (name: string) => storage.exportDownloadUrl(site, version, name, build);
  const url = await download("site.zip");
  await download("renamed.zip");
  expect(build).toHaveBeenCalledTimes(1);
  expect(await (await fetch(url)).text()).toBe("cached ZIP");
  expect(await storage.list(site, version)).toEqual([]);
  expect(await storage.listStoredVersions()).toContainEqual(expect.objectContaining({ siteId: site, versionId: version }));

  await storage.removeVersion(site, version);
  expect((await fetch(url)).status).toBe(404);
  const rebuilt = await download("site.zip");
  expect(build).toHaveBeenCalledTimes(2);
  await storage.removeSite(site);
  expect((await fetch(rebuilt)).status).toBe(404);
});

live("stores private images outside versions and replaces their MIME metadata", async () => {
  const bucket = openBucket();
  const images = attachments(bucket);
  const id = "attachment-s3it-" + randomUUID();
  onTestFinished(() => images.removeCommentAttachment(id));
  const object = { Bucket: process.env.RESLOPE_S3_BUCKET, Key: "comment-attachments/" + id };
  for (const mime of ["image/png", "image/jpeg"] as const) {
    await images.writeCommentAttachment(id, u8("private raster"), mime);
    const head = await bucket.client.send(new HeadObjectCommand(object));
    expect(head.ContentType).toBe(mime);
  }
  expect(await images.readCommentAttachment(id)).toEqual(u8("private raster"));
  await images.removeCommentAttachment(id);
  await expect(images.readCommentAttachment(id)).rejects.toThrow();
});

live("rejects a path leaving the attachment namespace", async () => {
  await expect(attachments(openBucket()).readCommentAttachment("../sites/secret")).rejects.toThrow(/unsafe relative path/);
});

live("returns a zero-length slice for an empty object", async () => {
  const { site, storage } = tree();
  const file = [site, "ver_s3it_zero", "empty.txt"] as const;
  await storage.writeFileToVersion(...file, new Uint8Array());
  expect(await storage.readRange(...file, 0, 1023)).toEqual({ bytes: new Uint8Array(), total: 0 });
});

live("rejects a range past the end of a one-byte object", async () => {
  const { site, storage } = tree();
  const file = [site, "ver_s3it_zero", "one.txt"] as const;
  await storage.writeFileToVersion(...file, u8("x"));
  await expect(storage.readRange(...file, 5, 9)).rejects.toThrow();
});

live("measures and copies a tree with nested paths and spaces", async () => {
  const { site, storage } = tree();
  const source = [site, "ver_s3it_1"] as const;
  const copy = [site, "ver_s3it_2"] as const;
  const script = u8("console.log('cos')");
  const files = [
    { relpath: "index.html", bytes: u8("<h1>s3 hi</h1>") },
    { relpath: "assets/app.js", bytes: script },
    { relpath: "a b.txt", bytes: u8("space in name") },
  ];
  const names = ["a b.txt", "assets/app.js", "index.html"];
  expect((await storage.writeVersionFiles(...source, files)).fileCount).toBe(3);
  expect(await storage.measureVersion(...source)).toMatchObject({
    fileCount: 3, byteSize: files.reduce((sum, file) => sum + file.bytes.length, 0),
  });
  expect(await storage.list(...source)).toEqual(names);
  const versions = await storage.listStoredVersions();
  expect(versions.find(v => v.siteId === site && v.versionId === source[1])?.newestMtime).toBeGreaterThan(0);
  expect(await storage.stat(...source, "index.html")).toBe("file");
  expect(await storage.stat(...source, "assets")).toBe("directory");
  expect(await storage.stat(...source, "nope.txt")).toBe("missing");
  clearCache();
  for (let read = 0; read < 2; read++) expect(await storage.read(...source, "assets/app.js")).toEqual(script);

  await storage.copyVersionTree(...source, copy[1]);
  expect(await storage.list(...copy)).toEqual(names);
  expect(await storage.read(...copy, "a b.txt")).toEqual(u8("space in name"));
  await storage.removeVersion(...source);
  expect(await storage.stat(...source, "index.html")).toBe("missing");
  await storage.removeSite(site);
  expect(await storage.stat(...copy, "index.html")).toBe("missing");
});

live("refuses to read outside a website version", async () => {
  const { site, storage } = tree();
  await expect(storage.read(site, "ver_s3it_1", "../../../etc/passwd")).rejects.toThrow(/unsafe relative path/);
});

const paths = [".git/config", "node_modules/lib/style.css"];

live("preserves repository paths in package copies", async () => {
  const { site, storage } = tree("package");
  for (const path of paths) {
    await storage.writeFileToVersion(site, "ver_a", path, u8("data"));
    expect((await storage.readRange(site, "ver_a", path, 0, 1)).total).toBe(4);
  }
  await storage.copyVersionTree(site, "ver_a", "ver_b");
  expect(await storage.list(site, "ver_b")).toEqual(paths);
  expect(await storage.read(site, "ver_b", ".git/config")).toEqual(u8("data"));
});

live.each(paths)("website reads refuse the stored package file %s", async path => {
  const { site, storage } = tree("package");
  await storage.writeFileToVersion(site, "ver_a", path, u8("data"));
  await expect(remoteVersions().read(site, "ver_a", path)).rejects.toThrow(/unsafe relative path/);
});

live("rejects a write outside a package version", async () => {
  const { site, storage } = tree("package");
  await expect(storage.writeFileToVersion(site, "ver_b", "../escape", u8("x"))).rejects.toThrow(/unsafe relative path/);
});

live.each(["stream", "copy", "oversized write"])("invalidates cached bytes after a %s", async operation => {
  if (operation !== "stream") vi.stubEnv("RESLOPE_S3_CACHE_BYTES", "5");
  const { site, storage } = tree();
  const file = [site, "ver_retry", "part.bin"] as const;
  await storage.writeFileToVersion(...file, u8("first"));
  expect(await storage.read(...file)).toEqual(u8("first"));

  if (operation === "stream") {
    await storage.writeStreamToVersion(...file, new Blob(["second"]).stream());
  } else if (operation === "copy") {
    await storage.writeFileToVersion(site, "ver_source", file[2], u8("second"));
    await storage.copyVersionTree(site, "ver_source", file[1]);
  } else {
    await storage.writeFileToVersion(...file, u8("second"));
  }
  expect(await storage.read(...file)).toEqual(u8("second"));
});
