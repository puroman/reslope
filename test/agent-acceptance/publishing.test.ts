import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { expect, it } from "vitest";
import { GET as download } from "@/lib/application/download";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import { runNextPackageJob } from "@/lib/package-jobs";
import { getPublisher } from "@/lib/storage";
import { bearer, member } from "../remote-mcp/session";

it("lets the owner decide whether others can copy the shared data, and shows readers what they can take", async () => {
  const owner = await member("author"), reader = await member("reader");
  const { slug } = await owner.ok("publish", { title: "Tide log", html: "<h1>Tides</h1>", capabilities: { db: {} }, visibility: "public" });
  expect(await owner.ok("fork_options", { slug })).toMatchObject({ data: { documents: 0 }, allowCopy: true });
  await owner.ok("data_write", { action: "set", slug, path: "tides/dock", operation_key: "seed:tides", data: { height: 4 } });
  const ready = { state: "ready", documents: 1, collections: 1 };
  expect(await owner.ok("fork_options", { slug })).toEqual({ data: ready, allowCopy: true });
  expect(await reader.ok("fork_options", { slug })).toEqual({ data: ready });

  await reader.refused("set_data_copy", { slug, allow_copy: false });
  expect((await owner.ok("fork_options", { slug })).allowCopy).toBe(true);
  expect(await owner.ok("set_data_copy", { slug, allow_copy: false })).toEqual({ allowCopy: false });
  expect((await reader.ok("fork_options", { slug })).data.state).toBe("disabled");
  expect(await reader.refused("fork", { slug, data: "copy", visibility: "private" })).toMatchObject({ code: "data_copy_disabled" });

  await owner.ok("set_data_copy", { slug, allow_copy: true });
  const copy = await reader.ok("fork", { slug, data: "copy", visibility: "private" });
  expect((await reader.ok("data_read", { action: "get", slug: copy.slug, path: "tides/dock" })).document.data).toEqual({ height: 4 });
});

it("hands an artifact to another member, and only for its owner", async () => {
  const owner = await member("author"), heir = await member("heir"), stranger = await member("stranger");
  const { slug } = await owner.ok("publish", { title: "Reef survey", html: "<h1>Coral</h1>", visibility: "private" });
  const handover = { slug, email: "heir@example.test" };
  await stranger.refused("transfer_ownership", { slug, email: "stranger@example.test" });
  await owner.refused("transfer_ownership", { slug, email: "nobody@example.test" });
  await heir.refused("read", { slug });

  expect(await owner.ok("transfer_ownership", handover)).toEqual({ ok: true, ownerId: heir.userId });
  expect((await heir.ok("find")).owned).toContainEqual(expect.objectContaining({ slug }));
  expect((await heir.ok("read", { slug })).text).toContain("Coral");
  await owner.refused("read", { slug });
  await owner.refused("transfer_ownership", { slug, email: "author@example.test" });
});

it("returns an uploaded archive byte for byte, in parts or from its address", async () => {
  const owner = await member("author"), stranger = await member("stranger");
  const { versionId: upload_id } = await owner.ok("publish", {
    title: "Kelp", visibility: "private", files: [{ path: "index.html", content: "<h1>Kelp</h1>" }, { path: "notes.txt", content: "log" }],
  });
  expect(await runNextPackageJob()).toBe(true);
  const { result: { slug } } = await owner.ok("upload_status", { upload_id });
  // Unpacking needs the native reader, which has its own integration suite. Keep an original beside the files it would give.
  const text = "An archive is sent as it is stored. ".repeat(8), archive = Buffer.from(text);
  const { siteId, packageMeta } = (await getVersion(upload_id))!;
  await getPublisher("package").writeFileToVersion(siteId, upload_id, PACKAGE_ORIGINAL, archive);
  const stored = { ...packageMeta, source: "archive", archive: { name: "kelp.zip", format: "zip", size: archive.length, sha256: sha256hex(text) } };
  await rbacQuery("UPDATE versions SET package_meta=$1 WHERE id=$2", [JSON.stringify(stored), upload_id]);

  const { versionId: version_id, original, downloadUrl } = await owner.ok("export", { slug, original: true });
  expect(original).toEqual({ name: "kelp.zip", format: "zip", size: archive.length });
  const parts: Buffer[] = [];
  for (let offset = 0, done = false; !done;) {
    const part = await owner.ok("export", { slug, original: true, version_id, offset, length: 100 });
    parts.push(Buffer.from(part.base64, "base64"));
    ({ nextOffset: offset, done } = part);
  }
  expect(parts.length).toBeGreaterThan(1);
  expect(Buffer.concat(parts)).toEqual(archive);
  const response = await download(new Request(downloadUrl, { headers: bearer(owner.token) }), { params: Promise.resolve({ slug }) });
  expect(response.headers.get("x-artifact-version")).toBe(version_id);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(archive);

  await stranger.refused("export", { slug, original: true });
  await stranger.refused("export", { slug, original: true, version_id, offset: 0 });
  await owner.refused("export", { slug, original: true, path: "index.html" });
  await owner.refused("export", { slug, original: true, offset: 0 });
});

it("serves a version that was not an archive as a ZIP, and has no parts of an original", async () => {
  const owner = await member("author");
  const { slug } = await owner.ok("publish", { title: "Shore", html: "<h1>Shore</h1>", visibility: "private" });
  const { versionId: version_id, original, downloadUrl } = await owner.ok("export", { slug, original: true });
  expect(original).toBeNull();
  expect(downloadUrl).toContain("/download?version=" + version_id);
  await owner.refused("export", { slug, original: true, version_id, offset: 0 });
});
