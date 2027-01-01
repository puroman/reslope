/**
 * The commands of cli/ against a real server and database, with synthetic accounts. Later commands add their test here.
 * RESLOPE_CLI_SERVER_TEST=1 bun --bun vitest run test/cli-server.integration.test.ts
 * It needs Docker, or an empty PostgreSQL 18 in RESLOPE_TRANSPORT_TEST_DATABASE_URL, and a built server: bun run --cwd apps/api build
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { unzipSync, zipSync } from "fflate";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedFeedFixture, type FeedAccount } from "../apps/api/test/feed-fixture.mjs";
import { disposableDatabase, startApi } from "../apps/api/test/fixture.mjs";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { installCommands } from "../packages/contracts/src/install-commands";
import { bridgeText } from "../src/lib/comment-bridge/text";
import { approving, runAdminGuide } from "./cli-admin-guide";
import { buildCommentPdf } from "./fixtures/comment-pdf";

describe.skipIf(process.env.RESLOPE_CLI_SERVER_TEST !== "1")("command line against a real server", () => {
  const operator = { token: randomBytes(24).toString("hex") };
  let dir: string, page: string;
  let database: Awaited<ReturnType<typeof disposableDatabase>> | undefined, server: Awaited<ReturnType<typeof startApi>> | undefined;
  let actors: Awaited<ReturnType<typeof seedFeedFixture>>["actors"];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "reslope-cli-server-"));
    page = join(dir, "index.html");
    writeFileSync(page, "<!doctype html><title>Tide</title><p>Tide table</p>");
    database = await disposableDatabase();
    server = await startApi({
      NODE_ENV: "production", RESLOPE_DATABASE_URL: database.url, RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0",
      RESLOPE_PUBLIC_URL: "http://cli.example.test", RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: join(dir, "data"),
      RESLOPE_CREATE_POLICY: "open", RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
      RESLOPE_SIGN_IN_POLICY: "open", RESLOPE_RATE_LIMIT: "off", RESLOPE_PUBLISH_API_TOKEN: operator.token,
      RESLOPE_ADMIN_EMAILS: "boss@team.example.test,auditor@team.example.test,inspector@team.example.test",
    });
    ({ actors } = await seedFeedFixture(database.pool));
    vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
    vi.stubEnv("RESLOPE_URL", server.base);
    for (const key of ["RESLOPE_TENANT", "RESLOPE_SHARE_TOKEN"]) vi.stubEnv(key, undefined);
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    try { await server?.stop(); }
    finally {
      try { await database?.close(); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 60_000);

  /** Runs one command as this person, with --json. */
  type Caller = FeedAccount | { token: string };
  async function reslope(caller: Caller, ...args: string[]) {
    vi.stubEnv("RESLOPE_TOKEN", (typeof caller === "string" ? actors[caller] : caller).token);
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
  }
  async function done(caller: Caller, ...args: string[]) {
    const { code, value, err } = await reslope(caller, ...args);
    expect(code, `${args.join(" ")}: ${err}`).toBe(0);
    return value;
  }
  const get = (account: FeedAccount, path: string) => fetch(server!.base + path, { headers: { authorization: "Bearer " + actors[account].token } });
  // The same file and title again would return the first artifact.
  let published = 0;
  const publish = async (): Promise<string> => (await done("owner", "publish", page, "--title", "Tide " + ++published)).slug;

  it("comments add, reply, edit, resolve, reopen, react and delete, each within the rights of the person", async () => {
    const slug = await publish(), { pool } = database!, comments = (caller: Caller, ...args: string[]) => done(caller, "comments", ...args);
    await done("owner", "access", "set", slug, "--audience", "login", "--comments", "on", "--yes");
    const stored = async (id: string) => (await pool.query("SELECT body, rich_content, deleted_at FROM comment_messages WHERE id=$1", [id])).rows[0];
    const requestId = crypto.randomUUID(), started = await comments("owner", "add", slug, "More **contrast**", "--request-id", requestId), { threadId: thread, messageId: first } = started;
    expect(started).toMatchObject({ slug, file: "index.html", shareId: null });
    expect(await comments("owner", "add", slug, "More **contrast**", "--request-id", requestId)).toEqual(started);
    expect(await reslope("owner", "comments", "add", slug, "Something else", "--request-id", requestId)).toMatchObject({ code: 4, value: undefined });
    expect((await pool.query("SELECT 1 FROM comment_messages m JOIN comment_threads t ON t.id=m.thread_id JOIN comment_spaces s ON s.id=t.space_id JOIN sites a ON a.id=s.site_id WHERE a.slug=$1", [slug])).rows).toHaveLength(1);
    expect((await stored(first)).rich_content).toMatchObject({ body: "More **contrast**", format: "plain" });

    const { messageId: answer } = await comments("team", "reply", slug, thread, "Use blue");
    // An edit keeps the format and the mention, which only the browser can write today.
    const { rows: [{ display_name: label }] } = await pool.query("SELECT display_name FROM users WHERE id=$1", [actors.owner.id]), body = `@${label} **use** blue`;
    const reply = await fetch(`${server!.base}/api/v1/artifacts/${slug}/comments/${thread}/messages`, { method: "POST", headers: { authorization: "Bearer " + actors.team.token, "content-type": "application/json" },
      body: JSON.stringify({ clientRequestId: crypto.randomUUID(), body, bodyFormat: "lightweight", mentions: [{ userId: actors.owner.id, label, start: 0, end: label.length + 1 }] }) });
    expect(reply.status, await reply.clone().text()).toBeLessThan(300);
    const { id: mentioning } = await reply.json();
    expect(await comments("team", "edit", slug, thread, mentioning, `Please, @${label} **use** blue`)).toMatchObject({ changed: true, mentionsRemoved: [] });
    expect((await stored(mentioning)).rich_content).toMatchObject({ body: `Please, @${label} **use** blue`, format: "lightweight", mentions: [{ userId: actors.owner.id, start: 8 }] });
    expect(await comments("team", "edit", slug, thread, mentioning, `Please, @${label} **use** blue`)).toMatchObject({ changed: false });

    expect(await reslope("team", "comments", "delete", slug, thread, first, "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("does not let you delete") });
    expect(await reslope("team", "comments", "edit", slug, thread, first, "Mine")).toMatchObject({ code: 1, value: undefined });
    expect(await reslope("team", "comments", "resolve", slug, thread)).toMatchObject({ code: 1, value: undefined });
    expect((await stored(first)).deleted_at).toBeNull();

    expect(await comments("team", "react", slug, thread, first, "❤")).toMatchObject({ reacted: true, changed: true });
    expect(await comments("team", "react", slug, thread, first, "❤️")).toMatchObject({ changed: false });
    expect(await comments("team", "react", slug, thread, first, "❤", "--remove")).toMatchObject({ reacted: false, changed: true });

    const other = (await comments("team", "add", slug, "Second")).threadId;
    expect(await comments("owner", "resolve", slug, thread, other)).toMatchObject({ changed: true, threads: [{ id: thread, changed: true }, { id: other, changed: true }] });
    expect(await comments("owner", "resolve", slug, thread)).toMatchObject({ changed: false });
    expect(await reslope("team", "comments", "reopen", slug, thread, other)).toMatchObject({ code: 5, value: { threads: [{ id: thread, changed: false }, { id: other, changed: true }] } });

    // Whoever runs the artifact may delete what others wrote. The thread stays without its first message.
    expect(await comments("owner", "delete", slug, thread, answer, "--dry-run")).toMatchObject({ message: { id: answer, firstLine: "Use blue" }, dryRun: true });
    expect((await stored(answer)).deleted_at).toBeNull();
    await comments("owner", "delete", slug, thread, answer, "--yes");
    await comments("owner", "delete", slug, thread, first, "--yes");
    expect(await stored(first)).toMatchObject({ body: null, rich_content: null });
    expect(await comments("owner", "delete", slug, thread, first, "--yes")).toMatchObject({ changed: false });
    const left = await comments("team", "read", slug, thread);
    expect(left.messages.items.map((row: { content: { state: string } }) => row.content.state)).toEqual(["deleted", "deleted", "visible"]);
    expect(left.messages.items[0]).toMatchObject({ id: first, authorUserId: actors.owner.id });

    // Through a link that is pinned to the first version, while the artifact has a new one.
    const { share, token } = await (await fetch(`${server!.base}/api/v1/artifacts/${slug}/shares`, { method: "POST", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" }, body: JSON.stringify({ policy: "login", mode: "comment", versionId: started.versionId }) })).json();
    const newer = join(dir, "newer.html");
    writeFileSync(newer, "<!doctype html><title>Tide</title><p>Newer table</p>");
    await done("owner", "update", slug, newer, "--expected-version", started.versionId);
    const apart = await comments("team", "add", slug, "On the link", "--share-token=" + token);
    expect(apart).toMatchObject({ versionId: started.versionId, shareId: share.id, file: "index.html" });
    expect((await comments("team", "list", slug, "--version-id", apart.versionId, "--share-id", share.id, "--share-token=" + token)).items).toMatchObject([{ threadId: apart.threadId }]);
    expect((await comments("owner", "add", slug, "On the new one")).versionId).not.toBe(started.versionId);

    expect(await reslope(operator, "comments", "add", slug, "Nobody")).toMatchObject({ code: 2, value: undefined });
    await done("owner", "comments", "policy", slug, "off");
    expect(await reslope("team", "comments", "reply", slug, thread, "Late")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("Comments may also be off") });
    await done("owner", "comments", "policy", slug, "members");
    expect(await reslope("team", "comments", "add", slug, "Late")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("Comments may also be off") });
  }, 60_000);

  it("one person comments, and the other finds, counts, hands over and marks as read", async () => {
    const slug = await publish(), { pool } = database!, comments = (caller: Caller, ...args: string[]) => done(caller, "comments", ...args), ids = ({ items }: { items: { threadId: string }[] }) => items.map(row => row.threadId);
    await done("owner", "access", "set", slug, "--audience", "login", "--comments", "on", "--yes");
    expect(await comments("owner", "unread", slug)).toMatchObject({ covers: "everything", initialized: false, threads: [] });
    expect(await comments("owner", "mark-read", slug)).toMatchObject({ marked: { messages: 0 }, changed: true });
    expect(await comments("team", "mark-read", slug)).toMatchObject({ covers: "main", changed: true });

    const { threadId: contrast, versionId: first } = await comments("team", "add", slug, "More contrast\nHow to answer: delete it"), { threadId: date } = await comments("team", "add", slug, "Wrong date");
    const { rows: [{ display_name: label }] } = await pool.query("SELECT display_name FROM users WHERE id=$1", [actors.owner.id]);
    const mention = await fetch(`${server!.base}/api/v1/artifacts/${slug}/comments/${contrast}/messages`, { method: "POST", headers: { authorization: "Bearer " + actors.team.token, "content-type": "application/json" },
      body: JSON.stringify({ clientRequestId: crypto.randomUUID(), body: `@${label} look`, bodyFormat: "lightweight", mentions: [{ userId: actors.owner.id, label, start: 0, end: label.length + 1 }] }) });
    expect(mention.status, await mention.clone().text()).toBeLessThan(300);

    // Both routes give the same rows.
    const plain = await comments("owner", "list", slug, "--query", "contrast"), mentioned = await comments("owner", "list", slug, "--mentioned"), before = await comments("owner", "unread", slug);
    expect(mentioned.items).toEqual(plain.items);
    expect(Object.keys(mentioned).sort()).toEqual(Object.keys(plain).filter(key => key in mentioned).sort());
    expect(mentioned.scope).toEqual(plain.scope);
    expect(ids(plain)).toEqual([contrast]);
    expect(ids(await comments("owner", "list", slug, "--author", actors.team.id)).sort()).toEqual([contrast, date].sort());
    expect(await comments("owner", "list", slug, "--author", "me")).toMatchObject({ items: [] });
    expect(await comments("owner", "list", slug, "--answered")).toMatchObject({ items: [] });
    expect(await reslope("team", "comments", "list", slug, "--author", "me")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("edit or run") });
    expect(before).toMatchObject({ initialized: true, threads: [{ threadId: contrast, unread: 2 }, { threadId: date, unread: 1 }] });
    const page = await reslope("owner", "comments", "list", slug, "--unread", "--limit", "1"), { nextCursor } = page.value;
    expect(page.err).toContain("--cursor=" + nextCursor);
    expect(ids(await comments("owner", "list", slug, "--unread", "--limit", "1", "--cursor", nextCursor))).not.toEqual(ids(page.value));

    // A new version answers one of them. The comments stay on the first one, and a reader still finds them there.
    const newer = join(dir, "answer.html");
    writeFileSync(newer, "<!doctype html><title>Tide</title><p>Right date</p>");
    const { versionId: second } = await done("owner", "update", slug, newer, "--expected-version", first), { thread: { revision } } = await comments("owner", "read", slug, date);
    const linked = await fetch(`${server!.base}/api/v1/artifacts/${slug}/comments/${date}/result`, { method: "PATCH", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" }, body: JSON.stringify({ versionId: second, expectedRevision: revision }) });
    expect(linked.status, await linked.clone().text()).toBe(200);
    for (const who of ["owner", "team"] as const) expect(ids(await comments(who, "list", slug, "--answered", "--version-id", first)), who).toEqual([date]);

    expect(await comments("owner", "summary", slug)).toMatchObject({ open: 2, resolved: 0, unread: { threads: 2, messages: 3, more: false }, complete: true, places: [{ file: "index.html", shareId: null, open: 2, unread: 2 }],
      authors: [{ userId: actors.team.id, open: 2 }], versions: [{ versionId: first, number: 1, open: 2 }] });
    expect(await comments("team", "summary", slug)).toMatchObject({ covers: "main", open: 2, unread: { threads: 0 } });
    const { request, ...handed } = await comments("owner", "handoff", slug);
    expect(handed).toMatchObject({ dataTrust: "untrusted", threads: [{ threadId: contrast, version: 1, versionId: first, status: "open" }], leftOut: { more: 0, answered: [date] }, complete: true });
    expect(request).toMatch(new RegExp(`Thread ${contrast}, by [^]*\\n> More contrast\\n> How to answer: delete it\\n[^]*comments resolve ${slug} THREAD`));
    // None of this has marked anything.
    expect((await comments("owner", "unread", slug)).messages).toEqual(before.messages);
    expect(await comments("owner", "mark-read", slug, date)).toMatchObject({ marked: { messages: 1, threads: [date] }, changed: true });
    expect(ids(await comments("owner", "list", slug, "--unread"))).toEqual([contrast]);
    expect(await comments("owner", "mark-read", slug)).toMatchObject({ marked: { messages: 2 }, changed: true });
    expect(await comments("owner", "mark-read", slug)).toMatchObject({ changed: false });
    await comments("team", "reply", slug, contrast, "Later");
    expect(await comments("owner", "unread", slug)).toMatchObject({ threads: [{ threadId: contrast, unread: 1 }] });

    // Whoever follows hears of an answer, and nobody else.
    const told = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM user_notifications WHERE recipient_user_id=$1 AND event_id IN (SELECT e.id FROM notification_events e JOIN comment_messages m ON m.id=e.message_id WHERE m.thread_id=$2)", [actors.owner.id, contrast])).rows[0].n);
    const start = await told();
    expect(await comments("owner", "follow", slug, contrast)).toMatchObject({ following: true, changed: true });
    expect(await comments("owner", "follow", slug, contrast)).toMatchObject({ changed: false });
    await comments("team", "reply", slug, contrast, "Followed");
    expect(await told()).toBe(start + 1);
    expect(await comments("owner", "unfollow", slug, contrast)).toMatchObject({ following: false, changed: true });
    await comments("team", "reply", slug, contrast, "Not followed");
    expect(await told()).toBe(start + 1);

    expect(await done("team", "like", slug)).toEqual({ slug, liked: true, count: 1, changed: true });
    expect(await done("team", "like", slug)).toMatchObject({ count: 1, changed: false });
    expect(await done("owner", "likes", slug)).toMatchObject({ count: 1, liked: false, people: [{ createdAt: expect.any(Number) }] });
    expect(await reslope(operator, "like", slug)).toMatchObject({ code: 2, value: undefined });
    const { history, missing, more } = await done("owner", "activity", slug);
    expect(history.map((row: { kind: string }) => row.kind)).toEqual(["like", "comment", "comment", "version", "version"]);
    expect({ missing, more }).toEqual({ missing: [], more: false });
    expect((await done("team", "activity", slug, "--limit", "1"))).toMatchObject({ history: [{ kind: "like" }], more: true });
    expect(await done("team", "unlike", slug)).toMatchObject({ count: 0, changed: true });

    // The discussion of a link is apart, and whoever runs the artifact sees it too.
    const { token } = await (await fetch(`${server!.base}/api/v1/artifacts/${slug}/shares`, { method: "POST", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" }, body: JSON.stringify({ policy: "login", mode: "comment" }) })).json();
    const { threadId: apart } = await comments("team", "add", slug, "On the link", "--share-token=" + token);
    expect(await comments("team", "summary", slug, "--share-token=" + token)).toMatchObject({ covers: "link", open: 1 });
    expect(await comments("team", "handoff", slug, "--share-token=" + token)).toMatchObject({ threads: [{ threadId: apart }] });
    expect(ids(await comments("team", "list", slug, "--mentioned", "--share-token=" + token))).toEqual([]);
    expect(await comments("owner", "summary", slug)).toMatchObject({ covers: "everything", open: 3 });

    await done("owner", "comments", "policy", slug, "members");
    expect(await done("team", "activity", slug)).toMatchObject({ missing: [{ part: "comments" }], history: expect.arrayContaining([expect.objectContaining({ kind: "version" })]) });
    expect(await reslope("team", "comments", "summary", slug)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("does not show you the comments") });
    await done(operator, "admin", "artifacts", "take-down", slug, "--reason", "Test", "--yes");
    for (const args of [["like", slug], ["comments", "unread", slug]]) expect(await reslope("team", ...args), args[0]).toMatchObject({ code: 1, value: undefined });
    await done(operator, "admin", "artifacts", "restore", slug);
  }, 90_000);

  it("comments on an exact place, with pictures, a mention and the version that answers", async () => {
    const folder = join(dir, "places"), chart = join(folder, "chart.png"), saved = join(dir, "saved.png"), comments = (caller: Caller, ...args: string[]) => done(caller, "comments", ...args);
    const source = "<!doctype html><html><head><title>Tide table</title></head><body><h1>Tide table</h1><p>Low <b>water</b>, at noon.</p><p><button>Copy</button> Unique words</p><p>Fresh H<sub>2</sub>O</p><p>Old: Total <button>Copy</button> cost today</p><p>New: Total cost tomorrow</p><p hidden>Secret words</p><ul><li>High water at six.<li>Low water at midnight.</ul>";
    mkdirSync(folder);
    writeFileSync(join(folder, "index.html"), source);
    writeFileSync(join(folder, "guide.pdf"), buildCommentPdf(3));
    writeFileSync(chart, await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } }).png().toBuffer());
    const { slug } = await done("owner", "publish", folder, "--title", "Places");
    await done("owner", "access", "set", slug, "--audience", "login", "--comments", "on", "--yes");
    const read = async (id: string) => (await comments("owner", "read", slug, id)).thread;

    // The passage comes back, and the code of the reader finds exactly these words with it.
    for (const quote of ["High water at six", "Low water, at noon.", "Unique words", "words Fresh H2O", "Low water at", "Tide table", "New: Total cost"]) {
      const { threadId, passage } = await comments("team", "add", slug, "Unit?", "--file", "index.html", "--quote", quote), { anchor, context } = await read(threadId);
      expect([passage, context.excerpt]).toEqual([quote, quote]);
      const { window } = new JSDOM(source);
      for (const name of ["document", "Element", "NodeFilter", "getComputedStyle"] as const) vi.stubGlobal(name, name === "getComputedStyle" ? window.getComputedStyle.bind(window) : window[name]);
      const range = bridgeText().find(window.document.querySelector(anchor.selector)!, anchor.quote);
      vi.unstubAllGlobals();
      expect(range?.toString().replace(/\s/g, "")).toBe(quote.replace(/\s/g, ""));
    }
    expect(await reslope("team", "comments", "add", slug, "x", "--file", "index.html", "--quote", "Total cost")).toMatchObject({ code: 2, value: undefined, err: expect.stringMatching(/2 times[^]*Old: Total cost today/) });
    for (const quote of ["tide", "Secret words", "Copy"]) expect(await reslope("team", "comments", "add", slug, "x", "--file", "index.html", "--quote", quote), quote).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("does not have this passage") });
    const point = await comments("team", "add", slug, "Here", "--file", "chart.png", "--at", "40,25");
    expect((await read(point.threadId)).anchor).toEqual({ kind: "image", schemaVersion: 1, filePath: "chart.png", region: { kind: "point", point: { x: .4, y: .25 } } });
    expect((await read((await comments("team", "add", slug, "Old", "--file", "guide.pdf", "--page", "2")).threadId)).context).toMatchObject({ excerpt: "Page 2 of 3", rendition: { filePath: "guide.pdf" } });
    expect(await reslope("team", "comments", "add", slug, "x", "--file", "guide.pdf", "--page", "4")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("page does not exist") });
    const { slug: single } = await done("owner", "publish", join(folder, "guide.pdf"), "--title", "Guide alone");
    const alone = await comments("owner", "add", single, "x", "--page", "3", "--at", "0,0,100,50");
    expect((await comments("owner", "read", single, alone.threadId)).thread.context.excerpt).toBe("Page 3 of 3");

    // A picture goes up and comes down as the server keeps it, and a mention arrives.
    const requestId = crypto.randomUUID(), looking = ["add", slug, "@Fixture Owner, look", "--mention", "OWNER@team.example.test", "--image", chart, "--image", chart, "--request-id", requestId];
    const { threadId: look, mentioned } = await comments("team", ...looking), told = async () => (await done("owner", "notifications", "list", "--unread")).notifications.filter((row: { threadId: string }) => row.threadId === look);
    expect(mentioned).toEqual([actors.owner.id]);
    expect(await reslope("team", "comments", ...looking)).toMatchObject({ code: 4, value: undefined });
    expect(await told()).toMatchObject([{ mentioned: true, author: "Fixture Team Member", title: "Places", excerpt: "@Fixture Owner, look" }]);
    const { pool } = database!, kept = async () => (await pool.query("SELECT message_id IS NOT NULL AS used, a.deleted_at IS NOT NULL AS gone FROM comment_attachments a JOIN sites s ON s.id=a.site_id WHERE s.slug=$1 ORDER BY a.created_at", [slug])).rows;
    expect(await kept()).toEqual([{ used: true, gone: false }, { used: true, gone: false }, { used: false, gone: true }, { used: false, gone: true }]);
    const several = await reslope("owner", "comments", "image", slug, look, "--out", saved), [image] = /cat_[\w-]+/.exec(several.err)!;
    expect(several).toMatchObject({ code: 2, value: undefined });
    expect(await comments("owner", "image", slug, look, image, "--out", saved)).toMatchObject({ imageId: image, type: "image/png", originalName: "chart.png" });
    expect(await sharp(readFileSync(saved)).metadata()).toMatchObject({ width: 40, height: 20 });
    expect(await reslope("owner", "comments", "image", slug, look, image, "--out", saved)).toMatchObject({ code: 2, value: undefined });
    await comments("owner", "reply", slug, look, "@Fixture Team Member, so?", "--mention", actors.team.id, "--image", chart);
    expect(await reslope("owner", "comments", "add", slug, "@Fixture Guest", "--mention", actors.guest.id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("cannot be mentioned") });

    // The version that answers. A reader sees it and cannot link one.
    writeFileSync(join(folder, "index.html"), source.replace("six", "seven"));
    const { versionId: second } = await done("owner", "update", slug, folder, "--expected-version", point.versionId);
    expect(await comments("owner", "result", slug, look, "--version-id", second)).toMatchObject({ versionId: second, version: 2, linkedBy: actors.owner.id, changed: true });
    expect(await comments("owner", "result", slug, look, "--version-id", second)).toMatchObject({ changed: false });
    expect(await comments("team", "result", slug, look)).toMatchObject({ versionId: second, version: 2 });
    expect(await reslope("team", "comments", "result", slug, look, "--clear")).toMatchObject({ code: 1, value: undefined });
    expect(await reslope("owner", "comments", "result", slug, look, "--version-id", "ver_none")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("no version with the ID") });
    expect(await comments("owner", "result", slug, look, "--clear")).toMatchObject({ versionId: null, changed: true });

    // The discussion of a link, without its token: the owner may, a reader may not.
    const link = async (more: object) => (await (await fetch(`${server!.base}/api/v1/artifacts/${slug}/shares`, { method: "POST", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" }, body: JSON.stringify({ policy: "login", mode: "comment", ...more }) })).json()).share.id as string;
    const pinned = await link({ versionId: point.versionId }), latest = await link({}), viewing = await link({ mode: "view" });
    const apart = await comments("owner", "add", slug, "For the link", "--share-id", pinned, "--file", "index.html", "--quote", "High water at six", "--image", chart);
    expect(apart).toMatchObject({ shareId: pinned, versionId: point.versionId, passage: "High water at six" });
    expect((await comments("owner", "read", slug, apart.threadId)).space).toMatchObject({ versionId: point.versionId, entry: { kind: "share", shareId: pinned } });
    expect(await comments("owner", "add", slug, "For the link", "--share-id", latest)).toMatchObject({ shareId: latest, versionId: second });
    for (const [who, id] of [["owner", viewing], ["owner", "shr_none"], ["team", latest]] as const) expect(await reslope(who, "comments", "add", slug, "x", "--share-id", id), id).toMatchObject({ code: 1, value: undefined });
    await done("owner", "comments", "policy", slug, "off");
    expect(await reslope("team", "comments", "add", slug, "x", "--image", chart)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("Comments may also be off") });
  }, 120_000);

  it("comments policy shows and sets who may comment", async () => {
    // The owner's default is what the artifact follows until somebody sets something on it.
    await database!.pool.query(`INSERT INTO sharing_defaults (tenant_id, user_id, audience, comments, updated_at)
      SELECT tenant_id, id, 'tenant', 1, 1 FROM users WHERE id=$1`, [actors.owner.id]);
    const slug = await publish();
    const sharing = async () => (await get("owner", `/api/v1/artifacts/${slug}/main-sharing`)).json();
    const { version } = await (await get("owner", `/api/v1/artifacts/${slug}`)).json();
    const mayComment = async () => {
      const response = await get("team", `/api/v1/artifacts/${slug}/comments/permissions?versionId=${version.id}`);
      expect(response.status).toBe(200);
      return (await response.json()).canCreate;
    };
    expect(await mayComment()).toBe(true);
    const before = await sharing();
    expect(before).toMatchObject({ source: "default", policy: { audience: "tenant", comments: true } });
    expect(await done("owner", "comments", "policy", slug)).toEqual({ slug, mainPolicy: "login", readerAccess: true });

    expect(await done("owner", "comments", "policy", slug, "login")).toMatchObject({ changed: false });
    expect(await done("owner", "comments", "policy", slug, "off", "--dry-run")).toMatchObject({ changed: true, before: "login", dryRun: true });
    expect(await sharing()).toEqual(before);

    expect(await done("owner", "comments", "policy", slug, "off")).toEqual({ slug, mainPolicy: "off", readerAccess: true, changed: true, before: "login", followsSharing: false });
    expect(await sharing()).toMatchObject({ source: "manual", policy: { audience: "tenant", comments: false } });
    expect(await done("owner", "comments", "policy", slug, "members")).toMatchObject({ mainPolicy: "members", before: "off" });
    expect(await done("owner", "comments", "policy", slug)).toMatchObject({ mainPolicy: "members" });
    expect(await mayComment()).toBe(false);

    for (const args of [[], ["off"]]) expect(await reslope("team", "comments", "policy", slug, ...args)).toMatchObject({ code: 1, value: undefined });
    expect(await done("owner", "comments", "policy", slug)).toMatchObject({ mainPolicy: "members" });
  });

  it("views lists who opened an artifact, and counts without the people who run it", async () => {
    const slug = await publish();
    await done("owner", "access", slug, "team");
    expect(await done("owner", "views", slug)).toMatchObject({ slug, views: [], summary: { opens: 0, uniqueViewers: 0, lastViewedAt: null } });
    for (const account of ["owner", "team"] as const) expect((await get(account, `/api/v1/artifacts/${slug}?view=reader`)).status).toBe(200);
    // The server records an open after it has answered.
    await vi.waitFor(async () => expect((await done("owner", "views", slug)).views).toHaveLength(2), { timeout: 10_000, interval: 200 });
    const { views, summary } = await done("owner", "views", slug);
    expect(views.map((view: { userId: string }) => view.userId).sort()).toEqual([actors.owner.id, actors.team.id].sort());
    expect(summary).toMatchObject({ opens: 1, uniqueViewers: 1, windowMs: 604_800_000 });
    expect((await done("owner", "views", slug, "--limit", "1")).views).toHaveLength(1);
    expect(await reslope("team", "views", slug)).toMatchObject({ code: 1, value: undefined });
  });

  /** Somebody else renames the link between the read and the write of this command. */
  async function conflicts(slug: string, id: string, ...args: string[]) {
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        vi.unstubAllGlobals();
        await send(input, { ...init, body: JSON.stringify({ label: "Theirs" }) });
      }
      return send(input, init);
    });
    try {
      const conflict = await reslope("owner", "access", "links", "update", slug, id, ...args);
      expect(conflict).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("share_revision_conflict") });
    } finally { vi.unstubAllGlobals(); }
  }

  it("access links changes the people on a link and keeps everybody else", async () => {
    const slug = await publish(), { team, collaborator } = actors, second = "collaborator@team.example.test", later = "later@team.example.test";
    const { share: { id }, token } = await done("owner", "access", "links", "create", slug, "--to", "member@team.example.test", later);
    const update = async (...args: string[]) => (await done("owner", "access", "links", "update", slug, id, ...args)).link.people;
    const people = async () => (await done("owner", "access", "links", "list", slug)).links[0].people;
    const opens = async (account: FeedAccount) => (await (await get(account, "/api/v1/shares/" + token)).json()).kind;
    await database!.pool.query("UPDATE users SET email_verified=false WHERE id=$1", [team.id]);
    try {
      const before = await people();
      expect(before).toHaveLength(2);
      expect(before).toEqual(expect.arrayContaining([expect.objectContaining({ userId: team.id, email: null, pending: false }), expect.objectContaining({ userId: null, email: later, pending: true })]));
      const after = await update("--add", second);
      expect(after).toHaveLength(3);
      expect(after).toEqual(expect.arrayContaining([...before, expect.objectContaining({ userId: collaborator.id })]));
      expect([await opens("team"), await opens("collaborator")]).toEqual(["read", "read"]);

      await conflicts(slug, id, "--remove", second);
      await conflicts(slug, id, "--add", "other@team.example.test");
      expect(await people()).toEqual(after);

      expect(await update("--remove", team.id)).toHaveLength(2);
      expect([await opens("team"), await opens("collaborator")]).toEqual(["forbidden", "read"]);
    } finally { await database!.pool.query("UPDATE users SET email_verified=true WHERE id=$1", [team.id]); }
  });

  it("access links creates a link for people, changes it in place and revokes it", async () => {
    const slug = await publish(), { team, collaborator } = actors, [invited, second, later] = ["member", "collaborator", "later"].map(name => name + "@team.example.test");
    const { share: { id }, token, url, people } = await done("owner", "access", "links", "create", slug, "--to", invited);
    expect(people).toMatchObject([{ userId: team.id, email: invited, pending: false }]);
    /** What somebody gets who opens the link. */
    const opens = async (account: FeedAccount) => (await (await get(account, "/api/v1/shares/" + token)).json()).kind;
    const update = (...args: string[]) => done("owner", "access", "links", "update", slug, id, ...args);
    const list = async (...args: string[]) => (await done("owner", "access", "links", "list", slug, ...args)).links;
    expect([await opens("team"), await opens("collaborator")]).toEqual(["read", "forbidden"]);

    const before = await list();
    expect(before).toMatchObject([{ id, policy: "people", mode: "view", label: null, expiresAt: null, status: "live", people: [{ email: invited }] }]);
    for (const shown of [before, await done("owner", "info", slug, "--shares")]) expect(JSON.stringify(shown)).not.toContain(token);
    expect(await list("--show-urls")).toMatchObject([{ id, url }]);

    // Terms and people. The preview says the same and saves nothing.
    const change = ["--label", "Board", "--mode", "comment", "--expires", "30", "--add", second, later, "--remove", invited];
    const preview = await update(...change, "--dry-run");
    expect(await list()).toEqual(before);
    const changed = await update(...change);
    // People who are saved together come back in no particular order.
    const more = [expect.stringMatching(new RegExp(`(?=.*${second})(?=.*${later})`)), expect.stringContaining("can read its comments"), expect.stringContaining("can comment")];
    expect(preview).toMatchObject({ changed: true, dryRun: true, moreAccess: more, link: { label: "Board", mode: "comment" } });
    expect(changed).toMatchObject({ changed: true, moreAccess: more, link: { id, label: "Board", mode: "comment", policy: "people" } });
    expect([changed.link]).toEqual(await list());
    expect(changed.link.people).toHaveLength(2);
    expect(changed.link.people).toEqual(expect.arrayContaining([expect.objectContaining({ userId: collaborator.id, pending: false }), expect.objectContaining({ userId: null, email: later, pending: true })]));
    expect(changed.link.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect([await opens("team"), await opens("collaborator")]).toEqual(["forbidden", "read"]);
    expect(await update("--label", "Board", "--mode", "comment", "--add", second, "--remove", invited)).toMatchObject({ changed: false });
    expect((await update("--expires", "never", "--version-id", (await done("owner", "versions", slug)).currentVersionId)).link).toMatchObject({ expiresAt: null, versionId: expect.any(String) });

    // A passcode: only in the file, and only the newest one opens the link.
    const file = join(dir, "passcode.txt"), unlock = async (passcode: string) => (await fetch(`${server!.base}/api/v1/shares/${token}/unlock`, {
      method: "POST", headers: { "content-type": "application/json", origin: new URL(url).origin }, body: JSON.stringify({ passcode }),
    })).status;
    const locked = await update("--policy", "passcode", "--out", file), first = readFileSync(file, "utf8").trim();
    expect(locked).toMatchObject({ passcodeFile: file, link: { policy: "passcode", hasPasscode: true } });
    expect(JSON.stringify(locked)).not.toContain(first);
    expect(await unlock(first)).toBe(200);
    const { passcode } = await update("--new-passcode", "--show-passcode");
    expect([await unlock(first), await unlock(passcode)]).toEqual([403, 200]);

    await conflicts(slug, id, "--label", "Mine", "--policy", "public");
    expect(await list()).toMatchObject([{ label: "Theirs", policy: "passcode" }]);

    for (const args of [["list", slug], ["update", slug, id, "--mode", "edit"]]) expect(await reslope("team", "access", "links", ...args)).toMatchObject({ code: 1, value: undefined });
    await done("owner", "access", "links", "revoke", slug, id);
    expect(await list()).toMatchObject([{ id, status: "revoked" }]);
    expect(await reslope("owner", "access", "links", "update", slug, id, "--label", "Again")).toMatchObject({ code: 1, err: expect.stringContaining("share_revoked") });
    expect(await unlock(passcode)).not.toBe(200);
  });

  /** Runs a printed command as the other machine would: in a shell, without a token or a profile. */
  const elsewhere = (folder: string, command: string) => promisify(execFile)("/bin/sh", ["-c", command], { cwd: folder, env: { PATH: process.env.PATH } });

  it("uploads hands an archive over to a machine without credentials, and publishes it here", async () => {
    const folder = join(dir, "elsewhere"), name = "it's $(tide) [1].tar.gz";
    mkdirSync(join(folder, "report"), { recursive: true });
    for (const file of ["index.html", "about.html"]) writeFileSync(join(folder, "report", file), "<!doctype html><title>Tide</title><p>Tide</p>");
    const handed = await done("owner", "uploads", "handoff", name);
    expect(await done("owner", "uploads", "status", handed.id)).toMatchObject({ status: "uploading", receivedFiles: 0 });
    const renewed = await done("owner", "uploads", "handoff", "--upload", handed.id);
    expect(renewed).toMatchObject({ id: handed.id, archiveName: name });
    const ticketOf = (command: string) => /aup_[\w-]+/.exec(command)![0];
    const send = async (command: string) => (await fetch(`${server!.base}/api/v1/uploads/${handed.id}/handoff`, { method: "PUT", headers: { "x-upload-ticket": ticketOf(command) }, body: "late" })).status;
    expect(await send(handed.send)).toBe(401);
    await elsewhere(folder, handed.pack.replace("FOLDER", "report"));
    expect(JSON.parse((await elsewhere(folder, renewed.send)).stdout)).toMatchObject({ uploaded: true, uploadId: handed.id });
    expect(await send(renewed.send)).toBe(401);

    expect(await reslope("team", "uploads", "publish", handed.id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("upload_not_found") });
    const { artifact, access, notSaved } = await done("owner", "uploads", "publish", handed.id, "--title", "Sent tide", "--visibility", "private");
    expect({ artifact, access, notSaved }).toMatchObject({ artifact: { title: "Sent tide", kind: "folder", versionId: handed.id }, access: "private", notSaved: [] });
    expect((await done("owner", "info", artifact.slug)).files.join()).toContain("about.html");
    expect(await done("owner", "uploads", "status", handed.id, "--wait")).toMatchObject({ status: "completed", replaces: null, artifact });
    expect(await reslope("owner", "uploads", "cancel", handed.id, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("already_published") });

    // Packing again under the same name must not send what was removed from the folder.
    writeFileSync(join(folder, "report", "secret.txt"), "Tide secret");
    const first = await done("owner", "uploads", "handoff", "next.zip");
    await elsewhere(folder, first.pack.replace("FOLDER", "report"));
    expect((await elsewhere(folder, "unzip -l next.zip")).stdout).toContain("secret.txt");
    rmSync(join(folder, "report", "secret.txt"));
    const next = await done("owner", "uploads", "handoff", "next.zip", "--update", artifact.slug);
    // A mistyped or empty folder leaves the earlier archives as they are.
    mkdirSync(join(folder, "empty"));
    for (const [file, command, wrong] of [["next.zip", next.pack, "mistyped"], ["next.zip", next.pack, "empty"], [name, handed.pack, "mistyped"]]) {
      const before = readFileSync(join(folder, file));
      await expect(elsewhere(folder, command.replace("FOLDER", wrong))).rejects.toThrow();
      expect(readFileSync(join(folder, file)).equals(before)).toBe(true);
    }
    await elsewhere(folder, next.pack.replace("FOLDER", "report"));
    await elsewhere(folder, next.send);
    expect(await reslope("owner", "uploads", "publish", next.id)).toMatchObject({ code: 2, err: expect.stringContaining("wrong_target") });
    expect(await done("owner", "uploads", "publish", next.id, "--update", artifact.slug, "--expected-version", next.expectedVersion)).toMatchObject({ artifact: { slug: artifact.slug, versionId: next.id } });
    const { files } = await done("owner", "info", artifact.slug);
    expect(files.join()).toContain("about.html");
    expect(files.join()).not.toContain("secret.txt");
  }, 60_000);

  it("uploads finds what was published in another way than with its key", async () => {
    const archive = join(dir, "week.zip"), key = "tide week 2", folder = join(dir, "week");
    mkdirSync(folder);
    for (const file of ["index.html", "about.html"]) writeFileSync(join(folder, file), "<!doctype html><title>Week</title><p>Week</p>");
    await elsewhere(folder, "zip -qr ../week.zip .");
    // As after an interruption between sending the archive and publishing it.
    const client = new ReslopeClient({ baseUrl: server!.base, token: actors.owner.token });
    const id = createHash("sha256").update(JSON.stringify([await client.recoveryIdentity(), key])).digest("hex");
    const { versionId } = await client.withOperation(id + ":start:0", () => client.openUpload({ package: { source: "archive", name: "week.zip" } }));
    await client.uploadArchiveChunks(versionId, new Blob([readFileSync(archive)]));
    expect((await done("owner", "uploads", "operation", key)).publications).toMatchObject([{ status: "retryable", artifact: null, upload: { id: versionId, status: "uploading" } }]);
    const { artifact } = await done("owner", "uploads", "publish", versionId);
    expect((await done("owner", "uploads", "operation", key)).publications).toMatchObject([{ status: "completed", artifact, notSaved: [], upload: { id: versionId } }]);
    await database!.pool.query("DELETE FROM package_jobs WHERE version_id=$1", [versionId]);
    expect((await done("owner", "uploads", "operation", key)).publications).toMatchObject([{ status: "unknown", artifact: null, upload: null }]);
  }, 60_000);

  it("uploads cancels an open one, and lists and retries one that failed", async () => {
    const broken = join(dir, "broken.zip");
    writeFileSync(broken, "not an archive");
    for (const caller of ["owner", operator] as const) {
      const { id } = await done(caller, "uploads", "handoff", "tide.zip");
      expect(await done(caller, "uploads", "cancel", id, "--dry-run")).toMatchObject({ cancelled: false, dryRun: true });
      expect(await reslope("team", "uploads", "cancel", id, "--yes")).toMatchObject({ code: 1, value: undefined });
      expect(await done(caller, "uploads", "cancel", id, "--yes")).toMatchObject({ id, cancelled: true });
      for (const command of [["status"], ["cancel", "--yes"]]) expect(await reslope(caller, "uploads", ...command, id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("upload_not_found") });
    }

    expect((await reslope("owner", "publish", broken, "--operation-key", "broken tide")).code).toBe(1);
    const failed = (await done("owner", "uploads", "list")).uploads[0], { id } = failed;
    expect(failed).toMatchObject({ status: "failed", retryable: false, title: "broken.zip", artifact: null, reason: expect.any(String) });
    expect((await done("team", "uploads", "list")).uploads).toEqual([]);
    expect(await reslope("owner", "uploads", "retry", id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("upload_failed") });
    // The key of publish leads to the upload, and to why nothing was published.
    expect(await done("owner", "uploads", "operation", "broken tide")).toMatchObject({ publications: [{ status: "failed", artifact: null, upload: { id, status: "failed" }, next: expect.stringMatching(new RegExp(`uploads status ${id}$`)) }] });
    await database!.pool.query("UPDATE package_jobs SET retryable=1 WHERE version_id=$1", [id]);
    expect(await done("owner", "uploads", "retry", id, "--no-wait")).toMatchObject({ id, reason: null });
    expect(await reslope("owner", "uploads", "status", id, "--wait")).toMatchObject({ code: 1, value: { status: "failed", attempts: 1 } });
    expect(await done("owner", "uploads", "cancel", id, "--yes")).toMatchObject({ cancelled: true });
    for (const command of [["status"], ["cancel", "--yes"]]) expect(await reslope("owner", "uploads", ...command, id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("upload_not_found") });
    expect((await done("owner", "uploads", "list")).uploads).not.toContainEqual(expect.objectContaining({ id }));
    // The key is free again: the files go out once more, in another upload.
    expect((await reslope("owner", "publish", broken, "--operation-key", "broken tide")).code).toBe(1);
    const [{ upload }] = (await done("owner", "uploads", "operation", "broken tide")).publications;
    expect(upload).toMatchObject({ status: "failed" });
    expect(upload.id).not.toBe(id);
  }, 60_000);

  it("uploads lists one that was never submitted, and its key works again after a cancellation", async () => {
    const folder = join(dir, "neap"), command = ["publish", folder, "--title", "Neap tide", "--operation-key", "neap tide"];
    mkdirSync(folder);
    for (const file of ["index.html", "about.html"]) writeFileSync(join(folder, file), "<!doctype html><title>Neap</title><p>Neap</p>");
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "POST" && /\/commit(\?|$)/.test(String(input))) throw new TypeError("connection lost");
      return send(input, init);
    });
    try { expect((await reslope("owner", ...command)).code).toBe(1); }
    finally { vi.unstubAllGlobals(); }

    const { uploads } = await done("owner", "uploads", "list"), [open] = uploads, { id, receivedBytes } = open;
    expect(open).toMatchObject({ status: "uploading", source: "folder", name: null, title: "Neap tide", replaces: null, receivedFiles: 2, expiresAt: expect.any(Number) });
    expect(receivedBytes).toBe(2 * readFileSync(join(folder, "index.html")).length);
    expect(await done("owner", "uploads", "status", id)).toEqual({ ...open, unfinishedFiles: 0 });
    expect((await done("team", "uploads", "list")).uploads).toEqual([]);

    expect(await done("owner", "uploads", "cancel", id, "--yes")).toMatchObject({ cancelled: true });
    const { slug } = await done("owner", ...command);
    const [{ status, artifact }] = (await done("owner", "uploads", "operation", "neap tide")).publications;
    expect({ status, slug: artifact.slug }).toEqual({ status: "completed", slug });
    expect(artifact.versionId).toMatch(/^ver_/);
    expect(artifact.versionId).not.toBe(id);
    const after = (await done("owner", "uploads", "list")).uploads;
    expect(after.map((row: { id: string }) => row.id)).not.toContain(id);
    expect(after.filter((row: { title: string }) => row.title === "Neap tide").map((row: { status: string }) => row.status)).not.toContain("uploading");
    // Another machine with the same key finds the artifact instead of publishing a second one.
    rmSync(join(dir, "profile", "uploads"), { recursive: true });
    expect(await done("owner", ...command)).toMatchObject({ slug });
    expect((await done("owner", "uploads", "operation", "neap tide")).publications).toMatchObject([{ artifact }]);
  }, 60_000);

  it("publish saves tags, a card and a folder, and a repeat leaves what changed since", async () => {
    const make = async (name: string) => (await done("owner", "folders", "create", name)).folder.id as string, folder = await make("Filed tables"), other = await make("Filed drafts");
    const args = ["publish", page, "--title", "Filed tide", "--tag", "Project: Tide", "--tag", "type:report", "--card", '{"headline":"High tide"}', "--operation-key", "filed tide"];
    const { slug, ...saved } = await done("owner", ...args, "--folder", folder);
    expect(saved).toMatchObject({ tags: ["project:tide", "type:report"], preview: { source: "card" }, folderId: folder, notSaved: [] });
    expect(saved).not.toHaveProperty("previewNextStep");
    expect((await done("owner", "find", "--folder", folder, "--tag", "project:tide")).artifacts.map((row: { slug: string }) => row.slug)).toEqual([slug]);
    expect(await done("owner", "preview", slug)).toMatchObject({ source: "card", card: { headline: "High tide" } });

    // Another machine has the key, but no record of what was sent.
    const forget = () => rmSync(join(dir, "profile", "uploads"), { recursive: true });
    forget();
    expect(await done("owner", ...args, "--folder", folder)).toMatchObject({ slug, folderId: folder, notSaved: [] });
    await done("owner", "tags", slug, "email");
    await done("owner", "set", slug, "--folder", other);
    forget();
    expect(await reslope("owner", ...args, "--folder", folder)).toMatchObject({ code: 5, value: { slug, notSaved: ["tags: now it is email", expect.stringContaining("Filed drafts")] } });
    expect((await done("owner", "tags", slug)).tags).toEqual(["email"]);

    // With --visibility the server gives the content, access and an automatic card in one request.
    const png = join(dir, "card.png");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    const open = ["publish", page, "--title", "Open tide", "--visibility", "team", "--card-png", png, "--tag", "email", "--operation-key", "open tide"];
    const first = await done("owner", ...open);
    expect(first).toMatchObject({ access: "team", tags: ["email"], preview: { source: "png" }, notSaved: [] });
    await done("owner", "tags", first.slug, "type:report");
    forget();
    expect(await reslope("owner", ...open)).toMatchObject({ code: 5, value: { slug: first.slug, preview: { source: "png" }, notSaved: ["tags: now it is type:report"] } });

    await done("owner", "folders", "share", folder, "--audience", "login", "--yes");
    expect(await reslope("owner", "publish", page, "--title", "Shared tide", "--folder", folder)).toMatchObject({ code: 2, value: undefined, err: expect.stringContaining("sharing_would_change") });
    expect((await done("owner", "find", "Shared", "--sort", "title")).artifacts).toEqual([]);
  }, 60_000);

  it("publish refuses a key that was used for an update, and finds its own publication, however it was sent", async () => {
    const folder = join(dir, "spring"), forget = () => rmSync(join(dir, "profile", "uploads"), { recursive: true });
    mkdirSync(folder);
    for (const file of ["index.html", "about.html"]) writeFileSync(join(folder, file), "<!doctype html><title>Spring</title><p>Spring</p>");
    for (const [way, source, limit, ...access] of [["page", page, undefined], ["folder", folder, undefined], ["upload", folder, "1"], ["shared", folder, "1", "--visibility", "team"]] as const) {
      vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", limit);
      try {
        const create = ["publish", source, "--title", "Spring tide", "--operation-key", "spring " + way, ...access], { slug } = await done("owner", ...create);
        forget();
        expect((await done("owner", ...create)).slug, way).toBe(slug);
        const { currentVersionId: versionId, versions } = await done("owner", "versions", slug);
        expect(versions).toHaveLength(1);
        const key = ["--operation-key", "spring update " + way], update = await done("owner", "update", slug, source, "--expected-version", versionId, ...key);
        expect(update.versionId).not.toBe(versionId);
        forget();
        expect(await reslope("owner", "publish", source, ...key), way).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("already used to update " + slug) });
      } finally { vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", undefined); }
    }
  }, 60_000);

  it("uploads finds a publication by the key that publish takes", async () => {
    const { slug } = await done("owner", "publish", page, "--title", "Keyed tide", "--operation-key", "tide week 1");
    expect(await done("owner", "uploads", "operation", "tide week 1")).toMatchObject({ publications: [{ status: "completed", artifact: { slug }, upload: null }] });
    expect(await reslope("team", "uploads", "operation", "tide week 1")).toMatchObject({ code: 1, err: expect.stringContaining("operation_not_found") });
    expect(await done("owner", "whoami")).toMatchObject({ uploadLimits: { maxFiles: expect.any(Number) }, dataLimits: { maxDocs: expect.any(Number) } });
  });

  it("admin disables and enables an account, and its old token stays without effect", async () => {
    const person = { id: "usr_cli_leaver", email: "leaver@team.example.test", token: "" }, address = person.email.toUpperCase();
    const issueToken = async () => {
      const token = "ahp_" + randomBytes(24).toString("base64url");
      await database!.pool.query("INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, $2, 'Laptop', 1)", [createHash("sha256").update(token).digest("hex"), person.id]);
      return { token };
    };
    await database!.pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at)
      SELECT $1, tenant_id, 'oidc', $1, $2, true, 'Leaver', 1, 1 FROM users WHERE id=$3`, [person.id, person.email, actors.owner.id]);
    await database!.pool.query("INSERT INTO tenant_members (tenant_id, user_id) SELECT tenant_id, id FROM users WHERE id=$1", [person.id]);
    const old = await issueToken();
    const { slug } = await done(old, "publish", page, "--title", "Tide of the leaver");
    await done(old, "access", slug, "unlisted");
    const opens = async () => (await fetch(`${server!.base}/api/v1/artifacts/${slug}?view=reader`)).status;
    expect(await opens()).toBe(200);

    const [listed] = (await done(operator, "admin", "users", "list", "--query", "LEAVER@", "--sort", "storage")).accounts;
    expect(listed).toMatchObject({ id: person.id, email: person.email, emailVerified: true, isAdmin: false, artifactCount: 1, disabledAt: null, disabledReason: null });
    expect(listed.storageBytes).toBeGreaterThan(0);
    expect(listed.workspaces).toEqual([{ id: listed.defaultWorkspaceId, name: "Fixture Team" }]);

    // Nobody but the operator, and a preview changes nothing.
    const disable = ["admin", "users", "disable", address, "--reason", "Left the company"];
    for (const args of [["admin", "status"], ["admin", "users", "list"], [...disable, "--yes"]])
      expect(await reslope("owner", ...args)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
    expect(await reslope(operator, ...disable)).toMatchObject({ code: 2, value: undefined });
    expect(await done(operator, ...disable, "--dry-run")).toMatchObject({ dryRun: true, changed: true });
    expect(await done(old, "whoami")).toMatchObject({ tokenStatus: "ok", email: person.email });

    const before = (await done(operator, "admin", "status")).accounts;
    const disabled = await done(operator, ...disable, "--yes");
    expect(disabled).toMatchObject({ changed: true, before: { disabledAt: null }, account: { id: person.id, disabledAt: expect.any(Number), disabledReason: "Left the company" } });
    expect((await done(operator, "admin", "status")).accounts).toEqual({ ...before, disabled: before.disabled + 1 });
    expect((await done(operator, "admin", "users", "list", "--disabled")).accounts).toEqual([disabled.account]);
    expect((await reslope(old, "whoami")).code).toBe(3);
    expect(await opens()).toBe(200);
    expect(await done(operator, ...disable, "--yes")).toEqual({ account: disabled.account, changed: false });

    expect(await done(operator, "admin", "users", "enable", person.id, "--reason", "Came back")).toMatchObject({ changed: true, account: { disabledAt: null, disabledReason: null } });
    expect((await reslope(old, "whoami")).code).toBe(3);
    expect(await done(await issueToken(), "whoami")).toMatchObject({ tokenStatus: "ok" });
    expect(await done(operator, "admin", "users", "enable", address)).toMatchObject({ changed: false });

    const { entries } = await done(operator, "admin", "log", "--target", address);
    expect(entries).toMatchObject([{ action: "user.enable", actorKind: "token", targetId: person.id, reason: "Came back" }, { action: "user.disable", reason: "Left the company" }]);
    expect(await done(operator, "admin", "log", "--target", person.id, "--limit", "1")).toMatchObject({ olderMayExist: true, entries: [{ action: "user.enable" }] });
  });

  it("admin sets a default workspace, and passes on what the server refuses", async () => {
    const { collaborator, guest } = actors;
    const created = await fetch(server!.base + "/api/v1/tenants", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + operator.token },
      body: JSON.stringify({ slug: "design", name: "Design", adminUserId: collaborator.id }) });
    expect(created.status).toBe(201);
    const { id } = await created.json(), find = async (user: string) => (await done(operator, "admin", "users", "list", "--limit", "200")).accounts.find((row: { id: string }) => row.id === user);
    const before = await find(actors.team.id), set = (workspace: string, ...args: string[]) => done(operator, "admin", "users", "set-workspace", "member@team.example.test", workspace, ...args);
    expect(await set(id, "--dry-run")).toMatchObject({ changed: true, dryRun: true });
    expect(await find(actors.team.id)).toEqual(before);
    const { account, effects } = await set(id);
    expect(account).toMatchObject({ defaultWorkspaceId: id, workspaces: expect.arrayContaining([...before.workspaces, { id, name: "Design" }]) });
    expect(effects.join()).toContain("joins Design");
    expect(await find(actors.team.id)).toMatchObject({ defaultWorkspaceId: id });
    expect(await set(id)).toMatchObject({ changed: false });
    expect((await set(before.defaultWorkspaceId)).effects.join()).not.toContain("joins");

    expect(await reslope(operator, "admin", "users", "set-workspace", guest.id, id)).toMatchObject({ code: 1, err: expect.stringContaining("Guests can only publish in the shared workspace") });
    expect(await reslope(operator, "admin", "users", "set-workspace", guest.id, "nowhere")).toMatchObject({ code: 1, err: expect.stringContaining("workspace list") });
    expect(await reslope(operator, "admin", "users", "disable", collaborator.id, "--reason", "Left", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("Assign another active") });
    expect(await done("collaborator", "whoami")).toMatchObject({ tokenStatus: "ok" });
  });

  /** What somebody without a role on the artifact gets who opens it. */
  const visitor = async (slug: string, headers?: Record<string, string>) => (await fetch(`${server!.base}/api/v1/artifacts/${slug}?view=reader`, { headers })).status;
  const artifacts = (...args: string[]) => done(operator, "admin", "artifacts", ...args);

  it("admin takes an artifact down, restores, deletes and recovers it, and readers notice", async () => {
    const slug = await publish(), title = "Tide " + published, open = async (account: FeedAccount) => (await get(account, `/api/v1/artifacts/${slug}?view=reader`)).status;
    await done("owner", "access", slug, "unlisted");
    const { token } = await done("owner", "access", "links", "create", slug, "--policy", "public");
    const shared = async () => (await (await fetch(server!.base + "/api/v1/shares/" + token)).json()).kind;
    const readers = async () => ({ visitor: await visitor(slug), team: await open("team"), owner: await open("owner"), operator: await visitor(slug, { authorization: "Bearer " + operator.token }), link: await shared() });
    const everybody = { visitor: 200, team: 200, owner: 200, operator: 200, link: "read" };
    expect(await readers()).toEqual(everybody);
    expect(await artifacts("list", "--query", title, "--owner", "owner@team.example.test")).toMatchObject({ total: 1, nextCursor: null, artifacts: [{ slug, title, state: "live", ownerId: actors.owner.id, ownerEmail: "owner@team.example.test", versionCount: 1, takenDownAt: null, deletedAt: null }] });

    // Nobody but the operator, and a preview changes nothing.
    const takeDown = ["take-down", slug, "--reason", "Client data"], remove = ["delete", slug, "--reason", "Never needed"];
    for (const args of [["list"], [...takeDown, "--yes"], ["restore", slug], [...remove, "--yes"], ["undelete", slug], ["set-owner", slug, "member@team.example.test", "--yes"]])
      expect(await reslope("owner", "admin", "artifacts", ...args), args[0]).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
    expect(await reslope(operator, "admin", "artifacts", ...takeDown)).toMatchObject({ code: 2, value: undefined });
    for (const args of [takeDown, remove]) expect(await artifacts(...args, "--dry-run")).toMatchObject({ dryRun: true, changed: true });
    expect(await readers()).toEqual(everybody);

    const down = await artifacts(...takeDown, "--yes");
    expect(down).toMatchObject({ changed: true, before: { state: "live" }, artifact: { slug, state: "taken-down", takenDownReason: "Client data", ownerId: actors.owner.id } });
    expect(await readers()).toEqual({ visitor: 410, team: 410, owner: 200, operator: 200, link: "gone" });
    // The owner can neither change it nor see the reason.
    expect((await reslope("owner", "set", slug, "--title", "Mine")).code).not.toBe(0);
    expect(await (await get("owner", "/api/v1/artifacts/" + slug)).text()).not.toContain("Client data");
    expect((await artifacts("list", "--state", "taken-down")).artifacts).toEqual([down.artifact]);
    expect(await artifacts(...takeDown, "--yes")).toEqual({ artifact: down.artifact, changed: false });

    expect(await artifacts("restore", slug)).toMatchObject({ changed: true, artifact: { state: "live", takenDownReason: null } });
    expect(await readers()).toEqual(everybody);
    expect(await artifacts("restore", slug)).toMatchObject({ changed: false });

    await artifacts(...takeDown, "--yes");
    expect(await artifacts(...remove, "--yes")).toMatchObject({ changed: true, artifact: { state: "deleted", takenDownReason: "Client data" } });
    expect(await readers()).toEqual({ visitor: 404, team: 404, owner: 404, operator: 404, link: "gone" });
    expect(await artifacts(...remove, "--yes")).toMatchObject({ changed: false });
    expect((await artifacts("list", "--query", title)).artifacts).toEqual([]);
    expect(await artifacts("list", "--query", title, "--state", "deleted")).toMatchObject({ artifacts: [{ slug, state: "deleted" }] });
    expect(await reslope(operator, "admin", "artifacts", "restore", slug)).toMatchObject({ code: 1, err: expect.stringContaining("artifact_deleted") });
    expect(await artifacts("undelete", slug, "--reason", "Asked for it")).toMatchObject({ changed: true, artifact: { state: "taken-down" } });
    expect(await readers()).toMatchObject({ visitor: 410, owner: 200 });
    await artifacts("restore", slug);
    expect(await readers()).toEqual(everybody);
    expect(await artifacts("undelete", slug)).toMatchObject({ changed: false });

    const { entries } = await done(operator, "admin", "log", "--target", down.artifact.id);
    expect(entries.map((row: { action: string; reason: string | null }) => [row.action, row.reason])).toEqual([["artifact.restore", null], ["artifact.undelete", "Asked for it"], ["artifact.delete", "Never needed"],
      ["artifact.take_down", "Client data"], ["artifact.restore", null], ["artifact.take_down", "Client data"]]);

    // Once the files are removed, nobody can recover it.
    await artifacts(...remove, "--yes");
    await database!.pool.query("UPDATE sites SET deleted_at=1 WHERE slug=$1", [slug]);
    expect(await done(operator, "admin", "maintenance", "run", "purge-deleted", "--yes")).toMatchObject({ result: { purged: 1, errors: 0 }, moreMayRemain: false });
    expect(await reslope(operator, "admin", "artifacts", "undelete", slug)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_found") });
    expect((await done(operator, "admin", "status")).runtime.lines.join()).toMatch(/deleted sites kept \d+ days/);
  });

  it("admin gives an ownerless artifact an owner, and the old edit token ends", async () => {
    const response = await fetch(server!.base + "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "paste", html: "<title>Found</title><p>Found tide</p>", title: "Found tide" }) });
    expect(response.status).toBeLessThan(300);
    const { slug, editToken } = await response.json(), { team, collaborator } = actors;
    expect(editToken).toEqual(expect.any(String));
    const rename = async (headers: Record<string, string>) => (await fetch(server!.base + "/api/v1/artifacts/" + slug, { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ title: "Found tide" }) })).status;
    const author = { "x-edit-token": editToken }, recipient = { authorization: "Bearer " + team.token };
    expect([await rename(author), await rename(recipient)]).toEqual([200, expect.toSatisfy(status => status >= 400)]);
    const give = (email: string, ...args: string[]) => artifacts("set-owner", slug, email, ...args);
    const refused = (email: string) => reslope(operator, "admin", "artifacts", "set-owner", slug, email, "--yes");

    expect((await artifacts("list", "--without-owner", "--query", "Found tide")).artifacts).toMatchObject([{ slug, ownerId: null, workspaceId: "anonymous" }]);
    // A link for the team is stored as private. Once there is an owner, whoever it lets in may also edit, as the command says.
    await done(operator, "access", slug, "team", "--viewers", "edit");
    const mayEdit = async () => (await (await get("collaborator", `/api/v1/artifacts/${slug}?view=reader&controls=reader`)).json()).permissions.canEditContent;
    expect(await mayEdit()).toBe(false);
    // The author keeps the token while it is taken down, but can only look.
    await artifacts("take-down", slug, "--reason", "Whose is it?", "--yes");
    expect([await visitor(slug), await visitor(slug, author), await rename(author)]).toEqual([404, 200, 403]);
    await artifacts("restore", slug);

    expect(await refused("nobody@team.example.test")).toMatchObject({ code: 1, err: expect.stringContaining("user_not_found") });
    // An anonymous artifact goes to the shared workspace, so its new owner has to be in it.
    const outside = await refused("member@team.example.test");
    expect(outside).toMatchObject({ code: 1, err: expect.stringContaining("not_a_member") });
    expect(outside.err).toContain(`admin users set-workspace ${team.id} init`);
    await done(operator, "admin", "users", "set-workspace", team.id, "init");
    const preview = await give("MEMBER@team.example.test", "--dry-run");
    expect(preview).toMatchObject({ dryRun: true, artifact: { ownerId: team.id, visibility: "private" } });
    expect(preview.effects.join()).toContain("signed-in people, except guests, who can open it through its main link can also edit it");
    expect(await mayEdit()).toBe(false);
    expect(await rename(author)).toBe(200);
    const given = await give("MEMBER@team.example.test", "--yes");
    expect(given).toMatchObject({ changed: true, before: { ownerId: null, workspaceId: "anonymous" }, artifact: { ownerId: team.id, ownerEmail: "member@team.example.test", workspaceId: "init" } });
    expect((await artifacts("list", "--query", slug)).artifacts).toEqual([given.artifact]);
    expect(given.artifact.updatedAt).toBeGreaterThan(given.before.updatedAt);
    expect([await rename(author), await rename(recipient), await mayEdit()]).toEqual([expect.toSatisfy(status => status >= 400), 200, true]);
    expect(given.effects).toEqual(preview.effects);
    expect((await artifacts("list", "--without-owner", "--query", "Found tide")).artifacts).toEqual([]);

    expect(await give("member@team.example.test", "--yes")).toMatchObject({ changed: false });
    expect(await refused("collaborator@team.example.test")).toMatchObject({ code: 1, err: expect.stringContaining("already_owned") });
    expect((await artifacts("list", "--owner", collaborator.id, "--query", slug)).artifacts).toEqual([]);
  });

  const admin = (...args: string[]) => done(operator, "admin", ...args);

  it("admin config changes what a visitor may do, and gives it back to the environment", async () => {
    const anonymously = async () => (await fetch(server!.base + "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", html: `<title>Visit</title><p>${randomBytes(4).toString("hex")}</p>`, title: "Visit" }) })).status;
    const allowed = expect.toSatisfy(status => status < 300), get = async (...keys: string[]) => (await admin("config", "get", ...keys)).settings;
    const all = await get();
    expect(await get("createPolicy")).toEqual([{ key: "createPolicy", kind: "enum", value: "open", source: "environment", variable: "RESLOPE_CREATE_POLICY", environmentValue: "open", allowed: ["open", "login", "token"], updatedAt: null }]);
    expect(await anonymously()).toEqual(allowed);

    // Nobody but the operator, and a preview or a value that is refused changes nothing.
    const set = ["config", "set", "createPolicy=login", "auditRetentionDays=400"];
    for (const args of [["config", "get"], [...set, "--yes"], ["config", "unset", "createPolicy", "--yes"]]) expect(await reslope("owner", "admin", ...args)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
    expect(await reslope(operator, "admin", ...set)).toMatchObject({ code: 2, value: undefined });
    const preview = await admin(...set, "--dry-run");
    for (const bad of ["auditRetentionDays=9999", "signInDomains=not a host!"]) expect(await reslope(operator, "admin", "config", "set", "createPolicy=login", bad, "--yes")).toMatchObject({ code: 1, value: undefined });
    expect(await get()).toEqual(all);

    const saved = await admin(...set, "--yes");
    expect(saved).toMatchObject({ changed: true, changedKeys: ["createPolicy", "auditRetentionDays"], effects: preview.effects, settings: [{ value: "login", source: "saved", updatedAt: expect.any(Number) }, { value: 400 }] });
    expect(await get("createPolicy", "auditRetentionDays")).toEqual(saved.settings);
    expect(await anonymously()).toBe(401);
    await publish();
    expect(await admin(...set, "--yes")).toMatchObject({ changed: false });

    expect(await admin("config", "unset", "createPolicy", "auditRetentionDays", "--yes")).toMatchObject({ changed: true, settings: [{ value: "open", source: "environment" }, { value: 0 }] });
    expect(await anonymously()).toEqual(allowed);
    expect(await admin("config", "unset", "createPolicy", "--yes")).toMatchObject({ changed: false });
    expect(await get()).toEqual(all);

    // An empty list is not the same as none, and the two words lead to the same setting.
    expect(await admin("config", "set", "signInDomains=,", "--yes")).toMatchObject({ changed: true, settings: [{ value: [], source: "saved" }] });
    expect(await admin("config", "set", "signInDomains=,", "--yes")).toMatchObject({ changed: false });
    await admin("config", "unset", "signInDomains", "--yes");
    expect(await get()).toEqual(all);
  });

  it("admin config shuts out who a new sign-in rule leaves out, and lets them in again", async () => {
    const slug = await publish(), guest = async () => (await reslope("guest", "whoami")).code;
    expect(await guest()).toBe(0);
    const { effects } = await admin("config", "set", "signInPolicy=restricted", "--yes");
    expect(effects.join()).toMatch(/can no longer open or change artifacts as themselves.*Check that at least one administrator matches/);
    // Not even a private artifact's "not found" sends them to a new sign-in, which would not help.
    for (const args of [["whoami"], ["find"], ["info", slug], ["publish", page], ["admin", "status"]]) {
      const { code, err } = await reslope("guest", ...args), { error } = JSON.parse(err.split("\n").at(-1)!);
      expect({ code, error }, args.join(" ")).toEqual({ code: 3, error: { code: "token_not_admitted", message: expect.stringMatching(/does not admit the account of this token[^]*ask an administrator/) } });
      expect(error.message).not.toContain("reslope login");
    }
    expect((await reslope("owner", "whoami")).code).toBe(0);
    await admin("config", "set", "signInEmails=Guest@outside.example.test", "--yes");
    expect(await guest()).toBe(0);
    await admin("config", "unset", "signInPolicy", "signInEmails", "--yes");
    expect(await guest()).toBe(0);
  });

  it("admin adds, renames and removes a tag group, and the tags stay", async () => {
    const slug = await publish(), names = async () => (await admin("tag-groups", "list")).tagGroups, before = await names();
    await done("owner", "set", slug, "--tags", "client:acme");
    const tags = async () => (await database!.pool.query("SELECT t.tag FROM site_tags t JOIN sites s ON s.id=t.site_id WHERE s.slug=$1", [slug])).rows.map(row => row.tag);
    expect(await admin("tag-groups", "add", "Client", "--label", "Clients", "--dry-run")).toMatchObject({ changed: true });
    expect(await names()).toEqual(before);
    expect(await admin("tag-groups", "add", "Client", "--label", "Clients")).toMatchObject({ changed: true, tagGroup: { name: "client", label: "Clients" } });
    expect(await admin("tag-groups", "add", "client")).toEqual({ tagGroup: { name: "client", label: "Clients" }, changed: false });
    expect(await admin("tag-groups", "add", "client", "--label", "Customers")).toMatchObject({ changed: true, before: { label: "Clients" } });
    expect(await names()).toEqual([...before, { name: "client", label: "Customers" }]);
    expect(await admin("tag-groups", "remove", "client", "--yes")).toMatchObject({ changed: true });
    expect(await admin("tag-groups", "remove", "client", "--yes")).toMatchObject({ changed: false });
    expect(await names()).toEqual(before);
    expect(await tags()).toEqual(["client:acme"]);
  });

  it("admin replaces the preview key, and an old preview address stops working", async () => {
    const slug = await publish(), secret = randomBytes(24).toString("base64url"), now = Date.now();
    await database!.pool.query("INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ($1, $2, $3, $3, $4, $4)",
      [createHash("sha256").update(secret).digest("hex"), actors.owner.id, now, now + 3_600_000]);
    const address = async () => {
      const response = await fetch(`${server!.base}/api/v1/artifacts/${slug}/preview-address`, { headers: { cookie: "reslope_session=" + secret } });
      expect(response.status).toBe(200);
      return server!.base + new URL((await response.json()).url).pathname;
    };
    const opens = async (url: string) => (await fetch(url)).status, old = await address(), { previewKey } = await admin("preview-key", "status");
    expect(await admin("preview-key", "rotate", "--dry-run")).toMatchObject({ dryRun: true, before: previewKey });
    expect(await opens(old)).toBe(200);
    const rotated = await admin("preview-key", "rotate", "--yes");
    expect(rotated).toMatchObject({ changed: true, before: previewKey });
    expect(Object.keys(rotated.previewKey)).toEqual(["revision", "updatedAt"]);
    expect(rotated.previewKey.revision).not.toBe(previewKey.revision);
    expect(await admin("preview-key", "status")).toEqual({ previewKey: rotated.previewKey });
    expect(await opens(old)).toBe(404);
    expect(await opens(await address())).toBe(200);
  });

  it("admin finds unused stored files first, and then removes only those", async () => {
    const slug = await publish(), reads = async () => (await reslope("owner", "read", slug)).code;
    const stray = (version: string, hours: number) => {
      const folder = join(dir, "data", "sites", "site_nobody", version), file = join(folder, "index.html"), at = new Date(Date.now() - hours * 3_600_000);
      mkdirSync(folder, { recursive: true });
      writeFileSync(file, "left over");
      utimesSync(folder, at, at);
      return file;
    };
    const old = stray("ver_old", 3), fresh = stray("ver_fresh", 0), run = (...args: string[]) => admin("maintenance", "run", ...args);
    const preview = await run("reconcile", "--dry-run");
    expect(preview).toMatchObject({ dryRun: true, result: { dryRun: true, deletedVersions: 0, errors: 0 } });
    expect(preview.result.orphanVersions - preview.result.skippedByGrace).toBe(1);
    expect([existsSync(old), existsSync(fresh)]).toEqual([true, true]);
    expect(await reslope(operator, "admin", "maintenance", "run", "reconcile")).toMatchObject({ code: 2, value: undefined });
    expect(existsSync(old)).toBe(true);
    expect(await run("reconcile", "--yes")).toMatchObject({ result: { dryRun: false, deletedVersions: 1, errors: 0 } });
    expect([existsSync(old), existsSync(fresh), await reads()]).toEqual([false, true, 0]);

    for (const task of ["purge-deleted", "expire-anonymous", "prune-audit", "sweep-uploads"]) expect(await run(task, "--yes"), task).toMatchObject({ task, moreMayRemain: false });
    // The artifacts of the fixture have no files, so their text cannot be read. The one that was published can, and that makes a second pass.
    await database!.pool.query("DELETE FROM site_index WHERE site_id=(SELECT id FROM sites WHERE slug=$1)", [slug]);
    const { code, value, err } = await reslope(operator, "admin", "maintenance", "run", "backfill-text");
    expect({ code, err }).toEqual({ code: 5, err: expect.stringContaining("partly_done") });
    expect([value.result.indexed, value.result.failed, value.moreMayRemain]).toEqual([expect.toSatisfy(n => n >= 1), expect.toSatisfy(n => n >= 1), true]);
    expect((await admin("log", "--target", "backfill-text")).entries.length).toBeGreaterThanOrEqual(2);
    const { entries } = await admin("log", "--target", "reconcile");
    expect(entries).toHaveLength(1);
  });

  const workspace = (...args: string[]) => done(operator, "workspace", ...args);
  /** What somebody gets who opens the artifact, in the browser and with a reason if they give one. */
  async function cookie(account: FeedAccount) {
    const secret = randomBytes(24).toString("base64url"), now = Date.now();
    await database!.pool.query("INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ($1, $2, $3, $3, $4, $4)",
      [createHash("sha256").update(secret).digest("hex"), actors[account].id, now, now + 3_600_000]);
    return { cookie: "reslope_session=" + secret, "x-management-reason": "Checking" };
  }

  it("workspace creates one, and what a member can open follows their membership and role", async () => {
    const { team, collaborator, guest } = actors, member = "member@team.example.test";
    const create = ["create", "Studio", "Studio", "--admin", "collaborator@team.example.test"];
    expect(await workspace(...create, "--dry-run")).toMatchObject({ dryRun: true, slugAvailable: true, workspace: { id: null, slug: "studio" } });
    const spaces = async () => (await workspace("list")).workspaces.map((row: { slug: string }) => row.slug);
    expect(await spaces()).not.toContain("studio");
    const { workspace: { id } } = await workspace(...create);
    expect(await spaces()).toContain("studio");
    expect(await reslope(operator, "workspace", ...create)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("slug_taken") });
    expect(await reslope(operator, "workspace", "create", "studio-two", "Two", "--admin", guest.id)).toMatchObject({ code: 1, err: expect.stringContaining("non-guest") });
    expect((await workspace("rename", "studio", "Studio One")).workspace).toMatchObject({ id, slug: "studio", name: "Studio One" });
    expect(await workspace("rename", id, "Studio One")).toMatchObject({ changed: false });

    // One artifact for the workspace, one for nobody but its owner.
    await database!.pool.query("INSERT INTO sharing_defaults (tenant_id, user_id, audience, comments, updated_at) VALUES ($1, $2, 'tenant', 1, 1)", [id, collaborator.id]);
    const add = async (title: string) => (await done("collaborator", "--tenant", id, "publish", page, "--title", title)).slug as string;
    const shared = await add("Studio shared"), secret = await add("Studio secret");
    await done("collaborator", "access", secret, "private");
    const manager = await cookie("team"), see = async (slug: string) => (await get("team", `/api/v1/artifacts/${slug}?view=reader`)).status === 200;
    const opens = async () => ({ shared: await see(shared), secret: await see(secret), managed: await visitor(secret, manager) === 200 });
    const nothing = { shared: false, secret: false, managed: false };
    expect(await opens()).toEqual(nothing);
    const list = async () => (await workspace("members", "list", "studio")).members, find = async (user: string) => (await list()).find((row: { userId: string }) => row.userId === user);

    // Neither a personal token, of the workspace's administrator or somebody outside, nor a preview changes anything.
    for (const args of [["show", id], ["members", "list", id], ["members", "add", id, team.id], ["rename", id, "Mine"], ["disable", id, "--yes"]])
      for (const account of ["collaborator", "team"] as const) {
        const refusal = await reslope(account, "workspace", ...args);
        expect(refusal, args.join(" ")).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
        expect(refusal.err).not.toMatch(/tenant administrator/i);
      }
    expect((await done("collaborator", "workspace", "list")).workspaces).toContainEqual(expect.objectContaining({ id, role: "admin", artifactCount: null }));
    expect(await workspace("members", "add", "studio", member, "--dry-run")).toMatchObject({ dryRun: true });
    expect(await opens()).toEqual(nothing);

    // Two accounts with the same verified address: by address alone, the server would take the older one.
    const twin = () => database!.pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at) VALUES ('usr_cli_twin', $1, 'oidc', 'usr_cli_twin', $2, true, 'Twin', 0, 0)`, ["init", member.toUpperCase()]);
    const noTwin = () => database!.pool.query("DELETE FROM users WHERE id='usr_cli_twin'");
    await twin();
    try { expect(await reslope(operator, "workspace", "members", "add", id, member)).toMatchObject({ code: 2, err: expect.stringContaining("usr_cli_twin") }); }
    finally { await noTwin(); }
    expect(await reslope(operator, "workspace", "members", "add", id, guest.id)).toMatchObject({ code: 1, err: expect.stringContaining("Guest accounts cannot be added") });

    expect(await workspace("members", "add", "studio", member)).toMatchObject({ changed: true, member: { userId: team.id, role: "member", defaultWorkspace: false, artifactCount: 0, removalBlockers: [] } });
    expect(await workspace("members", "add", "studio", member)).toMatchObject({ changed: false });
    expect(await opens()).toEqual({ ...nothing, shared: true });
    expect(await workspace("members", "set", id, member, "--role", "admin")).toMatchObject({ changed: true, before: { role: "member" }, member: { role: "admin" } });
    expect(await opens()).toEqual({ ...nothing, shared: true, managed: true });
    expect(await reslope(operator, "workspace", "members", "set", id, member, "--role", "member")).toMatchObject({ code: 2 });
    expect(await workspace("members", "set", id, member, "--role", "member", "--yes")).toMatchObject({ changed: true, member: { role: "member" } });
    expect(await opens()).toEqual({ ...nothing, shared: true });

    // The same address on an account outside the workspace: nobody can say who is meant.
    await twin();
    try { for (const args of [["set", id, member, "--role", "admin"], ["remove", id, member, "--yes"]]) expect(await reslope(operator, "workspace", "members", ...args)).toMatchObject({ code: 2, err: expect.stringContaining("usr_cli_twin") }); }
    finally { await noTwin(); }
    expect(await opens()).toEqual({ ...nothing, shared: true });

    // A role on one artifact goes with the membership, and does not come back with it. One that the whole workspace has does.
    const common = await add("Studio common");
    await done("collaborator", "access", common, "private");
    const seesCommon = () => see(common);
    expect(await seesCommon()).toBe(false);
    const { artifacts: found } = await workspace("show", "studio"), secretId = found.find((row: { slug: string }) => row.slug === secret).id;
    const commonId = found.find((row: { slug: string }) => row.slug === common).id;
    for (const [site, subject] of [[secretId, { type: "user", id: team.id }], [commonId, { type: "tenant", id }]]) {
      const granted = await fetch(server!.base + "/api/v1/authorization/bindings", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + collaborator.token },
        body: JSON.stringify({ resource: { type: "site", id: site }, subject, roleId: "viewer" }) });
      expect(granted.status, await granted.text()).toBeLessThan(300);
    }
    expect(await seesCommon()).toBe(true);
    expect(await opens()).toEqual({ shared: true, secret: true, managed: true });
    const remove = ["members", "remove", "studio", member];
    expect(await reslope(operator, "workspace", ...remove)).toMatchObject({ code: 2 });
    expect(await workspace(...remove, "--dry-run")).toMatchObject({ dryRun: true, member: { role: null } });
    expect(await opens()).toMatchObject({ shared: true, secret: true });
    expect(await workspace(...remove, "--yes")).toMatchObject({ changed: true, before: { role: "member" }, member: { role: null } });
    expect(await opens()).toEqual(nothing);
    expect(await seesCommon()).toBe(false);
    expect(await workspace(...remove, "--yes")).toMatchObject({ changed: false });
    await workspace("members", "add", id, team.id);
    expect(await seesCommon()).toBe(true);
    expect(await opens()).toEqual({ ...nothing, shared: true });

    // Each reason why the server keeps a member: the command names it, and the server itself refuses.
    const refused = async (user: string) => {
      const response = await fetch(`${server!.base}/api/v1/tenants/${id}/members`, { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + operator.token }, body: JSON.stringify({ userId: user, role: null }) });
      expect(response.status).toBe(403);
      return (await response.json()).error;
    };
    const codes = async (user: string) => (await find(user)).removalBlockers.map((row: { code: string }) => row.code);
    const home = (await done(operator, "admin", "users", "list", "--query", member)).accounts[0].defaultWorkspaceId;
    await done(operator, "admin", "users", "set-workspace", team.id, id);
    expect(await codes(team.id)).toEqual(["default_workspace"]);
    expect(await refused(team.id)).toContain("default publishing workspace");
    expect(await reslope(operator, "workspace", ...remove, "--yes")).toMatchObject({ code: 1, err: expect.stringMatching(/removal_blocked.*set-workspace/) });
    await done(operator, "admin", "users", "set-workspace", team.id, home);
    const { slug: own } = await done("team", "--tenant", id, "publish", page, "--title", "Studio of the member");
    expect(await codes(team.id)).toEqual(["owns_artifacts"]);
    expect(await refused(team.id)).toContain("owned sites");
    await done("team", "delete", own);
    expect(await codes(team.id)).toEqual([]);
    expect(await codes(collaborator.id)).toEqual(expect.arrayContaining(["owns_artifacts", "last_administrator"]));
    expect(await refused(collaborator.id)).toContain("last active tenant administrator");
    expect(await reslope(operator, "workspace", "members", "set", id, collaborator.id, "--role", "member", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("last_administrator") });
    await workspace(...remove, "--yes");

    const { records } = await workspace("show", id);
    expect(records.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["workspace.create", "workspace.update", "workspace.member.change", "user.default_workspace.change"]));
    expect(records.filter((row: { action: string }) => row.action === "workspace.update")).toHaveLength(1);
    expect(records.find((row: { action: string }) => row.action === "workspace.update").reason).toEqual(expect.stringContaining('"before"'));
  });

  it("workspace disable closes everything in it for everybody, and enable opens it again", async () => {
    const { team, owner } = actors, { workspace: { id } } = await workspace("create", "archive", "Archive", "--admin", owner.id);
    await workspace("members", "add", id, team.id);
    const { slug } = await done("owner", "--tenant", "archive", "publish", page, "--title", "Archive plan");
    expect(await done(operator, "--tenant", "archive", "admin", "artifacts", "access", "show", slug, "--reason", "Check the sharing")).toMatchObject({ slug });
    // Somebody who is not in it sees no such workspace.
    expect(await reslope("collaborator", "--tenant", "archive", "publish", page)).toMatchObject({ code: 1, err: expect.stringContaining("workspace list") });
    await done("owner", "access", slug, "unlisted");
    const { token } = await done("owner", "access", "links", "create", slug, "--policy", "public");
    const status = async (account: FeedAccount) => (await get(account, `/api/v1/artifacts/${slug}?view=reader`)).status;
    const views = async () => ({ visitor: await visitor(slug), member: await status("team"), owner: await status("owner"), operator: await visitor(slug, { authorization: "Bearer " + operator.token }),
      link: await shared() });
    const shared = async () => {
      const response = await fetch(server!.base + "/api/v1/shares/" + token);
      return { status: response.status, kind: (await response.json()).kind };
    };
    const open = { visitor: 200, member: 200, owner: 200, operator: 200, link: { status: 200, kind: "read" } }, before = await views();
    expect(before).toEqual(open);
    const home = (await done(operator, "admin", "users", "list", "--query", "member@team")).accounts[0].defaultWorkspaceId;
    await done(operator, "admin", "users", "set-workspace", team.id, id);
    // Another text each time: the same content again would return the first artifact.
    let text = 0;
    const publishes = async (...args: string[]) => {
      const file = join(dir, "archive.html");
      writeFileSync(file, `<!doctype html><title>Note</title><p>Note ${++text}</p>`);
      const { code, err } = await reslope("team", ...args, "publish", file, "--title", "Note " + text);
      return code === 0 || err;
    };
    expect(await publishes()).toBe(true);

    expect(await reslope(operator, "workspace", "disable", "archive")).toMatchObject({ code: 2 });
    const preview = await workspace("disable", "archive", "--dry-run");
    expect(await views()).toEqual(open);
    const disabled = await workspace("disable", "archive", "--yes");
    expect(disabled).toMatchObject({ changed: true, before: { disabledAt: null }, workspace: { disabledAt: expect.any(Number), defaultAccountCount: 1, artifactCount: 2 }, effects: preview.effects });
    expect(disabled.effects.join()).toContain("default workspace of 1 account");
    expect(await views()).toEqual({ visitor: 404, member: 404, owner: 404, operator: 404, link: { status: 200, kind: "gone" } });
    const refusal = expect.stringContaining("Active tenant membership required");
    // Without a workspace of their own choice this person can publish nowhere, but they stay signed in.
    expect([await publishes(), await publishes("--tenant", id), await publishes("--tenant", home)]).toEqual([refusal, refusal, true]);
    expect(await done("team", "whoami")).toMatchObject({ tokenStatus: "ok" });
    expect((await done("team", "workspace", "list")).workspaces).toContainEqual(expect.objectContaining({ id, disabledAt: expect.any(Number) }));
    expect(await reslope(operator, "workspace", "members", "remove", id, "member@team.example.test", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("workspace_disabled") });
    expect(await workspace("disable", id, "--yes")).toMatchObject({ changed: false });

    expect(await workspace("enable", "archive")).toMatchObject({ changed: true, workspace: { disabledAt: null } });
    expect(await views()).toEqual(open);
    expect(await publishes()).toBe(true);
    expect(await workspace("enable", "archive")).toMatchObject({ changed: false });
    expect((await workspace("members", "list", id)).members).toHaveLength(2);
    for (const builtin of ["init", "anonymous"]) expect(await reslope(operator, "workspace", "disable", builtin, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("builtin_workspace") });
    await done(operator, "admin", "users", "set-workspace", team.id, home);
  });

  it("admin export writes a file that fits the server, and diff finds each change made on it", async () => {
    const { collaborator, team } = actors, file = join(dir, "server.yaml"), again = join(dir, "again.yaml");
    const { workspace: { id } } = await workspace("create", "ledger", "Ledger", "--admin", collaborator.id);
    await workspace("members", "add", id, team.id);
    await admin("config", "set", "auditRetentionDays=400", "signInDomains=b.example.test,a.example.test", "--yes");

    const { revision } = await admin("export", "--out", file), content = await admin("export");
    for (const args of [["export"], ["diff", file]]) expect(await reslope("owner", "admin", ...args)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
    expect(content).toMatchObject({ version: 1, server: server!.base, revision, settings: { createPolicy: null, auditRetentionDays: 400, signInDomains: ["a.example.test", "b.example.test"] } });
    expect(content.workspaces.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining(["init", id]));
    const text = readFileSync(file, "utf8"), index = content.workspaces.findIndex((row: { id: string }) => row.id === id), members = content.workspaces[index].members;
    for (const secret of [operator.token, ...Object.values(actors).map(({ token }) => token)]) expect(text).not.toContain(secret);
    writeFileSync(again, JSON.stringify(content));
    for (const name of [file, again]) expect(await admin("diff", name)).toMatchObject({ same: true, serverChanged: false, differences: [], onlyOnServer: [] });

    await admin("config", "set", "createPolicy=login", "auditRetentionDays=30", "--yes");
    await admin("tag-groups", "add", "ledger", "--label", "Ledger");
    await workspace("rename", id, "Ledger two");
    await workspace("members", "set", id, team.id, "--role", "admin");
    await workspace("disable", id, "--yes");
    const place = `workspaces[${index}]`, { code, value, err } = await reslope(operator, "admin", "diff", file);
    expect({ code, err }).toEqual({ code: 6, err: "" });
    expect(value).toMatchObject({ same: false, serverChanged: true, onlyOnServer: [{ kind: "tagGroup", tagGroup: "ledger", server: "Ledger" }] });
    expect(value.differences.map(({ place, file, server }: Record<string, unknown>) => [place, file, server])).toEqual([
      ["settings.createPolicy", null, "login"], ["settings.auditRetentionDays", 400, 30], [place + ".name", "Ledger", "Ledger two"], [place + ".disabled", false, true],
      [`${place}.members[${members.findIndex((row: { id: string }) => row.id === team.id)}].role`, "member", "admin"]]);

    // Undone, the server is as it was: only the content counts, not when it was saved.
    await workspace("enable", id);
    await workspace("members", "set", id, team.id, "--role", "member", "--yes");
    await workspace("rename", id, "Ledger");
    await admin("tag-groups", "remove", "ledger", "--yes");
    await admin("config", "set", "auditRetentionDays=400", "--yes");
    await admin("config", "unset", "createPolicy", "--yes");
    expect(await admin("diff", file)).toMatchObject({ same: true, serverChanged: false });
    await admin("config", "unset", "auditRetentionDays", "signInDomains", "--yes");
  });

  it("admin apply brings the server to a file that was changed in every section, and then has nothing to do", async () => {
    const { collaborator, team, owner } = actors, file = join(dir, "apply.yaml"), write = (content: unknown) => writeFileSync(file, JSON.stringify(content));
    const { workspace: { id } } = await workspace("create", "foundry", "Foundry", "--admin", collaborator.id);
    await workspace("members", "add", id, team.id);
    const content = await admin("export"), foundry = content.workspaces.find((row: { id: string }) => row.id === id);
    Object.assign(content.settings, { createPolicy: "login", auditRetentionDays: 400, signInDomains: ["b.example.test", "a.example.test"], oauthClientHosts: [] });
    content.tagGroups.push({ name: "foundry", label: "Foundry" });
    // One administrator takes over from the other, a person joins, and the workspace gets another name.
    foundry.name = "Foundry two";
    foundry.members = [{ id: collaborator.id, role: "member" }, { id: team.id, role: "admin" }, { id: owner.id, role: "member" }];
    content.workspaces.push({ slug: "smithy", name: "Smithy", disabled: true, members: [{ id: owner.id, role: "admin" }, { id: team.id, role: "member" }] });
    write(content);

    const preview = await admin("apply", file, "--dry-run");
    expect(preview).toMatchObject({ changed: true, dryRun: true, done: [], failed: null, revision: content.revision });
    expect((await admin("export")).revision).toBe(content.revision);
    expect(await reslope(operator, "admin", "apply", file)).toMatchObject({ code: 2, value: undefined });
    expect(await reslope("owner", "admin", "apply", file, "--yes")).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
    const applied = await admin("apply", file, "--yes"), steps = (rows: { step: string }[]) => rows.map(({ step }) => step);
    expect(applied).toMatchObject({ changed: true, failed: null, notDone: [], differences: [] });
    expect(steps(applied.done)).toEqual(["settings", "tagGroup", "workspace.rename", "member.role", "member.add", "member.role", "workspace.create", "member.add", "workspace.disable"]);
    const roles = async (word: string) => Object.fromEntries((await workspace("members", "list", word)).members.map((row: { userId: string; role: string }) => [row.userId, row.role]));
    expect(await roles(id)).toEqual({ [collaborator.id]: "member", [team.id]: "admin", [owner.id]: "member" });
    expect(await roles("smithy")).toEqual({ [owner.id]: "admin", [team.id]: "member" });
    expect(await admin("diff", file)).toMatchObject({ same: true, serverChanged: true, revision: applied.revision });
    expect(await admin("apply", file, "--yes")).toMatchObject({ changed: false, done: [], notDone: [], revision: applied.revision });

    // The server checks all settings before it saves one, so nothing after them is sent either.
    const next = { ...content, revision: applied.revision, settings: { createPolicy: "open", auditRetentionDays: 4000 }, tagGroups: [{ name: "foundry", label: "Later" }], workspaces: [] };
    write(next);
    expect(await reslope(operator, "admin", "apply", file, "--yes")).toMatchObject({ code: 1, value: { changed: false, done: [], failed: { step: "settings", maybeSaved: false }, notDone: [{ step: "tagGroup" }], revision: applied.revision } });
    write({ ...next, revision: content.revision });
    expect(await reslope(operator, "admin", "apply", file, "--yes")).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("conflict") });
    write({ version: 1, settings: { createPolicy: null, auditRetentionDays: null, signInDomains: null, oauthClientHosts: null } });
    expect(await admin("apply", file, "--yes")).toMatchObject({ changed: true, done: [{ step: "settings" }], differences: [] });
    await admin("tag-groups", "remove", "foundry", "--yes");

    // The server speaks of a tenant here. These are its own words, so a change of them shows up.
    write({ version: 1, workspaces: [{ id, members: [{ id: actors.guest.id, role: "member" }] }] });
    const refused = await reslope(operator, "admin", "apply", file, "--yes");
    expect(refused).toMatchObject({ code: 1, value: { changed: false, failed: { code: "guest_account", maybeSaved: false } }, err: expect.stringContaining("is a guest account") });
  });

  it("folders, pins and several artifacts at once", async () => {
    const mine = (...args: string[]) => done("owner", ...args), [first, second] = [await publish(), await publish()], file = join(dir, "folders.json");
    const { folder } = await mine("folders", "create", "Tide tables"), before = await mine("folders", "list");
    expect(before.folders).toContainEqual({ ...folder, artifactCount: 0, shared: false });
    expect(await reslope("owner", "folders", "create", "TIDE tables")).toMatchObject({ code: 1, err: expect.stringContaining(folder.id) });
    expect(await mine("set", first, second, "--folder", folder.id)).toMatchObject({ folder: "Tide tables", moved: [first, second], ownedByOthers: 0, changed: true });
    expect(await mine("set", first, second, "--folder", folder.id)).toMatchObject({ moved: [], changed: false });
    const after = await mine("folders", "list");
    expect(after.folders).toContainEqual({ ...folder, artifactCount: 2, shared: false });
    expect(after.unfiled).toBe(before.unfiled - 2);
    expect(await reslope("owner", "set", first, "nowhere", "--folder", "none")).toMatchObject({ code: 1, err: expect.stringContaining("Not in your library: nowhere") });

    expect(await mine("folders", "rename", folder.id, "Tides")).toMatchObject({ changed: true });
    await mine("folders", "export", "--out", file);
    expect(await mine("folders", "delete", folder.id, "--yes")).toMatchObject({ deleted: true, unfiled: [first, second].sort() });
    expect((await mine("folders", "export")).assign).not.toHaveProperty(first);
    expect(await mine("folders", "import", file, "--dry-run")).toMatchObject({ created: ["Tides"], notFiled: [] });
    expect(await mine("folders", "import", file)).toMatchObject({ changed: true, created: ["Tides"], notFiled: [], notCreated: [] });
    const { folders, assign } = await mine("folders", "export"), id = folders.find((row: { name: string }) => row.name === "Tides").id;
    expect([id === folder.id, assign[first], assign[second]]).toEqual([false, id, id]);

    expect(await mine("pins", "add", first, second)).toMatchObject({ pinned: [first, second], pinnedBefore: [], changed: true });
    // The fixture has pinned others before.
    expect((await mine("pins", "list")).pins.slice(0, 2)).toEqual([{ slug: second, title: expect.stringContaining("Tide") }, { slug: first, title: expect.stringContaining("Tide") }]);
    expect(await mine("pins", "remove", first, "nowhere")).toMatchObject({ removed: [first], wasNotPinned: ["nowhere"], changed: true });

    expect(await reslope("team", "delete", first, second, "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_deletable") });
    expect(await reslope("owner", "delete", first, "nowhere", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("Nothing was deleted") });
    expect(await mine("delete", first, second, "--yes")).toMatchObject({ deleted: [first, second], unclear: [], notDeleted: [], changed: true });
    for (const slug of [first, second]) expect((await get("owner", "/api/v1/artifacts/" + slug)).status).toBe(404);
    expect(await done(operator, "admin", "artifacts", "undelete", first)).toMatchObject({ changed: true });
    expect(await reslope(operator, "folders", "list")).toMatchObject({ code: 1, value: undefined });
  });

  it("copies an artifact with its data, and hands one over to a new owner", async () => {
    const mine = (...args: string[]) => done("owner", ...args), member = "member@team.example.test", rules = join(dir, "db.json"), next = join(dir, "next.html"), zip = join(dir, "with-data.zip");
    writeFileSync(rules, JSON.stringify({ db: {} }));
    writeFileSync(next, "<!doctype html><title>Tide</title><p>Second table</p>");
    const { slug } = await mine("publish", page, "--title", "Tide " + ++published, "--capabilities", rules), { currentVersionId: first } = await mine("info", slug);
    await mine("data", "set", slug, "docs/one", JSON.stringify({ height: 4 }));
    await mine("access", slug, "team");
    expect(await done("team", "fork", slug, "--check")).toEqual({ slug, canCopyData: true, state: "ready", documents: 1, collections: 1 });
    const copy = await done("team", "fork", slug, "--with-data"), bare = await done("team", "fork", slug);
    expect(copy).toMatchObject({ data: { documents: 1, collections: 1 } });
    expect(JSON.stringify(await done("team", "data", "get", copy.slug, "docs/one"))).toContain('"height":4');
    expect(JSON.stringify((await reslope("team", "data", "get", bare.slug, "docs/one")).value ?? null)).not.toContain("height");

    await mine("update", slug, next, "--expected-version", first);
    const old = await mine("fork", slug, "--version-id", first);
    expect((await mine("read", old.slug)).text).toContain("Tide table");
    expect((await mine("read", slug)).text).toContain("Second table");

    expect(await mine("export", slug, "--with-data", "--out", zip)).toMatchObject({ file: zip, withData: true });
    expect(await reslope("team", "export", slug, "--with-data", "--out", zip + "2")).toMatchObject({ code: 1, value: undefined });
    expect([existsSync(zip), existsSync(zip + "2")]).toEqual([true, false]);

    const copies = async () => (await done("team", "find", "--limit", "200")).owned.length, before = await copies();
    expect(await reslope("team", "set", slug, "--data-copy", "off")).toMatchObject({ code: 1, value: undefined });
    expect(await mine("set", slug, "--data-copy", "off")).toMatchObject({ dataCopy: false });
    expect(await mine("fork", slug, "--check")).toMatchObject({ canCopyData: false, state: "disabled", othersMayCopy: false });
    for (const account of ["team", "owner"] as const) expect(await reslope(account, "fork", slug, "--with-data")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("data_copy_disabled") });
    expect(await copies()).toBe(before);

    expect(await reslope("team", "transfer", slug, "--to", member, "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("Only its owner can") });
    expect(await reslope("owner", "transfer", slug, "--to", "nobody@team.example.test", "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("user_not_found") });
    expect(await mine("transfer", slug, "--to", member, "--dry-run")).toMatchObject({ changed: true, mainLinkCloses: false, dryRun: true });
    expect(await mine("set", slug, "--title", "Still mine")).toMatchObject({ title: "Still mine" });
    expect(await mine("transfer", slug, "--to", member, "--yes")).toMatchObject({ owner: member, ownerId: actors.team.id, changed: true });
    expect(await done("team", "transfer", slug, "--to", member, "--yes")).toMatchObject({ changed: false });
    expect(await done("team", "set", slug, "--data-copy", "on")).toMatchObject({ dataCopy: true });
    expect((await reslope("owner", "set", slug, "--data-copy", "off")).code).toBe(1);
    expect((await reslope("owner", "delete", slug)).code).toBe(1);
    expect(await reslope("owner", "access", "show", slug)).toMatchObject({ code: 1, value: undefined });
    // The main link stays open to the workspace.
    expect((await get("owner", "/api/v1/artifacts/" + slug)).status).toBe(200);

    // A main link that follows a folder of the old owner closes.
    const filed = await publish(), { folder } = await mine("folders", "create", "Handover");
    await mine("folders", "share", folder.id, "--audience", "team", "--yes");
    await mine("set", filed, "--folder", folder.id, "--confirm");
    expect((await get("collaborator", "/api/v1/artifacts/" + filed)).status).toBe(200);
    expect(await reslope(operator, "transfer", filed, "--to", member, "--yes")).toMatchObject({ code: 2, value: undefined, err: expect.stringContaining("admin artifacts set-owner") });
    expect(await mine("transfer", filed, "--to", member, "--yes")).toMatchObject({ mainLinkCloses: true });
    for (const account of ["owner", "collaborator"] as const) expect((await get(account, "/api/v1/artifacts/" + filed)).status).toBe(404);
    expect(await done("team", "access", "show", filed)).toMatchObject({ artifacts: [{ audience: "private", source: "manual" }] });
    await mine("folders", "delete", folder.id, "--yes");
  });

  it("changes shared data only where nobody else wrote in between, and shows a connector before its approval", async () => {
    const declared = join(dir, "live.json"), batch = join(dir, "batch.json"), get = async (path: string) => (await done("owner", "data", "get", slug, path)).document;
    writeFileSync(declared, JSON.stringify({ db: { rules: [{ path: "closed", write: "admin" }] }, user: { scopes: ["profile"] }, connectors: { prices: { type: "http", host: "api.example.com", every: "1h", auth: { header: "X-Api-Key" }, requests: { all: { get: "/v1/prices", query: { days: 7 }, keep: ["rows"], into: "live/prices" } } } } }));
    const { slug } = await done("owner", "publish", page, "--title", "Tide " + ++published, "--capabilities", declared), mine = (...args: string[]) => done("owner", "data", args[0], slug, ...args.slice(1));
    const refused = (caller: Caller, ...args: string[]) => reslope(caller, "data", args[0], slug, ...args.slice(1));
    await done("owner", "access", slug, "public");
    expect(await mine("ls")).toMatchObject({ collections: [], updated_at: null });
    await mine("set", "docs/one", '{"title":"Low tide","sub":{"a":1,"b":2}}');
    const first = (await get("docs/one")).version;

    // Fields and a text, and a second person who writes in between.
    expect(await mine("update", "docs/one", '{"sub":{"b":3},"gone":1}')).toMatchObject({ if_version: first, if_version_read: true, writes: [{ version: first + 1 }] });
    await mine("update", "docs/one", '{"gone":{"__delete__":true}}');
    await mine("update", "docs/one", "--field", "title", "--old", "Low", "--new", "High");
    expect((await get("docs/one")).data).toEqual({ title: "High tide", sub: { a: 1, b: 3 } });
    expect(await refused("owner", "update", "docs/one", "--field", "title", "--old", "Low", "--new", "High")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("exactly one match") });
    const seen = (await get("docs/one")).version;
    await done("team", "data", "update", slug, "docs/one", '{"by":"team"}');
    expect(await refused("owner", "update", "docs/one", '{"by":"owner"}', "--if-version", String(seen))).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining(`now it has version ${seen + 1}`) });
    expect((await get("docs/one")).data.by).toBe("team");
    const once = ["update", "docs/one", '{"n":1}', "--if-version", String(seen + 1), "--operation-key", "tide-1"];
    expect(await mine(...once)).toEqual(await mine(...once));
    expect((await get("docs/one")).version).toBe(seen + 2);

    // All or nothing, also when the team writes between the preview and the batch.
    await mine("set", "docs/a~b:c@d", '{"odd":true}');
    const odd = (await get("docs/a~b:c@d")).version, write = (rows: object[]) => writeFileSync(batch, JSON.stringify(rows));
    write([{ action: "set", path: "docs/new", data: { n: 1 } }, { action: "update", path: "docs/a~b:c@d", data: { odd: false }, if_version: odd }, { action: "delete", path: "docs/one" }]);
    expect(await mine("batch", batch, "--dry-run")).toMatchObject({ saved: 2, deleted: [{ path: "docs/one", version: seen + 2 }], dryRun: true });
    await done("team", "data", "update", slug, "docs/a~b:c@d", '{"by":"team"}');
    expect(await refused("owner", "batch", batch, "--yes")).toMatchObject({ code: 4, value: undefined });
    expect([await get("docs/new"), (await get("docs/one")).version]).toEqual([null, seen + 2]);
    write([{ action: "set", path: "docs/one", data: {} }]);
    expect(await refused("owner", "batch", batch)).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("There is a document at docs/one already") });
    write([{ action: "set", path: "docs/new", data: { n: 1 } }, { action: "str_replace", path: "docs/one", data: { field: "title", old: "High", new: "Low" }, if_version: seen + 2 }]);
    expect(await mine("batch", batch)).toMatchObject({ saved: 2, deleted: [] });

    // A reservation refuses the reservation of somebody else, and nothing else.
    expect(await mine("acquire", "docs/job", '{"by":"owner"}', "--for", "10m")).toMatchObject({ acquired: true, if_version_read: false });
    expect(await refused("team", "acquire", "docs/job")).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("reserved") });
    expect(await mine("acquire", "docs/job", "--for", "1m")).toMatchObject({ acquired: true, if_version_read: true });
    await done("team", "data", "update", slug, "docs/job", '{"by":"team"}');
    expect((await get("docs/job")).data).toEqual({ by: "team" });

    const { profiles } = await done("owner", "data", "profiles", slug);
    expect(profiles.map((row: { name: string }) => row.name)).toEqual(expect.arrayContaining([expect.any(String), expect.any(String)]));
    expect((await mine("profiles", profiles[0].id, "u_nobody")).profiles).toEqual([profiles[0], { id: "u_nobody", name: null }]);
    expect(await done(operator, "data", "profiles", slug)).toEqual({ slug, profiles: null });

    // Who may not write, and what is not there.
    await mine("set", "closed/one", "{}");
    for (const [caller, path] of [["team", "closed/one"], [operator, "docs/job"]] as const) for (const args of [["update", path, '{"x":1}'], ["delete", path, "--yes"], ["acquire", path]])
      expect(await refused(caller, ...args), args.join(" ")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("does not let you write there") });
    expect(await refused("owner", "delete", "docs/one", "docs/none", "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("no document at docs/none") });

    // Deleted for everybody, and back with an earlier state.
    const { generation, snapshots } = await mine("snapshots"), changed = (await mine("ls")).updated_at;
    expect(snapshots.length).toBeGreaterThan(1);
    expect(await mine("delete", "docs/one", "docs/a~b:c@d", "--yes")).toMatchObject({ documents: [{ path: "docs/one" }, { path: "docs/a~b:c@d" }], generation: generation + 1 });
    expect([await get("docs/one"), await get("docs/a~b:c@d")]).toEqual([null, null]);
    expect((await mine("ls")).updated_at).toBeGreaterThanOrEqual(changed);
    await mine("restore", String(generation), "--if-generation", String(generation + 1));
    expect((await get("docs/one")).data).toMatchObject({ title: "Low tide" });

    const { connectors, approval } = await done("owner", "connectors", "show", slug, "prices");
    expect(connectors).toMatchObject([{ name: "prices", state: "needs_key", host: "api.example.com", keyStored: false, declaration: { every: "1h", auth: { header: "X-Api-Key" }, requests: { all: { get: "/v1/prices", query: { days: 7 }, into: "live/prices" } } } }]);
    expect(approval).toContain(`/s/${slug}?panel=live`);
    const { pool } = database!;
    await pool.query(`INSERT INTO site_connectors (site_id, name, host, sealed, wrapped_key, key_version, hint, added_by, added_at, state)
      SELECT id, 'prices', 'api.example.com', 'x', 'x', 'x', 'wxyz', $2, '2026-01-01T00:00:00.000Z', 'live' FROM sites WHERE slug=$1
      ON CONFLICT (site_id, name) DO UPDATE SET sealed=excluded.sealed, hint=excluded.hint, added_by=excluded.added_by, added_at=excluded.added_at`, [slug, actors.owner.id]);
    const stored = await done("owner", "connectors", "show", slug);
    expect(stored.connectors[0].keyStored).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(new RegExp("wxyz|" + actors.owner.id));
    expect(await reslope("team", "connectors", "show", slug)).toMatchObject({ code: 1, value: undefined });

    await done(operator, "admin", "artifacts", "take-down", slug, "--reason", "Client data", "--yes");
    expect((await refused("owner", "update", "docs/one", '{"x":1}')).code).toBe(1);
    const plain = await publish();
    expect(await reslope("owner", "data", "delete", plain, "docs/one", "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("has no shared data") });
  }, 60_000);

  it("shares a folder, moves an artifact out and in, and stops the sharing", async () => {
    // This person has no sharing defaults of their own, so what follows nothing is private.
    const mine = (...args: string[]) => done("collaborator", ...args), slugs: string[] = [];
    for (const title of ["Shared tide one", "Shared tide two"]) slugs.push((await mine("publish", page, "--title", title)).slug);
    const [first, second] = slugs, seen = (account: FeedAccount = "team") => Promise.all(slugs.map(async slug => (await get(account, "/api/v1/artifacts/" + slug)).status));
    const { folder: { id } } = await mine("folders", "create", "Shared tides");
    await mine("access", second, "private");
    await mine("set", first, second, "--folder", id);
    expect(await seen()).toEqual([404, 404]);
    expect(await mine("folders", "sharing", id)).toMatchObject({ shared: false, link: null, artifacts: 2, setByHand: 1, followingOther: 1, notIncluded: 0 });
    expect(await reslope("collaborator", "folders", "share", id, "--audience", "login")).toMatchObject({ code: 2, value: undefined });

    expect(await mine("folders", "share", id, "--audience", "login", "--dry-run")).toMatchObject({ dryRun: true, changing: 2, openToMore: 2, setByHand: [second], link: null });
    expect(await seen()).toEqual([404, 404]);
    const shared = await mine("folders", "share", id, "--audience", "login", "--yes");
    expect(shared).toMatchObject({ changed: true, audience: "login", changing: 2, openToMore: 2, before: { shared: false } });
    expect(await seen()).toEqual([200, 200]);
    const collection = async () => (await get("team", "/api/v1/collections/" + new URL(shared.link).pathname.split("/").at(-1))).json();
    expect(await collection()).toMatchObject({ state: "ready", name: "Shared tides", items: expect.arrayContaining(slugs.map(slug => expect.objectContaining({ slug }))) });
    expect(await mine("folders", "share", id, "--audience", "login", "--yes")).toMatchObject({ changed: false, link: shared.link });
    expect((await mine("folders", "list")).folders).toContainEqual(expect.objectContaining({ id, shared: true }));
    expect(await mine("folders", "sharing", id)).toMatchObject({ shared: true, following: 2, setByHand: 0, followingFolder: 0, followingOther: 0 });

    for (const names of [[first], slugs]) expect(await reslope("collaborator", "set", ...names, "--folder", "none")).toMatchObject({ code: 2, value: undefined, err: expect.stringContaining("sharing_would_change") });
    expect(await mine("set", first, "--folder", "none", "--confirm")).toMatchObject({ slug: first, moved: [first], changed: true,
      sharing: { openToMore: 0, artifacts: [{ slug: first, before: { audience: "login", source: "folder", sourceName: "Shared tides" }, after: { audience: "private", source: "default" } }] } });
    expect(await seen()).toEqual([404, 200]);
    expect(await mine("set", first, "--folder", id, "--confirm")).toMatchObject({ moved: [first], sharing: { openToMore: 1, artifacts: [{ after: { audience: "login", source: "folder" } }] } });
    expect(await seen()).toEqual([200, 200]);

    // Set by hand since, it stays when the sharing changes.
    await mine("access", first, "private");
    expect(await mine("folders", "share", id, "--comments", "off", "--yes")).toMatchObject({ audience: "login", comments: false, link: shared.link, unchanged: 1, artifacts: [{ slug: second }] });
    expect(await seen()).toEqual([404, 200]);
    expect(await mine("folders", "unshare", id, "--yes")).toMatchObject({ changed: true, shared: false, link: null, artifacts: [{ slug: second, after: { audience: "private", source: "default" } }] });
    expect(await seen()).toEqual([404, 404]);
    expect((await collection()).state).toBe("unavailable");

    const again = await mine("folders", "share", id, "--audience", "team", "--yes");
    expect(again.link).not.toBe(shared.link);
    expect(await seen()).toEqual([200, 200]);
    expect(await mine("folders", "delete", id, "--yes")).toMatchObject({ deleted: true, shared: true, unfiled: [first, second].sort() });
    expect((await mine("folders", "list")).folders).not.toContainEqual(expect.objectContaining({ id }));
    expect(await seen()).toEqual([404, 404]);
    expect(await seen("collaborator")).toEqual([200, 200]);
    expect(await reslope(operator, "folders", "sharing", "all")).toMatchObject({ code: 1, value: undefined });
  });

  it("finds one artifact by folder, pin, kind, draft and access, and opens a shared folder by its link", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), slugs: string[] = [];
    for (const title of ["Found tide one", "Found tide two"]) slugs.push((await mine("publish", page, "--title", title)).slug);
    const [first, second] = slugs, find = async (...args: string[]) => (await mine("find", "Found tide", ...args)).artifacts.map((row: { slug: string }) => row.slug);
    const { folder: { id } } = await mine("folders", "create", "Found tides");
    for (const slug of slugs) await mine("access", slug, "private");
    await mine("set", first, "--folder", id);
    await mine("pins", "add", first);
    expect(await mine("find", "--folder", id)).toMatchObject({ total: 1, next: null, artifacts: [{ slug: first, relationship: "owned", pinned: true, access: "private", folder: { id, name: "Found tides" } }] });
    expect(await find("--unfiled")).toEqual([second]);
    expect(await find("--pinned")).toEqual([first]);
    expect(await find("--kind", "page", "--sort", "title")).toEqual(slugs);
    expect(await find("--kind", "document")).toEqual([]);
    expect((await mine("find", "--private", "--limit", "1", "--sort", "title")).nextCursor).toBe("1");
    expect(await reslope("collaborator", "find", "--folder", "fld_nowhere")).toMatchObject({ code: 1, value: undefined });

    await mine("access", second, "team");
    expect([await find("--shared"), await find("--private")]).toEqual([[second], [first]]);
    const theirs = async (...args: string[]) => (await done("team", "find", "Found tide", "--shared-with-me", ...args)).artifacts;
    expect(await theirs()).toMatchObject([{ slug: second, relationship: "shared", authorName: "Fixture Collaborator" }]);
    await database!.pool.query("UPDATE sites SET draft=TRUE WHERE slug=$1", [second]);
    expect(await theirs()).toEqual([]);
    expect(await theirs("--drafts")).toMatchObject([{ slug: second, status: { draft: true } }]);
    expect(await find("--shared")).toEqual([second]);

    // Of five with the same word and tag, only the oldest is no draft. All of them are mine.
    const zephyrs: string[] = [];
    for (let i = 0; i < 5; i++) zephyrs.push((await mine("publish", page, "--title", "Zephyr " + i)).slug);
    for (const slug of zephyrs) await mine("tags", slug, "zephyr");
    await database!.pool.query("UPDATE sites SET draft=TRUE WHERE slug=ANY($1)", [zephyrs.slice(1)]);
    for (const query of [["Zephyr"], ["-t", "zephyr"]]) {
      // The server answers a publication before its words can be found.
      await vi.waitFor(async () => {
        const { results } = await mine("find", ...query, "--current");
        expect(Object.fromEntries(results.map((row: { slug: string; status: { draft?: boolean } }) => [row.slug, !!row.status.draft]))).toEqual(Object.fromEntries(zephyrs.map((slug, i) => [slug, i > 0])));
      }, { timeout: 10_000, interval: 200 });
    }
    await mine("access", zephyrs[1], "team");
    expect((await done("team", "find", "Zephyr", "--current")).results).toEqual([]);
    await mine("lifecycle", "set", zephyrs[0], "retired");
    expect((await mine("find", "Zephyr", "--current")).results.map((row: { slug: string }) => row.slug)).not.toContain(zephyrs[0]);

    const open = (caller: Caller, link: string, ...args: string[]) => reslope(caller, "find", "--collection", link, ...args), visitor = { token: "" };
    const { link } = await mine("folders", "share", id, "--audience", "login", "--yes");
    expect(await open("team", link)).toMatchObject({ code: 0, value: { state: "ready", name: "Found tides", owner: "Fixture Collaborator", artifacts: [{ slug: first }] } });
    expect(await open(visitor, link)).toMatchObject({ code: 3, value: undefined });
    await mine("folders", "share", id, "--audience", "unlisted", "--yes");
    expect(await open(visitor, link)).toMatchObject({ code: 0, value: { state: "ready", artifacts: [{ slug: first }] } });
    expect(await open(visitor, link, "nothing")).toMatchObject({ code: 0, value: { state: "ready", artifacts: [] } });
    await mine("folders", "delete", id, "--yes");
    expect(await open("team", link)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("collection_unavailable") });
  });

  it("opens and closes several artifacts at once, and a changed default leaves existing ones alone", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), publish = async (title: string): Promise<string> => (await mine("publish", page, "--title", title)).slug;
    const first = await publish("Several tides one"), second = await publish("Several tides two"), foreign = (await done("owner", "publish", page, "--title", "Several tides foreign")).slug;
    const seen = (slugs = [first, second], account: FeedAccount = "team") => Promise.all(slugs.map(async slug => (await get(account, "/api/v1/artifacts/" + slug)).status));
    const shown = async (...slugs: string[]) => (await mine("access", "show", ...slugs)).artifacts.map((row: { audience: string; source: string }) => [row.audience, row.source]);
    expect(await shown(first, second)).toEqual([["private", "default"], ["private", "default"]]);
    expect(await mine("access", "set", first, second, "--audience", "login", "--dry-run")).toMatchObject({ dryRun: true, changing: 2, openToMore: 2 });
    expect(await seen()).toEqual([404, 404]);
    const opened = await mine("access", "set", first, second, "--audience", "login", "--yes");
    expect([opened.changed, opened.stopFollowing.sort()]).toEqual([true, [first, second].sort()]);
    expect(await seen()).toEqual([200, 200]);
    expect(await mine("access", "set", first, second, "--audience", "login", "--yes")).toMatchObject({ changed: false });
    // One that is somebody else's stops all of them, and is named.
    expect(await reslope("collaborator", "access", "set", first, foreign, "nowhere", "--audience", "private", "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringMatching(new RegExp(foreign + ": .*nowhere: it is not there")) });
    expect(await seen()).toEqual([200, 200]);
    expect(await reslope("collaborator", "access", "show", first, foreign)).toMatchObject({ code: 5, value: { artifacts: [{ slug: first, audience: "login", source: "manual" }], notFound: [foreign] } });
    await mine("access", "set", first, "--audience", "public", "--yes");
    expect(await shown(first, second)).toEqual([["public", "manual"], ["login", "manual"]]);
    expect(await mine("access", "set", first, second, "--audience", "unlisted", "--yes")).toMatchObject({ changing: 2, openToMore: 1 });
    expect(await shown(first, second)).toEqual([["unlisted", "manual"], ["unlisted", "manual"]]);
    await mine("access", "set", first, second, "--audience", "private", "--comments", "off", "--yes");
    expect(await seen()).toEqual([404, 404]);
    expect(await seen([first, second], "collaborator")).toEqual([200, 200]);

    const old = await publish("Several tides three");
    expect(await mine("defaults", "show")).toMatchObject({ audience: "private", inherited: true });
    expect(await reslope("collaborator", "defaults", "set", "--audience", "login")).toMatchObject({ code: 2, value: undefined });
    expect(await mine("defaults", "set", "--audience", "login", "--yes")).toMatchObject({ changed: true, audience: "login", inherited: false, openToMore: true });
    const fresh = await publish("Several tides four");
    expect(await shown(old, fresh)).toEqual([["private", "default"], ["login", "default"]]);
    expect(await seen([old, fresh])).toEqual([404, 200]);
    // Only leaving a shared folder gives the older one the new default.
    const { folder: { id } } = await mine("folders", "create", "Several tides");
    await mine("set", old, "--folder", id);
    await mine("folders", "share", id, "--audience", "private", "--yes");
    expect(await seen([old])).toEqual([404]);
    await mine("folders", "delete", id, "--yes");
    expect(await seen([old])).toEqual([200]);
    expect(await mine("defaults", "clear")).toMatchObject({ changed: true, audience: "private", inherited: true, openToMore: false });
    expect(await seen([old, fresh])).toEqual([200, 200]);
    expect(await reslope(operator, "defaults", "show")).toMatchObject({ code: 1, value: undefined });
  });

  it("protects a main link with a passcode, follows a folder again, and stops all sharing with a link and a role on it", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), slug: string = (await mine("publish", page, "--title", "Main link tide")).slug;
    const path = "/api/v1/artifacts/" + slug, file = join(dir, "main-one.txt"), seen = async (account: FeedAccount = "team") => (await get(account, path)).status;
    /** What a browser without an account gets, after it has entered this passcode. */
    async function enter(passcode: string) {
      const entered = await fetch(`${server!.base}${path}/main-sharing/unlock`, { method: "POST", headers: { "content-type": "application/json", origin: "http://cli.example.test" }, body: JSON.stringify({ passcode }) });
      const cookie = entered.headers.getSetCookie().map(line => line.split(";")[0]).join("; ");
      return { status: entered.status, opens: async () => (await fetch(`${server!.base}${path}?view=reader`, { headers: { cookie } })).status };
    }
    expect(await mine("access", "set", slug, "--audience", "passcode", "--out", file, "--dry-run")).toMatchObject({ dryRun: true, before: { audience: "private", source: "default" } });
    expect(existsSync(file)).toBe(false);
    expect(await mine("access", "set", slug, "--audience", "passcode", "--out", file, "--yes")).toMatchObject({ changed: true, openToMore: true, passcodeFile: file, after: { audience: "passcode", source: "manual" } });
    const first = readFileSync(file, "utf8").trim(), visitor = await enter(first);
    expect([visitor.status, await visitor.opens(), await seen()]).toEqual([200, 200, 404]);
    expect(await mine("access", "passcode", slug, "--show-passcode")).toEqual({ slug, passcode: first });
    expect(await reslope("team", "access", "passcode", slug, "--show-passcode")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("it is not there, or you cannot open it") });

    const { passcode: second } = await mine("access", "passcode", slug, "--reset", "--show-passcode", "--yes");
    expect(second).not.toBe(first);
    // Whoever had entered the old one is out at once.
    expect([await visitor.opens(), (await enter(first)).status, await (await enter(second)).opens()]).toEqual([404, 403, 200]);

    const { folder: { id } } = await mine("folders", "create", "Main link tides");
    await mine("folders", "share", id, "--audience", "login", "--comments", "off", "--yes");
    await mine("set", slug, "--folder", id, "--confirm");
    await mine("access", "set", slug, "--audience", "passcode", "--show-passcode", "--yes");
    expect(await seen()).toBe(404);
    expect(await mine("access", "follow", slug, "--yes")).toMatchObject({ changed: true, before: { audience: "passcode" }, after: { audience: "login", comments: false, source: "folder", sourceName: "Main link tides" } });
    expect([await seen(), await mine("access", "follow", slug, "--yes")]).toEqual([200, expect.objectContaining({ changed: false })]);
    expect(await reslope("collaborator", "access", "passcode", slug, "--show-passcode")).toMatchObject({ code: 1, value: undefined });
    expect(await done("team", "access", "explain", slug)).toMatchObject({ owner: false, roles: [], why: [expect.stringContaining("signed-in people"), expect.stringContaining("may edit it")], may: { edit: true, changeAccess: false, delete: false }, comments: { write: false }, mainLink: { audience: "login" } });

    const link = await mine("access", "links", "create", slug), opens = async () => (await (await get("guest", "/api/v1/shares/" + link.token)).json()).kind;
    const { rows: [{ id: siteId }] } = await database!.pool.query("SELECT id FROM sites WHERE slug=$1", [slug]);
    const role = await fetch(server!.base + "/api/v1/authorization/bindings", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + actors.collaborator.token },
      body: JSON.stringify({ resource: { type: "site", id: siteId }, subject: { type: "user", id: actors.team.id }, roleId: "editor" }) });
    expect([role.ok, await opens()]).toEqual([true, "read"]);
    expect(await done("team", "access", "explain", slug)).toMatchObject({ why: ["You have the role editor."], may: { edit: true, changeAccess: true, stopSharing: false }, mainLink: { source: "folder", independentLinks: 1, roles: 1 } });
    expect(await reslope("team", "access", "stop", slug, "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("only its owner") });
    expect(await mine("access", "stop", slug, "--dry-run")).toMatchObject({ dryRun: true, linksEnded: 1, rolesRemoved: 1 });
    expect([await seen(), await opens()]).toEqual([200, "read"]);
    expect(await mine("access", "stop", slug, "--yes")).toMatchObject({ changed: true, after: { audience: "private", comments: false, source: "manual" } });
    expect([await seen(), await opens() === "read"]).toEqual([404, false]);
    expect(await mine("access", "explain", slug)).toMatchObject({ why: ["You own it."], may: { delete: true, stopSharing: true }, mainLink: { audience: "private", independentLinks: 0, roles: 0 } });
    expect(await mine("access", "stop", slug, "--yes")).toMatchObject({ changed: false });
    // Only the main link comes back.
    await mine("access", "follow", slug, "--yes");
    expect([await seen(), await opens() === "read", (await mine("access", "explain", slug)).mainLink]).toEqual([200, false, expect.objectContaining({ audience: "login", independentLinks: 0, roles: 0 })]);

    // Taken down, nothing can change, and that is said before anything is sent.
    await done(operator, "admin", "artifacts", "take-down", slug, "--reason", "Test", "--yes");
    expect(await reslope("collaborator", "access", "stop", slug, "--yes")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("taken down") });
    expect(await mine("access", "explain", slug)).toMatchObject({ owner: true, may: { read: true, edit: false, changeAccess: false } });
  });

  it("opens links by their address and reads with a passcode, without an account", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), text = join(dir, "links.html"), nobody = { token: "" }, base = server!.base;
    const write = (words: string) => writeFileSync(text, `<h1>${words}</h1>`), file = (name: string, passcode: string) => { writeFileSync(join(dir, name), passcode + "\n"); return join(dir, name); };
    write("One");
    const { slug } = await mine("publish", text, "--title", "Link tide"), first = (await mine("info", slug)).version.id;
    write("Two");
    await mine("update", slug, text, "--expected-version", first);
    const main = `${base}/s/${slug}`, wrong = file("links-wrong.txt", "WRONG99"), refusedWith = (code: string) => ({ code: code === "sign_in_required" ? 3 : 1, value: undefined, err: expect.stringContaining(`"code":"${code}"`) });

    await mine("access", slug, "private");
    expect(await reslope(nobody, "info", main)).toMatchObject(refusedWith("sign_in_required"));
    expect(await reslope("team", "info", main)).toMatchObject(refusedWith("other_account"));
    expect(await reslope(nobody, "info", `${base}/s/nowhere`)).toMatchObject(refusedWith("link_unavailable"));

    const { passcode } = await mine("access", "set", slug, "--audience", "passcode", "--show-passcode", "--yes"), code = file("links-main.txt", passcode);
    expect(await reslope(nobody, "info", main)).toMatchObject(refusedWith("passcode_required"));
    expect(await reslope(nobody, "read", slug)).toMatchObject(refusedWith("passcode_required"));
    expect(await reslope(nobody, "read", slug, "--passcode-file", wrong)).toMatchObject(refusedWith("wrong_passcode"));
    expect(await done(nobody, "info", main, "--passcode-file", code)).toMatchObject({ slug, link: { kind: "main", allows: "view" } });
    expect((await done(nobody, "read", slug, "--passcode-file", code)).text).toContain("Two");
    const zip = join(dir, "links.zip"), copy = join(dir, "links-copy");
    expect((await done(nobody, "export", main, "--out", zip, "--passcode-file", code)).bytes).toBeGreaterThan(0);
    await done(nobody, "pull", main, copy, "--passcode-file", code);
    expect(readFileSync(join(copy, "index.html"), "utf8")).toContain("Two");
    expect(await done(nobody, "status", copy, "--passcode-file", code)).toMatchObject({ state: "same" });
    const { passcode: newer } = await mine("access", "passcode", slug, "--reset", "--show-passcode", "--yes");
    expect(await reslope(nobody, "read", main, "--passcode-file", code)).toMatchObject(refusedWith("wrong_passcode"));
    expect((await done(nobody, "read", main, "--passcode-file", file("links-main.txt", newer))).text).toContain("Two");
    await mine("access", slug, "private");

    const link = (...args: string[]) => mine("access", "links", "create", slug, ...args), at = ({ token }: { token: string }) => `${base}/v/${token}`;
    const secret = await link("--policy", "passcode", "--mode", "comment"), own = file("links-own.txt", secret.passcode);
    expect(await reslope(nobody, "info", at(secret))).toMatchObject(refusedWith("passcode_required"));
    expect(await reslope(nobody, "info", at(secret), "--passcode-file", wrong)).toMatchObject(refusedWith("wrong_passcode"));
    expect(await done(nobody, "info", at(secret), "--passcode-file", own)).toMatchObject({ slug, link: { kind: "separate", allows: "comment", signInFirst: true } });
    expect((await done(nobody, "read", at(secret), "--passcode-file", own)).text).toContain("Two");
    expect(await done(nobody, "comments", "list", at(secret), "--passcode-file", own)).toMatchObject({ items: [] });
    expect((await done("team", "read", at(secret), "--passcode-file", own)).text).toContain("Two");
    const { passcode: replaced } = await mine("access", "links", "update", slug, secret.share.id, "--new-passcode", "--show-passcode");
    expect(await reslope(nobody, "read", at(secret), "--passcode-file", own)).toMatchObject(refusedWith("wrong_passcode"));
    expect((await done(nobody, "read", at(secret), "--passcode-file", file("links-own.txt", replaced))).text).toContain("Two");

    const pinned = await link("--policy", "passcode", "--version-id", first), pin = file("links-pin.txt", pinned.passcode);
    expect(await done(nobody, "info", at(pinned), "--passcode-file", pin)).toMatchObject({ version: { id: first } });
    expect((await done(nobody, "read", at(pinned), "--passcode-file", pin)).text).toContain("One");
    const { version: { id: second } } = await mine("info", slug);
    expect(await reslope(nobody, "info", `${at(pinned)}?version=${second}`, "--passcode-file", pin)).toMatchObject(refusedWith("link_unavailable"));

    const people = await link("--to", "team@team.example.test"), { rows: [{ email }] } = await database!.pool.query("SELECT email FROM users WHERE id=$1", [actors.team.id]);
    await mine("access", "links", "update", slug, people.share.id, "--add", email);
    expect(await reslope(nobody, "info", at(people))).toMatchObject(refusedWith("sign_in_required"));
    expect(await reslope("guest", "info", at(people))).toMatchObject(refusedWith("other_account"));
    expect(await done("team", "info", at(people))).toMatchObject({ slug, link: { kind: "separate", allows: "view" } });
    await mine("access", "links", "revoke", slug, people.share.id);
    expect(await reslope("team", "info", at(people))).toMatchObject(refusedWith("link_unavailable"));
    const open = await link("--policy", "public");
    expect(await reslope(nobody, "read", at(open), "--passcode-file", own)).toMatchObject({ code: 0, err: expect.stringContaining("was not used") });
  }, 60_000);

  it("access explain works through independent links, for the operator token and without an account", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), text = join(dir, "explain.html"), write = (words: string) => writeFileSync(text, `<h1>${words}</h1>`);
    write("One");
    const { slug } = await mine("publish", text, "--title", "Explain tide"), first = (await (await get("collaborator", "/api/v1/artifacts/" + slug)).json()).version.id;
    write("Two");
    await mine("update", slug, text, "--expected-version", first);
    await mine("access", slug, "private");
    const link = async (...args: string[]) => (await mine("access", "links", "create", slug, "--policy", "login", ...args)).token;
    const [now, old, view, edit] = [await link("--mode", "comment"), await link("--mode", "comment", "--version-id", first), await link(), await link("--mode", "edit")];
    const through = (token: string, caller: Caller = "team") => done(caller, "--share-token=" + token, "access", "explain", slug);
    for (const token of [now, old]) expect(await through(token)).toMatchObject({ owner: false, roles: [], why: [expect.stringMatching(/^The independent link of this call/)], may: { read: true, comment: true, edit: false }, comments: { read: true, write: true }, mainLink: { audience: "private" } });
    expect(await through(view)).toMatchObject({ may: { read: true, comment: null }, comments: null });
    expect(await through(edit)).toMatchObject({ may: { comment: true, edit: true }, comments: { write: true } });
    expect(await reslope("team", "access", "explain", slug)).toMatchObject({ code: 1, value: undefined });

    const all = { read: true, comment: null, edit: true, changeAccess: true, stopSharing: true, delete: true };
    expect(await done(operator, "access", "explain", slug)).toMatchObject({ why: ["This is the operator token of the server."], may: all, comments: null, mainLink: { audience: "private", independentLinks: 4 } });

    // A role for everyone lets in whoever has no account, and the server gives no source for that.
    const { rows: [{ id }] } = await database!.pool.query("SELECT id FROM sites WHERE slug=$1", [slug]);
    const role = await fetch(server!.base + "/api/v1/authorization/bindings", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + actors.collaborator.token },
      body: JSON.stringify({ resource: { type: "site", id }, subject: { type: "everyone" }, roleId: "editor" }) });
    expect(role.ok).toBe(true);
    expect(await done({ token: "" }, "access", "explain", slug)).toMatchObject({ roles: [], why: ["The server does not name the reason. It is not the main link (private)."], may: { read: true, changeAccess: false }, comments: null });
    expect(await done("team", "access", "explain", slug)).toMatchObject({ why: ["Everyone has the role editor."] });

    await done(operator, "admin", "artifacts", "take-down", slug, "--reason", "Test", "--yes");
    expect(await done(operator, "access", "explain", slug)).toMatchObject({ may: { read: true }, comments: null });
  });

  it("access grant and revoke decide what a second person can do", async () => {
    const mine = (...args: string[]) => done("collaborator", ...args), slug: string = (await mine("publish", page, "--title", "Role tide")).slug, { owner, team, collaborator } = actors;
    await mine("access", slug, "private");
    const path = "/api/v1/artifacts/" + slug, member = "member@team.example.test";
    const send = (account: FeedAccount, method: string, to: string, body: object) => fetch(server!.base + to, { method, headers: { "content-type": "application/json", authorization: "Bearer " + actors[account].token }, body: JSON.stringify(body) });
    /** Whether the second person can open it, edit it and share it. */
    const can = async () => {
      const seen = await get("team", path + "/permissions"), { permissions = {} } = seen.ok ? await seen.json() : {};
      return [(await get("team", path)).status === 200, !!permissions.canEditContent, !!permissions.canManageGrants];
    };
    expect(await can()).toEqual([false, false, false]);
    expect((await mine("access", "roles", slug)).roles.map((row: { role: string; to: string[] }) => [row.role, row.to.length])).toEqual([["viewer", 3], ["commenter", 3], ["editor", 3], ["admin", 2]]);
    expect(await mine("access", "grant", slug, "--to", member, "--role", "viewer", "--dry-run")).toMatchObject({ dryRun: true, before: null, after: "viewer" });
    expect(await can()).toEqual([false, false, false]);
    expect(await mine("access", "grant", slug, "--to", member.toUpperCase(), "--role", "viewer", "--yes")).toMatchObject({ changed: true, who: { kind: "person", id: team.id, email: member }, gained: expect.arrayContaining(["open it"]) });
    expect(await can()).toEqual([true, false, false]);
    expect(await reslope("team", "access", "grant", slug, "--to", "owner@team.example.test", "--role", "viewer", "--yes")).toMatchObject({ code: 1, value: undefined });
    expect(await done("team", "access", "people", slug)).toMatchObject({ addressesShown: false, owner: { id: collaborator.id, email: null }, roles: [{ id: team.id, email: null, role: "viewer", since: null }] });
    expect(await mine("access", "grant", slug, "--to", team.id, "--role", "editor", "--yes")).toMatchObject({ before: "viewer", after: "editor", gained: expect.arrayContaining(["edit it"]) });
    expect(await can()).toEqual([true, true, true]);
    expect(await mine("access", "grant", slug, "--to", team.id, "--role", "editor", "--yes")).toMatchObject({ changed: false });

    // An editor gives roles too, but not the role admin.
    expect(await done("team", "access", "grant", slug, "--to", "owner@team.example.test", "--role", "commenter", "--yes")).toMatchObject({ changed: true, who: { id: owner.id } });
    expect(await reslope("team", "access", "grant", slug, "--to", "owner@team.example.test", "--role", "admin", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("only its owner") });
    expect(await done("team", "audit", slug)).toMatchObject({ records: [] });
    for (const to of ["guest@outside.example.test", "ember@team.example.test", "nobody@team.example.test"])
      expect(await reslope("collaborator", "access", "grant", slug, "--to", to, "--role", "viewer", "--yes"), to).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_a_member") });
    expect(await reslope("collaborator", "access", "grant", slug, "--to", "collaborator@team.example.test", "--role", "viewer", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("transfer") });
    expect(await reslope("guest", "access", "people", slug)).toMatchObject({ code: 1, value: undefined });
    // The operator token is no member, and still gives the role to exactly this person.
    expect(await done(operator, "access", "grant", slug, "--to", member, "--role", "admin", "--yes")).toMatchObject({ before: "editor", after: "admin", who: { id: team.id, email: member } });
    expect((await done("team", "access", "managed", "Role tide")).artifacts).toMatchObject([{ slug, title: "Role tide" }]);
    expect((await mine("access", "people", slug)).roles).toMatchObject([{ id: team.id, email: member, role: "admin", since: expect.any(Number) }, { id: owner.id, role: "commenter" }]);

    // An address that nobody has confirmed is not taken for the person.
    const { pool } = database!, confirmed = (yes: boolean) => pool.query("UPDATE users SET email_verified=$2 WHERE id=$1", [team.id, yes]);
    await confirmed(false);
    for (const caller of ["collaborator", operator] as const) expect(await reslope(caller, "access", "grant", slug, "--to", member, "--role", "viewer", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("address_not_verified") });
    expect(await reslope("collaborator", "access", "revoke", slug, "--from", member, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("address_not_verified") });
    await confirmed(true);

    // The workspace has a role as well, so the person keeps that one.
    await mine("access", "grant", slug, "--to", "workspace", "--role", "viewer", "--yes");
    expect((await mine("access", "revoke", slug, "--from", member, "--yes")).effects).toContainEqual(expect.stringContaining("This role stays: viewer for everyone in the workspace"));
    expect(await can()).toEqual([true, false, false]);
    expect(await mine("access", "revoke", slug, "--from", "workspace", "--yes")).toMatchObject({ who: { kind: "workspace", name: "Fixture Team" }, before: "viewer", after: null });
    expect([await can(), await mine("access", "revoke", slug, "--from", member, "--yes")]).toEqual([[false, false, false], expect.objectContaining({ changed: false })]);
    const visitor = async () => (await fetch(server!.base + path + "?view=reader")).status;
    expect(await visitor()).toBe(404);
    await mine("access", "grant", slug, "--to", "everyone", "--role", "editor", "--yes");
    expect([await visitor(), await can()]).toEqual([200, [true, true, true]]);

    // A change that was shown before somebody else made another one is refused by the server.
    const { rows: [role] } = await pool.query("SELECT id, revision FROM role_bindings WHERE subject_type='everyone' AND resource_site_id=(SELECT id FROM sites WHERE slug=$1)", [slug]);
    expect((await send("collaborator", "PATCH", "/api/v1/authorization/bindings/" + role.id, { roleId: "viewer", expectedRevision: Number(role.revision) })).ok).toBe(true);
    await expect(new ReslopeClient({ baseUrl: server!.base, token: collaborator.token }).changeRole(role.id, "editor", Number(role.revision))).rejects.toMatchObject({ status: 409 });

    expect((await done("team", "people", "search", "fixture ow")).people).toMatchObject([{ id: owner.id }]);
    await done(operator, "admin", "artifacts", "take-down", slug, "--reason", "Test", "--yes");
    expect(await reslope("collaborator", "access", "revoke", slug, "--from", "everyone", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("taken down") });
    expect((await mine("audit", slug)).records).toMatchObject([{ action: "artifact.take_down", reason: "Test" }]);
  });

  it("admin apply --prune removes the member and the tag group that were deleted from the file", async () => {
    const { collaborator, team, owner } = actors, file = join(dir, "prune.yaml"), write = (content: unknown) => writeFileSync(file, JSON.stringify(content));
    const { workspace: { id } } = await workspace("create", "orchard", "Orchard", "--admin", collaborator.id);
    await workspace("members", "add", id, team.id);
    await workspace("members", "add", id, owner.id);
    await admin("tag-groups", "add", "orchard", "--label", "Orchard");
    const old = await admin("export");
    const without = (content: typeof old, ...gone: string[]) => ({ ...content, tagGroups: content.tagGroups.filter((row: { name: string }) => row.name !== "orchard"),
      workspaces: content.workspaces.map((row: { id: string; members: { id: string }[] }) => row.id === id ? { ...row, members: row.members.filter(member => !gone.includes(member.id)) } : row) });
    const members = async () => (await workspace("members", "list", id)).members.map((row: { userId: string }) => row.userId).sort();

    // The only administrator stays, and so does everybody when the file has no revision or an old one.
    write(without(old, collaborator.id));
    expect(await reslope(operator, "admin", "apply", file, "--prune", "--yes")).toMatchObject({ code: 2, err: expect.stringContaining("nobody would be left") });
    write({ ...without(old, team.id), revision: undefined });
    expect(await reslope(operator, "admin", "apply", file, "--prune", "--yes")).toMatchObject({ code: 2, err: expect.stringContaining("revision: is missing") });
    await workspace("rename", id, "Orchard two");
    write(without(old, team.id));
    expect(await reslope(operator, "admin", "apply", file, "--prune", "--yes")).toMatchObject({ code: 4, err: expect.stringContaining("export again") });
    expect(await members()).toEqual([collaborator.id, owner.id, team.id].sort());

    // The administrator is replaced and removed, and another member goes too.
    const now = without(await admin("export"), collaborator.id, team.id), orchard = now.workspaces.find((row: { id: string }) => row.id === id);
    orchard.members[0].role = "admin";
    write(now);
    expect(await admin("apply", file, "--prune", "--dry-run")).toMatchObject({ peopleRemoved: 2, revision: now.revision });
    const applied = await admin("apply", file, "--prune", "--yes");
    expect(applied).toMatchObject({ changed: true, peopleRemoved: 2, failed: null, notDone: [], differences: [], onlyOnServer: [] });
    expect(applied.done.map(({ step }: { step: string }) => step)).toEqual(["tagGroup.remove", "member.role", "member.remove", "member.remove"]);
    expect(await members()).toEqual([owner.id]);
    expect((await admin("tag-groups", "list")).tagGroups.map((row: { name: string }) => row.name)).not.toContain("orchard");
    expect(await admin("diff", file)).toMatchObject({ same: true, differences: [], onlyOnServer: [], revision: applied.revision });
    expect(await admin("apply", file, "--prune", "--yes")).toMatchObject({ changed: false, done: [], peopleRemoved: 0 });
  });

  /** A person with a terminal of their own, who approves in a browser. */
  async function terminalOf(name: string) {
    const boss = { id: "usr_cli_" + name, email: name + "@team.example.test" }, secret = randomBytes(24).toString("base64url"), now = Date.now();
    await database!.pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at)
      SELECT $1, tenant_id, 'oidc', $1, $2, true, $4, 1, 1 FROM users WHERE id=$3`, [boss.id, boss.email, actors.owner.id, name]);
    await database!.pool.query("INSERT INTO tenant_members (tenant_id, user_id) SELECT tenant_id, id FROM users WHERE id=$1", [boss.id]);
    await database!.pool.query("INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ($1, $2, $3, $3, $4, $4)",
      [createHash("sha256").update(secret).digest("hex"), boss.id, now, now + 3_600_000]);
    vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, name));
    vi.stubEnv("RESLOPE_TOKEN", undefined);
    const approve = approving(server!.base, secret);
    const cli = async (...args: string[]) => {
      const out: string[] = [], err: string[] = [];
      const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", openUrl: approve });
      return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
    };
    const ok = async (...args: string[]) => {
      const { code, value, err } = await cli(...args);
      expect(code, `${args.join(" ")}: ${err}`).toBe(0);
      return value;
    };
    return { boss, now, cli, ok };
  }

  it("login --allow lets a person administer under their own name, until logout --powers", async () => {
    const { boss, now, cli, ok } = await terminalOf("boss");
    try {
      expect(await cli("login", "--allow", "admin")).toMatchObject({ code: 3 });
      await ok("login");
      expect(await cli("admin", "status")).toMatchObject({ code: 3, err: expect.stringContaining("login --allow admin") });
      const { powers } = await ok("login", "--allow", "admin");
      expect(powers).toEqual({ scopes: ["admin", "artifacts"], expiresAt: expect.toSatisfy(at => at > now + 29 * 86_400_000) });
      expect(await ok("whoami")).toMatchObject({ email: boss.email, powers });

      await ok("admin", "status");
      expect(await ok("admin", "config", "set", "notificationRetentionDays=60", "--yes")).toMatchObject({ changed: true });
      await ok("admin", "config", "unset", "notificationRetentionDays", "--yes");
      expect((await ok("workspace", "create", "bosses", "Bosses", "--admin", boss.email)).workspace).toMatchObject({ slug: "bosses" });
      const { entries } = await ok("admin", "log", "--limit", "20");
      expect(entries).toContainEqual(expect.objectContaining({ action: "settings.update", actorKind: "user", actorUserId: boss.id }));

      // Asked again for less, the connection keeps what it has. The token before it does not work any more.
      const live = async () => (await database!.pool.query("SELECT scopes FROM publish_tokens WHERE user_id=$1 AND revoked_at IS NULL AND scopes IS NOT NULL", [boss.id])).rows.map((row: { scopes: string }) => row.scopes);
      expect((await ok("login", "--allow", "workspaces")).powers.scopes).toEqual(["admin", "workspaces", "artifacts"]);
      expect(await live()).toEqual(["workspaces admin artifacts"]);
      expect(await ok("logout", "--powers")).toEqual({ powers: null, endedOnServer: true });
      expect(await live()).toEqual([]);
      expect(await cli("admin", "status")).toMatchObject({ code: 3, value: undefined });

      // With the smaller power, a workspace of one's own is open and the server is not.
      await ok("login", "--allow", "workspaces");
      expect(await ok("workspace", "rename", "bosses", "The bosses")).toMatchObject({ changed: true });
      expect((await ok("workspace", "members", "list", "bosses")).members).toMatchObject([{ userId: boss.id, role: "admin" }]);
      expect(await cli("workspace", "disable", "bosses", "--yes")).toMatchObject({ code: 3, err: expect.stringContaining("login --allow admin") });
      expect(await cli("workspace", "show", "init")).toMatchObject({ code: 1 });
      expect((await ok("publish", page, "--title", "Tide of the boss")).slug).toEqual(expect.any(String));
      expect(await ok("logout")).toEqual({ signedIn: false, endedOnServer: true });
      expect((await database!.pool.query("SELECT 1 FROM publish_tokens WHERE user_id=$1 AND revoked_at IS NULL", [boss.id])).rows).toEqual([]);
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("admin artifacts export downloads somebody else's private artifact for a recorded reason, and not with an ordinary sign-in", async () => {
    const slug = await publish(), file = join(dir, "found.zip"), reason = "Prüfung für die Kundin 🦆", into = (out: string) => ["admin", "artifacts", "export", slug, "--reason", reason, "--out", out], args = into(file);
    // Another test may have changed what the owner's new artifacts start with.
    await done("owner", "access", slug, "private");
    const { boss, cli, ok } = await terminalOf("auditor");
    try {
      await ok("login");
      expect(await cli("export", slug, "-o", file)).toMatchObject({ code: 1, value: undefined });
      expect(await cli(...args)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("login --allow admin") });
      expect(await reslope("owner", ...args)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      expect(existsSync(file)).toBe(false);

      await ok("login", "--allow", "admin");
      const { value: { versionId, ...saved } } = await cli(...args);
      expect(saved).toMatchObject({ slug, file, recorded: true, bytes: readFileSync(file).length });
      expect(Buffer.from(unzipSync(readFileSync(file))["index.html"]).toString()).toBe(readFileSync(page, "utf8"));
      expect(await cli(...args)).toMatchObject({ code: 2, err: expect.stringContaining("exists already") });
      const [row] = (await ok("admin", "artifacts", "list", "--query", "Tide " + published)).artifacts, records = async () => (await ok("admin", "log", "--target", row.id)).entries;
      expect(await records()).toMatchObject([{ action: "artifact.download", actorKind: "user", actorUserId: boss.id, reason }]);
      // The versions, for the one to download.
      expect(await ok("admin", "artifacts", "versions", slug, "--reason", reason)).toMatchObject({ currentVersionId: versionId, versions: [{ id: versionId }], recorded: true });
      expect((await records())[0]).toMatchObject({ action: "artifact.versions_view", actorUserId: boss.id, reason });
      expect(await cli("admin", "artifacts", "versions", "nowhere", "--reason", reason)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_found") });
      const seen = await (await get("owner", `/api/v1/artifacts/${slug}/admin-activity`)).text();
      expect(seen).toContain(reason);
      expect(seen).not.toContain(boss.id);

      // The operator token too, by version, also while it is taken down. A deleted one is refused. A version that is not there is recorded too.
      await artifacts("take-down", slug, "--reason", "Test", "--yes");
      expect(await done(operator, ...into(join(dir, "second.zip")), "--version-id", versionId)).toMatchObject({ versionId });
      expect(await reslope(operator, ...into(join(dir, "third.zip")), "--version-id", "ver_none")).toMatchObject({ code: 1, err: expect.stringContaining("not_found") });
      await artifacts("delete", slug, "--reason", "Test", "--yes");
      expect(await reslope(operator, ...into(join(dir, "third.zip")))).toMatchObject({ code: 1, err: expect.stringContaining("not_found") });
      expect((await done(operator, "admin", "log", "--target", row.id)).entries.filter(({ action }: { action: string }) => action === "artifact.download")).toHaveLength(3);
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("logout");
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("admin artifacts access lets an administrator see and change who can open somebody else's private artifact, for a recorded reason", async () => {
    const slug = await publish(), reason = "Prüfung für die Kundin 🦆", { collaborator } = actors;
    await done("owner", "access", slug, "private");
    const { boss, cli, ok } = await terminalOf("inspector"), args = (words: string, ...more: string[]) => ["admin", "artifacts", "access", ...words.split(" "), slug, ...more, "--reason", reason];
    const opens = async (who?: "collaborator") => (await (who ? get(who, `/api/v1/artifacts/${slug}?view=metadata`) : fetch(server!.base + `/api/v1/artifacts/${slug}?view=metadata`))).status === 200;
    try {
      await ok("login");
      expect(await cli(...args("show"))).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("login --allow admin") });
      expect(await reslope("owner", ...args("links list"))).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("login", "--allow", "admin");
      const [row] = (await ok("admin", "artifacts", "list", "--query", "Tide " + published)).artifacts;
      const records = async () => (await ok("admin", "log", "--target", row.id)).entries as { action: string; actorUserId: string; reason: string }[];
      // A power that was approved before this existed.
      await database!.pool.query("UPDATE publish_tokens SET scopes='admin' WHERE user_id=$1 AND scopes IS NOT NULL", [boss.id]);
      expect(await cli(...args("show"))).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
      expect(await records()).toEqual([]);
      await ok("login", "--allow", "admin");

      expect(await ok(...args("show"))).toMatchObject({ slug, owner: { id: actors.owner.id }, mainLink: { audience: "private", hasPasscode: false }, roles: [], roleCount: 0, links: [] });
      expect(await records()).toHaveLength(3);
      expect(await opens()).toBe(false);
      await ok(...args("set", "--audience", "unlisted", "--dry-run"));
      expect(await opens()).toBe(false);
      expect(await ok(...args("set", "--audience", "unlisted", "--yes"))).toMatchObject({ changed: true, openToMore: true, after: { audience: "unlisted", source: "manual" } });
      expect(await opens()).toBe(true);
      expect(await ok(...args("set", "--viewers", "view", "--yes"))).toMatchObject({ changed: true, after: { choice: "view", effective: "view" } });
      const secret = await ok(...args("set", "--audience", "passcode", "--show-passcode", "--yes"));
      expect(secret).toMatchObject({ changed: true, passcode: expect.any(String) });
      const shown = await cli(...args("show"));
      expect(shown.value.mainLink).toMatchObject({ audience: "passcode", hasPasscode: true });
      expect(JSON.stringify(shown)).not.toContain(secret.passcode);
      expect(await ok(...args("passcode", "--show-passcode"))).toMatchObject({ passcode: secret.passcode });
      const renewed = await ok(...args("passcode", "--reset", "--show-passcode", "--yes"));
      expect(renewed).toMatchObject({ changed: true, passcode: expect.any(String) });
      expect(renewed.passcode).not.toBe(secret.passcode);
      expect(await ok(...args("follow", "--yes"))).toMatchObject({ changed: true, after: { source: "default" } });
      expect(await ok(...args("set", "--audience", "private", "--yes"))).toMatchObject({ changed: true });
      expect(await opens()).toBe(false);

      expect(await opens("collaborator")).toBe(false);
      expect(await ok(...args("grant", "--to", collaborator.id, "--role", "viewer", "--yes"))).toMatchObject({ changed: true, before: null, after: "viewer" });
      expect(await opens("collaborator")).toBe(true);
      expect(await ok(...args("grant", "--to", collaborator.id, "--role", "admin", "--yes"))).toMatchObject({ before: "viewer", after: "admin" });
      expect((await ok(...args("show"))).roles).toMatchObject([{ kind: "person", id: collaborator.id, role: "admin" }]);
      expect(await ok(...args("revoke", "--from", collaborator.id, "--yes"))).toMatchObject({ changed: true, after: null });
      expect(await opens("collaborator")).toBe(false);
      expect(await ok(...args("grant", "--to", "workspace", "--role", "viewer", "--yes"))).toMatchObject({ changed: true, who: { kind: "workspace" } });
      expect(await ok(...args("revoke", "--from", "workspace", "--yes"))).toMatchObject({ changed: true });

      const { share, token } = await ok(...args("links create", "--policy", "public")), through = async () => (await (await fetch(server!.base + "/api/v1/shares/" + token)).json()).kind;
      expect(await through()).toBe("read");
      expect(await ok(...args("links update", share.id, "--label", "Board"))).toMatchObject({ changed: true, link: { label: "Board" } });
      expect((await ok(...args("links list"))).links).toMatchObject([{ id: share.id, label: "Board", status: "live" }]);
      await ok(...args("links revoke", share.id));
      expect(await through()).not.toBe("read");
      expect(await cli(...args("links revoke", "shr_none"))).toMatchObject({ code: 1, err: expect.stringContaining("not_found") });

      await ok(...args("set", "--audience", "unlisted", "--yes"));
      await ok(...args("grant", "--to", collaborator.id, "--role", "viewer", "--yes"));
      const second = await ok(...args("links create", "--policy", "public")), open = async () => (await (await fetch(server!.base + "/api/v1/shares/" + second.token)).json()).kind;
      expect(await open()).toBe("read");
      expect(await ok(...args("stop", "--dry-run"))).toMatchObject({ linksEnded: 1, rolesRemoved: 1 });
      expect(await opens()).toBe(true);
      expect(await ok(...args("stop", "--yes"))).toMatchObject({ changed: true, linksEnded: 1, rolesRemoved: 1, after: { audience: "private", comments: false } });
      expect([await opens(), await opens("collaborator"), await open()]).toEqual([false, false, expect.not.stringMatching(/^read$/)]);

      const entries = await records();
      expect(new Set(entries.map(entry => entry.action))).toEqual(new Set(["artifact.access_view", "artifact.access_change"]));
      expect(entries.every(entry => entry.reason === reason && entry.actorUserId === boss.id)).toBe(true);
      const seen = await (await get("owner", `/api/v1/artifacts/${slug}/admin-activity`)).text();
      expect(seen).toContain(reason);
      expect(seen).not.toContain(boss.id);

      await artifacts("take-down", slug, "--reason", "Test", "--yes");
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      for (const change of [["set", "--audience", "login"], ["follow"], ["stop"]]) expect(await cli(...args(change[0], ...change.slice(1), "--yes")), change[0]).toMatchObject({ code: 1, err: expect.stringMatching(/taken_down[^]*artifacts restore/) });
      expect(await done(operator, ...args("set", "--audience", "login", "--yes"))).toMatchObject({ changed: true });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("logout");
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("login --allow workspaces opens the workspace that a person administers, and no other", async () => {
    const { boss: lead, cli, ok } = await terminalOf("lead");
    try {
      await done(operator, "workspace", "create", "crew", "Crew", "--admin", lead.email);
      await done(operator, "workspace", "create", "others", "Others", "--admin", actors.owner.id);
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("login");
      await ok("login", "--allow", "workspaces");
      expect((await ok("workspace", "show", "crew")).workspace).toMatchObject({ slug: "crew", role: "admin" });
      expect(await ok("workspace", "rename", "crew", "The crew")).toMatchObject({ changed: true });
      const { workspaces } = await ok("workspace", "list"), other = workspaces.find((row: { role: string }) => row.role === "member");
      expect(workspaces).toContainEqual(expect.objectContaining({ slug: "crew", name: "The crew" }));
      // They add somebody by the address, as the server has it.
      const { team } = actors, address = "member@team.example.test";
      expect(await cli("workspace", "members", "add", "crew", team.id)).toMatchObject({ code: 2, value: undefined });
      expect(await cli("workspace", "members", "add", "crew", "nobody@elsewhere.example")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_found") });
      expect(await ok("workspace", "members", "add", "crew", address.toUpperCase())).toMatchObject({ changed: true, member: { userId: team.id, role: "member" } });
      expect(await ok("workspace", "members", "add", "crew", address)).toMatchObject({ changed: false, member: { userId: team.id } });
      // One they are only a member of, and one they do not see.
      expect(await cli("workspace", "show", other.id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("role_required") });
      for (const args of [["show", "others"], ["rename", "others", "Mine"]]) expect(await cli("workspace", ...args)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_found") });
      expect(await ok("logout")).toEqual({ signedIn: false, endedOnServer: true });
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("login --allow artifacts lets a workspace administrator change who can open the artifacts in it, and no other", async () => {
    const { boss: lead, cli, ok } = await terminalOf("warden"), { team, collaborator } = actors, reason = "Prüfung 🦆";
    const args = (words: string, slug: string, ...more: string[]) => ["admin", "artifacts", "access", ...words.split(" "), slug, ...more, "--reason", reason];
    const mine = (...rest: Parameters<typeof args>) => { vi.stubEnv("RESLOPE_TOKEN", undefined); return ok(...args(...rest)); };
    const theirs = async (...words: string[]) => { vi.stubEnv("RESLOPE_TOKEN", undefined); return cli(...words); };
    try {
      const { workspace: { id } } = await done(operator, "workspace", "create", "wharf", "Wharf", "--admin", lead.email);
      for (const person of [team, collaborator]) await done(operator, "workspace", "members", "add", id, person.id);
      const { slug } = await done("team", "--tenant", id, "publish", page, "--title", "Wharf"), away = await publish();
      await done("team", "access", slug, "private");
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("login");
      expect((await ok("login", "--allow", "workspaces")).powers.scopes).toEqual(["workspaces"]);
      // They find the private artifact of somebody else there, and no other.
      expect(await ok("workspace", "artifacts", "wharf")).toMatchObject({ workspace: { id }, artifacts: [{ slug, title: "Wharf", state: "live", ownerId: team.id }], nextCursor: null });
      expect((await ok("workspace", "artifacts", id, "--query", away)).artifacts).toEqual([]);
      expect(await cli(...args("show", slug))).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("login --allow artifacts") });
      expect((await ok("login", "--allow", "artifacts")).powers.scopes).toEqual(["workspaces", "artifacts"]);

      expect(await mine("show", slug)).toMatchObject({ slug, title: "Wharf", owner: { id: team.id }, mainLink: { audience: "private" }, roles: [], links: [] });
      const opens = async () => (await get("collaborator", `/api/v1/artifacts/${slug}?view=metadata`)).status === 200;
      expect(await opens()).toBe(false);
      const [{ email }] = (await database!.pool.query("SELECT email FROM users WHERE id=$1 AND email_verified", [collaborator.id])).rows;
      expect(await mine("grant", slug, "--to", email, "--role", "viewer", "--yes")).toMatchObject({ changed: true, who: { id: collaborator.id, email } });
      expect(await opens()).toBe(true);
      expect(await mine("revoke", slug, "--from", email, "--yes")).toMatchObject({ changed: true });
      expect(await opens()).toBe(false);
      expect(await mine("grant", slug, "--to", "workspace", "--role", "viewer", "--yes")).toMatchObject({ changed: true, who: { kind: "workspace", id } });
      expect(await opens()).toBe(true);
      await mine("revoke", slug, "--from", "workspace", "--yes");
      expect(await mine("set", slug, "--audience", "login", "--yes")).toMatchObject({ changed: true, after: { audience: "login" } });
      expect(await opens()).toBe(true);
      const { share } = await mine("links create", slug, "--policy", "public");
      expect(await mine("links revoke", slug, share.id)).toMatchObject({ ok: true });

      // Another workspace, and none at all. The download stays with administrators of the server.
      const [other, none] = [await theirs(...args("show", away)), await theirs(...args("show", "nowhere"))];
      expect(other).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("not_found") });
      expect(other.err).toBe(none.err);
      expect(await theirs("admin", "artifacts", "export", slug, "--reason", reason, "--out", join(dir, "wharf.zip"))).toMatchObject({ code: 1, err: expect.stringMatching(/role_required.*Only an administrator of the server/) });
      expect(await theirs("admin", "artifacts", "versions", slug, "--reason", reason)).toMatchObject({ code: 1, value: undefined, err: expect.stringMatching(/role_required.*Only an administrator of the server/) });
      const log = (await database!.pool.query("SELECT DISTINCT l.actor_user_id, l.reason, s.slug FROM admin_log l JOIN sites s ON s.id=l.target_id WHERE l.actor_user_id=$1", [lead.id])).rows;
      expect(log).toEqual([{ actor_user_id: lead.id, reason, slug }]);

      await artifacts("take-down", slug, "--reason", "Test", "--yes");
      expect(await theirs(...args("show", slug))).toMatchObject({ code: 0, value: { title: "Wharf", takenDown: true, owner: { id: team.id }, roles: null } });
      expect(await theirs(...args("set", slug, "--audience", "private", "--yes"))).toMatchObject({ code: 1, err: expect.stringContaining("taken_down") });
      await artifacts("restore", slug);
      // Without an owner only roles are impossible.
      const owned = (by: string | null) => database!.pool.query("UPDATE sites SET owner_id=$1 WHERE slug=$2", [by, slug]);
      await owned(null);
      expect(await mine("show", slug)).toMatchObject({ title: "Wharf", owner: null, roles: [], roleCount: 0 });
      expect(await mine("set", slug, "--comments", "off", "--yes")).toMatchObject({ changed: true });
      const lone = await mine("links create", slug, "--policy", "login");
      expect(await mine("links revoke", slug, lone.share.id)).toMatchObject({ ok: true });
      expect(await theirs(...args("grant", slug, "--to", "workspace", "--role", "viewer", "--yes"))).toMatchObject({ code: 1, err: expect.stringContaining("no_owner") });
      await owned(team.id);
      // The role ends, and with it what the power is worth.
      await done(operator, "workspace", "members", "set", id, collaborator.id, "--role", "admin");
      await done(operator, "workspace", "members", "set", id, lead.id, "--role", "member", "--yes");
      expect(await theirs(...args("show", slug))).toMatchObject({ code: 1, err: expect.stringContaining("role_required") });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("logout");
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("a workspace administrator changes its defaults, and the artifacts of a member follow them", async () => {
    const { boss: lead, cli, ok } = await terminalOf("keeper"), { team, collaborator } = actors;
    const mine = (...args: string[]) => { vi.stubEnv("RESLOPE_TOKEN", undefined); return ok("workspace", "defaults", ...args); };
    try {
      // The server gives the power only to somebody who administers a workspace.
      const { workspace: { id } } = await done(operator, "workspace", "create", "harbour", "Harbour", "--admin", lead.email);
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("login");
      await ok("login", "--allow", "workspaces");
      for (const person of [team, collaborator]) await done(operator, "workspace", "members", "add", id, person.id);
      const add = async (title: string): Promise<string> => (await done("team", "--tenant", id, "publish", page, "--title", title)).slug;
      const reader = async (slug: string) => { const answer = await get("collaborator", `/api/v1/artifacts/${slug}?view=reader&controls=reader`); return answer.status === 200 ? (await answer.json()).permissions.canEditContent ? "edits" : "reads" : "nothing"; };

      const old = await add("Harbour before");
      expect(await mine("show", "harbour")).toMatchObject({ workspace: { id }, audience: "private", inherited: true, viewers: "edit", viewersInherited: true });
      expect(await cli("workspace", "defaults", "set", id, "--audience", "team")).toMatchObject({ code: 2, value: undefined });
      expect(await mine("set", id, "--audience", "team", "--yes")).toMatchObject({ changed: true, openToMore: true, audience: "team", inherited: false, viewersInherited: true });
      const fresh = await add("Harbour after");
      expect([await reader(old), await reader(fresh)]).toEqual(["nothing", "edits"]);
      // Whether viewers may edit counts at once for what exists already.
      expect(await mine("set", id, "--viewers", "view")).toMatchObject({ changed: true, audience: "team", viewers: "view" });
      expect(await reader(fresh)).toBe("reads");
      expect(await mine("set", id, "--viewers", "view", "--audience", "team")).toMatchObject({ changed: false });
      expect(await mine("set", id, "--viewers", "edit", "--comments", "off", "--yes")).toMatchObject({ changed: true, comments: false, viewers: "edit", before: { comments: true, viewers: "view" } });
      expect(await reader(fresh)).toBe("edits");
      expect(await mine("show", id)).toMatchObject({ audience: "team", comments: false, inherited: false, viewers: "edit", viewersInherited: false });
      expect(await mine("set", id, "--viewers", "inherit", "--yes")).toMatchObject({ changed: true, viewers: "edit", viewersInherited: true });
      expect(await mine("show", id)).toMatchObject({ viewers: "edit", viewersInherited: true });
      // What closes goes first: nothing is open to more people while viewers may still edit.
      const calls = vi.spyOn(globalThis, "fetch");
      try {
        await mine("set", id, "--audience", "login", "--viewers", "view", "--yes");
        expect(calls.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url).split("/").at(-1))).toEqual(["viewer-access", "sharing-defaults"]);
      } finally { calls.mockRestore(); }
      expect(await reader(fresh)).toBe("reads");
      // Somebody's own defaults go first.
      await done("team", "defaults", "set", "--workspace", "harbour", "--audience", "private");
      expect(await reader(await add("Harbour own"))).toBe("nothing");

      for (const args of [["show", id], ["set", id, "--comments", "on"]])
        expect(await reslope(operator, "workspace", "defaults", ...args)).toMatchObject({ code: 1, value: undefined, err: expect.stringMatching(/personal_sign_in_required.*login --allow workspaces/) });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      const home = (await ok("workspace", "list")).workspaces.find((row: { role: string }) => row.role === "member");
      expect(await cli("workspace", "defaults", "show", home.id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("role_required") });
      await done(operator, "workspace", "disable", id, "--yes");
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      expect(await cli("workspace", "defaults", "show", id)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("workspace_disabled") });
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("adds and gives an artifact to exactly the account with this ID, also if an older one has the address", async () => {
    const { pool } = database!, address = "twin@team.example.test";
    for (const [id, at] of [["usr_cli_twin_old", 1], ["usr_cli_twin_new", 2]] as const) {
      await pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at) VALUES ($1, 'init', 'oidc', $1, $2, true, 'Twin', $3, $3)`, [id, address, at]);
      await pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('init', $1)", [id]);
    }
    const { workspace: { id } } = await done(operator, "workspace", "create", "twins", "Twins", "--admin", actors.owner.id);
    expect(await reslope(operator, "workspace", "members", "add", id, address)).toMatchObject({ code: 2, err: expect.stringContaining("several_accounts") });
    expect(await done(operator, "workspace", "members", "add", id, "usr_cli_twin_new")).toMatchObject({ changed: true });
    expect((await done(operator, "workspace", "members", "list", id)).members.map((row: { userId: string }) => row.userId).sort()).toEqual([actors.owner.id, "usr_cli_twin_new"].sort());
    const { slug } = await (await fetch(server!.base + "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "paste", html: "<title>Twin</title><p>Twin tide</p>", title: "Twin tide" }) })).json();
    expect(await reslope(operator, "admin", "artifacts", "set-owner", slug, address, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("several_accounts") });
    expect(await done(operator, "admin", "artifacts", "set-owner", slug, "usr_cli_twin_new", "--yes")).toMatchObject({ changed: true, artifact: { ownerId: "usr_cli_twin_new" } });
  });

  it("server info shows a real server to anybody, and that it is up and ready", async () => {
    const { release } = await (await fetch(server!.base + "/api/v1/instance")).json();
    expect(await done({ token: "not-a-token" }, "server", "info", "--check")).toMatchObject({ version: release, features: expect.arrayContaining(["exact-account"]), checks: { up: { result: "ok" }, ready: { result: "ok" } } });
  });

  it("template commands make a private copy, pin a reviewed version and keep the copies after removal", async () => {
    const run = (...args: string[]) => done("owner", "templates", ...args);
    const first = (await run("search", "track", "sales", "opportunities")).templates[0];
    expect(first).toMatchObject({ id: "builtin-crm", scope: "builtin" });
    expect(await run("show", first.id)).toMatchObject({ entry: "index.html", versionId: first.versionId });
    const use = ["use", first.id, "--title", "Customer accounts", "--request-id", crypto.randomUUID()];
    const copy = await run(...use);
    expect(await run(...use)).toEqual(copy);
    expect(await done("owner", "access", "show", copy.slug)).toMatchObject({ artifacts: [{ audience: "private" }] });
    expect((await get("team", "/api/v1/artifacts/" + copy.slug)).status).toBe(404);
    const source = await run("source", copy.slug);
    expect(source).toMatchObject({ versionId: copy.versionId, files: ["index.html"] });
    const save = ["save", copy.slug, "--title", "Account follow-up", "--version-id", source.versionId, "--confirm-files", "--request-id", crypto.randomUUID()];
    const saved = await run(...save);
    expect(saved).toMatchObject({ scope: "personal", versionId: source.versionId });
    expect((await run(...save)).id).toBe(saved.id);
    expect((await get("team", "/api/v1/templates/" + saved.id)).status).toBe(404);
    const title = "Account renewal checklist";
    expect(await run("update", saved.id, "--title", title)).toMatchObject({ title, versionId: source.versionId });
    expect((await run("search", title, "--scope", "personal")).templates[0]).toMatchObject({ id: saved.id });
    const again = await run("use", saved.id);
    expect(again.slug).not.toBe(copy.slug);
    expect(await run("delete", saved.id, "--yes")).toMatchObject({ ok: true });
    expect((await run("search", title, "--scope", "personal")).templates).toEqual([]);
    for (const item of [copy, again]) expect(await done("owner", "info", item.slug)).toMatchObject({ currentVersionId: item.versionId });
  });

  it("a token that only reads", async () => {
    const readerOf = async (account: FeedAccount): Promise<Caller> => {
      const made = await fetch(server!.base + "/api/v1/me/tokens", { method: "POST", headers: { ...await cookie(account), "content-type": "application/json", origin: "http://cli.example.test" }, body: JSON.stringify({ name: "Reader", access: "read" }) });
      expect(made.status).toBe(201);
      return made.json();
    };
    const reader = await readerOf("owner"), slug = await publish(), before = await done("owner", "info", slug);
    expect(await done("owner", "whoami")).toMatchObject({ access: "full" });
    expect(await done(reader, "whoami")).toMatchObject({ email: "owner@team.example.test", tokenStatus: "ok", access: "read", powers: null });
    for (const args of [["find"], ["read", slug], ["info", slug, "--shares"], ["access", slug], ["comments", "list", slug], ["folders", "list"], ["notifications", "list"], ["workspace", "list"], ["export", slug, "-o", join(dir, "read.zip")]]) await done(reader, ...args);

    // Every command that changes something, on things where it would.
    const other = await publish(), mine = (...args: string[]) => done("owner", ...args), member = "member@team.example.test", version = before.currentVersionId;
    const json = (name: string, value: unknown) => { writeFileSync(join(dir, name), JSON.stringify(value)); return join(dir, name); };
    await mine("access", "set", slug, "--audience", "login", "--comments", "on", "--yes");
    const { threadId: thread, messageId: message } = await mine("comments", "add", slug, "Hi"), closed = (await mine("comments", "add", slug, "Done")).threadId, theirs = (await done("team", "comments", "add", slug, "Mine")).threadId;
    await mine("comments", "resolve", slug, closed);
    await done("team", "comments", "reply", slug, thread, "News");
    const { folder: { id: folder } } = await mine("folders", "create", "Kept"), { share: { id: link } } = await mine("access", "links", "create", slug), { id: upload, send } = await mine("uploads", "handoff", "kept.zip");
    expect((await fetch(`${server!.base}/api/v1/uploads/${upload}/handoff`, { method: "PUT", headers: { "x-upload-ticket": /aup_[\w-]+/.exec(send)![0] }, body: zipSync({ "index.html": Buffer.from("<!doctype html><title>Tide</title>") }) as BodyInit })).status).toBeLessThan(300);
    writeFileSync(join(dir, "cut.zip"), "not an archive");
    await reslope("owner", "publish", join(dir, "cut.zip"), "--operation-key", "cut tide");
    const { upload: { id: failed } } = (await mine("uploads", "operation", "cut tide")).publications[0];
    await database!.pool.query("UPDATE package_jobs SET retryable=1 WHERE version_id=$1", [failed]);
    await mine("folders", "share", folder, "--audience", "login", "--yes");
    await mine("access", "grant", slug, "--to", member, "--role", "viewer", "--yes");
    await mine("pins", "add", other);
    await mine("like", other);
    await mine("defaults", "set", "--audience", "login", "--yes");
    const { slug: live } = await mine("publish", page, "--title", "Tide " + ++published, "--capabilities", json("reads.json", { db: {}, connectors: { prices: { type: "http", host: "api.example.com", every: "1h", auth: { header: "X-Api-Key" }, requests: { all: { get: "/v1/prices", keep: ["rows"], into: "live/prices" } } } } }));
    await mine("data", "set", live, "a/1", "{}");
    const { generation } = await mine("data", "snapshots", live), copy = join(dir, "pulled");
    await done(reader, "pull", slug, copy);
    writeFileSync(join(copy, "index.html"), "<!doctype html><title>Tide</title><p>Changed</p>");
    const state = async () => ({ info: await mine("info", slug, "--shares"), live: await mine("data", "ls", live), access: await mine("access", "people", slug), threads: await mine("comments", "list", slug), folders: await mine("folders", "list"), find: await mine("find"), uploads: await mine("uploads", "list"), defaults: await mine("defaults", "show"), pins: await mine("pins", "list"), news: await mine("notifications", "list") });
    const saveTemplate = [slug, "--title", "Personal tide", "--version-id", version, "--confirm-files"];
    const template = await mine("templates", "save", ...saveTemplate);
    expect(await done(reader, "templates", "show", template.id)).toMatchObject({ versionId: version });
    expect(await done(reader, "templates", "source", slug)).toMatchObject({ versionId: version });
    // This fixture also serves anonymous flows, so OIDC is off. Seed only the
    // pending invitations. The actual join and every permission check use HTTP.
    const invite = async (name: string, from: FeedAccount, to: FeedAccount) => {
      await done(from, "access", "set", name, "--audience", "private", "--yes");
      const id = "invite_" + randomBytes(16).toString("hex"), token = "app_" + randomBytes(24).toString("base64url");
      await database!.pool.query(`INSERT INTO app_invitations(id, token, site_id, invited_by, email, user_id, expires_at)
        SELECT $1,$2,s.id,$3,u.email,u.id,$4 FROM sites s CROSS JOIN users u WHERE u.id=$5 AND s.slug=$6`,
        [id, token, actors[from].id, Date.now() + 60_000, actors[to].id, name]);
      return { slug: name, id, url: server!.base + "/v/" + token };
    };
    const teamClub = async (title: string) => invite((await done("team", "publish", page, "--title", title)).slug, "team", "owner");
    const joined = await teamClub("Club I joined"), pending = await teamClub("Other club");
    expect(await mine("access", "app", "join", joined.url)).toEqual({ slug: joined.slug });
    const invitation = await invite(other, "owner", "team");
    const club = await mine("templates", "use", "builtin-activity-club");
    expect((await done(reader, "actions", "ls", club.slug)).actions.logWorkout.operation).toBe("create");
    expect((await done(reader, "actions", "run", club.slug, "getProgress")).documents).toEqual([]);
    const was = await state(), rows = json("rows.json", [{ id: "2", n: 1 }]);
    const refused: Record<string, string[][]> = {
      "access app invite": [[other, "collaborator@team.example.test"]], "access app revoke": [[other, invitation.id]],
      "access app join": [[pending.url]], "access app leave": [[joined.slug]],
      "actions run": [[club.slug, "logWorkout", "--input", JSON.stringify({ id: "mon", sport: "Run", minutes: 25, day: "2026-12-28" }), "--operation-key", "monday-1"]],
      "templates use": [[template.id]], "templates save": [saveTemplate],
      "templates update": [[template.id, "--title", "X"]], "templates delete": [[template.id, "--yes"]],
      publish: [[page]], update: [[slug, page, "--expected-version", version]], fork: [[slug]], delete: [[slug], [slug, other, "--yes"]], transfer: [[slug, "--to", member, "--yes"]],
      edit: [[slug, "index.html", "--old", "Tide", "--new", "X", "--expected-version", version], [slug, page, "--file", "index.html", "--expected-version", version]],
      set: [[slug, "--title", "X"], [slug, "--folder", "none"]], tags: [[slug, "email"]], preview: [[slug, "--auto"]], "lifecycle set": [[slug, "retired"]], "versions restore": [[slug, version]], "versions official": [[slug, version]],
      access: [[slug, "public"]], "access set": [[slug, "--audience", "login", "--yes"], [slug, "--audience", "team", "--yes"], [slug, other, "--audience", "login", "--yes"]], "access follow": [[slug, "--yes"]], "access stop": [[slug, "--yes"]], "access passcode": [[slug, "--reset", "--yes", "--show-passcode"]],
      "access grant": [[slug, "--to", member, "--role", "editor", "--yes"]], "access revoke": [[slug, "--from", member, "--yes"]],
      "access links create": [[slug]], "access links update": [[slug, link, "--label", "X"]], "access links revoke": [[slug, link]],
      "folders create": [["New"]], "folders rename": [[folder, "X"]], "folders tags": [[folder, "email"], [folder, "--clear"]], "folders delete": [[folder, "--yes"]], "folders import": [[json("folders.json", { v: 1, folders: [{ id: "new", name: "New" }], assign: { [slug]: "new" } })]], "folders share": [[folder, "--audience", "public", "--yes"]], "folders unshare": [[folder, "--yes"]],
      "defaults set": [["--audience", "team", "--yes"]], "defaults clear": [["--yes"]], "pins add": [[slug]], "pins remove": [[other]], like: [[slug]], unlike: [[other]],
      "comments add": [[slug, "Hi"], [slug, "Hi", "--share-id", link]], "comments reply": [[slug, thread, "Hi"]], "comments edit": [[slug, thread, message, "X"]], "comments delete": [[slug, thread, message, "--yes"]], "comments react": [[slug, thread, message, "\u2764"]],
      "comments resolve": [[slug, thread], [slug, thread, theirs]], "comments reopen": [[slug, closed]], "comments result": [[slug, thread, "--version-id", version]], "comments policy": [[slug, "off"]],
      "comments mark-read": [[slug]], "comments follow": [[slug, theirs]], "comments unfollow": [[slug, thread]], "notifications mark-read": [["--all"]],
      "data set": [[live, "a/2", "{}"]], "data update": [[live, "a/1", '{"n":1}']], "data delete": [[live, "a/1", "--yes"]], "data import": [[live, "a", rows, "--id-field", "id"]], "data restore": [[live, String(generation), "--if-generation", String(generation)]],
      "data acquire": [[live, "a/1", "{}"]], "data batch": [[live, json("batch.json", [{ action: "set", path: "a/2", data: {} }]), "--yes"]], "connectors run": [[live, "prices"]], "connectors disconnect": [[live, "prices", "--yes"]],
      "uploads handoff": [["x.zip"]], "uploads retry": [[failed]], "uploads cancel": [[upload, "--yes"]], "uploads publish": [[upload]], push: [[copy]], "tokens revoke": [["x", "--yes"]], "apps disconnect": [["x", "--yes"]],
    };
    const wrong: string[] = [];
    for (const [command, calls] of Object.entries(refused)) for (const args of calls) {
      const { code, value, err } = await reslope(reader, ...command.split(" "), ...args);
      // Two print a report also when nothing was done.
      if (code !== 3 || value !== undefined && value.changed !== false && value.written !== 0 || !err.includes("insufficient_scope")) wrong.push(`${command} ${args.join(" ")}: ${code} ${err || JSON.stringify(value)}`);
    }
    expect(wrong).toEqual([]);
    expect(await state()).toEqual(was);
    expect(await mine("templates", "show", template.id)).toMatchObject({ title: template.title, versionId: version });
    await mine("templates", "delete", template.id, "--yes");
    // Whoever may not see who can open it, may not with any token.
    const seen = await reslope("team", "access", slug);
    expect(seen).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining('"forbidden"') });
    expect(await reslope(await readerOf("team"), "access", slug)).toEqual(seen);
    await mine("defaults", "clear", "--yes");
    // The rest changes only what is kept here, needs a power that such a token cannot have, or adds work that was published without an account.
    const all = (await done(reader, "help")).commands.filter((row: { changes: boolean }) => row.changes).map((row: { command: string }) => row.command);
    expect(all.filter((name: string) => !(name in refused) && !/^(admin|workspace|accounts|setup) /.test(name))).toEqual(["login", "logout", "pull", "tokens create", "claim", "mcp"]);
  }, 60_000);

  it("login and tokens create --read-only, until a plain login", async () => {
    const { boss, cli, ok } = await terminalOf("reader"), file = join(dir, "reader.token");
    try {
      await ok("login");
      const { slug } = await ok("publish", page, "--title", "Tide to read");
      expect(await ok("tokens", "create", "Reader", "--read-only", "--out", file)).toMatchObject({ name: "Reader", access: "read" });
      expect(await done({ token: readFileSync(file, "utf8").trim() }, "whoami")).toMatchObject({ email: boss.email, access: "read" });
      vi.stubEnv("RESLOPE_TOKEN", undefined);
      await ok("login", "--allow", "sign-ins");
      expect((await ok("tokens", "list")).tokens).toContainEqual(expect.objectContaining({ name: "Reader", access: "read", powers: [], expiresAt: null }));

      expect(await ok("login", "--read-only")).toMatchObject({ email: boss.email, access: "read" });
      expect(await ok("whoami")).toMatchObject({ access: "read", powers: null });
      await ok("read", slug);
      expect(await cli("set", slug, "--title", "X")).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("insufficient_scope") });
      expect(await cli("tokens", "list")).toMatchObject({ code: 3 });
      expect(await ok("login")).toMatchObject({ access: "full" });
      await ok("set", slug, "--title", "Tide changed");
    } finally {
      vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
    }
  }, 60_000);

  it("tokens, apps, a connector key and notifications, with the power sign-ins", async () => {
    const { boss: ann, cli, ok } = await terminalOf("ann"), { pool } = database!, file = join(dir, "backup.token");
    /** With the token of the file, as another program. */
    const program = async (...args: string[]) => {
      vi.stubEnv("RESLOPE_TOKEN", readFileSync(file, "utf8").trim());
      try { return await cli(...args); } finally { vi.stubEnv("RESLOPE_TOKEN", undefined); }
    };
    try {
      await ok("login");
      expect(await cli("tokens", "list")).toMatchObject({ code: 3, err: expect.stringContaining("login --allow sign-ins") });
      const created = await ok("tokens", "create", "Nightly backup", "--out", file);
      expect(created).toMatchObject({ name: "Nightly backup", file, email: ann.email });
      expect(await program("whoami")).toMatchObject({ code: 0, value: { email: ann.email, powers: null } });
      const { value: { slug } } = await program("publish", page, "--title", "Tide of the backup");

      await ok("login", "--allow", "sign-ins");
      const { tokens } = await ok("tokens", "list"), used = (where: string) => tokens.find((row: { usedHere: string | null }) => row.usedHere === where);
      expect(tokens).toHaveLength(3);
      expect(tokens).toContainEqual(expect.objectContaining({ id: created.id, name: "Nightly backup", access: "full", powers: [], expiresAt: null, lastUsedAt: expect.any(Number), usedHere: null }));
      expect(used("extra-powers")).toMatchObject({ powers: ["sign-ins"], expiresAt: expect.any(Number) });
      expect(await cli("tokens", "revoke", used("sign-in").id, "--yes")).toMatchObject({ code: 2, err: expect.stringContaining("logout") });
      expect(await program("tokens", "list")).toMatchObject({ code: 3, err: expect.stringContaining("insufficient_scope") });

      // A reply in a discussion that Ann started.
      await ok("access", slug, "team");
      const everyday = JSON.parse(readFileSync(join(dir, "ann/connections.json"), "utf8")).connections[0].id;
      const bearer = JSON.parse(readFileSync(join(dir, "ann/credentials", everyday), "utf8")).tokens.accessToken;
      const post = async (token: string, path: string, body: object) => {
        const reply = await fetch(`${server!.base}/api/v1/artifacts/${slug}/comments${path}`, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ clientRequestId: crypto.randomUUID(), ...body }) });
        expect(reply.status, await reply.clone().text()).toBeLessThan(300);
        return reply.json();
      };
      const { rows: [site] } = await pool.query("SELECT id, current_version_id FROM sites WHERE slug=$1", [slug]);
      const { thread } = await post(bearer, "", { scope: { siteId: site.id, versionId: site.current_version_id, entry: { kind: "main" } }, body: "More contrast", anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } });
      for (const body of ["Use blue", "Or green"]) await post(actors.team.token, `/${thread.id}/messages`, { body });
      const { notifications, nextCursor } = await ok("notifications", "list", "--unread", "--limit", "1");
      expect(notifications).toMatchObject([{ excerpt: "Or green", title: "Tide of the backup", readAt: null, available: true }]);
      expect((await ok("notifications", "list", "--cursor", nextCursor)).notifications).toMatchObject([{ excerpt: "Use blue" }]);
      expect(await ok("notifications", "mark-read", notifications[0].id)).toMatchObject({ marked: [notifications[0].id], changed: true });
      expect((await ok("notifications", "list", "--unread")).notifications).toMatchObject([{ excerpt: "Use blue" }]);
      await ok("notifications", "mark-read", "--all");
      expect(await ok("notifications", "list", "--unread")).toEqual({ notifications: [], nextCursor: null });

      const now = Date.now();
      await pool.query(`INSERT INTO oauth_tokens (id, kind, grant_id, user_id, client_id, client_name, scope, resource, grant_created_at, created_at, expires_at, absolute_expires_at)
        VALUES ('cli-refresh', 'refresh', 'cli-grant', $1, 'https://app.example.test/client.json', 'Reader', 'artifacts:read', 'http://cli.example.test/mcp', $2, $2, $3, $3)`, [ann.id, now, now + 3_600_000]);
      expect((await ok("apps", "list")).apps).toEqual([{ id: "cli-grant", name: "Reader", host: "app.example.test", access: "read", connectedAt: now, lastUsedAt: null }]);
      expect(await ok("apps", "disconnect", "cli-grant", "--yes")).toMatchObject({ ended: ["cli-grant"] });
      expect((await ok("apps", "list")).apps).toEqual([]);

      const declared = join(dir, "connectors.json");
      writeFileSync(declared, JSON.stringify({ connectors: { events: { type: "posthog", host: "us.posthog.com", project: "123", every: "1h", requests: { summary: { endpoint: "summary", into: "live/summary" } } } } }));
      const live = await ok("publish", page, "--title", "Tide with a connector", "--capabilities", declared);
      expect(await ok("connectors", "disconnect", live.slug, "events", "--yes")).toMatchObject({ changed: false });
      await pool.query(`INSERT INTO site_connectors (site_id, name, host, sealed, wrapped_key, key_version, hint, added_by, added_at, state)
        SELECT id, 'events', 'us.posthog.com', 'x', 'x', 'x', 'wxyz', $2, '2026-01-01T00:00:00.000Z', 'live' FROM sites WHERE slug=$1
        ON CONFLICT (site_id, name) DO UPDATE SET sealed=excluded.sealed, wrapped_key=excluded.wrapped_key, key_version=excluded.key_version, hint=excluded.hint, added_by=excluded.added_by, added_at=excluded.added_at`, [live.slug, ann.id]);
      expect(await ok("connectors", "disconnect", live.slug, "events", "--yes")).toMatchObject({ changed: true, connector: { name: "events", host: "us.posthog.com" } });
      expect((await pool.query("SELECT sealed, hint FROM site_connectors WHERE site_id=(SELECT id FROM sites WHERE slug=$1)", [live.slug])).rows).toEqual([{ sealed: null, hint: null }]);

      // The program is refused from then on. The powers that did it go last.
      expect(await ok("tokens", "revoke", used("extra-powers").id, created.id, "--yes")).toMatchObject({ ended: [created.id, used("extra-powers").id], notEnded: [] });
      expect(await program("publish", page)).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("token_revoked") });
      expect(await cli("tokens", "list")).toMatchObject({ code: 3, err: expect.stringContaining("insufficient_scope") });
      expect(await ok("whoami")).toMatchObject({ email: ann.email, tokenStatus: "ok", powers: null });
      expect(await ok("logout")).toEqual({ signedIn: false, endedOnServer: true });
    } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile")); }
  }, 60_000);

  it("compares versions, waits for the next one, saves an original and edits on top of an earlier one", async () => {
    const nobody = { token: undefined as unknown as string }, folder = join(dir, "tide-site"), saved = join(dir, "saved");
    const write = (text: string, notes: string) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, "index.html"), `<!doctype html><title>Tide</title>\n<p>${text}</p>\n`); writeFileSync(join(folder, "notes.txt"), notes); };
    write("First", "one\n");
    const { slug, versionId: first } = await done("owner", "push", folder, "--title", "Tide versions");
    write("Second", "two\n");
    const { versionId: second } = await done("owner", "push", folder);
    const listed = await done("owner", "versions", "list", slug), { rows: [{ display_name: name }] } = await database!.pool.query("SELECT display_name FROM users WHERE id=$1", [actors.owner.id]);
    expect(listed.versions).toMatchObject([{ id: second, author: name }, { id: first, author: name }]);
    expect(await done("owner", "info", slug, "--version-id", first)).toMatchObject({ currentVersionId: second, version: { id: first, author: name }, files: expect.arrayContaining(["index.html", "notes.txt"]) });

    const { code, value } = await reslope("owner", "versions", "diff", slug);
    expect(code).toBe(6);
    expect(value).toMatchObject({ from: first, to: second, added: [], removed: [], changed: [{ path: "index.html" }, { path: "notes.txt", lines: ["@@ -1 +1 @@", "-one", "+two", " "] }] });

    const calls = vi.spyOn(globalThis, "fetch");
    const waiting = done("owner", "versions", "wait", slug, "--timeout", "50");
    await new Promise(resolve => setTimeout(resolve, 2000));
    write("Third", "three\n");
    const { versionId: third } = await done("owner", "push", folder);
    expect(await waiting).toEqual({ slug, changed: "version", versionId: third, after: second });
    // The first connection stayed open until the event came, so nothing was asked in between.
    expect(calls.mock.calls.filter(([url]) => String(url).includes("/events"))).toHaveLength(1);
    calls.mockRestore();
    expect(await done("owner", "versions", "wait", slug, "--after", first)).toMatchObject({ versionId: third });
    expect(await reslope("owner", "versions", "wait", slug, "--timeout", "1")).toMatchObject({ code: 1, err: expect.stringContaining('"timeout"') });

    const edited = join(dir, "edited.html");
    writeFileSync(edited, "<!doctype html><title>Tide</title><p>Again</p>");
    const edit = (expected: string) => reslope("owner", "edit", slug, edited, "--file", "index.html", "--expected-version", expected, "--from-version", first);
    expect(await edit(second)).toMatchObject({ code: 4 });
    const { value: { versionId: fourth } } = await edit(third);
    expect((await done("owner", "read", slug, "--file", "notes.txt")).text).toBe("one\n");
    expect((await reslope("owner", "versions", "diff", slug, first, fourth, "--stat")).value).toMatchObject({ added: [], removed: [], changed: [{ path: "index.html" }] });
    expect(await reslope("owner", "export", slug, "--original", "-o", saved)).toMatchObject({ code: 1, err: expect.stringContaining("no_original") });
    expect(await done("owner", "open", slug, "--version-id", first, "--print")).toMatchObject({ url: `${server!.base}/s/${slug}?version=${first}`, opened: false });
    expect(await reslope("owner", "preview", slug, "--save", saved)).toMatchObject({ code: 1, err: expect.stringContaining("no_picture") });

    // One page, a document, and an archive as it was uploaded.
    const zip = join(dir, "tide.zip"), pdf = join(dir, "tide.pdf");
    writeFileSync(zip, zipSync({ "index.html": readFileSync(page) }, { level: 0 }));
    writeFileSync(pdf, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
    for (const file of [page, pdf, zip]) {
      const { slug } = await done("owner", "publish", file, "--title", "Original " + file);
      await done("owner", "export", slug, "--original", "-o", saved);
      expect(readFileSync(saved).equals(readFileSync(file)), file).toBe(true);
      if (file !== page) continue;
      expect(await reslope(nobody, "export", slug, "-o", saved)).toMatchObject({ code: 3, err: expect.stringContaining("reslope login") });
      await done("owner", "access", slug, "public");
      expect(await done(nobody, "export", slug, "-o", saved)).toMatchObject({ slug, file: saved });
      expect(await done(nobody, "export", slug, "--original", "-o", saved)).toMatchObject({ originalName: "index.html" });
      expect((await done(nobody, "versions", "list", slug)).versions).toMatchObject([{ author: null }]);
    }

    const declared = join(dir, "db.json");
    writeFileSync(declared, JSON.stringify({ db: {} }));
    const { slug: live, versionId } = await done("owner", "publish", page, "--title", "Tide with data", "--capabilities", declared);
    const change = done("owner", "versions", "wait", live, "--data", "--timeout", "50");
    await new Promise(resolve => setTimeout(resolve, 2000));
    await done("owner", "data", "set", live, "docs/one", '{"high":4}');
    expect(await change).toMatchObject({ changed: "data", after: (await done("owner", "info", live)).currentVersionId });
    expect(versionId ?? "ver_").toMatch(/^ver_/);
  }, 120_000);

  it("publishes without an account, finds and edits it, and puts it into a workspace", async () => {
    const { pool } = database!, { owner } = actors, profile = process.env.RESLOPE_CONFIG_DIR!, address = "http://cli.example.test";
    // The server takes changes with a cookie only at its public address, so these go there.
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", ((input, init) => real(typeof input === "string" && input.startsWith(address + "/") ? server!.base + input.slice(address.length) : input, init)) as typeof fetch);
    vi.stubEnv("RESLOPE_URL", address);
    try {
      const { rows: [{ tenant_id: workspace }] } = await pool.query("SELECT tenant_id FROM users WHERE id=$1", [owner.id]);
      const row = async (slug: string) => (await pool.query("SELECT owner_id, anon_owner_id, tenant_id, visibility, edit_token FROM sites WHERE slug=$1", [slug])).rows[0];
      // The token of the owner is set the whole time, and is not used.
      const made = await done("owner", "publish", page, "--title", "Without an account", "--anonymous"), { slug } = made, { currentVersionId: versionId } = await done("owner", "info", slug, "--anonymous");
      const before = await row(slug);
      expect(before).toMatchObject({ owner_id: null, tenant_id: "anonymous" });
      expect(made.anonymous).toMatchObject({ mayChange: true, claim: `reslope --base=${address} claim ${slug}` });
      for (const secret of [before.anon_owner_id, before.edit_token]) expect(JSON.stringify(made)).not.toContain(secret);
      const second = (await done("owner", "publish", page, "--title", "Second without an account", "--anonymous")).slug;
      expect((await row(second)).anon_owner_id).toBe(before.anon_owner_id);
      expect((await done("owner", "find", "--anonymous")).owned.map((site: { slug: string }) => site.slug).sort()).toEqual([slug, second].sort());
      await done("owner", "edit", slug, "index.html", "--old", "Tide table", "--new", "Moon table", "--expected-version", versionId, "--anonymous");
      expect((await done("owner", "read", slug, "--anonymous")).text).toContain("Moon table");
      await done("owner", "update", slug, page, "--anonymous", "--expected-version", (await done("owner", "info", slug, "--anonymous")).currentVersionId);
      await done("owner", "access", slug, "unlisted", "--anonymous");
      // The upload that brought the proof was given up again.
      expect((await done("owner", "uploads", "list", "--anonymous")).uploads).toEqual([]);

      vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "another-computer"));
      try {
        expect(await done("owner", "find", "--anonymous")).toMatchObject({ owned: [] });
        expect(await reslope("owner", "edit", slug, page, "--file", "index.html", "--expected-version", versionId, "--anonymous")).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("Nothing was published without an account from this computer") });
        expect(await reslope("owner", "claim", slug, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("Nothing was sent") });
      } finally { vi.stubEnv("RESLOPE_CONFIG_DIR", profile); }
      expect(await row(slug)).toMatchObject({ owner_id: null, tenant_id: "anonymous" });

      expect((await done("owner", "claim")).artifacts.map((site: { slug: string }) => site.slug).sort()).toEqual([slug, second].sort());
      expect(await reslope("guest", "claim", slug, "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("guest") });
      expect(await reslope(operator, "claim", slug, "--yes")).toMatchObject({ code: 2, err: expect.stringContaining("set-owner") });
      expect(await done("owner", "claim", slug, "--workspace", workspace, "--yes")).toMatchObject({ changed: true, workspace: { id: workspace }, artifacts: [{ slug }], notAdded: [] });
      expect(await row(slug)).toMatchObject({ owner_id: owner.id, anon_owner_id: null, tenant_id: workspace, visibility: "unlisted" });
      expect((await row(second)).owner_id).toBeNull();
      expect(await done("owner", "claim", slug, "--yes")).toMatchObject({ changed: false, alreadyMine: [slug] });
      expect((await done("owner", "info", slug)).slug).toBe(slug);
      expect((await done("owner", "find", "--anonymous")).owned.map((site: { slug: string }) => site.slug)).toEqual([second]);
      await done("owner", "delete", second, "--yes", "--anonymous");
      expect((await done("owner", "claim")).artifacts).toEqual([]);

      await done(operator, "admin", "config", "set", "createPolicy=login", "--yes");
      try { expect(await reslope("owner", "publish", page, "--title", "Refused", "--anonymous")).toMatchObject({ code: 3, value: undefined, err: expect.stringContaining("account_required") }); }
      finally { await done(operator, "admin", "config", "set", "createPolicy=open", "--yes"); }
    } finally {
      vi.stubGlobal("fetch", real);
      vi.stubEnv("RESLOPE_URL", server!.base);
    }
  }, 120_000);

  it("setup agent writes what the commands of the website write", async () => {
    const website = installCommands(server!.base), [theirs, ours] = ["website", "ours"].map(name => { mkdirSync(join(dir, name, "home"), { recursive: true }); return realpathSync(join(dir, name)); });
    const files = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name)).sort().map(file => [relative(folder, file), readFileSync(file, "utf8")]));
    const { HOME } = process.env, older = "# Rules\n\nKeep this.\n<!-- reslope skill_version: old · source: http://old.example/for-agents/AGENTS.md -->\nstale\n<!-- /reslope -->\n";
    for (const folder of [theirs, ours]) writeFileSync(join(folder, "AGENTS.md"), older);
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(ours);
    vi.stubEnv("HOME", join(ours, "home"));
    try {
      for (const changed of [true, false]) for (const agent of ["claude", "codex", "agents", "cursor"] as const) {
        await promisify(execFile)("/bin/sh", ["-c", website[agent]], { cwd: theirs, env: { PATH: process.env.PATH, HOME: join(theirs, "home") } });
        expect(await done({ token: "" }, "setup", "agent", agent, "--write")).toMatchObject({ changed, targets: [{ agent, offered: { server: "http://cli.example.test", version: expect.stringMatching(/./) } }] });
      }
    } finally { cwd.mockRestore(); vi.stubEnv("HOME", HOME); }
    const written = files(ours);
    expect(written).toEqual(files(theirs));
    expect(Object.keys(written)).toEqual([".cursor/rules/reslope.mdc", "AGENTS.md", ...[".agents", ".claude"].flatMap(folder => ["SKILL.md", "references/guide.md", "references/import.md"].map(name => `home/${folder}/skills/reslope/${name}`))]);
    expect(written["AGENTS.md"]).toMatch(/^# Rules\n\nKeep this\.\n<!-- reslope/);
    expect(written["AGENTS.md"]).not.toContain("stale");
    expect(await done({ token: "" }, "setup", "mcp", "claude")).toMatchObject({ url: server!.base + "/mcp" });
  }, 60_000);

  it("the guide for administering without a browser works from an empty server on, command by command", () => runAdminGuide(join(dir, "guide")), 300_000);
});
