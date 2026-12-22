import { expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import * as uploads from "@/lib/db-uploads";
import { getStorage } from "@/lib/storage";
import * as sessions from "@/lib/upload-session";
import { putUserSiteRole } from "../site-role";
import { draft, encoded, file, member } from "./session";

const home = "index.html";
const html = "<p>Lagoon</p>";
const start = file("<p>", home, 0, false);
const end = file("Lagoon</p>", home, 1);

async function staging(id: string) {
  const rows = await uploads.listUploadSessionsBefore(Date.now() + 1);
  return rows.filter(row => row.targetSlug === id || row.versionId === id);
}
const children = async (id: string) => (await staging(id)).filter(row => row.targetSlug === id);

async function transfer() {
  const client = await member();
  const { upload_id, write } = await draft(client, { title: "Cove sightings" });
  const reject = (input: object) => client.refused("upload_write", { upload_id, ...input });
  const publish = () => client.ok("publish", { upload_id, share: false });
  const exported = async (path = home, options: { offset?: number } = {}) => {
    const result = await publish();
    expect(result.share).toBeUndefined();
    expect(result.previewNextStep.arguments).toMatchObject({ slug: result.slug, expected_version: upload_id });
    return client.ok("export", { slug: result.slug, path, ...options, version_id: upload_id });
  };
  return { client, upload_id, write, reject, publish, exported };
}

it("compares the stored file list by value once even with different property order", async () => {
  const versionId = "ver_card";
  const files = [{ relpath: "cover", bytes: 8 }];
  await uploads.insertUploadSession({ versionId, files, createdAt: Date.now(), siteId: "site_card",
    title: null, ownerKey: "curator", targetSlug: null });
  const clear = () => uploads.compareUploadSessionFiles(versionId, [{ bytes: 8, relpath: "cover" }], []);
  expect(await clear()).toBe(true);
  expect(await clear()).toBe(false);
});

it("keeps directory assets byte-exact through duplicate requests and a partial export", async () => {
  const { write, exported, upload_id } = await transfer();
  const other = await member("guest");
  const path = "maps/reef.bin";
  const source = Buffer.alloc(700_000, 0xad);
  const size = 256 * 1024;
  const parts = [file(html)];
  for (let position = 0; position < source.length; position += size) {
    parts.push(file(source.subarray(position, position + size), path, parts.length - 1, position + size >= source.length));
  }
  for (const part of parts) {
    await write(part);
    await write(part);
    await other.refused("upload_write", { ...part, upload_id });
  }
  const offset = 650_000;
  expect((await exported(path, { offset })).base64).toBe(encoded(source.subarray(offset)));
});

it("denies the first block from a different user", async () => {
  const { upload_id } = await transfer();
  await (await member("guest")).refused("upload_write", { upload_id, ...start });
});

it("requires paths inside the upload", async () => {
  await (await transfer()).reject(file("outside", "../../lost.txt"));
});

it("rejects invalid base64 before storing bytes", async () => {
  await (await transfer()).reject({ ...file(html), base64: "???" });
});

it("will not revive cancelled staging with a valid block", async () => {
  const { client, upload_id, reject } = await transfer();
  await client.ok("upload_cancel", { upload_id });
  await reject(file(html));
});

it("verifies a repeated final block with one read and no extra file commands", async () => {
  const { write, publish, client } = await transfer();
  await write(file(html));
  const reads = vi.spyOn(getStorage(), "read");
  await write(file(html));
  expect(reads).toHaveBeenCalledTimes(1);
  expect((await client.ok("read", { slug: (await publish()).slug })).text).toContain("Lagoon");
});

it.each([file("changed"), file(html, home, 1)])("refuses to modify a sealed single block with %j", async request => {
  const { write, reject } = await transfer();
  await write(file(html));
  await reject(request);
});

it("requires one unambiguous source on publish", async () => {
  const { write, client, upload_id, publish } = await transfer();
  await write(file(html));
  await client.refused("publish", { upload_id, html, share: false });
  await publish();
});

it.each([
  ["chunk_mismatch", { ...start, base64: encoded("other") }, 1],
  ["chunk_index", { ...start, index: 2 }, 1],
  ["file_finalized", { ...start, index: 2 }, 2],
] as const)("reports %s with the recovery index", async (code, invalid, nextIndex) => {
  const { write, reject } = await transfer();
  await write(start);
  if (nextIndex === 2) await write(end);
  expect(await reject(invalid)).toMatchObject({ code, nextIndex, retryable: false });
});

it("publishes an empty sibling and frees the parts of both files", async () => {
  const { write, client, upload_id } = await transfer();
  await write(file("", "blank.txt"));
  await write(start);
  expect(await write(end)).toMatchObject({ complete: true, bytes: Buffer.byteLength(html) });
  const result = await client.ok("publish", { upload_id });
  expect(result.share).toBeUndefined();
  expect(result.previewNextStep.arguments).toMatchObject({ slug: result.slug, expected_version: upload_id });
  const blank = await client.ok("export", { slug: result.slug, version_id: upload_id, path: "blank.txt" });
  expect(blank).toMatchObject({ base64: "", done: true });
  expect(await children(upload_id)).toHaveLength(0);
});

it("shares one file draft between racing starts without doubling the content", async () => {
  const { client, upload_id, write, exported } = await transfer();
  const send = () => client.invoke("upload_write", { upload_id, ...start });
  const replies = await Promise.all([send(), send()]);
  expect(replies.some(reply => !reply.isError)).toBe(true);
  await write({ ...start, final: true });
  expect(await children(upload_id)).toHaveLength(1);
  expect((await exported()).base64).toBe(start.base64);
});

it.each(["orphan.txt", "invalid.zip"])("discards the entire rejected %s upload", async path => {
  const { client, upload_id, write } = await transfer();
  await write(file("incomplete", path));
  await client.refused("publish", { upload_id, share: false });
  expect(await staging(upload_id)).toEqual([]);
});

it("blocks publication until assembly succeeds on retry", async () => {
  const { write, client, upload_id, reject, publish } = await transfer();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(getStorage(), "read").mockRejectedValueOnce(new Error("block offline"));
  await reject(file(html));
  await client.refused("publish", { upload_id, share: false });
  await write(file(html));
  await publish();
});

it.each(["registration", "marker"])("recovers interrupted %s with a single file receipt", async phase => {
  const { upload_id, write, reject, exported } = await transfer();
  const compare = uploads.compareUploadSessionFiles;
  const block = vi.spyOn(uploads, "compareUploadSessionFiles").mockImplementation(async (id, previous, proposed) => {
    const fail = phase === "marker" ? "mcp-assembled" : home;
    if ((phase === "marker" || id === upload_id) && proposed.some(entry => entry.relpath === fail)) return false;
    return compare(id, previous, proposed);
  });
  const receipt = [{ relpath: home, bytes: html.length, sha256: sha256hex(html) }];
  const listing = async () => (await uploads.getUploadSessionRow(upload_id))?.files;
  const error = await reject(file(html));
  block.mockRestore();
  if (phase === "registration") expect(error).toMatchObject({ code: "upload_conflict", retryable: true });
  expect(await listing()).toEqual(phase === "registration" ? [] : receipt);
  await write(file(html));
  expect(await listing()).toEqual(receipt);
  expect((await exported()).base64).toBe(encoded(html));
});

it("fits three blocks in a one-file project", async () => {
  const { write, publish } = await transfer();
  vi.stubEnv("RESLOPE_MAX_FILES", "1");
  for (const [index, text] of ["<p>", "Bay", "</p>"].entries()) await write(file(text, home, index, index === 2));
  await publish();
});

it("resolves the owner once and reads three session records per open block", async () => {
  const { write } = await transfer();
  const resolution = vi.spyOn(sessions, "ownerKeyFor");
  const lookup = vi.spyOn(uploads, "findUpload");
  for (const index of [0, 1]) {
    resolution.mockClear();
    lookup.mockClear();
    await write({ ...start, index });
    expect(resolution).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(3);
  }
});

it("caps part metadata with a distinct per-file error", async () => {
  const { write, upload_id, reject } = await transfer();
  await write(start);
  const [row] = await children(upload_id);
  const parts = Array.from({ length: 2000 }, (_, index) => ({ bytes: 1, relpath: index + ".part" }));
  expect(await uploads.compareUploadSessionFiles(row.versionId, row.files, parts)).toBe(true);
  const { error } = await reject({ ...start, index: parts.length });
  expect(error).toContain("Too many chunks for one file");
  expect(error).not.toContain("Too many files");
});

it("rechecks the editor binding during an unfinished file", async () => {
  const owner = await member();
  const editor = await member("mapper");
  const { slug, versionId } = await owner.ok("publish", { html, share: false });
  const { id } = (await getSiteBySlug(slug))!;
  await putUserSiteRole(rbacQuery, id, editor.userId, "editor", null);
  const { upload_id, write } = await draft(editor, { slug });
  await write(start);
  await rbacQuery("DELETE FROM role_bindings WHERE subject_user_id=$1 AND resource_site_id=$2", [editor.userId, id]);
  expect(await editor.refused("upload_write", { ...end, final: false, upload_id })).toMatchObject({ status: 403 });
  expect((await getSiteBySlug(slug))?.currentVersionId).toBe(versionId);
});

it.each(["unsealed", "publish", "wrong destination", "foreign cancellation"])("preserves the destination and staging after %s", async reason => {
  const owner = await member();
  const { slug, versionId: expected_version } = await owner.ok("publish", { html, share: false });
  const { upload_id, write } = await draft(owner, { slug });
  await write(start);
  const change = { slug, upload_id, expected_version };
  if (reason === "unsealed") await owner.refused("update", change);
  await write({ ...start, final: true });
  if (reason === "publish") await owner.refused("publish", { upload_id, share: false });
  if (reason === "wrong destination") await owner.refused("update", { ...change, slug: "unrelated" });
  if (reason === "foreign cancellation") await (await member("visitor")).refused("upload_cancel", { upload_id });
  expect((await owner.ok("read", { slug })).text).toContain("Lagoon");
  expect(await children(upload_id)).toHaveLength(1);
  await owner.ok("upload_cancel", { upload_id });
  expect(await staging(upload_id)).toEqual([]);
});

const office = Buffer.from("d0cf11e0a1b11ae10d0a0309", "hex");
const documentPath = "logbook.doc";

it("preserves original Office bytes without requesting an HTML preview", async () => {
  const { client, write, publish } = await transfer();
  await write(file(office, documentPath));
  const result = await publish();
  expect(result.kind).toBe("document");
  expect(result.previewNextStep).toBeUndefined();
  const { slug } = result;
  const { versionId } = await client.ok("export", { slug });
  const download = await client.ok("export", { slug, version_id: versionId, path: "original/" + documentPath });
  expect(download.base64).toBe(encoded(office));
});

it.each(["inline", "staged"])("names the winning version on a stale %s document write", async mode => {
  const client = await member();
  const files = [{ path: documentPath, encoding: "base64", content: encoded(office) }];
  const { slug } = await client.ok("publish", { files, share: false });
  const { versionId: expected_version } = await client.ok("export", { slug });
  const next = await client.ok("update", { slug, expected_version, files });
  const source = async () => {
    if (mode === "inline") return { files };
    const { write, upload_id } = await draft(client, { slug });
    await write(file(office, documentPath));
    return { upload_id };
  };
  const error = await client.refused("update", { slug, expected_version, ...await source() });
  expect(error).toMatchObject({ code: "version_conflict", currentVersionId: next.versionId });
});

it("hides internal file sessions from upload cancellation", async () => {
  const { write, upload_id, client } = await transfer();
  await write(file(office, documentPath));
  const [part] = await children(upload_id);
  await client.refused("upload_cancel", { upload_id: part.versionId });
});

it("reports and discards a document beyond the Office threshold", async () => {
  const { write, upload_id, client } = await transfer();
  await write(file(office, documentPath));
  vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "4096");
  const result = await client.refused("publish", { upload_id, share: false });
  expect(result.error).toContain("upload has been discarded");
  expect(await staging(upload_id)).toEqual([]);
});
