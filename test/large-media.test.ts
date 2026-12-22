import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/lib/api-http";
import * as uploads from "@/lib/db-uploads";
import { getCurrentVersion, getSiteBySlug } from "@/lib/db-sites";
import { servePreviewFile } from "@/lib/preview";
import { createSite } from "@/lib/sites";
import { getUploads } from "@/lib/storage";
import {
  assertSessionRoom, beginUploadedFile, createUploadSession, discardUploadSession, getUploadSession,
  recordUploadedFile, resetUploadSessionsForTests, sweepExpiredSessions, UPLOAD_SESSION_TTL_MS,
} from "@/lib/upload-session";
import { parseRangeHeader, type ServedFile } from "@/lib/viewing/files";

const MiB = 1024 * 1024;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await resetUploadSessionsForTests();
});

describe("Byte positions", () => {
  it.each([
    ["bytes=0-499", 10_000, 0, 499],
    ["bytes=500-999", 10_000, 500, 999],
    ["bytes=1000-", 5000, 1000, 4999],
    ["bytes=-500", 10_000, 9500, 9999],
    ["bytes=0-", 300 * MiB, 0, 8 * MiB - 1],
  ] as const)("maps %s to inclusive offsets within %i bytes", (range, length, start, end) => {
    expect(parseRangeHeader(range, length)).toEqual({ start, end });
  });

  it.each(["bytes=99999-", "bytes=500-100"])("refuses %s for a 1000-byte file", range => {
    expect(parseRangeHeader(range, 1000)).toBe("unsatisfiable");
  });

  it.each([null, "bytes=abc", "items=0-1"])("ignores %s for a regular read", header => {
    expect(parseRangeHeader(header, 100)).toBeNull();
  });
});

function stream(bytes: Uint8Array) {
  const chunk = 64 * 1024;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunk));
      offset += chunk;
    },
  });
}

describe("Streaming to storage", () => {
  it("counts the final short chunk in the receipt and on disk", async () => {
    const file = ["site_stream", "ver_stream", "media/clip.mp4"] as const;
    const data = new Uint8Array(300 * 1024).fill(7);
    expect(await getUploads().writeStreamToVersion(...file, stream(data))).toBe(data.length);
    expect(await getUploads().sizeOf(...file)).toBe(data.length);
  });

  it("returns the first and last 100 bytes at their original offsets", async () => {
    const file = ["site_range", "ver_range", "v.mp4"] as const;
    const data = Uint8Array.from({ length: 100_000 }, (_, i) => i % 251);
    await getUploads().writeStreamToVersion(...file, stream(data));
    for (const start of [0, 99_900]) {
      const { bytes, total } = await getUploads().readRange(...file, start, start + 99);
      expect(total).toBe(100_000);
      expect([...bytes]).toEqual([...data.slice(start, start + 100)]);
    }
  });

  it("rejects a 200 KiB stream under a 64 KiB file cap", async () => {
    vi.stubEnv("RESLOPE_MAX_FILE_BYTES", String(64 * 1024));
    const body = stream(new Uint8Array(200 * 1024));
    await expect(getUploads().writeStreamToVersion("site_cap", "ver_cap", "big.bin", body)).rejects.toThrow(/too large/i);
  });
});

const startUpload = () => createUploadSession({ ownerKey: "a:test" });
type Session = Awaited<ReturnType<typeof startUpload>>;
async function snapshot({ versionId }: Session) {
  const copy = await getUploadSession(versionId);
  if (!copy) throw new Error("Missing upload");
  return copy;
}

describe("Upload receipts", () => {
  it("checks incoming bytes against the remaining budget", async () => {
    vi.stubEnv("RESLOPE_MAX_BYTES", "1000");
    const session = await createUploadSession({ title: "t", ownerKey: "a:test" });
    await recordUploadedFile(session, "a.bin", 600);
    expect(() => assertSessionRoom(session, 300)).not.toThrow();
    expect(() => assertSessionRoom(session, 500)).toThrow(/exceeds the limit/);
  });

  it("refuses a third file at a two-file limit", async () => {
    vi.stubEnv("RESLOPE_MAX_FILES", "2");
    const session = await startUpload();
    for (const name of ["a", "b"]) await recordUploadedFile(session, name, 1);
    expect(() => assertSessionRoom(session, 1)).toThrow(/Too many files/);
  });

  it("replaces the old size in memory and in the database", async () => {
    const session = await startUpload();
    for (const size of [100, 250]) await recordUploadedFile(session, "a.bin", size);
    expect(session.files).toEqual([{ relpath: "a.bin", bytes: 250 }]);
    expect((await snapshot(session)).files).toEqual(session.files);
  });

  it("accepts a replacement exactly at both limits", async () => {
    vi.stubEnv("RESLOPE_MAX_BYTES", "200");
    vi.stubEnv("RESLOPE_MAX_FILES", "1");
    const session = await startUpload();
    await recordUploadedFile(session, "a.bin", 100, "old-hash");
    await recordUploadedFile(session, "a.bin", 200, "new-hash");
    expect((await snapshot(session)).files).toEqual([{ relpath: "a.bin", bytes: 200, sha256: "new-hash" }]);
  });

  it("merges parallel receipts including both digests", async () => {
    const session = await startUpload();
    const files = [
      { relpath: "index.html", bytes: 100, sha256: "root-hash" },
      { relpath: "nested/index.html", bytes: 200, sha256: "nested-hash" },
    ];
    const copies = await Promise.all([snapshot(session), snapshot(session)]);
    await Promise.all(files.map((f, i) => recordUploadedFile(copies[i], f.relpath, f.bytes, f.sha256)));
    const saved = await snapshot(session);
    expect(saved.files).toHaveLength(2);
    expect(saved.files).toEqual(expect.arrayContaining(files));
  });

  it("removes two receipts concurrently without losing a later file", async () => {
    const session = await startUpload();
    await recordUploadedFile(session, "a.bin", 100, "a-hash");
    await recordUploadedFile(session, "b.bin", 200, "b-hash");
    const a = await snapshot(session), b = await snapshot(session);
    await recordUploadedFile(session, "index.html", 300, "root-hash");
    await Promise.all([beginUploadedFile(a, "a.bin"), beginUploadedFile(b, "b.bin")]);
    expect((await snapshot(session)).files).toEqual([{ relpath: "index.html", bytes: 300, sha256: "root-hash" }]);
  });

  it("withdraws a receipt even when the caller has never seen it", async () => {
    const session = await startUpload();
    const before = await snapshot(session);
    await recordUploadedFile(session, "a.bin", 100, "a-hash");
    await beginUploadedFile(before, "a.bin");
    expect((await snapshot(session)).files).toEqual([]);
  });
});

describe.each([["RESLOPE_MAX_BYTES", "1000"], ["RESLOPE_MAX_FILES", "1"]])("%s at %s", (name, value) => {
  beforeEach(() => { vi.stubEnv(name, value); });

  it("refuses one of two concurrent files that fit separately", async () => {
    const session = await startUpload();
    const a = await snapshot(session), b = await snapshot(session);
    const results = await Promise.allSettled([
      recordUploadedFile(a, "a.bin", 600), recordUploadedFile(b, "b.bin", 600),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toMatchObject([{ reason: { statusCode: 400 } }]);
    expect((await snapshot(session)).files).toHaveLength(1);
  });

  it("rechecks a stale refusal after space becomes available", async () => {
    const session = await startUpload();
    await recordUploadedFile(session, "old.bin", 600, "old-hash");
    const full = await snapshot(session);
    await beginUploadedFile(session, "old.bin");
    await recordUploadedFile(full, "index.html", 600, "new-hash");
    expect((await snapshot(session)).files).toEqual([{ relpath: "index.html", bytes: 600, sha256: "new-hash" }]);
  });
});

describe.each(["record", "begin"])("When a %s races another writer", operation => {
  function change(session: Session, replacement: boolean) {
    if (operation === "begin") return beginUploadedFile(session, "a.bin");
    return replacement
      ? recordUploadedFile(session, "a.bin", 200, "replacement-hash")
      : recordUploadedFile(session, "a.bin", 100);
  }

  it("reports 404 after discard", async () => {
    const session = await startUpload();
    await discardUploadSession(session.versionId);
    await expect(change(session, false)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns a retryable 409 after 16 conflicts and keeps the original receipt", async () => {
    const session = await startUpload();
    await recordUploadedFile(session, "a.bin", 100, "original-hash");
    const swap = vi.spyOn(uploads, "compareUploadSessionFiles").mockResolvedValue(false);
    const error = await change(session, true).catch(e => e);

    expect(swap).toHaveBeenCalledTimes(16);
    expect(error).toMatchObject({ statusCode: 409, code: "upload_conflict" });
    const response = errorResponse(error);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: error.message, code: "upload_conflict", retryable: true });
    expect(session.files).toEqual([{ relpath: "a.bin", bytes: 100, sha256: "original-hash" }]);
    expect((await snapshot(session)).files).toEqual(session.files);
  });
});

describe("Session lifetime", () => {
  it("persists the owner across independent reads", async () => {
    const session = await createUploadSession({ title: "跨副本", ownerKey: "u:alice" });
    expect(await snapshot(session)).toMatchObject({ versionId: session.versionId, ownerKey: "u:alice", title: "跨副本" });
  });

  it("hides the session from a different owner with the same version ID", async () => {
    const { versionId } = await createUploadSession({ ownerKey: "u:alice" });
    expect(await getUploadSession(versionId, "u:mallory")).toBeNull();
    expect(await getUploadSession(versionId, "u:alice")).not.toBeNull();
  });

  it.each([["x.bin", 1024, "discard"], ["y.bin", 512, "expiry"]] as const)(
    "reclaims %s and all %i bytes after %s", async (name, size, cause) => {
      const { siteId, versionId } = await startUpload();
      const file = [siteId, versionId, name] as const;
      await getUploads().writeStreamToVersion(...file, stream(new Uint8Array(size)));
      expect(await getUploads().sizeOf(...file)).toBe(size);
      if (cause === "discard") await discardUploadSession(versionId);
      else expect(await sweepExpiredSessions(Date.now() + UPLOAD_SESSION_TTL_MS + 1)).toBe(1);
      expect(await getUploadSession(versionId)).toBeNull();
      expect(await getUploads().sizeOf(...file)).toBeNull();
    },
  );
});

const readBody = async ({ body }: ServedFile) => new Uint8Array(await new Response(body as BodyInit).arrayBuffer());

describe("Media playback", () => {
  const clip = new Uint8Array(3 * MiB);
  for (let i = 0; i < clip.length; i += 997) clip[i] = 42;
  let slug: string;
  beforeEach(async () => {
    const { site, version } = await createSite({ mode: "paste", html: "<title>M</title><body>page</body>" });
    slug = site.slug;
    await getUploads().writeStreamToVersion(site.id, version.id, "clip.mp4", stream(clip));
  });

  it.each([
    ["bytes=0-1023", "0-1023", 1024],
    ["bytes=0-1", "0-1", 2],
    ["bytes=2097152-", "2097152-3145727", MiB],
  ] as const)("serves the requested slice for %s", async (range, offsets, length) => {
    const response = await servePreviewFile(slug, ["clip.mp4"], { range });
    expect(response.status).toBe(206);
    expect(response.headers).toMatchObject({
      "accept-ranges": "bytes", "content-range": `bytes ${offsets}/3145728`, "content-length": String(length),
    });
    expect(response.body).toBeInstanceOf(Uint8Array);
    expect(response.body).toHaveLength(length);
  });

  it("reports the true total on a seek beyond the end", async () => {
    const response = await servePreviewFile(slug, ["clip.mp4"], { range: "bytes=99999999-" });
    expect(response.status).toBe(416);
    expect(response.headers["content-range"]).toBe("bytes */3145728");
  });

  describe("Video validators", () => {
    const digest = "a".repeat(64);
    const etag = '"' + digest + '"';
    beforeEach(() => {
      const storage = getUploads();
      storage.fileDigest = async () => digest;
      return () => { delete storage.fileDigest; };
    });

    it("honors a matching strong If-Range", async () => {
      const response = await servePreviewFile(slug, ["clip.mp4"], { range: "bytes=512-1023", ifRange: etag, ifNoneMatch: null });
      expect(response.status).toBe(206);
      expect(response.headers).toMatchObject({ etag, "content-range": "bytes 512-1023/3145728" });
    });

    it("returns 304 before evaluating an invalid range", async () => {
      const response = await servePreviewFile(slug, ["clip.mp4"], {
        range: "bytes=99999999-", ifRange: null, ifNoneMatch: "W/" + etag,
      });
      expect(response.status).toBe(304);
      expect(response.body).toBe("");
    });

    it.each(['"old"', "W/" + etag])("sends the whole video for If-Range %s", async ifRange => {
      const response = await servePreviewFile(slug, ["clip.mp4"], { range: "bytes=0-1", ifRange, ifNoneMatch: null });
      expect(response.status).toBe(200);
      expect(response.headers["content-range"]).toBeUndefined();
      expect(await readBody(response)).toHaveLength(3145728);
    });
  });

  it("streams a bare video in three one-MiB reads starting at the first pull", async () => {
    const storage = getUploads();
    const whole = vi.spyOn(storage, "read");
    const ranges = vi.spyOn(storage, "readRange");
    const response = await servePreviewFile(slug, ["clip.mp4"]);
    expect(ranges).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers["content-range"]).toBeUndefined();
    expect(response.headers).toMatchObject({
      "content-length": "3145728", "content-type": "video/mp4", "accept-ranges": "bytes",
    });
    const bytes = await readBody(response);
    expect(bytes.byteLength).toBe(3 * MiB);
    expect([bytes[0], bytes[997 * 3000], bytes[1]]).toEqual([42, 42, 0]);
    expect(whole).not.toHaveBeenCalled();
    expect(ranges.mock.calls.map(args => args.slice(3, 5))).toEqual([
      [0, MiB - 1], [MiB, 2 * MiB - 1], [2 * MiB, 3 * MiB - 1],
    ]);
  });

  it("advertises PDF ranges on the initial whole response", async () => {
    const site = await getSiteBySlug(slug);
    const version = await getCurrentVersion(slug);
    await getUploads().writeStreamToVersion(site!.id, version!.id, "doc.pdf", stream(new Uint8Array(2 * MiB)));
    const bare = await servePreviewFile(slug, ["doc.pdf"]);
    expect(bare.status).toBe(200);
    expect(bare.headers["accept-ranges"]).toBe("bytes");
    expect((await servePreviewFile(slug, ["doc.pdf"], { range: "bytes=0-99" })).status).toBe(206);
  });

  it("ignores range requests for the HTML entry page", async () => {
    const response = await servePreviewFile(slug, undefined, { range: "bytes=0-10" });
    expect(response.status).toBe(200);
    expect(response.headers["accept-ranges"]).toBeUndefined();
  });
});
