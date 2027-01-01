import { describe, expect, it, vi } from "vitest";
import * as database from "@/lib/db";
import { mentions } from "@/lib/application/discussions/routes";
import { mentionAudience } from "@/lib/comments/mentions";
import { createComment, mutateMessage, replyComment } from "@/lib/comments/service";
import { mayMention, mentionCandidates, syncMentions } from "@/lib/discussions/mentions";
import { MENTION_CANDIDATE_LIMIT as limit, normalizedMentions, rebaseMentions } from "@reslope/contracts/discussions/mention-types";
import { typedMention } from "@reslope/ui/comments/core/mentions";
import { commentTextParts } from "@reslope/ui/comments/core/format";
import { account, board, draft, prose, visit, type Visitor } from "./fixtures/discussion";
import { listNotifications, markNotificationsRead } from "./notification-requests";
import { revokeShare } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";

const sql = database.rbacQuery;
const tag = (userId: string, label: string, start = 0) => ({ userId, label, start, end: start + label.length + 1 });
const inbox = (id: string) => sql("SELECT * FROM user_notifications WHERE recipient_user_id=$1", [id]);

async function conversation(privateLink = false) {
  const b = await board(privateLink ? "private" : "public");
  await sql("UPDATE users SET display_name='Sky' WHERE id=$1", [b.author.id]);
  const link = privateLink ? await b.link("comment", "login", b.versionId) : null;
  const scope = link?.scope ?? b.main;
  const { thread } = await b.start(b.author, scope);
  const audience = mentionAudience(b.site, scope, { userId: b.author.id });
  const join = (person: Visitor = b.reader) => b.answer(thread, link?.as(person) ?? person);
  const search = (query = "") => mentionCandidates(sql, audience, query);
  const address = (person: Visitor, recipient: string, label: string) =>
    replyComment(visit(person), b.slug, thread, { ...prose("@" + label), mentions: [tag(recipient, label)] });
  return { ...b, thread, audience, join, search, address, share: link };
}

describe("Selecting a name in the editor", () => {
  it.each(["你好@", "请@", "看看，@", "한국어@", "こんにちは@", "Hello @", "@"])("starts a search in %s", text => {
    expect(typedMention(text, text.length)).toEqual({ query: "", from: text.indexOf("@") });
  });
  it.each(["user@example", "user.name@", "élise@", "café@", "x@@", "123@"])("ignores an embedded @ in %s", text => {
    expect(typedMention(text, text.length)).toBeNull();
  });
  it("stops at the caret even when the sentence continues", () => {
    expect(typedMention("你好@小林 后面", 5)).toEqual({ from: 2, query: "小林" });
  });
  it("uses UTF-16 offsets for pasted text, trims and partial replacements", () => {
    const bear = tag("u", "熊😀");
    expect(rebaseMentions("@熊😀 ok", "Hi @熊😀 ok", [bear])).toEqual([tag("u", "熊😀", 3)]);
    expect(rebaseMentions("@熊😀 ok", "@熊 ok", [bear])).toEqual([]);
    expect(normalizedMentions("  @熊😀 ", [tag("u", "熊😀", 2)])).toEqual([bear]);
    const mark = tag("one", "森🚲"), text = "@森🚲 yep";
    expect(rebaseMentions(text, "✅ " + text, [mark])).toEqual([tag("one", "森🚲", 2)]);
    expect(rebaseMentions(text, "@森 yep", [mark])).toEqual([]);
    expect(normalizedMentions(" \t " + text + " ", [tag("one", "森🚲", 3)])).toEqual([mark]);
  });
  it("forgets a person whose name became another one, and nobody else", () => {
    const ann = tag("ann", "Ann");
    for (const [before, after] of [["@Ann", "@Anna"], ["@Ann then", "@Annthen"], ["@Ann-", "@Ann-M"], ["@Ann", "@Annémone"], ["@Ann ", "@An "]]) expect(rebaseMentions(before!, after!, [ann]), after).toEqual([]);
    for (const [before, after] of [["@Ann", "@Ann."], ["@Ann", "@Ann’s"], ["@Ann ", "@Ann"], ["@Ann-", "@Ann- "], ["@Annas", "@Annas Text"], ["@Annas", "@Annas"], ["@Ann", "@Ann様"]]) expect(rebaseMentions(before!, after!, [ann]), after).toEqual([ann]);
    expect(rebaseMentions("@Ann ", "@@Ann ", [ann])).toEqual([tag("ann", "Ann", 1)]);
    expect(rebaseMentions("@Ann", "@Anna @Ann", [ann])).toEqual([tag("ann", "Ann", 6)]);
    expect(rebaseMentions("@민수", "@민수가", [tag("minsu", "민수")])).toEqual([tag("minsu", "민수")]);
  });
  it("names one person in one place, and nobody if two could be meant", () => {
    const two = (other: string) => normalizedMentions("@Ann", rebaseMentions("@Ann @Ann", "@Ann", [tag("ann", "Ann"), tag(other, "Ann", 5)]));
    expect(two("ann")).toEqual([tag("ann", "Ann")]);
    expect(two("other")).toEqual([]);
  });
  it("locates names in inline code and link captions in the source text", () => {
    const text = "`@Owner` [@Reader](https://example.com) @Owner";
    const parts = commentTextParts(text);
    expect(parts.filter(p => p.kind !== "text").map(p => p.start)).toEqual([1, 10]);
    for (const p of parts) expect(text.slice(p.start, p.start + p.text.length)).toBe(p.text);
  });
});

describe("Candidate search", () => {
  it.each([["River", "iver"], ["Ольга", "ОЛЬ"], ["Reader", "Reader"]])("finds %s through the read-only route", async (name, prefix) => {
    const { join, reader, author, versionId, params } = await conversation();
    await join();
    await sql("UPDATE users SET display_name=$1 WHERE id=$2", [name, reader.id]);
    const transaction = vi.spyOn(database, "rbacTransaction");
    const result = await mentions.GET(visit(author, "?" + new URLSearchParams({ versionId, q: prefix })), params);
    expect(result.status).toBe(200);
    expect((await result.json()).items).toEqual([{ userId: reader.id, label: name }]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("matches accents anywhere in a member name", async () => {
    const { site, search } = await conversation();
    const member = await account("Émile Ångström");
    await putUserSiteRole(sql, site.id, member.id, "commenter", null);
    for (const fragment of ["Émile", "Ång", "ström"]) expect((await search(fragment)).items).toEqual([{ userId: member.id, label: "Émile Ångström" }]);
  });

  it("returns a usable label when the 100th code unit begins an emoji", async () => {
    const { site, search, address, author } = await conversation();
    const label = "a".repeat(99), member = await account(label + "😀z");
    await putUserSiteRole(sql, site.id, member.id, "commenter", null);
    expect((await search("aaa")).items).toEqual([{ userId: member.id, label }]);
    await address(author, member.id, label);
    expect((await listNotifications(visit(member))).items).toHaveLength(1);
  });

  it.each([20, 21, 25])("checks at most twenty permissions for %i inaccessible writers", async count => {
    const { audience, join } = await conversation();
    for (let n = 0; n < count; n++) await join(await account("Writer " + n));
    const canRead = vi.fn(async () => false);
    expect(await mentionCandidates(sql, { ...audience, canRead }, "")).toEqual({ truncated: true, items: [] });
    expect(canRead).toHaveBeenCalledTimes(20);
  });

  it("finds an eligible commenter behind a full page of viewers under the members policy", async () => {
    const { site, search } = await conversation();
    await sql("UPDATE site_comment_settings SET main_policy='members',reader_access=0 WHERE site_id=$1", [site.id]);
    for (let n = 0; n < limit; n++) await putUserSiteRole(sql, site.id, (await account("Viewer " + n)).id, "viewer", null);
    const member = await account("Willow");
    await putUserSiteRole(sql, site.id, member.id, "commenter", null);
    expect((await search()).items).toEqual([{ userId: member.id, label: "Willow" }]);
  });

  it("reserves a place for a current member ahead of former writers", async () => {
    const { site, join, search } = await conversation();
    for (let n = 0; n < limit; n++) await join(await account("Past " + n));
    await sql("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    const member = await account("Willow");
    await putUserSiteRole(sql, site.id, member.id, "commenter", null);
    expect((await search()).items).toEqual([{ userId: member.id, label: "Willow" }]);
  });

  it("drops disabled contributors", async () => {
    const { join, reader, search } = await conversation();
    await join();
    await sql("UPDATE users SET disabled_at=$1 WHERE id=$2", [Date.now(), reader.id]);
    expect((await search("River")).items).toEqual([]);
  });
});

describe("A reference must identify a real participant at commit", () => {
  it.each([
    ["unrelated account", "Cliff", "unavailable"],
    ["forged label", "Impostor", "label changed"],
    ["incorrect end", "Sky", "Invalid mention range"],
    ["wrong text", "Sky", "Invalid mention range"],
  ])("rolls back the reply for %s", async (fault, label, reason) => {
    const { reader, author, thread, slug } = await conversation();
    const mention = tag(fault === "unrelated account" ? (await account(label)).id : author.id, label);
    if (fault === "incorrect end") mention.end++;
    const body = fault === "wrong text" ? "@Ash" : "@" + label;
    await expect(replyComment(visit(reader), slug, thread, { ...prose(body), mentions: [mention] }))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining(reason) });
    expect(await sql("SELECT id FROM comment_messages WHERE thread_id=$1", [thread])).toHaveLength(1);
    expect(await inbox(author.id)).toEqual([]);
  });

  it("keeps link participants out of main", async () => {
    const { site, main, author, reader, join, search, share, audience } = await conversation(true);
    expect((await search()).items).toEqual([]);
    await join();
    expect((await search("riv")).items).toEqual([{ userId: reader.id, label: "River" }]);
    expect(await mayMention(sql, mentionAudience(site, main, { userId: author.id }), reader.id)).toBe(false);
    expect(await mayMention(sql, audience, reader.id)).toBe(true);
    await revokeShare(share!.id);
    expect(await mayMention(sql, audience, reader.id)).toBe(false);
  });

  it("ignores expired receipts before applying the page limit", async () => {
    const { reader, join, audience, search, author, site } = await conversation(true);
    for (let n = 0; n < 20; n++) {
      const former = await account("A" + String(n).padStart(2, "0"));
      await join(former);
      await sql("UPDATE share_access_receipts SET expires_at=$1 WHERE user_id=$2", [Date.now() - 1, former.id]);
    }
    await join();
    expect(await mayMention(sql, audience, reader.id)).toBe(true);
    expect((await search()).items).toEqual([{ userId: reader.id, label: "River" }]);
    const fromReader = mentionAudience(site, audience.scope, { userId: reader.id });
    expect((await mentionCandidates(sql, fromReader, "Sky")).items).toEqual([{ userId: author.id, label: "Sky" }]);
    await sql("UPDATE share_access_receipts SET revoked_at=$1 WHERE user_id=$2", [Date.now(), reader.id]);
    expect((await search()).items).toEqual([]);
  });
});

describe("One notification per person and message", () => {
  it("never sends the author a self-mention", async () => {
    const { address, author } = await conversation();
    await address(author, author.id, "Sky");
    expect((await listNotifications(visit(author))).items).toEqual([]);
  });

  it("keeps the follower's read notification after removing and restoring the name", async () => {
    const { address, author, reader, thread, slug } = await conversation();
    const message = await address(reader, author.id, "Sky");
    expect((await listNotifications(visit(author))).items).toMatchObject([{ available: true, mentioned: true }]);
    await markNotificationsRead(visit(author));
    const before = (await listNotifications(visit(author))).items;
    expect(before[0].readAt).not.toBeNull();
    const removed = await mutateMessage(visit(reader), slug, thread, message.id, { expectedRevision: message.revision, body: "Map", mentions: [] }, "edit");
    await mutateMessage(visit(reader), slug, thread, message.id,
      { expectedRevision: removed.revision, body: "@Sky", mentions: [tag(author.id, "Sky")] }, "edit");
    expect((await listNotifications(visit(author))).items.map(i => i.readAt)).toEqual([before[0].readAt]);
  });

  it("retains an existing reference after a receipt is withdrawn but forbids a new one", async () => {
    const { join, reader, author, address, audience, thread, slug, search } = await conversation(true);
    await join();
    const msg = await address(author, reader.id, "River");
    const saved = await inbox(reader.id);
    expect(saved.length).toBeGreaterThan(0);
    await sql("UPDATE share_access_receipts SET revoked_at=$1 WHERE user_id=$2", [Date.now(), reader.id]);
    expect(await mayMention(sql, audience, reader.id)).toBe(false);
    expect((await search()).items).toEqual([]);
    const change = (revision: number, include: boolean) => mutateMessage(visit(author), slug, thread, msg.id, {
      expectedRevision: revision, body: include ? "@River north" : "north", mentions: include ? [tag(reader.id, "River")] : [],
    }, "edit");
    const kept = await change(msg.revision, true);
    expect(await inbox(reader.id)).toEqual(saved);
    expect((await listNotifications(visit(reader))).items.every(i => !i.available)).toBe(true);
    const removed = await change(kept.revision, false);
    await expect(change(removed.revision, true)).rejects.toThrow("Mention recipient is unavailable");
  });

  it("joins a root notification even when a concurrent insert wins the race", async () => {
    const { main, reader, author, slug, join, audience } = await conversation();
    await join();
    const names = [tag(reader.id, "River")];
    const { detail } = await createComment(visit(author), slug, { ...draft(main, "@River"), mentions: names });
    expect((await listNotifications(visit(reader))).items).toHaveLength(1);
    await markNotificationsRead(visit(reader));
    const prior = await inbox(reader.id), id = detail.messages.items[0].id;
    await database.rbacTransaction(async query => {
      await query("DELETE FROM comment_mentions WHERE message_id=$1", [id]);
      await syncMentions((statement, values) => statement.startsWith("SELECT id FROM notification_events") ? Promise.resolve([]) : query(statement, values),
        audience, id, "@River", names, "user", Date.now());
    });
    expect(await inbox(reader.id)).toEqual(prior);
    expect(await sql("SELECT id FROM notification_events WHERE message_id=$1", [id])).toHaveLength(1);
  });
});
