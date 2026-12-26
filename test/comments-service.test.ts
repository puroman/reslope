import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import * as routes from "@/lib/application/discussions/routes";
import * as authorization from "@/lib/authz";
import * as db from "@/lib/db";
import * as versions from "@/lib/db-sites";
import * as sharing from "@/lib/share";
import * as access from "@/lib/comments/access";
import * as service from "@/lib/comments/service";
import { agentThread, getAgentContext } from "@/lib/comments/agent-context";
import { agentCommentListSchema, listAgentComments } from "@/lib/comments/agent-list";
import { commentBody } from "@/lib/comments/http";
import { siteLikes } from "@/lib/comments/likes";
import { createFingerprintCache, fingerprint } from "@/lib/comments/store";
import { checkRateLimit } from "@/lib/ratelimit";
import { previousNames } from "@/lib/sign-in/cookies";
import { getStorage } from "@/lib/storage";
import { board, draft, origin, visit, type Visitor } from "./fixtures/discussion";
import { revokeShare } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";

const sql = db.rbacQuery;
const denied = (promise: Promise<unknown>, statusCode: number) => expect(promise).rejects.toMatchObject({ statusCode });
const cookieOnly = ({ cookie }: { cookie: string }, query = "") =>
  new Request(origin + "/api/comments" + query, { headers: { cookie } });
const post = (actor: Visitor, body: unknown = {}) => visit(actor, "", body);

async function topic() {
  const b = await board();
  const message = await b.start();
  const { thread, root } = message;
  const read = (who: Visitor = b.author) => service.getCommentDetail(visit(who), b.slug, thread);
  const remove = (expectedRevision = 1) => service.mutateMessage(visit(b.author), b.slug, thread, root, { expectedRevision }, "delete");
  const edit = (actor: Visitor, body: string) => service.mutateMessage(visit(actor), b.slug, thread, root, { expectedRevision: 1, body }, "edit");
  const react = (actor: Visitor, emoji: string, add = true) => service.setCommentReaction(post(actor), b.slug, thread, root, emoji, add);
  const linkResult = (versionId: string | null, expectedRevision = 1, actor: Visitor = b.author) =>
    service.associateCommentResult(post(actor), b.slug, thread, { versionId, expectedRevision });
  return { ...b, ...message, read, remove, edit, react, linkResult };
}

describe("HTTP boundary", () => {
  it("returns a private 201, then a 200 for the same submission", async () => {
    const { author, main, params } = await board();
    const payload = draft(main);
    const submit = () => routes.threads.POST(post(author, payload), params);
    const first = await submit(), replay = await submit();
    expect(first.status).toBe(201);
    expect(first.headers.get("cache-control")).toContain("no-store");
    expect(replay.status).toBe(200);
    expect((await replay.json()).thread.id).toBe((await first.json()).thread.id);
    payload.anchor.filePath = "../secret";
    expect((await submit()).status).toBe(400);
  });

  it("starts a thread with uniqueQuote only if the page has the words once, and writes nothing otherwise", async () => {
    const { author, main, params, slug } = await board();
    const send = (exact: string, more: object = {}) => routes.threads.POST(post(author, { ...draft(main), uniqueQuote: true,
      anchor: { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "body", viewport: { width: 1, height: 1 }, quote: { exact }, ...more } }), params);
    const twice = await send("s");
    expect(twice.status).toBe(422);
    expect(await twice.json()).toEqual({ error: "The page has this quote 2 times", code: "quote_not_unique", count: 2, places: ["Atlas North shore", "Atlas North shore"] });
    expect(await (await send("south")).json()).toMatchObject({ code: "quote_not_found", count: 0, places: [] });
    for (const quote of [undefined, { exact: "North", end: "shore" }]) expect((await send("", { quote })).status).toBe(400);
    expect((await service.listAggregate(visit(author), slug, { limit: 30 })).items).toEqual([]);
    const taken = await send("North shore");
    expect(taken.status).toBe(201);
    expect((await taken.json()).thread.context.excerpt).toBe("North shore");
  });

  it.each(["versionId=x", "tracking=1", "__proto__=x", "history=true&shareId=missing"])(
    "rejects invalid list parameters %s", async extra => {
      const { params, author, versionId } = await board();
      const response = await routes.threads.GET(cookieOnly(author, "?versionId=" + versionId + "&" + extra), params);
      expect(response.status).toBe(400);
    });

  it.each([["parent path", 400], ["foreign origin", 401], ["large JSON", 413]] as const)(
    "refuses a create request with %s", async (fault, status) => {
      const { author, main, params } = await board();
      const input = draft(main);
      if (fault === "parent path") input.anchor.filePath = "../secret";
      if (fault === "large JSON") input.body = "海".repeat(23_000);
      const request = post(author, input);
      if (fault === "foreign origin") request.headers.set("origin", "https://attacker.example");
      expect((await routes.threads.POST(request, params)).status).toBe(status);
    });

  it.each([[65_536, 201], [65_537, 413]])("handles %i bytes of JSON without a JSON content type", async (size, status) => {
    const { author, main, params } = await board();
    const request = new Request(origin + "/api/comments", {
      method: "POST", headers: { cookie: author.cookie, origin },
      body: JSON.stringify(draft(main)).padEnd(size),
    });
    expect((await routes.threads.POST(request, params)).status).toBe(status);
  });

  it.each([null, "invalid", "NaN", "12"])("counts streamed bytes even with a length of %s", async length => {
    const request = new Request(origin, { method: "POST", body: "x".repeat(65_537) });
    if (length) request.headers.set("Content-Length", length);
    await denied(commentBody(request), 413);
  });
});

describe("One durable message per request", () => {
  it("serializes retries and remembers the submission after edits and deletion", async () => {
    const { main, author, slug } = await board();
    const original = draft(main, "Correct contour");
    const send = (body = original.body) => service.createComment(visit(author), slug, { ...original, body });
    const saves = await Promise.all([send(), send()]);
    const { thread, messages } = saves[0].detail;
    expect(saves.map(s => s.replayed).sort()).toEqual([false, true]);
    expect(saves[1].detail.thread.id).toBe(thread.id);
    const id = messages.items[0].id;
    expect((await send()).replayed).toBe(true);
    await service.mutateMessage(visit(author), slug, thread.id, id, { expectedRevision: 1, body: "Corrected" }, "edit");
    expect((await send()).replayed).toBe(true);
    await service.mutateMessage(visit(author), slug, thread.id, id, { expectedRevision: 2 }, "delete");
    const after = await service.getCommentDetail(visit(author), slug, thread.id);
    expect(after.messages.items).toMatchObject([{ content: { state: "deleted" } }]);
    expect(after.thread.context.excerpt).toBeNull();
    expect(await sql("SELECT body FROM comment_messages WHERE thread_id=$1", [thread.id])).toEqual([{ body: null }]);
    await denied(send("New content"), 409);
    expect(await sql("SELECT id FROM comment_threads WHERE space_id=$1", [after.space.id])).toEqual([{ id: thread.id }]);
  });

  it("allows one competing author edit after denying another reader", async () => {
    const { author, reader, edit, read } = await topic();
    await denied(edit(reader, "Replacement"), 403);
    const results = await Promise.allSettled([edit(author, "East"), edit(author, "West")]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")?.reason).toMatchObject({ statusCode: 409 });
    expect((await read()).messages.items[0].revision).toBe(2);
  });

  it("abandons creation if the site disappears while fetching evidence", async () => {
    const { site, start } = await board();
    const disk = getStorage(), size = disk.sizeOf.bind(disk);
    vi.spyOn(disk, "sizeOf").mockImplementationOnce(async (...args) => {
      const length = await size(...args);
      await versions.softDeleteSite(site.id);
      return length;
    });
    await denied(start(), 404);
    expect(await sql("SELECT id FROM comment_spaces WHERE site_id=$1", [site.id])).toEqual([]);
  });

  it("audits object IDs without copying private text into reasons", async () => {
    const { main, author, start, answer } = await board();
    const { thread } = await start(author, main, "Sensitive caption");
    const { id } = await answer(thread, author, "Sensitive note");
    const rows = await sql("SELECT reason,target_id FROM rbac_audit WHERE action='comment.mutation' AND actor_id=$1", [author.id]);
    expect(rows.map(row => row.target_id).sort()).toEqual([id, thread].sort());
    expect(JSON.stringify(rows)).not.toContain("Sensitive");
  });

  it("reads the retry secret once per operation and observes key rotation", async () => {
    await db.rbacTransaction(async query => {
      const read = vi.fn(query), cache = createFingerprintCache(), input = { body: "delta" };
      const previous = await fingerprint(read, input, cache);
      read.mockClear();
      expect(await fingerprint(read, input, cache)).toBe(previous);
      expect(read).not.toHaveBeenCalled();
      await query("UPDATE comment_secrets SET secret=$1 WHERE id='fingerprint'", [randomUUID()]);
      expect(await fingerprint(query, input, createFingerprintCache())).not.toBe(previous);
    });
  });
});

describe("Who can close a conversation", () => {
  it("checks the resolver and revision and keeps the name out of agent results", async () => {
    const { author, reader, thread, slug, read } = await topic();
    await denied(service.resolveComment(visit(reader), slug, thread, { expectedRevision: 1, status: "resolved" }), 403);
    const avatar = origin + "/face.png";
    await sql("UPDATE users SET display_name='Fern',avatar_url=$1 WHERE id=$2", [avatar, author.id]);
    const resolved = await service.resolveComment(visit(author), slug, thread, { expectedRevision: 1, status: "resolved" });
    expect(resolved.resolution).toMatchObject({ status: "resolved", resolvedByDisplayName: "Fern" });
    const queries = vi.spyOn(db, "rbacQuery");
    const detail = await read();
    expect(detail.thread.resolution).toMatchObject({ resolvedBy: author.id, resolvedByDisplayName: "Fern", status: "resolved" });
    expect(detail.messages.items[0].authorAvatarUrl).toBe(avatar);
    expect(queries.mock.calls.map(([sql]) => sql)).not.toContainEqual(expect.stringMatching(/^SELECT display_name FROM users/));
    const agent = await getAgentContext(visit(author), slug, thread);
    expect(agent.threads[0].thread.resolution).not.toHaveProperty("resolvedByDisplayName");
    await denied(service.resolveComment(visit(author), slug, thread, { expectedRevision: 1, status: "open" }), 409);
  });
});

describe("Finding a conversation", () => {
  it("loads only the next message page and preserves every reply after deleting the first message", async () => {
    const { answer, thread, root, author, slug, remove, read } = await topic();
    const ids = [root];
    for (let n = 0; n < 3; n++) ids.push((await answer(thread)).id);
    const page = (cursor?: string) => service.getMessages(visit(author), slug, thread, cursor, 2);
    const first = await page();
    expect(first.nextCursor).toBeTruthy();
    const queries = vi.spyOn(db, "rbacQuery");
    const second = await page(first.nextCursor!);
    expect(queries.mock.calls.filter(([s]) => s.includes("ROW_NUMBER() OVER (PARTITION BY m.thread_id"))).toHaveLength(1);
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(2);
    expect([...first.items, ...second.items].map(m => m.id).sort()).toEqual(ids.sort());
    await remove();
    expect((await read()).messages.items.map(m => m.id).sort()).toEqual(ids);
  });

  it("refuses a broken message cursor", async () => {
    const { author, slug, thread } = await topic();
    await denied(service.getMessages(visit(author), slug, thread, "not-a-cursor"), 400);
  });

  it("treats SQL wildcards literally in replies and rejects a cursor from another search", async () => {
    const { main, start, slug, reader, author, answer } = await board();
    for (const body of ["Survey", "Forecast"]) await answer((await start(author, main, body)).thread, reader, "Precise 50%_finding");
    const query = { kind: "space" as const, scope: main, q: "50%_", participated: true, limit: 1 };
    const first = await service.listComments(visit(reader), slug, query);
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    await denied(service.listComments(visit(reader), slug, { ...query, cursor: first.nextCursor!, q: "different" }), 400);
    for (const q of ["50%X", "50%ing", "50__finding"]) {
      expect((await service.listComments(visit(reader), slug, { ...query, q })).items).toEqual([]);
    }
    expect((await service.listComments(visit(author), slug, { ...query, limit: 30 })).items).toHaveLength(2);
  });

  it("requires an identity for participation search", async () => {
    const { main, slug } = await topic();
    await denied(service.listComments(visit(), slug, { kind: "space", scope: main, participated: true }), 401);
    await denied(service.listComments(visit({ cookie: "" }), slug, { kind: "space", scope: main, participated: true, q: "50%_", limit: 1 }), 401);
  });

  it("remembers participation after deleting the only matching reply", async () => {
    const { main, slug, reader, thread, answer } = await topic();
    const item = await answer(thread, reader, "Evergreen");
    await service.mutateMessage(visit(reader), slug, thread, item.id, { expectedRevision: 1 }, "delete");
    const filter = { kind: "space" as const, scope: main };
    expect((await service.listComments(visit(reader), slug, { ...filter, participated: true })).items).toMatchObject([{ thread: { id: thread } }]);
    expect((await service.listComments(visit(reader), slug, { ...filter, q: "Evergreen" })).items).toEqual([]);
  });

  it("finds the comments that name the reader and still do", async () => {
    const { main, slug, author, reader, start, answer } = await board();
    // Only people who take part can be mentioned.
    await answer((await start()).thread, reader);
    const named = { ...draft(main, "@River look"), mentions: [{ userId: reader.id, label: "River", start: 0, end: 6 }] };
    const { detail } = await service.createComment(post(author), slug, named);
    const list = (who: Visitor) => service.listComments(visit(who), slug, { kind: "space", scope: main, mentioned: true });
    expect((await list(reader)).items.map(item => item.thread.id)).toEqual([detail.thread.id]);
    expect((await list(author)).items).toEqual([]);
    await denied(list({ cookie: "" }), 401);
    await service.mutateMessage(visit(author), slug, detail.thread.id, detail.messages.items[0].id, { expectedRevision: 1, body: "look", mentions: [] }, "edit");
    expect((await list(reader)).items).toEqual([]);
  });

  it("counts each status beside a status filter and finds answered comments", async () => {
    const { main, slug, author, thread, start, linkResult, versionId } = await topic();
    const other = await start();
    await service.resolveComment(post(author), slug, other.thread, { status: "resolved", expectedRevision: 1 });
    const list = (filter: object) => service.listComments(visit(author), slug, { kind: "space", scope: main, ...filter });
    expect(await list({ status: "open" })).toMatchObject({ total: 1, counts: { open: 1, resolved: 1 } });
    expect(await list({})).toMatchObject({ total: 2, counts: { open: 1, resolved: 1 } });
    expect((await list({ answered: true })).items).toEqual([]);
    await linkResult(versionId);
    expect(await list({ answered: true })).toMatchObject({ items: [{ thread: { id: thread } }], counts: { open: 1, resolved: 0 } });
    const page = await list({ limit: 1 });
    expect(await list({ limit: 1, cursor: page.nextCursor! })).not.toHaveProperty("counts");
    await denied(list({ limit: 1, cursor: page.nextCursor!, answered: true }), 400);
  });

  it("checks each scope once per list and checks again on the next call", async () => {
    const { main, site, slug, reader, start } = await board();
    for (let n = 0; n < 3; n++) await start();
    const request = visit(reader), permission = vi.spyOn(access, "resolveCommentAccess");
    const list = () => service.listComments(request, slug, { kind: "space", scope: main });
    expect((await list()).items).toHaveLength(3);
    expect(permission).toHaveBeenCalledTimes(1);
    await sql("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    await denied(list(), 404);
    expect(permission).toHaveBeenCalledTimes(2);
  });

  it("refreshes aggregate and history rights when a reader becomes an editor", async () => {
    const { site, reader, main, slug } = await board();
    const permissions = () => service.getCommentPermissions(visit(reader), slug, main);
    expect(await permissions()).toMatchObject({ canReadVersions: false, canAggregate: false });
    // Somebody who may comment sees the current version only, like the pages of the versions themselves.
    await putUserSiteRole(sql, site.id, reader.id, "commenter", null);
    expect(await permissions()).toMatchObject({ canReadVersions: false });
    await putUserSiteRole(sql, site.id, reader.id, "editor", null);
    expect(await permissions()).toMatchObject({ canReadVersions: true, canAggregate: true });
  });
});

describe("The main discussion across publications", () => {
  it("paginates main history separately from links and keeps likes and unread replies", async () => {
    const { start, answer, reader, author, versionId, slug, link, publish, params, site } = await board();
    const old = await start(reader);
    const shared = await link("comment", "public", versionId);
    await start(shared.as(author), shared.scope);
    await siteLikes(visit(reader), slug, true);
    const latest = await publish(), current = await start(author, latest);
    const get = async (options: string) => (await routes.threads.GET(cookieOnly(reader, "?versionId=" + latest.versionId + options), params)).json();
    const history = "&history=true&limit=1";
    const first = await get(history);
    expect(first).toMatchObject({ total: 2, items: [{ thread: { id: current.thread } }] });
    expect((await get(history + "&cursor=" + first.nextCursor)).items).toMatchObject([
      { thread: { id: old.thread }, originalVersion: { number: 1, preview: null } },
    ]);
    expect((await get("")).total).toBe(1);
    expect((await get("&history=true")).total).toBe(2);
    expect((await service.getCommentDetail(visit(author), slug, old.thread)).originalVersion).toMatchObject({ number: 1, preview: { entry: "index.html" } });
    await answer(old.thread);
    expect((await service.getCommentDetail(visit(reader), slug, old.thread)).messages.items).toHaveLength(2);
    const scope = { versionId: latest.versionId, history: true };
    await service.commentUnread(post(reader), slug, { ...scope, readerId: reader.id, through: 0 });
    const later = await answer(old.thread, author);
    const result = await service.commentUnread(visit(reader), slug, scope);
    expect(result.messages.map(m => m.id).sort()).toEqual([later.id, current.root].sort());
    expect(await siteLikes(visit(reader), slug)).toMatchObject({ liked: true, count: 1 });
    await denied(start(reader), 403);
    await sql("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    expect((await routes.threads.GET(cookieOnly(reader, "?history=true&versionId=" + latest.versionId), params)).status).toBe(404);
  });

  it("answers a reader's attempt to pause an untouched discussion as if there were no settings", async () => {
    const { reader, slug } = await board();
    await denied(service.commentSettings(visit(reader), slug, { mainPolicy: "off" }), 404);
  });

  it("preserves the older private discussion policy until its rows are purged", async () => {
    const { reader, author, site, slug, thread, read, versionId } = await topic();
    await sql("UPDATE site_comment_settings SET reader_access=0 WHERE site_id=$1", [site.id]);
    await denied(service.commentSettings(visit(reader), slug, { mainPolicy: "off" }), 404);
    await service.commentSettings(visit(author), slug, { mainPolicy: "off" });
    await denied(read(reader), 404);
    expect((await read()).thread.id).toBe(thread);
    await service.commentUnread(post(author), slug, { readerId: author.id, versionId });
    await versions.softDeleteSite(site.id);
    await versions.purgeDeletedSite(site.id, Date.now(), Date.now(), async () => {});
    for (const table of ["site_comment_settings", "comment_read_scopes"]) {
      expect(await sql("SELECT site_id FROM " + table + " WHERE site_id=$1", [site.id])).toEqual([]);
    }
    expect(await sql("SELECT id FROM comment_threads WHERE id=$1", [thread])).toEqual([]);
  });
});

describe("Likes belong to the artifact", () => {
  it("applies desired state once and returns an actor's own activity", async () => {
    const { slug, author } = await board();
    const set = (liked: boolean) => siteLikes(visit(author), slug, liked, true);
    expect(await set(true)).toMatchObject({ count: 1, liked: true });
    expect(await set(true)).toMatchObject({ count: 1, liked: true, activity: [
      { id: expect.any(String), name: null, avatar: null, own: true, createdAt: expect.any(Number) },
    ] });
    expect(await set(false)).toMatchObject({ count: 0, liked: false });
  });

  it.each(["link", "anonymous"])("hides recent identities from a %s visit", async kind => {
    const { slug, author, link } = await board();
    await siteLikes(visit(author), slug, true);
    const actor = kind === "link" ? (await link()).as(author) : {};
    expect((await siteLikes(visit(actor), slug, undefined, true)).activity).toBeUndefined();
  });

  async function liked() {
    const { slug, author } = await board();
    const result = await siteLikes(visit(), slug, true);
    expect(result.count).toBe(1);
    const signed = result.cookie!.split(";")[0], legacy = signed.replace("__Host-reslope_like", previousNames(true).like);
    const apply = (cookie: string, value?: boolean) => siteLikes(visit({ cookie }), slug, value);
    return { signed, legacy, apply, result, author };
  }

  it.each(["downgraded", "mixed names", "bad signature", "duplicate"])("ignores a %s browser cookie", async kind => {
    const { signed, legacy, apply } = await liked();
    const cookie = kind === "downgraded" ? legacy.replace("__Host-", "") : kind === "mixed names" ? legacy + "; __Host-reslope_like=x"
      : kind === "duplicate" ? signed + "; " + signed : signed.slice(0, -1) + (signed.endsWith("f") ? "a" : "f");
    expect((await apply(cookie)).liked).toBe(false);
  });

  it("upgrades a legacy browser like and combines it with the signed-in account", async () => {
    const { signed, legacy, apply, result, author } = await liked();
    expect((await apply(legacy)).liked).toBe(true);
    expect((await apply(legacy, true)).cookie).toBe(result.cookie);
    expect((await apply(signed, true)).count).toBe(1);
    await apply(author.cookie, true);
    const both = author.cookie + "; " + signed;
    expect(await apply(both)).toMatchObject({ count: 1, liked: true });
    expect((await apply(both, false)).count).toBe(0);
  });
});

describe("Reactions belong to a single message", () => {
  it("counts people, preserves the viewer flag and audits the message", async () => {
    const { author, reader, react, read, root, remove } = await topic();
    await react(reader, "🌻");
    await react(reader, "🌻");
    expect(await react(author, "🌻")).toEqual([{ emoji: "🌻", count: 2, reacted: true }]);
    await react(reader, "🔥");
    const audit = await sql("SELECT target_id FROM rbac_audit WHERE action='comment.mutation' AND actor_id=$1", [reader.id]);
    expect(audit).toContainEqual({ target_id: root });
    expect((await read()).messages.items[0].reactions).toEqual(expect.arrayContaining([
      { emoji: "🌻", count: 2, reacted: true }, { emoji: "🔥", count: 1, reacted: false },
    ]));
    await react(author, "🌻", false);
    expect(await react(author, "🌻", false)).toContainEqual({ emoji: "🌻", count: 1, reacted: false });
    await denied(react({}, "🌻"), 401);
    await remove();
    await denied(react(author, "🌻"), 404);
    expect((await read()).messages.items[0].reactions).toEqual([]);
  });

  it("persists six distinct reactions and removes a joined emoji as one unit", async () => {
    const { author, react, read } = await topic();
    await react(author, "👍");
    for (const emoji of ["🦦", "👩🏽‍💻", "🇨🇳", "👨‍👩‍👧‍👦", "1️⃣"]) {
      await react(author, emoji);
      await react(author, emoji);
    }
    const reactions = (await read()).messages.items[0].reactions!;
    expect(reactions).toHaveLength(6);
    expect(reactions.every(r => r.count === 1 && r.reacted)).toBe(true);
    expect(reactions).toContainEqual({ emoji: "👍", count: 1, reacted: true });
    await react(author, "👩🏽‍💻", false);
    expect((await read()).messages.items[0].reactions).toHaveLength(5);
  });

  it("deduplicates joined emoji and presentation variants within the author's twelve slots", async () => {
    const { author, react, read } = await topic();
    const names = ["❤", "👍", "🎉", "👀", "🙏", "😄", "🦦", "🐱", "🐶", "🐸", "🌈", "🚀"];
    for (const icon of names) {
      await react(author, icon);
      await react(author, icon);
    }
    const list = await react(author, "❤️");
    expect(list).toHaveLength(12);
    expect(list.every(r => r.count === 1 && r.reacted)).toBe(true);
    expect(list).toContainEqual({ emoji: "❤️", count: 1, reacted: true });
    await denied(react(author, "🍎"), 409);
    await react(author, "❤", false);
    expect(await react(author, "🍎")).toHaveLength(12);
    await react(author, names[1], false);
    expect((await read()).messages.items[0].reactions).toHaveLength(11);
  });

  it.each(["👍👍", "🏻"])("rejects %s as a standalone reaction", async emoji => {
    const { author, react } = await topic();
    await denied(react(author, emoji), 400);
  });
});

describe("What counts as read", () => {
  it("a first poll takes no write lock and stores no progress", async () => {
    const { site, author, slug, versionId } = await topic();
    const transaction = vi.spyOn(db, "rbacTransaction");
    expect(await service.commentUnread(visit(author), slug, { versionId })).toMatchObject({ initialized: false, messages: [] });
    expect(transaction).not.toHaveBeenCalled();
    expect(await sql("SELECT user_id FROM comment_read_scopes WHERE site_id=$1", [site.id])).toEqual([]);
  });

  it("exhausting the poll budget leaves replies and acknowledgements available", async () => {
    const { versionId, slug, author } = await board();
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const poll = () => service.commentUnread(visit(author), slug, { versionId });
    for (let n = 0; n < 60; n++) await poll();
    await denied(poll(), 429);
    expect(() => checkRateLimit(post(author))).not.toThrow();
    expect((await service.commentUnread(post(author), slug, { versionId, readerId: author.id })).initialized).toBe(true);
  });

  it("accepts the correct reader after refusing mismatched, anonymous and incomplete marks", async () => {
    const { reader, author, root, params, versionId, site } = await topic();
    const mark = async (actor: Visitor, readerId?: string, messageIds?: string[]) => {
      const request = post(actor, { versionId, readerId, history: true, through: Date.now(), messageIds });
      return (await routes.unread.POST(request, params)).status;
    };
    const records = () => sql("SELECT user_id FROM comment_read_scopes WHERE site_id=$1", [site.id]);
    expect(await mark(reader, author.id, [root])).toBe(409);
    expect(await mark({}, author.id)).toBe(401);
    expect(await mark({}, reader.id, [root])).toBe(401);
    expect(await mark(reader, undefined, [root])).toBe(400);
    expect(await mark(reader)).toBe(400);
    expect(await records()).toEqual([]);
    expect(await mark(reader, reader.id)).toBe(200);
    expect(await mark(reader, reader.id, [root])).toBe(200);
    expect(await records()).toEqual([{ user_id: reader.id }]);
  });

  it("excludes own replies, records individual reads and compacts them on catch-up", async () => {
    const { author, slug, site, versionId, thread, answer } = await topic();
    const scope = { versionId, aggregate: true };
    const poll = () => service.commentUnread(visit(author), slug, scope);
    const mark = (progress = {}) => service.commentUnread(post(author), slug, { ...scope, readerId: author.id, ...progress });
    const list = () => service.listComments(visit(author), slug, { kind: "aggregate", siteId: site.id, unread: true });
    expect((await poll()).messages).toEqual([]);
    const baseline = await mark();
    vi.spyOn(Date, "now").mockReturnValue(baseline.snapshotAt + 100);
    const one = await answer(thread), two = await answer(thread);
    await answer(thread, author);
    expect((await poll()).messages.map(m => m.id).sort()).toEqual([one.id, two.id].sort());
    expect((await list()).items).toMatchObject([{ thread: { id: thread } }]);
    const rest = await mark({ messageIds: [two.id] });
    expect(rest.messages).toMatchObject([{ id: one.id }]);
    expect((await poll()).messages).toEqual(rest.messages);
    expect((await mark({ through: rest.snapshotAt })).messages).toEqual([]);
    expect((await list()).items).toEqual([]);
    expect(await sql("SELECT message_id FROM comment_read_messages WHERE user_id=$1", [author.id])).toEqual([]);
  });

  it("hides aggregate unread status from ordinary readers", async () => {
    const { reader, slug, versionId } = await topic();
    await denied(service.commentUnread(visit(reader), slug, { versionId, aggregate: true }), 404);
  });
});

async function linked() {
  const b = await board();
  const a = await b.link(), other = await b.link(), writer = a.as(b.reader);
  const { thread, root } = await b.start(writer, a.scope, "Soundings");
  const scope = { versionId: b.versionId, shareId: a.id };
  return { ...b, a, other, writer, thread, root, scope };
}

describe("Independent links to one file", () => {
  it("permits a visitor to read but never to reply", async () => {
    const { a, author, slug, thread, main, answer } = await linked();
    expect((await service.listComments(visit(author), slug, { kind: "space", scope: main })).items).toEqual([]);
    expect((await service.getCommentDetail(visit(a), slug, thread)).thread.id).toBe(thread);
    await denied(answer(thread, a), 401);
  });

  it("keeps reads and reactions on the original link only until revocation", async () => {
    const { author, a, other, writer, scope, slug, thread, answer, reader } = await linked();
    const first = await service.commentUnread(post(a.as(author)), slug, { ...scope, readerId: author.id });
    vi.spyOn(Date, "now").mockReturnValue(first.snapshotAt + 200);
    const item = await answer(thread, writer);
    async function refuse(actor: Visitor) {
      await denied(service.setCommentReaction(post(actor), slug, thread, item.id, "🌊", true), 404);
      await denied(service.commentUnread(visit(actor), slug, scope), 404);
    }
    await refuse(other.as(reader));
    await service.commentUnread(post(other.as(author)), slug, { ...scope, shareId: other.id, readerId: author.id, messageIds: [item.id] });
    expect((await service.commentUnread(visit(a.as(author)), slug, scope)).messages).toMatchObject([{ id: item.id }]);
    await service.setCommentReaction(post(writer), slug, thread, item.id, "🐙", true);
    const page = await service.getCommentDetail(visit(a), slug, thread);
    expect(page.messages.items.find(m => m.id === item.id)?.reactions).toEqual([{ emoji: "🐙", count: 1, reacted: false }]);
    await revokeShare(a.id);
    await refuse(writer);
  });

  it("excludes sibling matches and removes deleted matches from aggregate results", async () => {
    const { other, author, a, reader, slug, thread, root, site } = await linked();
    const q = "Soundings", request = visit(other.as(reader));
    const all = () => service.listComments(visit(author), slug, { kind: "aggregate", siteId: site.id, q });
    expect((await service.listComments(request, slug, { kind: "space", scope: other.scope, q })).items).toEqual([]);
    await denied(service.listComments(request, slug, { kind: "space", scope: a.scope, q }), 404);
    expect((await all()).items).toHaveLength(1);
    await service.mutateMessage(visit(author), slug, thread, root, { expectedRevision: 1 }, "delete");
    expect((await all()).items).toEqual([]);
  });
});

describe("What an agent can see", () => {
  it("cuts summaries at whole characters without marking the discussion read", async () => {
    const { site, reader, author, versionId, link, slug, start } = await board();
    const fixed = await link("comment", "public", versionId);
    const writer = fixed.as(reader);
    const summary = "a".repeat(499) + "😀", excerpt = "a".repeat(1999) + "😀";
    const { thread, detail } = await start(writer, fixed.scope, summary + "tail");
    const defaults = agentCommentListSchema.parse({});
    const result = await listAgentComments(visit(writer), slug, defaults);
    expect(result.scope.versionId).toBe(versionId);
    expect(result.items).toMatchObject([{ threadId: thread, summaryTruncated: true, summary }]);
    detail.thread.context.excerpt = excerpt + "tail";
    expect(agentThread(detail).thread.context.excerpt).toBe(excerpt);
    expect((await listAgentComments(visit(author), slug, defaults)).items).toEqual([]);
    expect((await listAgentComments(visit(author), slug, { ...defaults, aggregate: "true", allVersions: "true" })).items).toHaveLength(1);
    expect(await sql("SELECT site_id FROM comment_read_scopes WHERE site_id=$1", [site.id])).toEqual([]);
  });

  it("requires aggregate mode to request every version", () => {
    expect(agentCommentListSchema.safeParse({ allVersions: "true" }).success).toBe(false);
  });

  it.each([["ordinary reader", 404], ["manager with token", 404], ["bare share id", 400], ["revoked token", 404]] as const)(
    "rejects an agent query from %s", async (reason, code) => {
      const { slug, author, reader, a } = await linked();
      if (reason === "revoked token") await revokeShare(a.id);
      const actor = reason === "ordinary reader" ? reader : reason === "bare share id" ? author : a.as(author);
      const input = reason === "bare share id" ? { shareId: a.id } : reason === "revoked token" ? {} : { aggregate: "true" };
      await denied(listAgentComments(visit(actor), slug, agentCommentListSchema.parse(input)), code);
    });

  it("scopes the same aggregate filter to the authorized site", async () => {
    const { a, author, slug, thread } = await linked();
    const elsewhere = await board();
    const query = agentCommentListSchema.parse({ aggregate: "true", shareId: a.id, allVersions: "true" });
    expect((await listAgentComments(visit(author), slug, query)).items).toMatchObject([{ threadId: thread }]);
    expect(await listAgentComments(visit(elsewhere.author), elsewhere.slug, query)).toMatchObject({ items: [], nextCursor: null, hasMore: false });
    await denied(listAgentComments(visit(elsewhere.author), slug, query), 404);
  });
});

describe("Destination choices", () => {
  it("distinguishes expired, writable and view destinations without returning credentials", async () => {
    const { link, author, reader, versionId, params, start } = await board();
    const active = await link(), past = await link(), view = await link("view");
    await sql("UPDATE site_shares SET expires_at=$1 WHERE id=$2", [Date.now() - 1000, past.id]);
    const response = await routes.options.GET(cookieOnly(author), params);
    expect(response.status).toBe(200);
    const choices = await response.json();
    expect(choices.shares).toContainEqual(expect.objectContaining({
      id: active.id, mode: "comment", active: true, versionIds: [versionId], createdAt: expect.any(Number),
    }));
    expect(choices.shares).toContainEqual(expect.objectContaining({ id: past.id, active: false }));
    expect(choices.shares).toContainEqual(expect.objectContaining({ id: view.id, mode: "view" }));
    for (const secret of [active.token, past.token, view.token, "tokenHash"]) expect(JSON.stringify(choices)).not.toContain(secret);
    expect((await routes.options.GET(cookieOnly(reader), params)).status).toBe(404);
    await revokeShare(active.id);
    await denied(start(author, active.scope), 403);
  });

  it("withdraws hidden versions from choices without renumbering or losing main history", async () => {
    const { site, versionId, thread, slug, link, author, params, start, publish } = await topic();
    await start(author, (await link("comment", "public", versionId)).scope);
    const latest = await publish();
    await sql("DELETE FROM role_permissions WHERE permission_code='site.history.read' AND role_id='owner'");
    try {
      const response = await routes.options.GET(cookieOnly(author), params);
      expect(response.status).toBe(200);
      const options = await response.json();
      expect(options.versions).toMatchObject([{ number: 2, id: latest.versionId }]);
      expect(options.shares[0].versionIds).toEqual([]);
      expect(JSON.stringify(options)).not.toContain(versionId);
      expect(await service.listComments(visit(author), slug, { kind: "aggregate", siteId: site.id }))
        .toMatchObject({ total: 1, items: [{ thread: { id: thread } }] });
    } finally {
      await sql("INSERT INTO role_permissions(role_id,permission_code) VALUES('owner','site.history.read') ON CONFLICT DO NOTHING");
    }
  });
});

describe("Linking the publication that answers a thread", () => {
  it("records the actor without moving or closing the conversation", async () => {
    const { thread, detail, author, slug, linkResult, versionId, read, reader } = await topic();
    await denied(linkResult(versionId, 1, reader), 403);
    await denied(linkResult((await board()).versionId), 404);
    await linkResult(versionId);
    const found = await read();
    expect(found.space).toEqual(detail.space);
    expect(found.thread).toMatchObject({ resolution: { status: "open" }, resultVersionId: versionId,
      resultAssociation: { userId: author.id, actorKind: "user" } });
    const agent = await getAgentContext(visit(author), slug, thread);
    expect(agent.threads[0].thread.resultAssociation).toEqual(found.thread.resultAssociation);
    expect((await service.commentResultOptions(visit(author), slug, thread)).versions).toHaveLength(1);
    await denied(linkResult(null), 409);
    expect((await read()).thread.resultVersionId).toBe(versionId);
    expect(await sql("SELECT actor_id FROM rbac_audit WHERE target_id=$1 AND action='comment.result.associate'", [thread]))
      .toEqual([{ actor_id: author.id }]);
    await linkResult(null, found.thread.revision);
    expect((await read()).thread.resultVersionId).toBeNull();
  });

  it("redacts a later private version on detail, resolution and reopening", async () => {
    const { reader, author, versionId, start, link, publish, slug } = await board("private");
    const pinned = await link("comment", "public", versionId), writer = pinned.as(reader);
    const { thread } = await start(writer, pinned.scope);
    const answer = await publish();
    await service.associateCommentResult(post(author), slug, thread, { versionId: answer.versionId, expectedRevision: 1 });
    const detail = await service.getCommentDetail(visit(writer), slug, thread);
    function redacted(value: typeof detail.thread) {
      expect(value.resultAssociation).toBeNull();
      expect(value.resultVersionId).toBeNull();
      expect(value.resultVersionNumber).toBeUndefined();
      expect(JSON.stringify(value)).not.toContain(answer.versionId);
    }
    redacted(detail.thread);
    let expectedRevision = detail.thread.revision;
    for (const status of ["resolved", "open"]) {
      const request = new Request(post(writer, { expectedRevision, status }), { method: "PATCH" });
      const result = await routes.status.PATCH(request, { params: Promise.resolve({ slug, threadId: thread }) });
      expect(result.status).toBe(200);
      const updated = await result.json();
      redacted(updated);
      expect(updated).toMatchObject({ revision: ++expectedRevision, resolution: { status } });
    }
  });

  it("an edit link can record the current result without obtaining earlier versions", async () => {
    const { reader, start, link, publish, slug } = await board("private");
    const { versionId } = await publish(), edit = await link("edit"), editor = edit.as(reader);
    const { thread, detail } = await start(editor, { ...edit.scope, versionId });
    expect(detail.permissions.canAssociateResult).toBe(true);
    await service.associateCommentResult(post(editor), slug, thread, { versionId, expectedRevision: 1 });
    const options = await service.commentResultOptions(visit(editor), slug, thread);
    expect(options.versions).toEqual([{ number: 2, id: versionId, createdAt: (await versions.getVersion(versionId))!.createdAt }]);
  });

  it("shares version labels and read and edit decisions across a whole page", async () => {
    const { main, slug, author, start, versionId } = await board();
    const topics = [await start(), await start(), await start()];
    const history = vi.spyOn(versions, "listVersions");
    const page = async () => (await service.listComments(visit(author), slug, { kind: "space", scope: main })).items;
    expect((await page()).map(i => i.originalVersion?.number)).toEqual([1, 1, 1]);
    expect(history).toHaveBeenCalledTimes(1);
    for (const { thread } of topics) await service.associateCommentResult(post(author), slug, thread, { versionId, expectedRevision: 1 });
    history.mockClear();
    const editing = vi.spyOn(authorization, "requirePermission"), reading = vi.spyOn(sharing, "readableVersionFilter");
    expect((await page()).map(i => i.thread.resultVersionNumber)).toEqual([1, 1, 1]);
    for (const lookup of [editing, reading, history]) expect(lookup).toHaveBeenCalledTimes(1);
    history.mockClear();
    expect((await service.getCommentDetail(visit(author), slug, topics[0].thread)).thread.resultVersionNumber).toBe(1);
    expect(history).toHaveBeenCalledTimes(1);
  });
});
