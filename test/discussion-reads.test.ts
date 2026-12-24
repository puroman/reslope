import * as discussion from "@/lib/application/discussions/routes";
import { randomUUID } from "node:crypto";
import { revokeShare } from "./fixtures/stored";
import { afterEach, expect, it, vi } from "vitest";
import * as metadata from "@/lib/db";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { getAgentContext } from "@/lib/comments/agent-context";
import { associateCommentResult, commentUnread, createComment, getCommentDetail, listComments, replyComment, resolveComment } from "@/lib/comments/service";
import { publicationPolicy } from "@/lib/publication-policy";
import { mintSession } from "@/lib/session";
import { hashToken } from "@/lib/share";
import { createSite, replaceSiteContent } from "@/lib/sites";
import { testAudit } from "./helpers";
import { putUserSiteRole } from "./site-role";

const { GET: discussionOptions } = discussion.options;

const origin = "https://comments.example";
afterEach(async () => {
  vi.restoreAllMocks();
  await closeDbForTests();
});

async function identity() {
  const user = await upsertUser({
    authProvider: "discussion-reads", providerSubject: createId("subject"),
    email: `${createId("mail")}@example.com`, emailVerified: true,
  });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, cookie: cookie.split(";")[0] };
}
function request(cookie = "", options: { post?: boolean; token?: string } = {}) {
  return new Request(`${origin}/api/comments`, {
    method: options.post ? "POST" : "GET",
    headers: { cookie, origin, ...(options.token ? { "x-artifact-share": options.token } : {}) },
  });
}
async function fixture() {
  const owner = await identity(), editor = await identity();
  const { site } = await createSite({ mode: "paste", html: "<html><body>Comment</body></html>" }, { ownerId: owner.id });
  await putUserSiteRole(rbacQuery, site.id, editor.id, "editor", null);
  const scope = { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" as const } };
  const input = (body: string) => ({
    scope, body, clientRequestId: randomUUID(),
    anchor: { kind: "document" as const, schemaVersion: 1 as const, filePath: "index.html" },
  });
  const shareThread = async (body: string, label: string | null = null, author = owner) => {
    const token = createId("token");
    const share = await createShare({
      id: createId("shr"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "comment",
      passcodeHash: null, label, createdBy: owner.id, createdAnonId: null, expiresAt: null, versionId: null,
    });
    const { detail } = await createComment(request(author.cookie, { token }), site.slug, {
      ...input(body), scope: { ...scope, entry: { kind: "share", shareId: share.id } },
    });
    return { share, token, thread: detail.thread };
  };
  return { site, owner, editor, scope, input, shareThread };
}

it("answers an editor's aggregate with exactly the threads that editor can open", async () => {
  const { site, owner, editor, input, shareThread } = await fixture();
  const main = await createComment(request(owner.cookie), site.slug, input("Main"));
  const hidden = await shareThread("Private to the link");
  await expect(getCommentDetail(request(editor.cookie), site.slug, hidden.thread.id)).rejects.toMatchObject({ statusCode: 404 });
  const page = await listComments(request(editor.cookie), site.slug, { kind: "aggregate", siteId: site.id });
  expect(page.items.map(item => item.thread.id)).toEqual([main.detail.thread.id]);
  expect(page.total).toBe(1);
});

it("tells where every open comment is, for the threads that the viewer can open", async () => {
  const { site, owner, editor, input, shareThread, scope } = await fixture();
  const overview = async (cookie: string, query = "aggregate=true") => {
    const response = await discussion.overview.GET(new Request(`${origin}/api/v1/artifacts/${site.slug}/comments/overview?versionId=${site.currentVersionId}&${query}`, { headers: { cookie } }),
      { params: Promise.resolve({ slug: site.slug }) });
    return { status: response.status, body: await response.json() };
  };
  const main = await createComment(request(owner.cookie), site.slug, input("Long ".repeat(200)));
  await replyComment(request(editor.cookie), site.slug, main.detail.thread.id, { clientRequestId: randomUUID(), body: "A reply" });
  const done = await createComment(request(owner.cookie), site.slug, input("Done"));
  await resolveComment(request(owner.cookie), site.slug, done.detail.thread.id, { expectedRevision: done.detail.thread.revision, status: "resolved" });
  const hidden = await shareThread("Private to the link");

  const { body } = await overview(editor.cookie);
  expect(body).toMatchObject({ counts: { open: 1, resolved: 1 }, items: [{ id: main.detail.thread.id, versionId: scope.versionId, versionNumber: 1,
    anchor: { kind: "document" }, replies: 1, answered: false, canAssociateResult: true, root: { authorUserId: owner.id } }] });
  expect(body.items).toHaveLength(1);
  expect(body.items[0].root.content.body.length).toBeLessThanOrEqual(280);
  const all = (await overview(owner.cookie)).body;
  expect(all.items.map(({ id }: { id: string }) => id).sort()).toEqual([main.detail.thread.id, hidden.thread.id].sort());
  expect((await overview(owner.cookie, `shareId=${hidden.share.id}`)).body.counts).toEqual({ open: 1, resolved: 0 });
  // A guest who may read the main discussion gets that one, and not the list of all discussions.
  expect((await overview("")).status).toBe(404);
  const guest = (await overview("", "history=true")).body;
  expect(guest.items.map(({ id }: { id: string }) => id)).toEqual([main.detail.thread.id]);
  expect((await overview(owner.cookie, "aggregate=true&history=true")).status).toBe(400);
});

it("reports unread only for threads the viewer can open", async () => {
  const { site, owner, editor, input, shareThread } = await fixture();
  const main = await createComment(request(owner.cookie), site.slug, input("Main"));
  const hidden = await shareThread("Private to the link");
  const scope = { versionId: site.currentVersionId, aggregate: true };
  await commentUnread(request(editor.cookie, { post: true }), site.slug, { ...scope, readerId: editor.id, through: 0 });
  const unread = await commentUnread(request(editor.cookie), site.slug, scope);
  expect(unread.messages.map(message => message.threadId)).toEqual([main.detail.thread.id]);
  await revokeShare(hidden.share.id);
  const managed = await commentUnread(request(editor.cookie), site.slug, scope);
  expect(managed.messages.map(message => message.threadId)).toEqual([main.detail.thread.id]);
});

it("includes a share discussion once the editor joins it, until the link is revoked", async () => {
  const { site, owner, editor, input, shareThread } = await fixture();
  const main = await createComment(request(owner.cookie), site.slug, input("Main"));
  const joined = await shareThread("Joined through the link");
  await replyComment(request(editor.cookie, { token: joined.token }), site.slug, joined.thread.id, { body: "Here", clientRequestId: randomUUID() });
  const list = async () => {
    const page = await listComments(request(editor.cookie), site.slug, { kind: "aggregate", siteId: site.id, sort: "oldest" });
    expect(page.total).toBe(page.items.length);
    return page.items.map(item => item.thread.id).sort();
  };
  const unread = async () => {
    const scope = { versionId: site.currentVersionId, aggregate: true };
    await commentUnread(request(editor.cookie, { post: true }), site.slug, { ...scope, readerId: editor.id, through: 0 });
    return (await commentUnread(request(editor.cookie), site.slug, scope)).messages.map(message => message.threadId).sort();
  };
  const both = [main.detail.thread.id, joined.thread.id].sort();
  expect(await list()).toEqual(both);
  expect(await unread()).toEqual(both);
  await revokeShare(joined.share.id);
  expect(await list()).toEqual([main.detail.thread.id]);
  expect(await unread()).toEqual([main.detail.thread.id]);
});

it("offers an editor only the authors and links of discussions that editor can open", async () => {
  const { site, owner, editor, input, shareThread } = await fixture();
  const visitor = await identity();
  await createComment(request(owner.cookie), site.slug, input("Main"));
  const joined = await shareThread("Joined through the link", "Partners");
  await replyComment(request(editor.cookie, { token: joined.token }), site.slug, joined.thread.id, { body: "Here", clientRequestId: randomUUID() });
  const hidden = await shareThread("Private to the link", "Investors", visitor);
  const options = async (cookie: string) => {
    const response = await discussionOptions(
      new Request(`${origin}/api/v1/artifacts/${site.slug}/comments/options`, { headers: { cookie } }), { params: Promise.resolve({ slug: site.slug }) });
    expect(response.status).toBe(200);
    const body = await response.json() as { shares: { id: string }[]; authors: { id: string }[] };
    return { text: JSON.stringify(body), shares: body.shares.map(s => s.id).sort(), authors: body.authors.map(a => a.id).sort() };
  };
  expect(await options(owner.cookie)).toMatchObject({
    shares: [joined.share.id, hidden.share.id].sort(), authors: [owner.id, visitor.id].sort(),
  });
  const offered = await options(editor.cookie);
  expect(offered).toMatchObject({ shares: [joined.share.id], authors: [owner.id] });
  expect(offered.text).not.toContain("Investors");
  await revokeShare(joined.share.id);
  expect(await options(editor.cookie)).toMatchObject({ shares: [], authors: [owner.id] });
});

it("shows a linked result exactly when that version can be read", async () => {
  const { site, owner, scope, input } = await fixture();
  const reader = await identity();
  const main = await createComment(request(owner.cookie), site.slug, input("Main"));
  const token = createId("token");
  const pinned = await createShare({
    id: createId("shr"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "comment",
    passcodeHash: null, label: null, createdBy: owner.id, createdAnonId: null, expiresAt: null, versionId: site.currentVersionId,
  });
  await createComment(request(reader.cookie, { token }), site.slug, { ...input("Pinned"), scope: { ...scope, entry: { kind: "share", shareId: pinned.id } } });
  await associateCommentResult(request(owner.cookie, { post: true }), site.slug, main.detail.thread.id, { expectedRevision: 1, versionId: site.currentVersionId });
  await replaceSiteContent(site.slug, { mode: "paste", html: "<h1>Next</h1>" }, testAudit());
  const answers = async () => {
    const detail = await getCommentDetail(request(reader.cookie), site.slug, main.detail.thread.id);
    const agent = await getAgentContext(request(reader.cookie), site.slug, main.detail.thread.id);
    return [detail.thread.resultVersionId === site.currentVersionId, agent.capabilities.canExportSource];
  };
  expect(await answers()).toEqual([true, true]);
  await revokeShare(pinned.id);
  expect(await answers()).toEqual([false, false]);
});

it("reads a list with the same number of queries for two threads or eight", async () => {
  const { site, owner, scope, input } = await fixture();
  const count = async () => {
    const query = vi.spyOn(metadata, "rbacQuery");
    await listComments(request(owner.cookie), site.slug, { kind: "space", scope });
    const calls = query.mock.calls.length;
    query.mockRestore();
    return calls;
  };
  for (let i = 0; i < 2; i++) await createComment(request(owner.cookie), site.slug, input(`Thread ${i}`));
  const two = await count();
  for (let i = 2; i < 8; i++) await createComment(request(owner.cookie), site.slug, input(`Thread ${i}`));
  expect(await count()).toBe(two);
});

it("continues an existing search cursor with the original ordering and excerpt", async () => {
  const { site, owner, input } = await fixture();
  const query = { kind: "aggregate" as const, siteId: site.id, q: "note", sort: "oldest" as const, limit: 1 };
  const write = (text: string) => createComment(request(owner.cookie), site.slug, input(text));
  const { detail: { thread } } = await write("Note one");
  const { detail: next } = await write("x".repeat(80) + "Note two");
  await rbacQuery("UPDATE comment_threads SET created_at=$1 WHERE id=$2", [thread.createdAt + 1, next.thread.id]);
  const filter = { kind: "aggregate", siteId: site.id, versionId: null, entry: null, status: null, q: "note",
    participated: null, authorUserId: null, sort: "oldest" };
  const cursor = Buffer.from(JSON.stringify({ filter, time: thread.createdAt, id: thread.id })).toString("base64url");
  expect((await listComments(request(owner.cookie), site.slug, query)).nextCursor).toBe(cursor);
  const page = await listComments(request(owner.cookie), site.slug, { ...query, cursor });
  expect(page.items[0].searchMatch).toEqual({ messageId: next.messages.items[0].id, excerpt: "…" + "x".repeat(60) + "Note two" });
  expect(page).not.toHaveProperty("total");
});

it("pages through threads and messages that share a timestamp without gaps or repeats", async () => {
  const { site, owner, scope, input } = await fixture();
  vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const threads: string[] = [];
  for (let i = 0; i < 5; i++) threads.push((await createComment(request(owner.cookie), site.slug, input(`Thread ${i}`))).detail.thread.id);
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await listComments(request(owner.cookie), site.slug, { kind: "space", scope, limit: 2, cursor });
    seen.push(...page.items.map(item => item.thread.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(seen).toHaveLength(5);
  expect([...seen].sort()).toEqual([...threads].sort());
});

it("finds a comment in any case, in any alphabet", async () => {
  const { site, owner, scope, input } = await fixture();
  const { detail } = await createComment(request(owner.cookie), site.slug, input("Поправьте Überschrift"));
  for (const q of ["поправьте", "ÜBERSCHRIFT"]) {
    const page = await listComments(request(owner.cookie), site.slug, { kind: "space", scope, q });
    expect(page.items.map(item => item.thread.id)).toEqual([detail.thread.id]);
  }
});

it("hides a result version the publication policy withholds", async () => {
  const { site, owner, input } = await fixture();
  const { detail } = await createComment(request(owner.cookie), site.slug, input("Main"));
  await associateCommentResult(request(owner.cookie, { post: true }), site.slug, detail.thread.id, { expectedRevision: 1, versionId: site.currentVersionId });
  vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  const read = await getCommentDetail(request(owner.cookie), site.slug, detail.thread.id);
  expect(read.originalVersion?.preview).toBeNull();
  expect(read.thread.resultVersionId).toBeNull();
});
