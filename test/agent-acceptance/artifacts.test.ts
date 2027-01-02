import { expect, it } from "vitest";
import { member } from "../remote-mcp/session";

async function publish() {
  const owner = await member("author");
  const title = "Estuary field notes";
  const { slug } = await owner.ok("publish", { title, html: "<h1>Marsh orchids</h1>", share: false });
  expect(slug).toBeTruthy();
  return { owner, slug, title };
}

it("publishes a private page, finds it in the author's library and reads it", async () => {
  const { owner, slug, title } = await publish();
  expect((await owner.ok("find")).owned).toContainEqual(expect.objectContaining({ slug, title }));
  expect((await owner.ok("read", { slug })).text).toContain("Marsh orchids");
});

it("grants and withdraws another reader's access through MCP", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  expect((await owner.ok("get_visibility", { slug })).visibility).toBe("private");
  await reader.refused("read", { slug });
  await owner.ok("set_visibility", { slug, visibility: "public" });
  expect((await reader.ok("read", { slug })).text).toContain("Marsh orchids");
  await owner.ok("set_visibility", { slug, visibility: "private" });
  await reader.refused("read", { slug });
});

it("updates the same address and keeps the previous version readable", async () => {
  const { owner, slug } = await publish();
  const before = await owner.ok("read", { slug });
  const after = await owner.ok("update", { slug, expected_version: before.versionId, html: "<h1>Salt marsh</h1>" });
  expect(after.versionId).not.toBe(before.versionId);
  expect(await owner.ok("read", { slug })).toMatchObject({ versionId: after.versionId, text: expect.stringContaining("Salt marsh") });
  expect((await owner.ok("read", { slug, version_id: before.versionId })).text).toContain("Marsh orchids");
});

it("starts a comment, resolves it and reopens it through MCP", async () => {
  const { owner, slug } = await publish();
  const { thread: { id } } = await owner.ok("comment_add", { slug, body: "Check the species name" });
  const { items } = await owner.ok("comments_list", { slug, aggregate: true });
  expect(items).toMatchObject([{ threadId: id }]);
  const thread = { slug, thread_id: items[0].threadId };
  for (const status of ["resolved", "open"]) {
    const before = await owner.ok("comment_read", thread);
    await owner.ok("comment_status", { ...thread, status, expected_revision: before.thread.revision });
    expect((await owner.ok("comment_read", thread)).thread.resolution.status).toBe(status);
  }
});

it("keeps a personal shortcut on the current version, for its own account only", async () => {
  const { owner, slug, title } = await publish();
  const saved = await owner.ok("shortcut_prepare", { slug });
  expect(saved).toEqual({ id: expect.any(String), account: expect.stringMatching(/^[0-9a-f]{64}$/), slug, versionId: expect.any(String) });
  const target = { id: saved.id, account: saved.account };
  expect(await owner.ok("shortcut_resolve", target)).toMatchObject({ ...saved, title });
  const after = await owner.ok("update", { slug, expected_version: saved.versionId, html: "<h1>Salt marsh</h1>" });
  expect(after.versionId).not.toBe(saved.versionId);
  expect(await owner.ok("shortcut_resolve", target)).toMatchObject({ ...target, slug, versionId: after.versionId });

  const reader = await member("reader");
  expect(await reader.refused("shortcut_prepare", { slug })).toMatchObject({ error: "Shortcut unavailable" });
  await owner.ok("set_visibility", { slug, visibility: "public" });
  // Reading the artifact is not enough: the reader gets a shortcut of their own.
  expect(await reader.refused("shortcut_resolve", target)).toMatchObject({ error: "Shortcut unavailable" });
  const own = await reader.ok("shortcut_prepare", { slug });
  expect(own).toMatchObject({ id: saved.id, versionId: after.versionId });
  expect(own.account).not.toBe(saved.account);
  await owner.ok("set_visibility", { slug, visibility: "private" });
  await reader.refused("shortcut_resolve", { id: own.id, account: own.account });
  await owner.ok("delete", { slug });
  await owner.refused("shortcut_resolve", target);
});
