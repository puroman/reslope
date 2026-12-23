import { randomUUID } from "node:crypto";
import { revokeShare } from "./fixtures/stored";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/db";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import {
  associateCommentResult, commentResultOptions, createComment, getCommentDetail, mutateMessage,
  replyComment, resolveComment, setCommentReaction,
} from "@/lib/comments/service";
import * as analytics from "@/lib/product-analytics";
import { publicationPolicy } from "@/lib/publication-policy";
import { mintSession } from "@/lib/session";
import { hashToken } from "@/lib/share";
import { createSite } from "@/lib/sites";

const origin = "https://comments.example";
afterEach(async () => {
  vi.restoreAllMocks();
  await closeDbForTests();
});

async function identity() {
  const user = await upsertUser({
    authProvider: "discussion-writes", providerSubject: createId("subject"),
    email: `${createId("mail")}@example.com`, emailVerified: true,
  });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, cookie: cookie.split(";")[0] };
}

/** A visitor's own thread behind a link, with a reply from the owner. */
async function fixture() {
  const owner = await identity(), visitor = await identity();
  const { site } = await createSite({ mode: "paste", html: "<html><body>Comment</body></html>" }, { ownerId: owner.id });
  const token = createId("token");
  const share = await createShare({
    id: createId("shr"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "edit",
    passcodeHash: null, label: null, createdBy: owner.id, createdAnonId: null, expiresAt: null, versionId: null,
  });
  const request = (cookie = visitor.cookie) => new Request(`${origin}/api/comments`, {
    method: "POST", headers: { cookie, origin, "x-artifact-share": token },
  });
  const input = (body: string) => ({
    scope: { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "share" as const, shareId: share.id } },
    anchor: { kind: "document" as const, schemaVersion: 1 as const, filePath: "index.html" }, body, clientRequestId: randomUUID(),
  });
  const { detail } = await createComment(request(), site.slug, input("First"));
  await replyComment(request(owner.cookie), site.slug, detail.thread.id, { body: "Answer", clientRequestId: randomUUID() });
  const threadId = detail.thread.id, messageId = detail.messages.items[0].id;
  const writes: Record<string, () => Promise<unknown>> = {
    create: () => createComment(request(), site.slug, input("Second")),
    reply: () => replyComment(request(), site.slug, threadId, { body: "Reply", clientRequestId: randomUUID() }),
    edit: () => mutateMessage(request(), site.slug, threadId, messageId, { expectedRevision: 1, body: "Edited" }, "edit"),
    delete: () => mutateMessage(request(), site.slug, threadId, messageId, { expectedRevision: 1 }, "delete"),
    resolve: () => resolveComment(request(), site.slug, threadId, { expectedRevision: 1, status: "resolved" }),
    link: () => associateCommentResult(request(), site.slug, threadId, { expectedRevision: 1, versionId: site.currentVersionId }),
    react: () => setCommentReaction(request(), site.slug, threadId, messageId, "👀", true),
  };
  return { site, owner, visitor, share, request, input, threadId, messageId, writes };
}

const TABLES = [
  "comment_spaces", "comment_threads", "comment_messages", "comment_reactions", "comment_mentions", "comment_subscriptions",
  "notification_events", "user_notifications", "share_access_receipts", "rbac_audit",
];
async function stored() {
  const rows = [];
  for (const table of TABLES) rows.push([table, (await rbacQuery(`SELECT * FROM ${table}`)).map(row => JSON.stringify(row)).sort()]);
  return Object.fromEntries(rows);
}
const events = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([event]) => event).filter(event => String(event).startsWith("comment_"));

describe.each(["create", "reply", "edit", "delete", "resolve", "link", "react"])("%s", name => {
  it("is refused when the link is revoked after the first check", async () => {
    const f = await fixture();
    const transaction = metadata.rbacTransaction;
    await rbacQuery("SELECT 1 AS one");
    let before: unknown;
    vi.spyOn(metadata, "rbacTransaction").mockImplementationOnce(async work => {
      await revokeShare(f.share.id);
      before = await stored();
      return transaction(work);
    });
    await expect(f.writes[name]()).rejects.toMatchObject({ statusCode: 404 });
    expect(await stored()).toEqual(before);
  });

  it("leaves no rows, notifications or analytics when the transaction fails", async () => {
    const f = await fixture();
    const before = await stored(), captured = vi.spyOn(analytics, "captureEvent");
    const transaction = metadata.rbacTransaction;
    vi.spyOn(metadata, "rbacTransaction").mockImplementationOnce(work => transaction(async q => {
      await work(q);
      throw new Error("Connection lost");
    }));
    await expect(f.writes[name]()).rejects.toThrow("Connection lost");
    expect(await stored()).toEqual(before);
    expect(events(captured)).toEqual([]);
  });
});

it("answers a repeated create or reply without a second comment, notification or event", async () => {
  const f = await fixture();
  const captured = vi.spyOn(analytics, "captureEvent");
  const create = f.input("Once"), reply = { body: "Once", clientRequestId: randomUUID() };
  const first = await createComment(f.request(), f.site.slug, create);
  const answer = await replyComment(f.request(), f.site.slug, f.threadId, reply);
  const { rbac_audit: _audit, share_access_receipts: _receipts, ...before } = await stored();
  void _audit; void _receipts;
  expect((await createComment(f.request(), f.site.slug, create)).detail.thread.id).toBe(first.detail.thread.id);
  expect((await replyComment(f.request(), f.site.slug, f.threadId, reply)).id).toBe(answer.id);
  expect(await stored()).toMatchObject(before);
  expect(events(captured)).toEqual(["comment_created", "comment_replied"]);
  await expect(replyComment(f.request(), f.site.slug, f.threadId, { ...reply, body: "Changed" })).rejects.toMatchObject({ statusCode: 409 });
});

it.skipIf(process.env.RESLOPE_DB_DRIVER !== "postgres")("stores objects, not encoded strings, in every jsonb column", async () => {
  const { writes } = await fixture();
  for (const write of [writes.create, writes.reply, writes.edit]) await write();
  const { writes: removed } = await fixture();
  await removed.delete();
  const columns = await rbacQuery(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND data_type='jsonb'`);
  expect(columns.length).toBeGreaterThan(0);
  for (const { table_name: table, column_name: column } of columns) {
    const kinds = await rbacQuery(`SELECT DISTINCT jsonb_typeof(${column}) AS kind FROM ${table} WHERE ${column} IS NOT NULL`);
    expect(kinds, `${table}.${column}`).toEqual([{ kind: "object" }]);
  }
});

it("never lets a stale revision replace a newer one", async () => {
  const f = await fixture();
  const { edit, resolve, link } = f.writes;
  await edit();
  await expect(edit()).rejects.toMatchObject({ statusCode: 409 });
  await expect(f.writes.delete()).rejects.toMatchObject({ statusCode: 409 });
  await resolve();
  await expect(resolve()).rejects.toMatchObject({ statusCode: 409 });
  await expect(link()).rejects.toMatchObject({ statusCode: 409 });
  const { thread, messages } = await getCommentDetail(f.request(), f.site.slug, f.threadId);
  expect(thread).toMatchObject({ revision: 2, resolution: { status: "resolved" }, resultVersionId: null });
  expect(messages.items.find(message => message.id === f.messageId)).toMatchObject({ revision: 2, content: { body: "Edited" } });
});

it("offers exactly the result versions that can be linked", async () => {
  const f = await fixture();
  expect((await commentResultOptions(f.request(), f.site.slug, f.threadId)).versions).toEqual([
    { id: f.site.currentVersionId, createdAt: expect.any(Number), number: 1 },
  ]);
  vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  await expect(f.writes.link()).rejects.toMatchObject({ statusCode: 404 });
  expect((await commentResultOptions(f.request(), f.site.slug, f.threadId)).versions).toEqual([]);
});
