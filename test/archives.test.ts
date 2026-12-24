import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as publish } from "@/lib/application/site-collection";
import { PUT as putFile } from "@/lib/application/upload-file";
import { POST as openUpload } from "@/lib/application/uploads";
import { readArchive } from "@/lib/archives/reader-output";
import { unzip } from "@/lib/archives/zip";
import { limits } from "@/lib/config";
import { preparePackage } from "@/lib/package-processing";
import { createSite, editSite } from "@/lib/sites";
import { getUploads } from "@/lib/storage";
import { createUploadSession, recordUploadedFile } from "@/lib/upload-session";
import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { testAudit, u8 } from "./helpers";
import { tarFixture } from "./tar-fixture";
import { zipFixture, type ZipEntry } from "./zip-fixture";

const origin = "http://localhost";
const token = { authorization: "Bearer archives-test" };
const page = { name: "index.html", content: "<title>Home</title>" };
/** What Finder puts next to every file it compresses. */
const macJunk = [".DS_Store", "__MACOSX/._index.html", "__MACOSX/._style.css", "__MACOSX/a/._b", "__MACOSX/a/._c"].map(name => ({ name, content: "junk" }));
const latin1 = (name: string) => Buffer.from(name, "latin1");

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function website(bytes: Uint8Array): Promise<{ status: number; body: { error: string; slug: string } }> {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "archives-test");
  const form = new FormData();
  form.set("mode", "zip");
  form.set("file", new Blob([new Uint8Array(bytes)]), "site.zip");
  const response = await publish(new Request(`${origin}/api/v1/artifacts`, { method: "POST", headers: token, body: form }));
  return { status: response.status, body: await response.json() };
}
async function pack(bytes: Uint8Array, name: string) {
  const session = await createUploadSession({ ownerKey: "a:archives", packageOptions: { source: "archive", name } });
  await getUploads().writeFileToVersion(session.siteId, session.versionId, PACKAGE_ORIGINAL, bytes);
  await recordUploadedFile(session, PACKAGE_ORIGINAL, bytes.length, createHash("sha256").update(bytes).digest("hex"));
  return session;
}

/** Both readers must refuse the archive as the sender's problem, and say what is wrong. */
const refused: [string, ZipEntry[], RegExp][] = [
  ["a damaged file", [page, { name: "data.txt", content: "changed", crc: 1 }], /data\.txt|corrupt/i],
  ["a damaged stored file", [page, { name: "data.txt", content: "changed", crc: 1, stored: true }], /data\.txt|corrupt/i],
  ["a file and a folder with one name", [page, { name: "a", content: "file" }, { name: "a/b", content: "nested" }], /collision.*a/i],
  ["a folder and a file with one name", [page, { name: "a/b", content: "nested" }, { name: "a", content: "file" }], /collision.*a/i],
  ["one path twice", [page, { name: "a.txt", content: "1" }, { name: "a.txt", content: "2" }], /duplicate.*a\.txt/i],
  ["one path in two Unicode forms", [page, { name: "é.txt", content: "1" }, { name: "e\u0301.txt", content: "2" }], /duplicate/i],
  ["a symbolic link", [page, { name: "link", content: "/etc/passwd", mode: 0o120777 }], /link/i],
  ["an encrypted file", [page, { name: "secret.txt", content: "x", flags: 1 }], /encrypted/i],
  ["a name that is not UTF-8", [page, { name: latin1("café.txt"), content: "x" }], /UTF-8/],
  ["a path outside the folder", [page, { name: "../evil.html", content: "x" }], /path/i],
  ["an absolute path", [page, { name: "/etc/evil.html", content: "x" }], /path/i],
  ["a path outside the folder with Windows separators", [page, { name: "a\\..\\..\\evil.html", content: "x" }], /path/i],
];

describe("a ZIP published as a website", () => {
  it.each(refused)("is refused with %s", async (_, entries, reason) => {
    const { status, body } = await website(zipFixture(entries));
    expect({ status, error: body.error }).toEqual({ status: 400, error: expect.stringMatching(reason) });
  });

  it("does not count the files that macOS adds", async () => {
    vi.stubEnv("RESLOPE_MAX_FILES", "2");
    expect(await website(zipFixture([page, ...macJunk, { name: "style.css" }]))).toMatchObject({ status: 200 });
  });

  it("opens an archive made with Windows separators", async () => {
    const { status } = await website(zipFixture([{ name: "site\\" }, { name: "site\\index.html", content: "x" }, { name: "site\\css\\a.css" }]));
    expect(status).toBe(200);
  });
});

describe.skipIf(process.env.ARCHIVE_INTEGRATION !== "1")("an archive published as a package", () => {
  it.each(refused)("is refused with %s", async (_, entries, reason) => {
    await expect(preparePackage(await pack(zipFixture(entries), "test.zip"))).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(reason) });
  });

  it("is refused when a TAR name is not UTF-8", async () => {
    const tar = tarFixture([{ name: "caf_.txt", content: "x" }]);
    tar[3] = 0xe9;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : tar[i];
    tar.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
    await expect(preparePackage(await pack(tar, "test.tar"))).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/UTF-8/) });
  });

  it("does not count the files that macOS adds", async () => {
    vi.stubEnv("RESLOPE_MAX_FILES", "2");
    const meta = await preparePackage(await pack(zipFixture([page, ...macJunk, { name: "style.css" }]), "mac.zip"));
    expect(meta.files.map(file => file.path)).toEqual(["index.html", "style.css"]);
    expect(meta.ignored).toHaveLength(macJunk.length);
  });

  it("stops at the first file over the limit, before it reads the rest", async () => {
    vi.stubEnv("RESLOPE_MAX_FILES", "2");
    const archive = zipFixture([page, { name: "a.txt" }, { name: "b.txt" }, { name: "damaged.txt", content: "changed", crc: 1 }]);
    await expect(preparePackage(await pack(archive, "many.zip"))).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/too many files/i) });
  });

  it("explains a file that breaks off, instead of blaming the reader", async () => {
    const tar = tarFixture([{ name: "big.txt", content: "x".repeat(4000) }]).subarray(0, 2048);
    await expect(preparePackage(await pack(tar, "cut.tar"))).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/corrupt/i) });
  });

  it("gives the same tree when an interrupted extraction runs again", async () => {
    const session = await pack(zipFixture([page, { name: "a/b.txt", content: "b" }, { name: "c.txt", content: "c" }]), "again.zip");
    const storage = getUploads("package"), write = storage.writeStreamToVersion.bind(storage);
    let writes = 0;
    vi.spyOn(storage, "writeStreamToVersion").mockImplementation((...args) => ++writes === 2 ? Promise.reject(new Error("worker stopped")) : write(...args));
    await expect(preparePackage(session)).rejects.toThrow("worker stopped");
    const meta = await preparePackage(session);
    const stored = (await storage.list(session.siteId, session.versionId)).filter(path => !path.startsWith(".artifact-package/"));
    expect(stored).toEqual(["a/b.txt", "c.txt", "index.html"]);
    expect(meta.files.map(file => file.path).sort()).toEqual(stored);
  });
});

it("refuses a file that would replace a folder of the same upload, and the other way round", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "archives-test");
  const opened = await openUpload(new Request(`${origin}/api/v1/uploads`, { method: "POST", headers: token, body: "{}" }));
  const { versionId } = await opened.json();
  const put = async (path: string) => (await putFile(new Request(origin, { method: "PUT", headers: token, body: "x" }), { params: Promise.resolve({ versionId, relpath: path.split("/") }) })).status;
  expect(await put("a")).toBe(200);
  expect(await put("a/b")).toBe(400);
  expect(await put("c/d")).toBe(200);
  expect(await put("c")).toBe(400);
});

it.each(["index.html/x", "a"])("refuses an edit that would mix up a file and a folder: %s", async path => {
  const { site } = await createSite({ mode: "folder", files: ["index.html", "a/b.html"].map(relpath => ({ relpath, bytes: u8("x") })) });
  await expect(editSite(site.slug, { path, content: "y" }, testAudit())).rejects.toMatchObject({ statusCode: 400 });
});

it("opens a ZIP that repeats its end record in ZIP64 form", () => {
  const zip = zipFixture([page]), locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50);
  const repeated = Buffer.concat([zip.subarray(0, -22), locator, zip.subarray(-22)]);
  expect(unzip(repeated, limits).map(file => file.name)).toEqual(["index.html"]);
});

describe("the output of the archive reader", () => {
  const entry = (type: string, name: string, content = "") => {
    const header = Buffer.alloc(13);
    header.write(type);
    header.writeUInt32BE(Buffer.byteLength(name), 1);
    header.writeBigUInt64BE(BigInt(Buffer.byteLength(content)), 5);
    return Buffer.concat([header, Buffer.from(name), Buffer.from(content)]);
  };
  const output = Buffer.concat([entry("D", "./"), entry("F", "a.txt", "first"), entry("D", "b/"), entry("F", "b/c.txt", "second")]);
  async function* inPieces(bytes: Buffer, size: number) { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size); }

  it.each([1, 7, 1000])("is read the same in pieces of %i bytes, even when a body is skipped", async size => {
    const seen: string[] = [];
    for await (const { path, directory, body } of readArchive(inPieces(output, size), Promise.resolve(), 100)) {
      let text = "";
      if (path !== "a.txt") for await (const part of body) text += part;
      seen.push(directory ? `${path}/` : `${path}=${text}`);
    }
    expect(seen).toEqual(["a.txt=", "b/", "b/c.txt=second"]);
  });

  it("reports why the reader stopped, or that the output is cut off", async () => {
    const readAll = async (bytes: Buffer, finished: Promise<void>) => { for await (const { path } of readArchive(inPieces(bytes, 1000), finished, 100)) void path; };
    await expect(readAll(output.subarray(0, -3), Promise.reject(new Error("Encrypted")))).rejects.toThrow("Encrypted");
    await expect(readAll(output, Promise.reject(new Error("Encrypted")))).rejects.toThrow("Encrypted");
    await expect(readAll(output.subarray(0, -3), Promise.resolve())).rejects.toThrow(/corrupt/);
    await expect(readAll(entry("F", "big", "x".repeat(101)), Promise.resolve())).rejects.toThrow(/header/);
  });
});
