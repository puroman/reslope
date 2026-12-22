import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openBucket, remoteVersions } from "@/lib/storage/connect";
import { attachments, thumbnails } from "@/lib/storage/rules/assets";

beforeEach(() => {
  vi.stubEnv("RESLOPE_S3_ENDPOINT", "https://s3.example.test");
  vi.stubEnv("RESLOPE_S3_BUCKET", "b");
  vi.stubEnv("RESLOPE_S3_ACCESS_KEY_ID", "k");
  vi.stubEnv("RESLOPE_S3_SECRET_ACCESS_KEY", "s");
  vi.stubEnv("RESLOPE_S3_REGION", "auto");
});
afterEach(() => { vi.unstubAllEnvs(); });

type Command = { input: Record<string, unknown> };

function bucketWith(reply: (command: Command) => Promise<unknown>) {
  const bucket = openBucket();
  const send = vi.fn(reply);
  Object.assign(bucket.client, { send });
  return { bucket, send, storage: remoteVersions("website", bucket) };
}

function failure(name: string, message: string, httpStatusCode: number) {
  const error = Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });
  return bucketWith(async () => { throw error; }).storage;
}

it("treats a 416 from byte zero as an empty object", async () => {
  const store = failure("InvalidRange", "Range Not Satisfiable", 416);
  expect(await store.readRange("s", "v", "empty.txt", 0, 1023)).toEqual({ total: 0, bytes: new Uint8Array() });
});

it("propagates a 416 when the start is beyond the object", async () => {
  const store = failure("InvalidRange", "Range Not Satisfiable", 416);
  await expect(store.readRange("s", "v", "one.txt", 5, 9)).rejects.toThrow(/Range/);
});

it("propagates a 403 even at byte zero", async () => {
  const store = failure("AccessDenied", "Access Denied", 403);
  await expect(store.readRange("s", "v", "x.txt", 0, 9)).rejects.toThrow(/Access Denied/);
});

it("returns the requested bytes with the object length from Content-Range", async () => {
  const { storage, send } = bucketWith(async () => ({
    Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) },
    ContentRange: "bytes 0-2/12345",
  }));
  expect(await storage.readRange("s", "v", "x.txt", 0, 2)).toEqual({ bytes: new Uint8Array([1, 2, 3]), total: 12345 });
  expect(send.mock.calls[0][0].input.Range).toBe("bytes=0-2");
});

it.each(["image/png", "image/jpeg"] as const)("uploads %s with its normalized MIME type", async mime => {
  const { bucket, send } = bucketWith(async () => ({}));
  const bytes = new Uint8Array([1, 2, 3]);
  await attachments(bucket).writeCommentAttachment("cat_image", bytes, mime);
  expect(send.mock.calls[0][0].input).toMatchObject({
    Key: "comment-attachments/cat_image", ContentType: mime, Body: bytes,
  });
});

it("signs the original package for five minutes with a private download name", async () => {
  const path = ".artifact-package/original";
  const url = new URL(await remoteVersions("package").downloadUrl("s", "v", path, "资料.zip", "application/zip"));
  const params = url.searchParams;
  expect(url.pathname).toContain("sites/s/v/.artifact-package/original");
  expect(params.get("X-Amz-Signature")).toBeTruthy();
  expect(params.get("X-Amz-Expires")).toBe("300");
  expect(params.get("response-cache-control")).toBe("private, no-store");
  expect(params.get("response-content-disposition")).toBe("attachment; filename*=UTF-8''" + encodeURIComponent("资料.zip"));
});

it("refuses to sign a path outside the package", async () => {
  await expect(remoteVersions("package").downloadUrl("s", "v", "../escape", "x", "application/zip")).rejects.toThrow(/unsafe relative path/);
});

it("uses the private thumbnail slot and distinguishes both older deletion paths", async () => {
  const bytes = new Uint8Array([1]);
  const { bucket, send } = bucketWith(async () => ({ Body: { transformToByteArray: async () => bytes } }));
  const images = thumbnails(bucket);
  await images.writeThumbnail("site_test", bytes, "image/webp", true);
  expect(await images.readThumbnail("site_test", true)).toEqual(bytes);
  await images.removeThumbnail("site_test", true);
  await images.removeThumbnail("site_test");
  await images.removeThumbnail("site_test", "legacy-data");

  const key = "thumbnails/data-v2/site_test";
  expect(send.mock.calls.map(([cmd]) => [cmd.constructor.name, cmd.input.Key])).toEqual([
    ["PutObjectCommand", key], ["GetObjectCommand", key], ["DeleteObjectCommand", key],
    ["DeleteObjectCommand", "thumbnails/site_test"], ["DeleteObjectCommand", "thumbnails/data/site_test"],
  ]);
  const put = send.mock.calls[0][0].input;
  expect(put.CacheControl).toBe("private, no-store");
  expect(put).not.toHaveProperty("ACL");
});

it("rejects a thumbnail deletion outside its slot", async () => {
  const { bucket, send } = bucketWith(async () => ({}));
  await expect(thumbnails(bucket).removeThumbnail("../escape", true)).rejects.toThrow(/unsafe relative path/);
  expect(send).not.toHaveBeenCalled();
});

it("aborts the multipart upload on disconnect", async () => {
  const { storage, send } = bucketWith(async () => ({ UploadId: "part-1" }));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.error(new Error("client disconnected")); },
  });
  await expect(storage.writeStreamToVersion("site", "version", "file", stream)).rejects.toThrow("client disconnected");
  expect(send.mock.calls.map(([cmd]) => cmd.constructor.name)).toEqual([
    "CreateMultipartUploadCommand", "AbortMultipartUploadCommand",
  ]);
  expect(send.mock.calls[1][0].input.UploadId).toBe("part-1");
});

it("waits for the other write to settle before cleaning a failed batch", async () => {
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const key = "sites/site/version/first";
  const events: string[] = [];
  const { storage } = bucketWith(async cmd => {
    switch (cmd.constructor.name) {
      case "PutObjectCommand":
        if (cmd.input.Key !== key) {
          events.push("failed");
          throw new Error("upload failed");
        }
        await first;
        events.push("finished");
        return {};
      case "ListObjectsV2Command":
        events.push("listed");
        return { Contents: [{ Key: key }] };
      case "DeleteObjectCommand":
        events.push("deleted");
        return {};
      default: throw new Error("Unexpected S3 command");
    }
  });
  const files = ["first", "second"].map(relpath => ({ relpath, bytes: new Uint8Array() }));
  const result = storage.writeVersionFiles("site", "version", files);
  await new Promise(resolve => setImmediate(resolve));
  expect(events).toEqual(["failed"]);
  release();
  await expect(result).rejects.toThrow("upload failed");
  expect(events).toEqual(["failed", "finished", "listed", "deleted"]);
});
