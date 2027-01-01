import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { pruneContentTexts, readContentIndex } from "@/lib/db-content-index";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { receiveUploadedFile } from "@/lib/application/upload-file";
import { indexCurrentContent, maintainContentIndex } from "@/lib/retrieval/content-index";
import * as extractors from "@/lib/retrieval/extract";
import { commitUploadedVersion, createSite, editSite, forkSite, renameSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { setDescription } from "@/lib/site-details";
import { __resetStorageForTests, getStorage } from "@/lib/storage";
import { setSiteTags } from "@/lib/tags";
import { completeUploadSession, createUploadSession } from "@/lib/upload-session";
import { folderFiles, minimalPdf, testAudit } from "./helpers";

vi.mock(import("@/lib/retrieval/extract"), async importOriginal => {
  const original = await importOriginal();
  return { ...original, extractFile: vi.fn(original.extractFile) };
});

const live = Boolean(process.env.RESLOPE_DATABASE_URL);
let dir: string;
let siteIds: string[];
const page = "<p>Index fixture opening</p>";
const audit = testAudit();

beforeEach(() => {
  if (live) vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  dir = mkdtempSync(join(tmpdir(), "content-index-"));
  vi.stubEnv("RESLOPE_DATA_DIR", dir);
  siteIds = [];
  vi.clearAllMocks();
});
afterEach(async () => {
  await flushAfterResponseForTests();
  for (const id of siteIds) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
  if (siteIds.length) await pruneContentTexts(500);
  await closeDbForTests();
  __resetStorageForTests();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function create(files: Record<string, string>, title = "Index fixture") {
  const created = await createSite({ mode: "folder", files: folderFiles(files), title });
  siteIds.push(created.site.id);
  await flushAfterResponseForTests();
  return created;
}

function snapshot(siteId: string) {
  return rbacQuery(`SELECT f.kind, f.path, f.hash, f.digest, f.gate, f.bytes, f.chars, t.body, t.truncated
    FROM site_files f JOIN texts t ON t.hash=f.hash WHERE f.site_id=$1 ORDER BY f.kind,f.path`, [siteId]);
}

it("extracts only a changed text, and reuses texts on image edits, upload, rollback and fork", async () => {
  const files = { "index.html": page, "notes.txt": "Indexed details one", "image.png": "image one" };
  const { site, version } = await create(files);
  const extract = vi.mocked(extractors.extractFile);
  expect(extract).toHaveBeenCalledTimes(2);
  const reads = vi.spyOn(getStorage(), "readRange");
  extract.mockClear();
  await editSite(site.slug, { path: "notes.txt", content: "Indexed details two" }, audit);
  await flushAfterResponseForTests();
  expect(extract).toHaveBeenCalledTimes(1);
  expect(reads.mock.calls.filter(([, , path]) => path === "notes.txt").length).toBeGreaterThan(0);

  reads.mockClear();
  extract.mockClear();
  await editSite(site.slug, { path: "image.png", content: "image two" }, audit);
  await flushAfterResponseForTests();
  expect(extract).not.toHaveBeenCalled();

  reads.mockClear();
  const session = await createUploadSession({ targetSlug: site.slug, siteId: site.id, ownerKey: "content-index-fixture" });
  const url = "http://localhost";
  for (const [path, body] of Object.entries({ ...files, "notes.txt": "Indexed details two" })) {
    const response = await receiveUploadedFile(new Request(url, { method: "PUT", body }), session, path);
    expect(response.status).toBe(200);
  }
  await commitUploadedVersion(new Request(url), { session, entry: "index.html", ctx: audit });
  await completeUploadSession(session.versionId);
  await flushAfterResponseForTests();
  expect(extract).not.toHaveBeenCalled();
  expect(reads).not.toHaveBeenCalled();

  await rollbackTo(site.slug, version.id, audit);
  await flushAfterResponseForTests();
  const fork = await forkSite(site.slug, {}, audit);
  expect(fork).not.toBeNull();
  siteIds.push(fork!.site.id);
  await flushAfterResponseForTests();
  expect(extract).not.toHaveBeenCalled();

  expect((await readContentIndex(fork!.site.id))?.versionId).toBe(fork!.site.currentVersionId);
  expect((await snapshot(fork!.site.id)).filter(row => row.kind === "file"))
    .toEqual((await snapshot(site.id)).filter(row => row.kind === "file"));

  const before = await snapshot(site.id);
  await replaceSiteContent(site.slug, { mode: "folder", files: folderFiles({ "index.html": page, "image.png": "image one" }) }, audit);
  await flushAfterResponseForTests();
  expect(await snapshot(site.id)).toEqual(before.filter(row => row.path !== "notes.txt"));
  for (const id of siteIds) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
  await pruneContentTexts(500);
  const rebuilt = await create(files);
  expect(await snapshot(rebuilt.site.id)).toEqual(before);
  expect(extract).toHaveBeenCalledTimes(2);
});

it("updates metadata without opening files, and backfills a dirty row", async () => {
  const { site } = await create({ "index.html": page });
  const reads = vi.spyOn(getStorage(), "readRange");
  await renameSite(site.slug, "Updated fixture title");
  await setDescription(site.id, "Updated fixture description", null);
  await setSiteTags(site.id, ["testing", "project:fixture"], null);
  await flushAfterResponseForTests();
  expect(reads).not.toHaveBeenCalled();
  const rows = await snapshot(site.id);
  expect(rows.find(row => row.kind === "meta")?.body).toBe("Updated fixture title\nUpdated fixture description\nproject:fixture\ntesting");
  await rbacQuery("UPDATE site_index SET indexed_at=0 WHERE site_id=$1", [site.id]);
  await maintainContentIndex();
  expect(Number((await rbacQuery("SELECT indexed_at FROM site_index WHERE site_id=$1", [site.id]))[0].indexed_at)).toBeGreaterThan(0);
  expect(reads).not.toHaveBeenCalled();
});

it("refuses a version that became stale during extraction", async () => {
  const { site, version } = await create({ "index.html": page, "notes.txt": "initial" });
  const original = vi.mocked(extractors.extractFile).getMockImplementation()!;
  let opened!: () => void;
  let release!: () => void;
  const opening = new Promise<void>(resolve => { opened = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(extractors.extractFile).mockImplementationOnce(async (...args) => {
    opened();
    await released;
    return original(...args);
  });
  const edit = await editSite(site.slug, { path: "notes.txt", content: "stale fixture text" }, audit);
  expect(edit && "version" in edit).toBe(true);
  await opening;
  try {
    await editSite(site.slug, { path: "notes.txt", content: "winning fixture text" }, audit);
    expect((await readContentIndex(site.id))?.versionId).toBe(version.id);
  } finally {
    release();
  }
  await flushAfterResponseForTests();
  const rows = await snapshot(site.id);
  expect(rows.find(row => row.path === "notes.txt")?.body).toBe("winning fixture text");
  expect(await rbacQuery("SELECT hash FROM texts WHERE body=$1", ["stale fixture text"])).toEqual([]);
});

it("keeps the full digest, honours per-text and per-artifact caps, and separates extractors", async () => {
  vi.stubEnv("RESLOPE_RETRIEVAL_TEXT_CHARS", "10");
  vi.stubEnv("RESLOPE_RETRIEVAL_ARTIFACT_CHARS", "16");
  const source = "<p>abcdefghijk</p>";
  const { site, version } = await create({ "index.html": source, "same.txt": source, "z.txt": "after cap" });
  const [html, plain, meta] = await snapshot(site.id);
  expect(html).toMatchObject({ path: "index.html", body: "abcdefghij", chars: 10, truncated: 1 });
  expect(plain).toMatchObject({ path: "same.txt", body: "<p>abc", chars: 6, truncated: 1 });
  expect(meta).toMatchObject({ kind: "meta", chars: 10, body: "Index fixt" });
  expect(plain.hash).not.toBe(html.hash);
  expect(html.digest).toBe(createHash("sha256").update(source).digest("hex"));
  expect(plain.digest).toBe(html.digest);
  expect((await readContentIndex(site.id))?.versionId).toBe(version.id);
  vi.stubEnv("RESLOPE_RETRIEVAL_ARTIFACT_CHARS", "80");
  await maintainContentIndex();
  expect((await snapshot(site.id)).find(row => row.path === "z.txt")?.body).toBe("after cap");
});

it("indexes the document's PDF without indexing its generated viewer or consuming the input", async () => {
  const text = "Document fixture marker";
  const bytes = minimalPdf(text);
  const created = await createSite({ mode: "file", filename: "fixture.pdf", bytes });
  siteIds.push(created.site.id);
  await flushAfterResponseForTests();
  const rows = await snapshot(created.site.id);
  expect(rows.filter(row => row.kind === "file")).toEqual([
    expect.objectContaining({ path: "original/fixture.pdf", body: text, truncated: 0 }),
  ]);
  const copy = bytes.slice();
  expect(await extractors.extractFile("pdf", bytes)).toEqual({ body: text, truncated: false });
  expect(bytes).toEqual(copy);
});

it("indexes past legacy file and character caps, then cascades and prunes the token mirror", async () => {
  const files: Record<string, string> = { "index.html": "<p>" + "repeated ".repeat(34_000) + " deepmarker</p>" };
  for (let i = 0; i < 51; i++) files[`part${String(i).padStart(2, "0")}.txt`] = `part ${i}`;
  const { site } = await create(files);
  const rows = await snapshot(site.id);
  expect(rows.find(row => row.path === "index.html")?.body).toMatch(/deepmarker$/);
  expect(rows.find(row => row.path === "part50.txt")?.body).toBe("part 50");
  const hash = rows[0].hash as string;
  if (live) {
    expect((await rbacQuery("SELECT tokens::text AS tokens FROM texts WHERE hash=$1", [hash]))[0].tokens).toBe("'deepmarker' 'repeated'");
    const sizesFile = process.env.CONTENT_INDEX_TEST_SIZES_FILE;
    if (sizesFile) {
      const [sizes] = await rbacQuery(`SELECT pg_total_relation_size('texts') AS texts,
        pg_total_relation_size('site_files') AS site_files, pg_total_relation_size('site_index') AS site_index`);
      writeFileSync(sizesFile, JSON.stringify(sizes));
    }
  } else {
    expect(await rbacQuery(`SELECT t.hash FROM texts_fts JOIN texts t ON t.rowid=texts_fts.rowid WHERE texts_fts MATCH 'deepmarker'`)).toEqual([{ hash }]);
  }
  await rbacQuery("DELETE FROM sites WHERE id=$1", [site.id]);
  expect(await readContentIndex(site.id)).toBeNull();
  expect(await snapshot(site.id)).toEqual([]);
  expect(await pruneContentTexts(500)).toBeGreaterThan(0);
  expect(await rbacQuery("SELECT hash FROM texts WHERE hash=$1", [hash])).toEqual([]);
  if (!live) expect(await rbacQuery("SELECT rowid FROM texts_fts WHERE texts_fts MATCH 'deepmarker'")).toEqual([]);
  expect(await indexCurrentContent(site.id, "metadata")).toBe("stale");
});

it("retries extraction when cleanup removes another artifact's cache hit", async () => {
  const files = { "index.html": page, "notes.txt": "Prunable cache fixture" };
  const original = await create(files);
  const target = await create({ "index.html": "<p>Different opening</p>" });
  const docs = await import("@/lib/db-content-index");
  const write = docs.writeContentIndex;
  const targetBody = (await readContentIndex(original.site.id))!.files.find(row => row.path === "notes.txt")!;
  const extract = vi.mocked(extractors.extractFile);
  extract.mockClear();
  const attempt = vi.spyOn(docs, "writeContentIndex").mockImplementationOnce(async input => {
    expect(input.files.some(row => row.hash === targetBody.hash)).toBe(true);
    expect(input.texts.some(text => text.hash === targetBody.hash)).toBe(false);
    await rbacQuery("DELETE FROM sites WHERE id=$1", [original.site.id]);
    expect(await pruneContentTexts(500)).toBeGreaterThan(0);
    expect(await docs.getContentTextInfo(targetBody.hash)).toBeNull();
    const outcome = await write(input);
    expect(outcome).toBe("retry");
    return outcome;
  });
  await replaceSiteContent(target.site.slug, { mode: "folder", files: folderFiles(files) }, audit);
  await flushAfterResponseForTests();
  expect(attempt).toHaveBeenCalledTimes(2);
  expect(extract).toHaveBeenCalledTimes(2);
  expect((await snapshot(target.site.id)).find(row => row.path === "notes.txt")?.body).toBe(files["notes.txt"]);
});

it("refuses a lower extractor version and a build whose title or tags changed", async () => {
  const { site } = await create({ "index.html": page });
  const { readContentMetadata, writeContentIndex } = await import("@/lib/db-content-index");
  const { policy, versionId, files } = (await readContentIndex(site.id))!;
  const metadata = (await readContentMetadata(site.id))!;
  const input = { siteId: site.id, policy, versionId, metadata, files, texts: [] };
  expect(await writeContentIndex({ ...input, policy: { ...policy, extractorVersion: policy.extractorVersion - 1 } })).toBe("stale");
  await renameSite(site.slug, "A newer synthetic title");
  await flushAfterResponseForTests();
  expect(await writeContentIndex(input)).toBe("retry");
  const renamed = (await readContentMetadata(site.id))!;
  await setSiteTags(site.id, ["review"], null);
  await flushAfterResponseForTests();
  expect(await writeContentIndex({ ...input, metadata: renamed })).toBe("retry");
});
