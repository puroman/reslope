import { randomUUID } from "node:crypto";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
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
import { createSite, replaceSiteContent } from "@/lib/sites";
import { testAudit } from "./helpers";

const origin = "https://comments.example";
afterEach(async () => {
  vi.restoreAllMocks();
  await closeDbForTests();
});

async function identity(displayName?: string) {
  const user = await upsertUser({
    authProvider: "discussion-writes", providerSubject: createId("subject"),
    email: `${createId("mail")}@example.com`, emailVerified: true, displayName,
  });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, cookie: cookie.split(";")[0] };
}

/** A visitor's own thread behind a link, with a reply from the owner. */
async function fixture() {
  const owner = await identity("Owner"), visitor = await identity();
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

describe("a request that is repeated after the artifact got a new version", () => {
  /** A reader without the version history, whose comment and reply were saved but never answered. */
  async function repeated() {
    const f = await fixture();
    const request = (cookie = f.visitor.cookie) => new Request(`${origin}/api/comments`, { method: "POST", headers: { cookie, origin } });
    const mention = { userId: f.owner.id, label: "Owner", start: 0, end: 6 };
    const create = { ...f.input("@Owner once"), mentions: [mention], scope: { siteId: f.site.id, versionId: f.site.currentVersionId, entry: { kind: "main" as const } } };
    const { detail } = await createComment(request(), f.site.slug, create), threadId = detail.thread.id;
    const reply = { body: "@Owner again", mentions: [mention], clientRequestId: randomUUID() };
    const message = await replyComment(request(), f.site.slug, threadId, reply);
    await replaceSiteContent(f.site.slug, { mode: "paste", html: "<h1>Next</h1>" }, testAudit());
    const again = {
      create: (change: object = {}, cookie?: string) => createComment(request(cookie), f.site.slug, { ...create, ...change }),
      reply: (change: object = {}, cookie?: string) => replyComment(request(cookie), f.site.slug, threadId, { ...reply, ...change }),
    };
    return { ...f, request, threadId, messageId: detail.messages.items[0].id, replyId: message.id, again };
  }
  const comments = async () => {
    const { rbac_audit: _audit, ...rest } = await stored();
    void _audit;
    return rest;
  };
  const closeReplies = (siteId: string) => rbacQuery("UPDATE site_comment_settings SET main_policy='off' WHERE site_id=$1", [siteId]);

  it("is answered with what was saved, and writes, notifies and counts nothing", async () => {
    const f = await repeated(), before = await comments(), captured = vi.spyOn(analytics, "captureEvent");
    expect(await f.again.create()).toMatchObject({ replayed: true, detail: { thread: { id: f.threadId } } });
    await closeReplies(f.site.id);
    expect((await f.again.reply()).id).toBe(f.replyId);
    expect(await comments()).toEqual(before);
    expect(events(captured)).toEqual([]);
  });

  it("is not found once the person may not read the discussion any more", async () => {
    const f = await repeated();
    await updateSiteVisibility(f.site.id, "private");
    await expect(f.again.create()).rejects.toMatchObject({ statusCode: 404 });
    await expect(f.again.reply()).rejects.toMatchObject({ statusCode: 404 });
  });

  it("is a conflict with other content, and nobody else's", async () => {
    const f = await repeated(), other = await identity(), before = await comments();
    await expect(f.again.create({ body: "Changed", mentions: [] })).rejects.toMatchObject({ statusCode: 409 });
    await expect(f.again.create({}, other.cookie)).rejects.toMatchObject({ statusCode: 403 });
    await closeReplies(f.site.id);
    await expect(f.again.reply({ body: "Changed", mentions: [] })).rejects.toMatchObject({ statusCode: 409 });
    await expect(f.again.reply({}, other.cookie)).rejects.toMatchObject({ statusCode: 403 });
    expect(await comments()).toEqual(before);
  });

  it("does not bring back the text of a comment that was deleted", async () => {
    const f = await repeated();
    for (const id of [f.replyId, f.messageId]) await mutateMessage(f.request(), f.site.slug, f.threadId, id, { expectedRevision: 1 }, "delete");
    const before = await comments(), { detail } = await f.again.create(), reply = await f.again.reply();
    expect([...detail.messages.items, reply].map(({ content }) => content.state)).toEqual(["deleted", "deleted", "deleted"]);
    expect(JSON.stringify([detail, reply])).not.toMatch(/once|again/);
    expect(await comments()).toEqual(before);
  });

  it("is refused exactly as a first request if nothing was saved", async () => {
    const f = await repeated(), before = await stored(), clientRequestId = randomUUID();
    await expect(f.again.create({ clientRequestId })).rejects.toMatchObject({ statusCode: 403, message: "Comment creation is not allowed" });
    const scope = { siteId: f.site.id, versionId: "ver_missing", entry: { kind: "main" } };
    await expect(f.again.create({ clientRequestId, scope })).rejects.toMatchObject({ statusCode: 404 });
    await closeReplies(f.site.id);
    await expect(f.again.reply({ clientRequestId })).rejects.toMatchObject({ statusCode: 403, message: "Replies are not allowed" });
    expect(await stored()).toEqual(before);
  });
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
