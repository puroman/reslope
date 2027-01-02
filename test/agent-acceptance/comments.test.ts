import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { rbacQuery } from "@/lib/db";
import { runNextPackageJob } from "@/lib/package-jobs";
import { file, member, open, type Peer } from "../remote-mcp/session";

async function discussion() {
  const owner = await member("author"), reader = await member("reader");
  for (const [id, name] of [[owner.userId, "Ada Author"], [reader.userId, "Rae Reader"]]) await rbacQuery("UPDATE users SET display_name=$1 WHERE id=$2", [name, id]);
  const { slug } = await owner.ok("publish", { title: "Estuary notes", html: "<p>Marsh orchids grow here.</p><p>Twice. Twice.</p>", visibility: "public" });
  return { owner, reader, slug };
}
const root = async (peer: Peer, slug: string, thread_id: string) => (await peer.ok("comment_read", { slug, thread_id })).messages.items[0];

it("starts one thread on an exact passage, also when the call is repeated", async () => {
  const { owner, reader, slug } = await discussion();
  const comment = { slug, body: "Which species?", quote: "Marsh orchids" };
  const { thread } = await reader.ok("comment_add", comment);
  expect(thread).toMatchObject({ createdBy: reader.userId, context: { excerpt: "Marsh orchids" } });
  expect((await reader.ok("comment_add", comment)).thread.id).toBe(thread.id);
  expect((await reader.refused("comment_add", { ...comment, quote: "Twice." })).error).toContain("2 times");
  await reader.refused("comment_add", { ...comment, quote: "Sea lavender" });
  const summary = await owner.ok("comments_summary", { slug });
  expect(summary).toMatchObject({ counts: { open: 1, resolved: 0 }, open: [{ id: thread.id }], permissions: { canCreate: true, canAggregate: true } });
  expect(summary.filters).toMatchObject({ authors: [{ id: reader.userId }], versions: [{ id: summary.versionId }] });
  expect(await reader.ok("comments_summary", { slug })).toMatchObject({ permissions: { canAggregate: false }, filters: null });
});

it("lets only the author edit a message, and its author or a moderator delete it", async () => {
  const { owner, reader, slug } = await discussion();
  const { thread: { id: thread_id } } = await reader.ok("comment_add", { slug, body: "Frist draft" });
  const { id: message_id, revision } = await root(reader, slug, thread_id);
  const edit = { slug, thread_id, message_id, expected_revision: revision, body: "First draft" };
  await owner.refused("comment_edit", edit);
  await reader.ok("comment_edit", edit);
  await reader.refused("comment_edit", edit);
  const edited = await root(owner, slug, thread_id);
  expect(edited.content.body).toBe("First draft");
  const removal = { slug, thread_id, message_id, expected_revision: edited.revision };
  await (await member("stranger")).refused("comment_delete", removal);
  await owner.ok("comment_delete", removal);
  expect((await root(reader, slug, thread_id)).content.state).toBe("deleted");
});

it("reacts to a message and follows its thread", async () => {
  const { owner, reader, slug } = await discussion();
  const { thread: { id: thread_id } } = await reader.ok("comment_add", { slug, body: "Lovely" });
  const message = { slug, thread_id, message_id: (await root(owner, slug, thread_id)).id, emoji: "🎉" };
  await owner.ok("comment_react", message);
  expect((await root(reader, slug, thread_id)).reactions).toMatchObject([{ emoji: "🎉", count: 1, reacted: false }]);
  expect(await owner.ok("comment_react", { ...message, reacted: false })).toEqual({ reactions: [] });
  const thread = { slug, thread_id }, { versionId } = await owner.ok("read", { slug });
  expect(await owner.ok("comment_options", thread)).toMatchObject({ following: false, canLinkResult: true, versions: [{ id: versionId }] });
  await owner.ok("comment_follow", { ...thread, following: true });
  expect((await owner.ok("comment_options", thread)).following).toBe(true);
  expect(await reader.ok("comment_options", thread)).toMatchObject({ following: true, canLinkResult: false, versions: [] });
});

it("lists unread comments and marks them read only on request", async () => {
  const { owner, reader, slug } = await discussion();
  const { snapshotAt, initialized } = await owner.ok("comments_unread", { slug });
  expect(initialized).toBe(false);
  await owner.ok("comments_mark_read", { slug, through: snapshotAt });
  await new Promise(resolve => setTimeout(resolve, 5));
  const threads: string[] = [];
  for (const body of ["One", "Two"]) threads.push((await reader.ok("comment_add", { slug, body })).thread.id);
  const unread = async () => (await owner.ok("comments_unread", { slug })).messages as { id: string; threadId: string }[];
  const found = await unread();
  expect(found.map(row => row.threadId).sort()).toEqual([...threads].sort());
  await owner.refused("comments_mark_read", { slug });
  await owner.ok("comments_mark_read", { slug, message_ids: [found[0].id] });
  expect(await unread()).toMatchObject([{ id: found[1].id }]);
  await owner.ok("comments_mark_read", { slug, through: (await owner.ok("comments_unread", { slug })).snapshotAt });
  expect(await unread()).toEqual([]);
});

it("mentions a person and attaches an image", async () => {
  const { owner, reader, slug } = await discussion();
  const { items } = await reader.ok("comment_people", { slug, query: "Ada" });
  expect(items).toEqual([{ userId: owner.userId, label: "Ada Author" }]);
  const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: "navy" } }).png().toBuffer();
  const upload = () => reader.ok("comment_image_add", { slug, name: "orchid.png", base64: png.toString("base64") });
  const image = await upload(), unused = await upload();
  const mentions = [{ user_id: owner.userId, label: "Ada Author" }];
  await reader.refused("comment_add", { slug, body: "No name here", mentions });
  const { thread } = await reader.ok("comment_add", { slug, body: "See this, @Ada Author", mentions, attachment_ids: [image.id] });
  expect(await root(owner, slug, thread.id)).toMatchObject({ content: { mentions: [{ userId: owner.userId, start: 10, end: 21 }] }, attachments: [{ id: image.id, name: "orchid.png" }] });
  expect(await rbacQuery("SELECT * FROM user_notifications WHERE recipient_user_id=$1", [owner.userId])).toHaveLength(1);
  await owner.refused("comment_image_discard", { slug, attachment_id: unused.id });
  await reader.ok("comment_image_discard", { slug, attachment_id: unused.id });
  await reader.refused("comment_image_discard", { slug, attachment_id: unused.id });
  await reader.refused("comment_image_discard", { slug, attachment_id: image.id });
});

it("points at a place in an image of a folder", async () => {
  const { owner } = await discussion();
  const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: "navy" } }).png().toBuffer();
  const { versionId } = await owner.ok("publish", { title: "Plates", share: false, files: [{ path: "index.html", content: "<img src=plate.png>" }, { path: "plate.png", content: file(png).base64, encoding: "base64" }] });
  expect(await runNextPackageJob()).toBe(true);
  const { result: { slug } } = await owner.ok("upload_status", { upload_id: versionId });
  const { thread } = await owner.ok("comment_add", { slug, body: "This corner", file_path: "plate.png", at: [0.5, 0.25] });
  expect(thread.anchor).toMatchObject({ kind: "image", filePath: "plate.png", region: { kind: "point", point: { x: 0.5, y: 0.25 } } });
});

it("keeps a share link's discussion apart, for its guests and for the owner", async () => {
  const { owner, reader, slug } = await discussion();
  const link = await owner.ok("share", { slug, policy: "public", mode: "comment" });
  const guest = { slug, share_token: link.token };
  const { thread, space } = await reader.ok("comment_add", { ...guest, body: "Only here" });
  expect(space.entry).toEqual({ kind: "share", shareId: link.share.id });
  expect((await owner.ok("comments_summary", { slug })).counts.open).toBe(0);
  expect((await owner.ok("comments_summary", { slug, aggregate: true })).open).toMatchObject([{ id: thread.id }]);
  expect((await owner.ok("comment_add", { slug, share_id: link.share.id, body: "Noted" })).space.entry).toEqual(space.entry);
  expect((await reader.ok("comments_summary", guest)).counts.open).toBe(2);
  await reader.refused("comment_add", { slug, share_id: link.share.id, body: "Without the link" });
});

it("refuses comments on a private artifact and without a personal identity", async () => {
  const { owner, reader, slug } = await discussion();
  await owner.ok("set_visibility", { slug, visibility: "private" });
  for (const tool of ["comments_summary", "comments_unread", "comment_people"]) await reader.refused(tool, { slug });
  await reader.refused("comment_add", { slug, body: "Hello" });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-fixture");
  const operator = await open("operator-fixture");
  await operator.refused("comment_add", { slug, body: "No name" });
  await operator.refused("comments_mark_read", { slug, through: 1 });
});
