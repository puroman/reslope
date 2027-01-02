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
