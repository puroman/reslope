import { expect, it } from "vitest";
import { mutateMessage, resolveComment } from "@/lib/comments/service";
import { rbacQuery } from "@/lib/db";
import * as routes from "@/lib/application/discussions/routes";
import { readAccess, readReplies, readThread, readThreads, readUnread } from "../apps/mobile/src/comment-answers";
import { board, visit } from "./fixtures/discussion";

/** What the phone app leaves out: it does not show these. */
const unknown = /^(authorAvatarUrl|reactions|searchMatch|originalVersion|canAssociateResult|resultVersionId|resultVersionNumber|resultAssociation|canAggregate)$/;
const shown = (said: unknown) => JSON.parse(JSON.stringify(said, (key, value) => unknown.test(key) ? undefined : value));

it("gives the phone app answers that it can read whole", async () => {
  const b = await board(), { thread } = await b.start(b.author), done = await b.start(b.reader);
  for (let count = 0; count < 31; count++) await b.answer(thread);
  await resolveComment(visit(b.author), b.slug, done.thread, { expectedRevision: 1, status: "resolved" });
  await b.answer(done.thread);
  await mutateMessage(visit(b.reader), b.slug, done.thread, done.root, { expectedRevision: 1 }, "delete");
  const place = { versionId: b.versionId, history: "true" };
  const ask = async (route: { GET: (request: Request, context: never) => Promise<Response> }, query = {}, more = {}) => {
    const response = await route.GET(visit(b.author, "?" + new URLSearchParams(query)), { params: Promise.resolve({ slug: b.slug, ...more }) } as never);
    expect(response.status).toBe(200);
    return response.json();
  };
  const { permissions, ...list } = await ask(routes.threads, { ...place, limit: "10" }), one = await ask(routes.thread, {}, { threadId: thread });
  // The app asks for these by themselves.
  expect(permissions.canRead).toBe(true);
  expect(list.counts).toEqual({ open: 1, resolved: 1 });
  expect(JSON.stringify(list)).toContain('"state":"deleted"');
  expect(shown(readThreads(list))).toEqual(shown(list));
  expect(shown(readThread(one))).toEqual(shown(one));
  const replies = await ask(routes.messages, { cursor: one.messages.nextCursor }, { threadId: thread });
  expect(replies.items.length).toBeGreaterThan(0);
  expect(shown(readReplies(replies))).toEqual(shown(replies));
  const access = await ask(routes.permissions, { versionId: b.versionId });
  expect(shown(readAccess(access))).toEqual(shown(access));
  const news = await ask(routes.unread, place);
  expect(readUnread(news)).toEqual(news);
  const marked = await routes.unread.POST(visit(b.author, "", { versionId: b.versionId, history: true, readerId: b.author.id, through: 1 }), { params: Promise.resolve({ slug: b.slug }) } as never);
  expect(marked.status).toBe(200);
  const rest = await marked.json();
  expect(rest.messages).toHaveLength(32);
  expect(readUnread(rest)).toEqual(rest);

  // As soon as somebody may not read them, the question about what is unread is refused too. The app counts on that.
  await rbacQuery("INSERT INTO site_comment_settings(site_id,main_policy,updated_at) VALUES($1,'members',1) ON CONFLICT(site_id) DO UPDATE SET main_policy='members'", [b.site.id]);
  const asks = (route: { GET: (request: Request, context: never) => Promise<Response> }, query: Record<string, string>) => route.GET(visit(b.reader, "?" + new URLSearchParams(query)), { params: Promise.resolve({ slug: b.slug }) } as never);
  expect((await (await asks(routes.permissions, { versionId: b.versionId })).json()).canRead).toBe(false);
  expect((await asks(routes.unread, place)).status).toBe(404);
});
