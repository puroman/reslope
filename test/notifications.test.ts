import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import * as access from "@/lib/comments/access";
import { getCommentDetail, replyComment } from "@/lib/comments/service";
import * as db from "@/lib/db";
import { pruneNotifications } from "@/lib/notifications/service";
import type { NotificationItem } from "@reslope/contracts/notifications";
import { authorizePreview } from "@/lib/preview-access";
import * as sessions from "@/lib/session";
import { getSiteBySlug } from "@/lib/db-sites";
import { replaceSiteContent } from "@/lib/sites";
import { expectFields } from "./fixtures/api-contract";
import { review } from "./fixtures/discussion-events";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
import {
  hasUnreadNotifications, listNotifications, markNotificationsRead, notificationTarget, subscription,
} from "./notification-requests";

async function conversation(restricted = false) {
  const board = await review(restricted);
  const { editor, guest, slug } = board;
  const link = restricted ? await board.invite() : null;
  const thread = await board.startDocument(link?.scope);
  const send = (writer = guest, body = "More contrast", clientRequestId = randomUUID(), token = writer === guest ? link?.token : undefined) =>
    replyComment(writer.request({ token }), slug, thread, { body, clientRequestId });
  const follow = (person = editor, value?: boolean) => subscription(person.request(), slug, thread, value);
  const read = (person = editor, unread = false) => listNotifications(person.request(), unread).then(page => page.items);
  const badge = (person = editor) => hasUnreadNotifications(person.request()).then(value => value.hasUnread);
  return { ...board, link, thread, send, follow, read, badge };
}

async function delivery(count = 1) {
  const room = await conversation();
  for (let index = 0; index < count; index++) await room.send(room.guest, "Swatch " + index);
  const items = await room.read();
  expect(items).toHaveLength(count);
  return { ...room, items };
}

describe("Who gets a reply", () => {
  it("delivers a retried post once to the starter and subscribes the writer silently", async () => {
    const { send, guest, follow, read } = await conversation();
    const request = randomUUID();
    await send(guest, "Use blue", request);
    await send(guest, "Use blue", request);
    expect(await read()).toMatchObject([{ excerpt: "Use blue" }]);
    expect(await read(guest)).toEqual([]);
    expect(await follow(guest)).toEqual({ following: true });
  });

  it("keeps a discussion muted even if the starter writes again", async () => {
    const { send, editor, follow, read } = await conversation();
    await follow(editor, false);
    await send(editor);
    await send();
    expect(await follow()).toEqual({ following: false });
    expect(await read()).toEqual([]);
  });

  it("rechecks a resolved session before committing an unsubscribe", async () => {
    const { editor, thread, follow } = await conversation();
    const rows = () => db.rbacQuery("SELECT * FROM comment_subscriptions WHERE user_id=$1 AND thread_id=$2", [editor.id, thread]);
    const saved = await rows();
    expect(saved).toHaveLength(1);
    await db.rbacQuery("UPDATE sessions SET revoked_at=$1 WHERE id=$2", [Date.now(), editor.session.id]);
    vi.spyOn(sessions, "resolveSession").mockResolvedValue(editor.session);
    await expect(follow(editor, false)).rejects.toThrow(/expired|revoked/);
    expect(await rows()).toEqual(saved);
  });
});

describe("Inbox ownership and read marks", () => {
  it("clears the badge without marking messages in the discussion", async () => {
    const { editor, badge } = await delivery();
    expect(await badge()).toBe(true);
    await markNotificationsRead(editor.request());
    expect(await badge()).toBe(false);
    expect(await db.rbacQuery("SELECT * FROM comment_read_messages WHERE user_id=$1", [editor.id])).toEqual([]);
  });

  it("says where it leads in the form that docs/API.md promises to apps", async () => {
    const { items: [item], editor, slug, site, versionId, thread } = await delivery();
    const target = await notificationTarget(editor.request(), item.id);
    const { messages } = await getCommentDetail(editor.request(), slug, thread);
    expectFields("Open a notification", [target]);
    expect(target).toEqual({
      slug, title: site.title, scope: { siteId: site.id, versionId, entry: { kind: "main" } },
      filePath: "index.html", packagePaths: false, threadId: thread, messageId: messages.items.at(-1)!.id,
    });
  });

  it("leaves the notification private and unread after foreign and cross-site requests", async () => {
    const { guest, editor, badge, items, read } = await delivery();
    expect(await notificationTarget(guest.request(), items[0].id)).toBeNull();
    await markNotificationsRead(guest.request(), items[0].id);
    expect((await read())[0].readAt).toBeNull();
    expect(await badge()).toBe(true);
    const forged = editor.request();
    forged.headers.set("origin", "https://elsewhere.example");
    await expect(markNotificationsRead(forged)).rejects.toMatchObject({ statusCode: 403 });
    expect(await badge()).toBe(true);
  });

  it("treats a blank id as a missing item", async () => {
    const { editor, read, items } = await delivery(2);
    expect(await markNotificationsRead(editor.request(), "")).toEqual({ ok: true });
    expect(await read(editor, true)).toEqual(items);
  });

  it("combines individual marks with an inclusive time limit", async () => {
    const { editor, items, read, badge } = await delivery(3);
    const past = Date.now() - 60_000;
    for (const [i, item] of items.entries()) {
      await db.rbacQuery("UPDATE user_notifications SET created_at=$1 WHERE id=$2", [past - i * 1000, item.id]);
    }
    await markNotificationsRead(editor.request(), items[0].id);
    expect(await read(editor, true)).toMatchObject([{ id: items[1].id }, { id: items[2].id }]);
    await markNotificationsRead(editor.request(), undefined, past - 2000);
    expect(await read(editor, true)).toMatchObject([{ id: items[1].id }]);
    expect(await badge()).toBe(true);
    await markNotificationsRead(editor.request(), undefined, past + 86_400_000);
    expect(await badge()).toBe(false);
  });
});

async function shared() {
  const room = await conversation(true);
  await room.send();
  await room.send(room.editor);
  return { ...room, link: room.link! };
}

describe("Access at the time of reading", () => {
  it("requires proof before a guest can subscribe to a private link", async () => {
    const { guest, follow } = await conversation(true);
    await expect(follow(guest, true)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("withdraws the guest's details and preview key on revocation while the owner can still read", async () => {
    const { link, site, guest, editor, thread, versionId, badge, read } = await shared();
    const [notice] = await read(guest);
    expect(notice.available).toBe(true);
    expect(await notificationTarget(guest.request(), notice.id)).toMatchObject({ slug: site.slug });
    const preview = guest.request({ query: "v=" + versionId });
    preview.headers.delete("origin");
    const key = (await authorizePreview(preview, site, null))?.key;
    expect(key).toBeTruthy();
    await revokeShare(link.id);
    expect(await authorizePreview(guest.request(), site, key!)).toBeNull();
    expect(await badge(guest)).toBe(false);
    expect(await read(guest)).toEqual([{ id: notice.id, createdAt: notice.createdAt, readAt: null, available: false }]);
    expect(await getCommentDetail(editor.request(), site.slug, thread)).toMatchObject({ thread: { id: thread } });
  });

  it("keeps the owner's independent preview grant after the same link is revoked", async () => {
    const { editor, site, send, link } = await conversation(true);
    await send(editor, "Ready", randomUUID(), link!.token);
    expect(await db.rbacQuery("SELECT * FROM share_access_receipts WHERE user_id=$1", [editor.id])).toHaveLength(1);
    const key = (await authorizePreview(editor.request(), site, null))?.key;
    expect(key).toBeTruthy();
    await revokeShare(link!.id);
    expect(await authorizePreview(editor.request(), site, key!)).not.toBeNull();
  });

  it("rechecks a renewed receipt through expiry, a policy change and a tenant move", async () => {
    const { link, site, thread, guest, send } = await shared();
    const open = () => getCommentDetail(guest.request(), site.slug, thread);
    async function renew() {
      await expect(open()).rejects.toMatchObject({ statusCode: 404 });
      await send(guest, "Rejoin with the link");
      expect((await open()).thread.id).toBe(thread);
    }
    expect((await open()).thread.id).toBe(thread);
    await db.rbacQuery("UPDATE share_access_receipts SET expires_at=0 WHERE user_id=$1", [guest.id]);
    await renew();
    await db.rbacQuery("UPDATE site_shares SET access_revision=access_revision+1 WHERE id=$1", [link.id]);
    await renew();
    const org = randomUUID();
    await db.rbacQuery("INSERT INTO tenants(id,name) VALUES($1,'Printing')", [org]);
    await db.rbacQuery("UPDATE sites SET tenant_id=$1 WHERE id=$2", [org, site.id]);
    await expect(open()).rejects.toMatchObject({ statusCode: 404 });
  });

  it("retains only receipt metadata when a public site goes private", async () => {
    const { guest, site, send, editor, read, badge } = await conversation();
    await updateSiteVisibility(site.id, "public");
    await send();
    await send(editor, "Slate");
    const [item] = await read(guest);
    const target = () => notificationTarget(guest.request(), item.id);
    expect(item).toMatchObject({ excerpt: "Slate", available: true, shared: false, shareLabel: null });
    expect(await target()).toMatchObject({ slug: site.slug });
    await updateSiteVisibility(site.id, "private");
    expect(await target()).toBeNull();
    expect(await read(guest)).toEqual([{ id: item.id, createdAt: item.createdAt, readAt: null, available: false }]);
    expect(await read(guest, true)).toEqual([]);
    expect(await badge(guest)).toBe(false);
  });
});

describe("The artifact of a notification", () => {
  const picture = (siteId: string, versionId: string, status = "ready", revision = 0) => db.rbacQuery(
    `INSERT INTO site_thumbnails(site_id,version_id,status,preview_revision,updated_at) VALUES($1,$2,$3,$4,1)
     ON CONFLICT(site_id) DO UPDATE SET version_id=excluded.version_id,status=excluded.status,preview_revision=excluded.preview_revision`,
    [siteId, versionId, status, revision]);
  async function next(slug: string, userId: string) {
    await replaceSiteContent(slug, { mode: "paste", html: "<h2>Night</h2>" }, { actor: { kind: "user", userId, anonId: null }, method: "api", ip: null, userAgent: null });
    return (await getSiteBySlug(slug))!.currentVersionId;
  }
  const artifacts = (items: NotificationItem[]) => items.map(item => item.available ? item.artifact : "closed");

  it("comes with the version that was meant and a picture once there is one", async () => {
    const { read, slug, site, versionId, editor } = await delivery();
    const bare = artifacts(await read());
    expect(bare).toEqual([{ slug, versionId }]);
    await picture(site.id, versionId, "failed");
    expect(artifacts(await read())).toEqual([{ slug, versionId }]);
    await picture(site.id, versionId, "ready", 2);
    const pictured = artifacts(await read());
    expect(pictured).toEqual([{ slug, versionId, thumbnailVersion: versionId + ".p2" }]);
    expectFields("The artifact of a notification", [...bare, ...pictured]);
    const currentVersionId = await next(slug, editor.id);
    await picture(site.id, currentVersionId);
    expect(currentVersionId).not.toBe(versionId);
    expect(artifacts(await read())).toEqual([{ slug, versionId, thumbnailVersion: currentVersionId }]);
  });

  it("names the version that a reader opens now if the one that was meant is history", async () => {
    const { guest, editor, send, read, site, slug, versionId } = await conversation();
    await updateSiteVisibility(site.id, "public");
    await send();
    await send(editor, "Slate");
    expect(artifacts(await read(guest))).toEqual([{ slug, versionId }]);
    const currentVersionId = await next(slug, editor.id);
    const [item] = await read(guest);
    expect(item).toMatchObject({ versionNumber: 1, artifact: { slug, versionId: currentVersionId } });
    expect(await notificationTarget(guest.request(), item.id)).toMatchObject({ scope: { versionId: currentVersionId } });
  });

  it("stays away from someone who only has a separate link", async () => {
    const { guest, editor, read, slug, site, versionId, send } = await shared();
    await picture(site.id, versionId);
    await send();
    const [item] = await read(guest);
    expect(item).toMatchObject({ available: true, shared: true });
    expect(item).not.toHaveProperty("artifact");
    expect(JSON.stringify(item)).not.toContain(slug);
    expect(artifacts(await read(editor)).at(0)).toEqual({ slug, versionId, thumbnailVersion: versionId });
  });

  it.each(["closed", "taken down", "deleted"])("is gone with everything else once the artifact is %s", async way => {
    const { guest, editor, send, read, site, versionId, slug } = await conversation();
    await updateSiteVisibility(site.id, "public");
    await picture(site.id, versionId);
    await send();
    await send(editor, "Slate");
    expect(artifacts(await read(guest))).toEqual([{ slug, versionId, thumbnailVersion: versionId }]);
    if (way === "closed") await updateSiteVisibility(site.id, "private");
    else await db.rbacQuery(`UPDATE sites SET ${way === "deleted" ? "deleted_at" : "taken_down_at"}=1 WHERE id=$1`, [site.id]);
    const after = await read(guest);
    expect(artifacts(after)).toEqual(["closed"]);
    expect(Object.keys(after[0]).sort()).toEqual(["available", "createdAt", "id", "readAt"]);
  });
});

describe("Reading an inbox", () => {
  it("opens the list, badge, link and follow status without taking a write transaction", async () => {
    const { editor, read, follow, badge } = await delivery();
    const transaction = vi.spyOn(db, "rbacTransaction");
    const [notice] = await read();
    expect(await badge()).toBe(true);
    expect(await notificationTarget(editor.request(), notice.id)).not.toBeNull();
    expect(await follow()).toEqual({ following: true });
    expect(transaction).not.toHaveBeenCalled();
  });

  const endings: Record<string, (room: Awaited<ReturnType<typeof conversation>>) => Promise<unknown>> = {
    "the artifact is closed": ({ site }) => updateSiteVisibility(site.id, "private"),
    "the artifact is taken down": ({ site }) => db.rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id]),
    "the session ends": ({ guest }) => db.rbacQuery("UPDATE sessions SET revoked_at=1 WHERE user_id=$1", [guest.id]),
    "the account is disabled": ({ guest }) => db.rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [guest.id]),
  };
  it.each(Object.keys(endings))("shows no text that was edited after %s, also in a request that is already running", async way => {
    const room = await conversation(), { site, send, editor, guest, thread } = room;
    await updateSiteVisibility(site.id, "public");
    await send();
    await send(editor, "Slate");
    expect(await room.read(guest)).toMatchObject([{ excerpt: "Slate" }]);
    const run = db.rbacQuery;
    let edited = false;
    vi.spyOn(db, "rbacQuery").mockImplementation(async (sql, params) => {
      if (!edited && sql.includes("AS share_label")) {
        edited = true;
        await endings[way](room);
        await run("UPDATE comment_messages SET body='Slate, for insiders',rich_content=NULL WHERE thread_id=$1 AND author_user_id=$2", [thread, editor.id]);
      }
      return run(sql, params);
    });
    const answer = await room.read(guest).then(JSON.stringify, error => error);
    expect(edited).toBe(true);
    if (way.startsWith("the artifact")) expect(JSON.parse(answer)).toMatchObject([{ available: false }]);
    else expect(answer).toMatchObject({ statusCode: 401 });
    expect(String(answer)).not.toContain("Slate");
  });

  it("loads a dozen excerpts and version labels for the cost of one in the same space", async () => {
    const { read, send, guest } = await delivery();
    const queries = vi.spyOn(db, "rbacQuery");
    await read();
    const budget = queries.mock.calls.length;
    for (let n = 1; n < 12; n++) await send(guest, "Swatch " + n);
    queries.mockClear();
    const authorize = vi.spyOn(access, "resolveCommentAccess");
    const items = await read();
    expect(items).toHaveLength(12);
    expect(items.every(item => item.available && item.versionNumber === 1 && /^Swatch \d+$/.test(item.excerpt))).toBe(true);
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(queries).toHaveBeenCalledTimes(budget);
  });

  it("passes a full page of withdrawn invitations to find an older readable reply", async () => {
    const { guest, editor, startDocument, slug, link, read, badge } = await shared();
    const restricted = await startDocument(link.scope, guest);
    const open = await review();
    await updateSiteVisibility(open.site.id, "public");
    const visible = await open.startDocument(open.main, guest);
    await replyComment(editor.request(), open.slug, visible, { body: "Accessible", clientRequestId: randomUUID() });
    for (let n = 0; n < 35; n++) {
      await replyComment(editor.request(), slug, restricted, { body: "Private", clientRequestId: randomUUID() });
    }
    await revokeShare(link.id);
    const authorize = vi.spyOn(access, "resolveCommentAccess");
    const sql = vi.spyOn(db, "rbacQuery");
    expect(await badge(guest)).toBe(true);
    expect(authorize).toHaveBeenCalledTimes(2);
    for (const [query] of sql.mock.calls) {
      expect(query).not.toMatch(/author_display_name|COUNT\(\*\) AS n FROM versions|AS share_label/);
    }
    expect(await read(guest, true)).toMatchObject([{ threadId: visible, excerpt: "Accessible" }]);
  });

  it("continues through a tie without duplicating or skipping a reply", async () => {
    const { editor, send } = await conversation();
    for (let i = 0; i < 33; i++) await send();
    const time = Date.now() - 1000;
    await db.rbacQuery("UPDATE user_notifications SET created_at=$1 WHERE recipient_user_id=$2", [time, editor.id]);
    const page = await listNotifications(editor.request());
    expect(page.items).toHaveLength(30);
    expect(page.items[29].createdAt).toBe(time);
    expect(page.nextCursor).toEqual({ time, id: page.items[29].id });
    const rest = await listNotifications(editor.request(), false, page.nextCursor!);
    expect(rest.nextCursor).toBeNull();
    expect(rest.items).toHaveLength(3);
    const ids = [...page.items, ...rest.items].map(item => item.id);
    expect(ids).toEqual([...new Set(ids)].sort().reverse());
  });
});

it.each(["default", "stored"])("prunes deliveries and receipts under the %s policy without deleting the discussion", async policy => {
  const { guest, thread } = await shared();
  const now = Date.now(), day = 86_400_000;
  const events = () => db.rbacQuery(
    "SELECT e.id FROM notification_events e JOIN comment_messages m ON e.message_id=m.id WHERE m.thread_id=$1 ORDER BY e.id", [thread],
  );
  const history = async () => ({
    messages: await db.rbacQuery("SELECT id FROM comment_messages WHERE thread_id=$1 ORDER BY id", [thread]),
    followers: await db.rbacQuery("SELECT * FROM comment_subscriptions WHERE thread_id=$1 ORDER BY user_id", [thread]),
  });
  const before = await history();
  const [old, recent] = await events();
  await db.rbacQuery("UPDATE notification_events SET created_at=$1 WHERE id=$2", [policy === "stored" ? now - 31 * day : 1, String(old.id)]);
  await db.rbacQuery("UPDATE notification_events SET created_at=$1 WHERE id=$2", [now - 5 * day, String(recent.id)]);
  await db.rbacQuery("UPDATE share_access_receipts SET expires_at=1 WHERE user_id=$1", [guest.id]);
  await db.rbacTransaction(async q => {
    if (policy === "stored") {
      await q("INSERT INTO settings(scope,key,value,updated_at) VALUES('global','notificationRetentionDays','30',$1)", [now]);
    }
    await pruneNotifications(q, now, policy === "stored" ? 1 : 90);
    if (policy === "stored") await q("DELETE FROM settings WHERE scope='global' AND key='notificationRetentionDays'");
  });
  expect(await events()).toEqual([recent]);
  expect(await db.rbacQuery("SELECT * FROM user_notifications WHERE event_id=$1", [String(old.id)])).toEqual([]);
  expect(await db.rbacQuery("SELECT * FROM share_access_receipts WHERE user_id=$1", [guest.id])).toEqual([]);
  expect(await history()).toEqual(before);
});
