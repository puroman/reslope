import { randomUUID } from "node:crypto";
import { zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as openUpload } from "@/lib/application/uploads";
import { PUT as putFile } from "@/lib/application/upload-file";
import { POST as commitUpload } from "@/lib/application/upload-commit";
import { GET as getUpload } from "@/lib/application/upload-status";
import { cancelUpload, commitUpload as commitFromMcp } from "@/lib/mcp/files";
import * as database from "@/lib/db";
import { rbacQuery } from "@/lib/db";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { reconcileOrphans } from "@/lib/reconcile";
import { createSite, editSite, getSiteView, rollbackTo } from "@/lib/sites";
import { getPublisher, getUploads } from "@/lib/storage";
import { getUploadSession, resetUploadSessionsForTests } from "@/lib/upload-session";
import { testAudit, u8 } from "./helpers";

const origin = "http://localhost";
const token = { authorization: "Bearer uploads-test" };
type Headers = Record<string, string>;

beforeEach(() => { vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "uploads-test"); __resetRateLimitForTests(); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); __resetRateLimitForTests(); await resetUploadSessionsForTests(); });

async function open(body: object = {}): Promise<string> {
  const response = await openUpload(new Request(`${origin}/api/v1/uploads`, { method: "POST", headers: token, body: JSON.stringify(body) }));
  expect(response.status).toBe(201);
  return (await response.json()).versionId;
}
const put = (id: string, path: string, body: BodyInit) => putFile(
  new Request(`${origin}/api/v1/uploads/${id}/files/${path}`, { method: "PUT", headers: token, body, duplex: "half" } as RequestInit),
  { params: Promise.resolve({ versionId: id, relpath: path.split("/") }) },
);
const commit = (id: string, { body = "{}", query = "", headers = token as Headers } = {}) => commitUpload(
  new Request(`${origin}/api/v1/uploads/${id}/commit${query}`, { method: "POST", headers, body }),
  { params: Promise.resolve({ versionId: id }) },
);
const status = (id: string) => getUpload(new Request(`${origin}/api/v1/uploads/${id}`, { headers: token }), { params: Promise.resolve({ versionId: id }) });
async function uploaded(body: object = {}): Promise<string> {
  const id = await open(body);
  expect((await put(id, "index.html", "<title>t</title>complete")).status).toBe(200);
  return id;
}
/** Holds the answer of the first call to a storage method until released. */
function hold(method: "measureVersion" | "read") {
  const storage = getPublisher();
  const original = storage[method].bind(storage) as (...args: unknown[]) => Promise<never>;
  let release!: () => void, entered!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const reached = new Promise<void>(resolve => { entered = resolve; });
  vi.spyOn(storage, method).mockImplementationOnce(async (...args: unknown[]) => { const answer = await original(...args); entered(); await released; return answer; });
  return { release, reached };
}
/** The next file passes its last check. Storage gets its bytes only on release, or fails. */
function holdLanding() {
  const storage = getUploads("website"), write = storage.writeStreamToVersion.bind(storage);
  let release!: (failure?: Error) => void, entered!: () => void;
  const released = new Promise<Error | undefined>(resolve => { release = resolve; });
  const reached = new Promise<void>(resolve => { entered = resolve; });
  vi.spyOn(storage, "writeStreamToVersion").mockImplementationOnce(async (site, version, path, body) => {
    const bytes = await new Response(body).arrayBuffer();
    entered();
    const failure = await released;
    if (failure) throw failure;
    return write(site, version, path, new Response(bytes).body!);
  });
  return { release, reached };
}
function slowBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  return { body, send: (text: string) => controller.enqueue(u8(text)), end: () => controller.close(), fail: () => controller.error(new Error("connection lost")) };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
async function publishedPage(slug: string): Promise<string> {
  const { site, version } = (await getSiteView(slug))!;
  return Buffer.from(await getPublisher().read(site.id, version.id, "index.html")).toString();
}

describe("a commit that fails for a reason other than the content keeps the upload", () => {
  const retry = async (id: string) => expect((await commit(id)).status).toBe(201);

  it("when the caller is rate limited", async () => {
    const id = await uploaded();
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on"); vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
    await commit(randomUUID());
    expect((await commit(id)).status).toBe(429);
    vi.stubEnv("RESLOPE_RATE_LIMIT", ""); __resetRateLimitForTests();
    await retry(id);
  });

  it("when someone else calls with a dead token", async () => {
    const id = await uploaded();
    expect((await commit(id, { headers: { authorization: "Bearer apt_dead" } })).status).toBeGreaterThanOrEqual(400);
    await retry(id);
  });

  it("when the request body is malformed", async () => {
    const id = await uploaded();
    expect((await commit(id, { body: "{" })).status).toBe(400);
    await retry(id);
  });

  it("when storage fails", async () => {
    const id = await uploaded();
    vi.spyOn(getPublisher(), "measureVersion").mockRejectedValueOnce(new Error("storage is down"));
    expect((await commit(id)).status).toBe(500);
    await retry(id);
  });

  it("when someone else published first", async () => {
    const { site, version } = await createSite({ mode: "folder", files: [{ relpath: "index.html", bytes: u8("v1") }] });
    const id = await uploaded({ slug: site.slug });
    const edit = await editSite(site.slug, { path: "index.html", content: "v2" }, testAudit());
    const stale = await commit(id, { query: `?expected_version=${version.id}` });
    expect(stale.status).toBe(409);
    const { code, currentVersionId } = await stale.json();
    expect(code).toBe("version_conflict");
    expect(edit).toMatchObject({ version: { id: currentVersionId } });
    expect((await commit(id, { query: `?expected_version=${currentVersionId}` })).status).toBe(201);
  });
});

it("receives a file with five database statements about its upload", async () => {
  const id = await uploaded();
  const spy = vi.spyOn(database, "rbacQuery");
  expect((await put(id, "notes.txt", "text")).status).toBe(200);
  expect(spy.mock.calls.filter(([sql]) => /upload_sessions|versions/.test(sql))).toHaveLength(5);
});

describe("one upload is published once, with its files", () => {
  it("when a second commit fails while the first is running", async () => {
    const id = await uploaded();
    const { release, reached } = hold("measureVersion");
    const first = commit(id);
    await reached;
    const second = await commit(id, { body: JSON.stringify({ visibility: "nonsense" }) });
    expect(second.status).toBe(400);
    release();
    const { slug } = await (await first).json();
    expect(await publishedPage(slug)).toContain("complete");
  });

  it("when it is cancelled during the commit", async () => {
    const id = await uploaded();
    const { release, reached } = hold("measureVersion");
    const first = commit(id);
    await reached;
    await expect(cancelUpload(new Request(origin, { headers: token }), id)).rejects.toMatchObject({ statusCode: 409 });
    release();
    const response = await first;
    expect(response.status).toBe(201);
    expect(await publishedPage((await response.json()).slug)).toContain("complete");
  });

  it("when two commits run together", async () => {
    const id = await uploaded();
    const statuses = (await Promise.all([commit(id), commit(id)])).map(response => response.status).sort();
    expect(statuses[0]).toBe(201);
    expect([404, 409]).toContain(statuses[1]);
  });

  it("when two agents publish the same uploaded ZIP together", async () => {
    const id = await open();
    expect((await put(id, "site.zip", new Uint8Array(zipSync({ "index.html": u8("<title>zip</title>") })))).status).toBe(200);
    const count = async () => Number((await rbacQuery("SELECT COUNT(*) AS n FROM sites", []))[0].n);
    const before = await count();
    const { release, reached } = hold("read");
    const request = () => new Request(`${origin}/mcp`, { headers: token });
    const first = commitFromMcp(request(), id);
    await reached;
    const second = commitFromMcp(request(), id).then(() => "published", () => "refused");
    await settle();
    release();
    await first;
    expect(await second).toBe("refused");
    expect(await count()).toBe(before + 1);
  });
});

describe("a published version holds only complete files", () => {
  it("refuses to publish while a file is still arriving, and keeps the upload", async () => {
    const id = await uploaded();
    const slow = slowBody();
    const arriving = put(id, "data.json", slow.body);
    slow.send("half");
    await settle();
    const early = await commit(id);
    slow.send(" and the rest"); slow.end();
    const late = await arriving;
    if (early.status === 201) {
      // Published without the file: then the late bytes must not reach the published version.
      const { slug, versionId } = await early.json();
      const { site } = (await getSiteView(slug))!;
      expect(late.status).toBeGreaterThanOrEqual(400);
      expect(await getPublisher().list(site.id, versionId)).toEqual(["index.html"]);
    } else expect((await commit(id)).status).toBe(201);
  });

  it.each(["new", "sent again"])("waits for a file that passed its last check and is on its way to storage (%s)", async kind => {
    const id = await uploaded();
    if (kind === "sent again") expect((await put(id, "notes.txt", "old")).status).toBe(200);
    const { release, reached } = holdLanding();
    const landing = put(id, "notes.txt", "late");
    await reached;
    const early = await commit(id);
    expect([early.status, (await early.json()).error]).toEqual([400, expect.stringContaining("incomplete: notes.txt")]);
    expect((await (await status(id)).json()).files).toMatchObject([{ relpath: "index.html" }]);
    release();
    expect((await landing).status).toBe(200);
    expect(await (await status(id)).json()).toMatchObject({ receivedFiles: 2 });
    const { slug } = await (await commit(id)).json();
    const { site, version } = (await getSiteView(slug))!;
    expect(version.fileCount).toBe(2);
    expect(Buffer.from(await getPublisher().read(site.id, version.id, "notes.txt")).toString()).toBe("late");
  });

  it("asks for a file again that storage did not take", async () => {
    const id = await uploaded();
    const { release, reached } = holdLanding();
    const landing = put(id, "notes.txt", "text");
    await reached;
    release(new Error("storage is down"));
    expect((await landing).status).toBe(500);
    expect((await commit(id)).status).toBe(400);
    expect((await put(id, "notes.txt", "text")).status).toBe(200);
    expect((await commit(id)).status).toBe(201);
  });

  it("refuses a file that ends while the version is being published", async () => {
    const id = await uploaded(), slow = slowBody();
    const arriving = put(id, "notes.txt", slow.body);
    slow.send("half"); await settle();
    const { release, reached } = hold("measureVersion");
    const publishing = commit(id);
    await reached;
    slow.send(" and the rest"); slow.end();
    expect((await arriving).status).toBe(409);
    release();
    const { slug } = await (await publishing).json();
    const { site, version } = (await getSiteView(slug))!;
    expect(version.fileCount).toBe(1);
    expect(await getPublisher().list(site.id, version.id)).toEqual(["index.html"]);
  });

  it("refuses to publish the old bytes of a file whose replacement was interrupted", async () => {
    const id = await uploaded();
    expect((await put(id, "app.js", "old")).status).toBe(200);
    const broken = slowBody();
    const replacement = put(id, "app.js", broken.body);
    broken.send("ne"); await settle(); broken.fail();
    expect((await replacement).status).toBeGreaterThanOrEqual(400);
    const refused = await commit(id);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain("app.js");
    expect((await put(id, "app.js", "new")).status).toBe(200);
    expect((await commit(id)).status).toBe(201);
  });

  it("leaves out a file that does not fit, and publishes the rest", async () => {
    vi.stubEnv("RESLOPE_MAX_BYTES", "4096");
    const id = await uploaded();
    const big = slowBody(); // no Content-Length, so the size is known only at the end
    const sending = put(id, "big.bin", big.body);
    big.send("x".repeat(5000)); big.end();
    expect((await sending).status).toBe(400);
    const done = await commit(id);
    expect(done.status).toBe(201);
    const { slug, versionId } = await done.json();
    expect(await getPublisher().list((await getSiteView(slug))!.site.id, versionId)).toEqual(["index.html"]);
  });

  it("asks for the entry again when its replacement was interrupted", async () => {
    const id = await uploaded();
    expect((await put(id, "app.js", "js")).status).toBe(200);
    const broken = slowBody();
    const replacement = put(id, "index.html", broken.body);
    broken.send("ne"); await settle(); broken.fail();
    expect((await replacement).status).toBeGreaterThanOrEqual(400);
    expect((await commit(id)).status).toBe(400);
    expect((await put(id, "index.html", "<title>new</title>")).status).toBe(200);
    expect((await commit(id)).status).toBe(201);
  });

  it("publishes a PDF on the second try", async () => {
    const id = await open();
    expect((await put(id, "report.pdf", "%PDF-1.7")).status).toBe(200);
    vi.spyOn(getPublisher(), "measureVersion").mockRejectedValueOnce(new Error("storage is down"));
    expect((await commit(id)).status).toBe(500);
    expect((await commit(id)).status).toBe(201);
  });

  it("ignores a replacement that breaks off after the version was published", async () => {
    const id = await uploaded();
    const slow = slowBody();
    const { release, reached } = hold("measureVersion");
    const publishing = commit(id);
    await reached;
    const replacement = put(id, "index.html", slow.body);
    slow.send("partial"); await settle();
    release();
    const { slug } = await (await publishing).json();
    slow.fail();
    expect((await replacement).status).toBeGreaterThanOrEqual(400);
    expect(await publishedPage(slug)).toContain("complete");
  });
});

it("the orphan sweep leaves the files of an open upload alone", async () => {
  const id = await uploaded();
  const session = (await getUploadSession(id))!;
  await reconcileOrphans({ graceMs: -Infinity });
  expect(await getPublisher().sizeOf(session.siteId, id, "index.html")).not.toBeNull();
  expect((await commit(id)).status).toBe(201);
});

it("an edit, a patch and a rollback keep the other files of a single page", async () => {
  const { site } = await createSite({ mode: "paste", html: "<title>t</title>before" }, {}, testAudit());
  const id = await uploaded({ slug: site.slug });
  await put(id, "app.css", "body{}");
  expect((await commit(id)).status).toBe(201);
  // A file that arrived during the commit is not in the count.
  await rbacQuery("UPDATE versions SET file_count=1 WHERE id=$1", [id]);
  const kept = async () => {
    const { site: { kind }, version } = (await getSiteView(site.slug))!;
    expect([kind, version.fileCount]).toEqual(["single", 2]);
    expect((await getPublisher().list(site.id, version.id)).sort()).toEqual(["app.css", "index.html"]);
    return version.id;
  };
  await editSite(site.slug, { content: "<title>t</title>after" }, testAudit());
  expect(await publishedPage(site.slug)).toContain("after");
  const edited = await kept();
  await editSite(site.slug, { edits: [{ old_str: "after", new_str: "later" }], path: "index.html" }, testAudit(), edited);
  expect(await publishedPage(site.slug)).toContain("later");
  await kept();
  await rollbackTo(site.slug, edited, testAudit());
  expect(await publishedPage(site.slug)).toContain("after");
  await kept();
});
