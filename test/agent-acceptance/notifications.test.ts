import { expect, it } from "vitest";
import { replyComment } from "@/lib/comments/service";
import { member, origin } from "../remote-mcp/session";

/** The author starts a discussion on a public page and a reader answers it, so the author has notifications. */
async function answered(...replies: string[]) {
  const author = await member("author"), reader = await member("reader");
  const { slug, versionId } = await author.ok("publish", { title: "Tide tables", html: "<h1>Spring tide</h1>", visibility: "public" });
  const { thread: { id: threadId } } = await author.ok("comment_add", { slug, body: "Which harbour?" });
  // Only an editor can answer through MCP (comment_result). Seed the reader's reply.
  const request = (who: typeof author) => new Request(origin + "/api/v1/artifacts/" + slug + "/comments", { method: "POST", headers: who.headers });
  for (const body of replies) await replyComment(request(reader), slug, threadId, { body, clientRequestId: crypto.randomUUID() });
  return { author, reader, slug, threadId, versionId };
}
const unread = async ({ ok }: Awaited<ReturnType<typeof member>>) => (await ok("notifications_list", { unread: true })).items.map((item: { excerpt: string }) => item.excerpt);

it("finds a reply, follows it to the discussion and marks it as read", async () => {
  const { author, slug, threadId, versionId } = await answered("Dover");
  const { items: [item], nextCursor } = await author.ok("notifications_list");
  expect(nextCursor).toBeNull();
  expect(item).toMatchObject({ available: true, excerpt: "Dover", readAt: null, threadId, artifact: { slug, versionId } });
  const target = await author.ok("notification_target", { id: item.id });
  expect(target).toMatchObject({ slug, title: "Tide tables", threadId, messageId: item.messageId, scope: { versionId, entry: { kind: "main" } } });
  const { messages } = await author.ok("comment_read", { slug: target.slug, thread_id: target.threadId });
  expect(messages.items.at(-1)).toMatchObject({ id: target.messageId, content: { body: "Dover" } });
  expect(await unread(author)).toEqual(["Dover"]);
  await author.ok("notifications_mark_read", { id: item.id });
  expect(await unread(author)).toEqual([]);
  expect((await author.ok("notifications_list")).items[0].readAt).toEqual(expect.any(Number));
});

it("marks everything up to a time, and never without saying what", async () => {
  const { author } = await answered("Dover", "Calais");
  await author.refused("notifications_mark_read");
  const { items } = await author.ok("notifications_list");
  await author.refused("notifications_mark_read", { id: items[0].id, through: items[0].createdAt });
  await author.ok("notifications_mark_read", { through: items.at(-1).createdAt - 1 });
  expect(await unread(author)).toEqual(["Calais", "Dover"]);
  await author.ok("notifications_mark_read", { through: items[0].createdAt });
  expect(await unread(author)).toEqual([]);
});

it("pages with the cursor as it came", async () => {
  const { author } = await answered(...Array.from({ length: 31 }, (_, index) => "Reply " + index));
  const first = await author.ok("notifications_list");
  expect(first.items).toHaveLength(30);
  const last = await author.ok("notifications_list", { cursor: first.nextCursor });
  expect(last).toMatchObject({ items: [{ excerpt: expect.any(String) }], nextCursor: null });
  expect(new Set([...first.items, ...last.items].map(item => item.id)).size).toBe(31);
});

it("keeps one account's notifications from another, and ends with the access", async () => {
  const { author, reader, slug, threadId } = await answered("Dover");
  const { items: [item] } = await author.ok("notifications_list");
  expect((await reader.ok("notifications_list")).items).toEqual([]);
  await reader.refused("notification_target", { id: item.id });
  await reader.ok("notifications_mark_read", { id: item.id });
  expect(await unread(author)).toEqual(["Dover"]);

  const request = new Request(origin + "/api/v1/artifacts/" + slug + "/comments", { method: "POST", headers: author.headers });
  await replyComment(request, slug, threadId, { body: "Thanks", clientRequestId: crypto.randomUUID() });
  const { items: [answer] } = await reader.ok("notifications_list");
  await reader.ok("notification_target", { id: answer.id });
  await author.ok("set_visibility", { slug, visibility: "private" });
  await reader.refused("notification_target", { id: answer.id });
  expect((await reader.ok("notifications_list")).items).toEqual([{ id: answer.id, createdAt: answer.createdAt, readAt: null, available: false }]);
});
