import { zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { POST as begin } from "@/lib/application/uploads";
import { PUT as receive } from "@/lib/application/upload-chunk";
import { POST as commit } from "@/lib/application/upload-commit";
import { GET as progress } from "@/lib/application/upload-status";
import { rbacQuery } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import { getUploadSessionRow, listUploadSessionsForTarget } from "@/lib/db-uploads";
import { assembleArchive, cancelUpload, writeFileChunk } from "@/lib/mcp/files";
import { runNextPackageJob } from "@/lib/package-jobs";
import { getPublisher, getStorage, getUploads } from "@/lib/storage";

const root = "http://localhost";
const headers = { authorization: "Bearer chunk-test", "content-type": "application/json" };
function archive() {
  const files = { "index.html": Buffer.from("<h1>Chunked</h1>"), "nested/data.txt": Buffer.from("data") };
  return Buffer.from(zipSync(files));
}

beforeEach(async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "chunk-test");
  await rbacQuery("DELETE FROM package_jobs");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function upload() {
  const address = root + "/api/v1/uploads";
  const body = JSON.stringify({ package: { source: "archive", name: "test.zip" } });
  const created = await begin(new Request(address, { method: "POST", headers, body }));
  expect(created.status).toBe(201);
  const { versionId: id } = await created.json() as { versionId: string };
  const context = { params: Promise.resolve({ versionId: id }) };
  const base = address + "/" + id;
  return {
    id,
    parent: async () => (await getUploadSessionRow(id))!,
    parts: (owner: string) => listUploadSessionsForTarget("mcp-parts:" + owner, id),
    async status() {
      const result = await progress(new Request(root, { headers }), context);
      return result.json();
    },
    put(index: number, data: Buffer, last = false, credentials = headers) {
      const url = base + "/chunks?index=" + index + "&final=" + Number(last);
      return receive(new Request(url, { method: "PUT", headers: credentials, body: new Uint8Array(data) }), context);
    },
    submit() {
      const request = new Request(base + "/commit?async=1", { method: "POST", headers, body: "{}" });
      return commit(request, context);
    },
  };
}

async function expectStatus(response: Promise<Response>, expected: number) {
  const result = await response;
  expect(result.status).toBe(expected);
  return result;
}

describe("Receipts before assembly", () => {
  it.each([
    { index: 0, data: "different", code: "chunk_mismatch" },
    { index: 2, data: "skip", code: "chunk_index" },
  ])("refuses $code without advancing the next index", async ({ index, data, code }) => {
    const session = await upload();
    const first = await expectStatus(session.put(0, archive().subarray(0, 40)), 200);
    expect(await first.json()).toMatchObject({ path: "original", complete: false, bytes: 40, nextIndex: 1 });
    await expectStatus(session.put(index, Buffer.from(data)), 409);
    const request = new Request(root + "/mcp", { headers });
    await expect(writeFileChunk(request, session.id, "original", index, Buffer.from(data).toString("base64"), false))
      .rejects.toMatchObject({ statusCode: 409, data: { code, nextIndex: 1, retryable: false } });
    expect((await session.status()).partialFiles[0].nextIndex).toBe(1);
  });

  it("will not enqueue an unsealed archive", async () => {
    const session = await upload();
    await expectStatus(session.put(0, archive().subarray(0, 40)), 200);
    await expectStatus(session.submit(), 400);
  });

  it("hides the session from a stranger", async () => {
    const session = await upload();
    await expectStatus(session.put(0, Buffer.from("x"), false, { ...headers, authorization: "Bearer stranger" }), 404);
  });

  it("refuses a single request one byte over four MiB", async () => {
    const session = await upload();
    await expectStatus(session.put(0, Buffer.alloc(4 * 1024 * 1024 + 1)), 413);
  });

  it("refuses five bytes against a configured four-byte archive limit", async () => {
    const session = await upload();
    vi.stubEnv("RESLOPE_ARCHIVE_MAX_BYTES", "4");
    await expectStatus(session.put(0, Buffer.from("12345")), 400);
  });

  it("rejects a different path after accepting exactly the limit and cancels the entire session", async () => {
    const session = await upload();
    await expectStatus(session.put(0, Buffer.from("x"), false, { ...headers, authorization: "Bearer stranger" }), 404);
    await expectStatus(session.put(0, Buffer.alloc(4 * 1024 * 1024 + 1)), 413);
    vi.stubEnv("RESLOPE_ARCHIVE_MAX_BYTES", "4");
    await expectStatus(session.put(0, Buffer.from("12345")), 400);
    await expectStatus(session.put(0, Buffer.from("1234")), 200);
    await expect(writeFileChunk(new Request(root, { headers }), session.id, "../original", 1, "", true)).rejects.toThrow();
    const parent = await session.parent();
    await cancelUpload(new Request(root, { headers }), session.id);
    expect(await getUploadSessionRow(session.id)).toBeNull();
    expect(await session.parts(parent.ownerKey)).toHaveLength(0);
  });

  it("concurrent writers leave one receipt even if both requests succeed", async () => {
    const session = await upload();
    const send = () => session.put(0, archive(), true);
    const replies = await Promise.all([send(), send()]);
    const codes = replies.map(reply => reply.status);
    expect(codes).toContain(200);
    for (const code of codes) expect([200, 409]).toContain(code);
    expect((await session.status()).partialFiles[0].nextIndex).toBe(1);
  });
});

describe.skipIf(process.env.ARCHIVE_INTEGRATION !== "1")("Publishing and exporting the original archive", () => {
  it("replays both receipts, rejects writes after submission and streams the exact bytes until access changes", async () => {
    const session = await upload();
    const bytes = archive();
    const first = bytes.subarray(0, 40), rest = bytes.subarray(40);
    await expectStatus(session.put(0, first), 200);
    await expectStatus(session.put(0, first), 200);
    await expectStatus(session.put(0, Buffer.from("different")), 409);
    await expectStatus(session.put(2, Buffer.from("skip")), 409);
    await expectStatus(session.submit(), 400);
    await expectStatus(session.put(1, rest, true), 200);
    await expectStatus(session.put(1, rest, true), 200);
    expect((await session.parent()).files).toHaveLength(0);
    const before = await session.status();
    expect(before.status).toBe("uploading");
    expect(before.partialFiles[0]).toMatchObject({
      path: "original", bytes: bytes.length, nextIndex: 2, sealed: true, finalized: false,
    });
    expect(before.partialFiles[0].chunks[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    await expectStatus(session.submit(), 202);
    await expectStatus(session.put(1, rest, true), 409);
    const parent = await session.parent();
    await runNextPackageJob();
    const job = await session.status();
    expect(job.status, JSON.stringify(job)).toBe("completed");
    const storage = getStorage("package");
    expect(Buffer.from(await storage.read(parent.siteId, session.id, PACKAGE_ORIGINAL))).toEqual(bytes);
    expect(await session.parts(parent.ownerKey)).toHaveLength(0);
    await expectStatus(session.submit(), 200);

    const { GET } = await import("@/lib/application/export");
    const slug = job.result.slug;
    const url = root + "/api/v1/artifacts/" + slug + "/export";
    const download = (request: Request) => GET(request, { params: Promise.resolve({ slug }) });
    const read = vi.spyOn(storage, "read").mockRejectedValue(new Error("Whole-file buffering is forbidden"));
    const file = await expectStatus(download(new Request(url, { headers })), 200);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
    expect(read).not.toHaveBeenCalled();
    await expectStatus(download(new Request(url)), 200);
    await rbacQuery("UPDATE sites SET visibility='private' WHERE slug=$1", [slug]);
    await expectStatus(download(new Request(url)), 404);
  });

  it("anonymous export stops when a public archive becomes private", async () => {
    const session = await upload();
    await expectStatus(session.put(0, archive(), true), 200);
    await expectStatus(session.submit(), 202);
    await runNextPackageJob();
    const { slug } = (await session.status()).result;
    const { GET } = await import("@/lib/application/export");
    const url = root + "/api/v1/artifacts/" + slug + "/export";
    const anonymous = () => GET(new Request(url), { params: Promise.resolve({ slug }) });
    await expectStatus(anonymous(), 200);
    await rbacQuery("UPDATE sites SET visibility='private' WHERE slug=$1", [slug]);
    await expectStatus(anonymous(), 404);
  });

  it("a queued job owns the sealed data even on an identical retry", async () => {
    const session = await upload();
    const data = archive();
    await expectStatus(session.put(0, data, true), 200);
    await expectStatus(session.submit(), 202);
    await expectStatus(session.put(0, data, true), 409);
  });

  it("the MCP reply confirms completion before the worker creates the version", async () => {
    const session = await upload();
    const request = new Request(root + "/mcp", { headers });
    const receipt = await writeFileChunk(request, session.id, "original", 0, archive().toString("base64"), true);
    expect(receipt).toMatchObject({ complete: true });
    expect((await session.parent()).files).toHaveLength(0);
    await expectStatus(session.submit(), 202);
    await runNextPackageJob();
    expect(await getVersion(session.id)).toBeTruthy();
  });

  it("a worker retries assembly from retained parts after a temporary outage", async () => {
    const session = await upload();
    await expectStatus(session.put(0, archive(), true), 200);
    await expectStatus(session.submit(), 202);
    const write = vi.spyOn(getUploads("package"), "writeStreamToVersion")
      .mockRejectedValueOnce(new Error("temporary storage outage"));
    await runNextPackageJob();
    expect(write).toHaveBeenCalledOnce();
    write.mockRestore();
    expect(await getVersion(session.id)).toBeNull();
    await rbacQuery("UPDATE package_jobs SET available_at=0 WHERE version_id=$1", [session.id]);
    await runNextPackageJob();
    expect(await getVersion(session.id)).toBeTruthy();
  });

  it("a whole archive can be repeated but cannot switch to chunks", async () => {
    const { PUT } = await import("@/lib/application/upload-file");
    const session = await upload();
    function whole() {
      const request = new Request(root, { method: "PUT", headers, body: new Uint8Array(archive()) });
      return PUT(request, { params: Promise.resolve({ versionId: session.id, relpath: ["original"] }) });
    }
    await expectStatus(whole(), 200);
    await expectStatus(whole(), 200);
    await expectStatus(session.put(0, archive(), true), 400);
    await expectStatus(session.submit(), 202);
    await runNextPackageJob();
    expect(await getVersion(session.id)).toBeTruthy();
  });
});

it("a damaged part fails permanently without publishing a version", async () => {
  const session = await upload();
  await expectStatus(session.put(0, archive(), true), 200);
  const parent = await session.parent();
  const [part] = await session.parts(parent.ownerKey);
  const replacement = { relpath: part.files[0].relpath, bytes: Buffer.from("damaged") };
  await getPublisher().writeVersionFiles(part.siteId, part.versionId, [replacement]);
  await expectStatus(session.submit(), 202);
  await runNextPackageJob();
  const job = await session.status();
  expect(job).toMatchObject({ status: "failed", retryable: false });
  expect(job.error).toContain("integrity");
  expect(await getVersion(session.id)).toBeNull();
});

async function bucketWithOneFailedWrite() {
  const settings = {
    ENDPOINT: "https://s3.example.test", BUCKET: "b", ACCESS_KEY_ID: "k", SECRET_ACCESS_KEY: "s", REGION: "auto",
  };
  for (const [key, value] of Object.entries(settings)) vi.stubEnv("RESLOPE_S3_" + key, value);
  const { openBucket, remoteVersions } = await import("@/lib/storage/connect");
  const bucket = openBucket();
  const remote = remoteVersions("website", bucket);
  const objects = new Map<string, Uint8Array>();
  const operations: string[] = [];
  let attempts = 0;
  type Command = { constructor: { name: string }; input: Record<string, unknown> };
  async function send(command: Command) {
    const key = String(command.input.Key);
    operations.push(command.constructor.name);
    switch (command.constructor.name) {
      case "PutObjectCommand":
        if (++attempts === 2) throw new Error("temporary S3 failure");
        objects.set(key, command.input.Body as Uint8Array);
        return {};
      case "ListObjectsV2Command":
        return { Contents: Array.from(objects.keys(), Key => ({ Key })) };
      case "DeleteObjectCommand":
        objects.delete(key);
        return {};
      default:
        throw new Error("Unexpected S3 operation");
    }
  }
  Object.assign(bucket, { client: { send } });
  const local = getPublisher();
  vi.spyOn(local, "writeFileToVersion").mockImplementation(remote.writeFileToVersion.bind(remote));
  vi.spyOn(local, "writeVersionFiles").mockImplementation(remote.writeVersionFiles.bind(remote));
  return { local, remote, objects, operations };
}

it("keeps the first object, records the failed second write and assembles in order on retry", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const { local, remote, objects, operations } = await bucketWithOneFailedWrite();
  const session = await upload();
  await expectStatus(session.put(0, Buffer.from("first")), 200);
  const second = () => session.put(1, Buffer.from("second"), true);
  await expectStatus(second(), 500);
  expect(objects.size).toBe(1);
  const timings = log.mock.calls.flatMap(([label, line]) => label === "[upload-timing]" ? [JSON.parse(String(line))] : []);
  const failure = timings.find(event => event.status === 500);
  expect(failure.calls.cos_attempts).toBe(1);
  expect(failure.timingsMs).toHaveProperty("cos");
  expect(failure.timingsMs).toHaveProperty("db");

  await expectStatus(second(), 200);
  const read = vi.spyOn(local, "read").mockImplementation(remote.read.bind(remote));
  const parent = await session.parent();
  await assembleArchive(parent);
  read.mockRestore();
  const saved = await getStorage("package").read(parent.siteId, session.id, PACKAGE_ORIGINAL);
  expect(Buffer.from(saved).toString()).toBe("firstsecond");
  expect(operations).not.toContain("DeleteObjectCommand");
});
