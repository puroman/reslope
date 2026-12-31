import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentScope, CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { FeedClock } from "@reslope/ui/comments/core/feed";
import { accountsNow, loadAccounts } from "../src/accounts.ts";
import { commentServer } from "../src/comments.ts";
import { connections, requests } from "../src/connections.ts";
import type { CommentServer } from "../src/data.ts";
import { wrongLinks } from "../src/samples/comment-links.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { createComments, phoneClock } from "../src/screens/comments.ts";

const refusal = (status: number) => Object.assign(new Error("Refused"), { status });
const message = { id: "m1", threadId: "t1", isRoot: true, revision: 1, createdAt: 5, editedAt: null, authorUserId: "mei", authorDisplayName: "Mei Tanaka", content: { state: "visible", body: "Hello" } };
const row = {
  space: { id: "s", siteId: "site", versionId: "v1", entry: { kind: "main" }, createdAt: 1 },
  thread: { id: "t1", revision: 1, createdAt: 5, updatedAt: 5, spaceId: "s", createdBy: "mei", anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" }, context: {}, resolution: { status: "open" } },
  messages: { items: [message], nextCursor: null }, permissions: { canReply: true, canResolve: false, canReopen: false, messages: {} },
};
const rights = { canRead: true, canReply: true, canCreate: true, canAggregate: true, canManageSettings: true, canModerate: true, canResolveAny: true, userId: "alex", isAuthenticated: true, needsLogin: false, canReadVersions: true };

describe("the comments on a server", () => {
  const real = phone.fetch, scope: CommentScope = { siteId: "site", versionId: "v2", entry: { kind: "main" } };
  let asked: { address: string; method: string; person?: string; body?: unknown }[], says: unknown, status: number, server: CommentServer, stop: AbortController, more: Record<string, string>;
  beforeEach(async () => {
    [asked, says, status, stop, more] = [[], {}, 200, new AbortController(), {}];
    phone.fetch = async (address, init) => {
      const { origin, pathname } = new URL(address), headers = new Headers(init.headers), person = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1];
      const answer = (body: string | Uint8Array<ArrayBuffer>, code = 200, more = {}) => new Response(body, { status: code, headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "", ...more } });
      if (pathname === "/api/v1/auth/app-session") return answer(JSON.stringify({ account: { id: person }, expiresAt: Date.now() + 1e6 }), 200, { "set-cookie": `__Host-reslope_session=${person}; Path=/` });
      if (pathname === "/api/v1/auth/me") return answer(JSON.stringify({ user: person ? { id: person } : null }));
      if (!pathname.startsWith("/api/v1/artifacts/")) return new Response(null, { status: 404 });
      asked.push({ address: address.slice(`${origin}/api/v1/artifacts/`.length), method: init.method ?? "GET", person, ...(init.body ? { body: init.body instanceof Uint8Array ? [headers.get("content-type"), new TextDecoder().decode(init.body)] : JSON.parse(String(init.body)) } : {}) });
      return answer(typeof says === "string" || says instanceof Uint8Array ? says as string : JSON.stringify(says), status, more);
    };
    const { id } = await connections.add({ baseUrl: "https://team.example.test", allowInsecureHttp: false, label: "Team", account: { subject: "alex", email: "alex@example.test" } }, { accessToken: "alex", refreshToken: "alex" });
    await loadAccounts();
    server = commentServer(accountsNow()!.libraries.find(library => library.id === id)!, "a b", stop.signal);
  });
  afterEach(async () => {
    for (const { id } of await connections.list()) {
      await requests.signOut(id);
      await connections.remove(id);
    }
    phone.fetch = real;
    phone.files.clear();
    await loadAccounts();
  });
  const was = () => { const { address, method, person, body } = asked.at(-1)!; return [person, method, address, ...(body ? [body] : [])]; };

  it("are asked for as the account, and only the artifact's own discussion", async () => {
    says = { slug: "a b", title: "A", description: null, kind: "single", version: { id: "v2" }, discussion: { siteId: "site", userId: "alex", filePath: "index.html", packagePaths: false, oidcEnabled: false } };
    assert.deepEqual(await server.who("v2"), { siteId: "site", userId: "alex", filePath: "index.html" });
    assert.deepEqual(was(), ["alex", "GET", "a%20b?view=metadata&controls=reader&version=v2"]);
    says = rights;
    assert.deepEqual(await server.access(scope), { ...rights, canAggregate: false });
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/permissions?versionId=v2"]);
    says = { items: [row], nextCursor: "next", total: 4, counts: { open: 4, resolved: 2 } };
    const { items, ...page } = await server.list({ everyDiscussion: false, query: { versionId: "v2", history: "true" } }, "a/b");
    assert.deepEqual([items.map(({ thread }) => thread.id), page], [["t1"], { nextCursor: "next", total: 4, counts: { open: 4, resolved: 2 } }]);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments?versionId=v2&history=true&limit=10&cursor=a%2Fb"]);
    says = row;
    assert.equal((await server.thread("t/1")).messages.items[0]!.authorDisplayName, "Mei Tanaka");
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/t%2F1"]);
    says = { ...row.thread, id: "t/1", revision: 5, resolution: { status: "resolved", resolvedBy: "alex", resolvedByDisplayName: "Alex\u202e", resolvedAt: 7 } };
    const { revision, resolution } = await server.setStatus({ ...row, thread: { ...row.thread, id: "t/1", revision: 4 } } as unknown as CommentThreadDetail, "resolved");
    assert.deepEqual([revision, resolution], [5, { status: "resolved", resolvedBy: "alex", resolvedByDisplayName: "Alex", resolvedAt: 7 }]);
    assert.deepEqual(was(), ["alex", "PATCH", "a%20b/comments/t%2F1/status", { expectedRevision: 4, status: "resolved" }]);
    for (const other of [{ id: "t2" }, { resolution: { status: "open" } }]) {
      says = { ...row.thread, id: "t1", resolution: { status: "resolved", resolvedBy: "alex", resolvedByDisplayName: null, resolvedAt: 7 }, ...other };
      await assert.rejects(server.setStatus(row as unknown as CommentThreadDetail, "resolved"), { status: 502 });
    }
    says = { items: [message], nextCursor: null, permissions: { m1: { canEdit: true } } };
    assert.deepEqual((await server.replies("t1", "c")).permissions, { m1: { canEdit: true, canDelete: false } });
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/t1/messages?cursor=c"]);
    says = { since: 1, initialized: true, snapshotAt: 9, hasMore: false, messages: [{ id: "m1", threadId: "t1", createdAt: 5 }] };
    assert.deepEqual(await server.unread(scope), says);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/unread?versionId=v2&history=true"]);
    assert.deepEqual(await server.markRead(scope, "alex", { messageIds: ["m1"] }), says);
    assert.deepEqual(was(), ["alex", "POST", "a%20b/comments/unread", { versionId: "v2", history: true, readerId: "alex", messageIds: ["m1"] }]);
    const pinned = { id: "t1", versionId: "v2", anchor: row.thread.anchor, root: message, replies: 1, answered: false, canAssociateResult: false };
    says = { items: [pinned], counts: { open: 1, resolved: 0 } };
    assert.deepEqual((await server.overview(scope)).items.map(({ id, versionId, anchor, replies }) => [id, versionId, anchor, replies]), [["t1", "v2", row.thread.anchor, 1]]);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/overview?versionId=v2&history=true"]);
    says = { items: [{ ...pinned, anchor: { kind: "html" } }], counts: { open: 1, resolved: 0 } };
    assert.deepEqual((await server.overview(scope)).items, []);
  });

  it("go on after a newer version has come, which is then the one that says what the person may do. Only new comments do not go to the open one any more", async () => {
    const plain = phone.fetch, link = { ...scope, entry: { kind: "share", shareId: "x1" } } as const;
    let newest: string | undefined = "v3", problem = 0, questions: string[] = [];
    // As the server answers somebody who may see only the newest version.
    phone.fetch = async (address, init) => {
      const { pathname, searchParams } = new URL(address), path = pathname.split("/a%20b/")[1], version = searchParams.get("versionId");
      if (!path) return plain(address, init);
      questions.push(`${path} ${version ?? ""}`);
      const isAddress = path === "preview-address", code = isAddress && problem || (newest && (isAddress || version === newest && !searchParams.has("shareId")) ? 200 : 404);
      return new Response(JSON.stringify(code !== 200 ? { error: "Artifact not found" } : isAddress ? { versionId: newest } : rights), { status: code, headers: { "content-type": "application/json", "reslope-account": "alex" } });
    };
    const ask = async (what = scope) => { questions = []; return server.access(what); }, mayAsk = "comments/permissions ", newer = { ...rights, canAggregate: false, canCreate: false };
    problem = 503;
    await assert.rejects(ask(), (cause: { status?: number }) => cause.status === undefined, "no answer is no refusal");
    problem = 0;
    assert.deepEqual([await ask(), questions], [newer, [`${mayAsk}v2`, "preview-address ", `${mayAsk}v3`]]);
    assert.deepEqual([await ask(), questions], [newer, [`${mayAsk}v3`]]);
    newest = "v4";
    assert.deepEqual([await ask(), questions], [newer, [`${mayAsk}v3`, "preview-address ", `${mayAsk}v4`]]);
    await assert.rejects(ask(link as never), { status: 404 });
    assert.deepEqual(questions, [`${mayAsk}v4`, "preview-address "], "a link that has ended does not lead to the artifact's own discussion");
    newest = undefined;
    await assert.rejects(ask(), { status: 404 });
  });

  it("of a link go on with the newest version that it shows, and end with the link", async () => {
    const plain = phone.fetch, link = { ...scope, entry: { kind: "share", shareId: "x1" } } as const, request = { everyDiscussion: false, query: { versionId: "v2", shareId: "x1", status: "open" } };
    const library = accountsNow()!.libraries[0]!;
    let shows: string | undefined = "v3", opens: string | undefined = "v3", questions: string[] = [];
    phone.fetch = async (address, init) => {
      const { pathname, searchParams } = new URL(address), path = pathname.split("/a%20b/")[1];
      if (!path) return plain(address, init);
      const said = init?.body ? JSON.parse(String(init.body)) : Object.fromEntries(searchParams), isAddress = path === "preview-address";
      questions.push(`${path} ${isAddress ? "" : `${said.versionId} ${said.shareId}`}`.trim());
      const ok = isAddress ? opens : said.versionId === shows && said.shareId === "x1";
      return new Response(JSON.stringify(!ok ? { error: "Artifact not found" } : isAddress ? { versionId: opens } : path.endsWith("permissions") ? rights : path.endsWith("unread") ? { since: 1, initialized: true, snapshotAt: 9, hasMore: false, messages: [] } : { items: [], nextCursor: null }),
        { status: ok ? 200 : 404, headers: { "content-type": "application/json", "reslope-account": "alex" } });
    };
    // Whichever question comes first finds the newer version.
    for (const [path, ask] of [["comments/permissions", (it: typeof server) => it.access(link)], ["comments", (it: typeof server) => it.list(request)], ["comments/unread", (it: typeof server) => it.unread(link)], ["comments/unread", (it: typeof server) => it.markRead(link, "alex", { through: 9 })]] as const) {
      const fresh = commentServer(library, "a b", new AbortController().signal);
      [shows, opens, questions] = ["v3", "v3", []];
      await ask(fresh);
      assert.deepEqual(questions, [`${path} v2 x1`, "preview-address", `${path} v3 x1`]);
      questions = [];
      assert.deepEqual([(await fresh.access(link)).canCreate, questions], [false, ["comments/permissions v3 x1"]]);
      // The person may open the artifact without the link too.
      shows = undefined;
      await assert.rejects(ask(fresh), { status: 404 });
      // As an older server says it.
      opens = undefined;
      await assert.rejects(ask(commentServer(library, "a b", new AbortController().signal)), { status: 404 });
    }
  });

  it("are asked for with the link whose they are, and then without the artifact's other versions", async () => {
    const link = { ...scope, entry: { kind: "share", shareId: "x1" } } as const;
    says = rights;
    await server.access(link);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/permissions?versionId=v2&shareId=x1"]);
    says = { since: 1, initialized: true, snapshotAt: 9, hasMore: false, messages: [] };
    await server.unread(link);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/unread?versionId=v2&shareId=x1"]);
    await server.markRead(link, "alex", { through: 9 });
    assert.deepEqual(was(), ["alex", "POST", "a%20b/comments/unread", { versionId: "v2", shareId: "x1", readerId: "alex", through: 9 }]);
    says = { items: [], counts: { open: 0, resolved: 0 } };
    await server.overview(link);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/overview?versionId=v2&shareId=x1"]);
  });

  it("take a reply and a new wording of it, also after the artifact was left, and only an answer to that", async () => {
    const thread = row as unknown as CommentThreadDetail, text = { body: "Yes", format: "lightweight", mentions: [], images: [] } as const, id = crypto.randomUUID();
    // The thread has the comment that is changed.
    const having = (edit: object) => ({ ...thread, messages: { ...thread.messages, items: [{ ...message, ...edit }] } }) as unknown as CommentThreadDetail;
    const send = (edit?: object) => server.send(edit ? { kind: "edit", thread: having(edit), message: edit as never } : { kind: "reply", thread }, { ...text, mentions: [], images: [] }, id);
    says = { ...message, id: "m/2", isRoot: false };
    stop.abort();
    assert.equal((await send()).id, "m/2");
    assert.deepEqual(was(), ["alex", "POST", "a%20b/comments/t1/messages", { body: "Yes", bodyFormat: "lightweight", mentions: [], clientRequestId: id }]);
    assert.equal((await send({ id: "m/2", revision: 3 })).id, "m/2");
    assert.deepEqual(was(), ["alex", "PATCH", "a%20b/comments/t1/messages/m%2F2", { body: "Yes", bodyFormat: "lightweight", mentions: [], expectedRevision: 3 }]);
    await assert.rejects(send({ id: "m3", revision: 1 }), { status: 502 });
    says = { ...message, threadId: "t2" };
    await assert.rejects(send(), { status: 502 });
    for (status of [401, 403, 404, 409]) await assert.rejects(send(), { status });
  });

  it("delete one as it was read, and takes only that for an answer", async () => {
    const remove = () => server.remove(row as unknown as CommentThreadDetail, { ...message, id: "m/1", revision: 3 } as unknown as CommentMessage), gone = { state: "deleted", deletedAt: 7, deletedBy: "alex" };
    stop.abort();
    says = { ...message, id: "m/1", content: gone };
    await remove();
    assert.deepEqual(was(), ["alex", "DELETE", "a%20b/comments/t1/messages/m%2F1", { expectedRevision: 3 }]);
    for (says of [{ ...message, id: "m/1" }, { ...message, content: gone }]) await assert.rejects(remove(), { status: 502 });
    for (status of [401, 403, 404, 409]) await assert.rejects(remove(), { status });
  });

  const picture = { id: "cat_1", name: "a.jpg", mimeType: "image/jpeg", byteSize: 3, width: 4, height: 5 };

  it("take a picture for a comment there, and say what became of it", async () => {
    const give = (signal = new AbortController().signal) => server.upload({ ...scope, id: "s" } as CommentScope, new File(["abc"], "Käse.jpg", { type: "image/jpeg" }), signal);
    [says, status] = [picture, 201];
    assert.deepEqual(await give(), { image: picture, resized: false });
    const [person, method, address, [type, body]] = was() as [string, string, string, [string, string]], [, boundary] = /^multipart\/form-data; boundary=(\S+)$/.exec(type)!;
    assert.deepEqual([person, method, address], ["alex", "POST", "a%20b/comments/attachments"]);
    assert.deepEqual(body.split(`--${boundary}`).map(part => part.trim()), ["", `Content-Disposition: form-data; name="scope"\r\n\r\n${JSON.stringify(scope)}`, 'Content-Disposition: form-data; name="file"; filename="Käse.jpg"\r\n\r\nabc', "--"]);
    more = { "x-artifact-image-resized": "true" };
    assert.equal((await give()).resized, true);
    for (says of [{ ...picture, mimeType: "image/heic" }, "no JSON"]) await assert.rejects(give(), { status: 502 });
    for (const [is, code] of [[413, "image_too_large"], [400, "image_invalid"]] as const) {
      [says, status] = [{ error: "No", code }, is];
      await assert.rejects(give(), { status, code });
    }
    // Of a 429 the app's requests keep only that the server is busy.
    [says, status] = [{ error: "No", code: "image_limit" }, 429];
    await assert.rejects(give(), { status: 429, code: undefined });
    [says, status] = ["<html>", 500];
    await assert.rejects(give(), { status: 500, code: undefined });
    const count = asked.length;
    await assert.rejects(give(AbortSignal.abort()));
    assert.equal(asked.length, count);
  });

  it("delete one that no comment has, also after the artifact was left", async () => {
    stop.abort();
    await server.forget("cat/1");
    assert.deepEqual(was(), ["alex", "DELETE", "a%20b/comments/attachments/cat%2F1"]);
    status = 404;
    await assert.rejects(server.forget("cat_1"), { status: 404 });
  });

  it("hear of the pictures of a comment, and of those of an edit only if they have changed", async () => {
    const id = crypto.randomUUID(), text = { body: "", format: "lightweight" as const, mentions: [] }, other = { ...picture, id: "cat_2" }, ids = () => (asked.at(-1)!.body as { attachmentIds?: string[] }).attachmentIds;
    const thread = { ...row, messages: { ...row.messages, items: [{ ...message, attachments: [picture] }] } } as unknown as CommentThreadDetail;
    says = row;
    await server.create({ kind: "create", scope, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } }, { ...text, images: [picture, other] as never }, id);
    assert.deepEqual(ids(), ["cat_1", "cat_2"]);
    says = message;
    await server.send({ kind: "reply", thread }, { ...text, images: [other] as never }, id);
    assert.deepEqual(ids(), ["cat_2"]);
    for (const [images, expected] of [[[picture], undefined], [[picture, other], ["cat_1", "cat_2"]], [[], []]] as const) {
      await server.send({ kind: "edit", thread, message: thread.messages.items[0]! }, { ...text, images: images as never }, id);
      assert.deepEqual(ids(), expected);
    }
    // One that the thread has not loaded: what the person sees is what they mean.
    says = { ...message, id: "m9" };
    await server.send({ kind: "edit", thread, message: { ...thread.messages.items[0]!, id: "m9" } }, { ...text, images: [] }, id);
    assert.deepEqual(ids(), []);
    [says, status] = [{ error: "No", code: "image_unavailable" }, 409];
    await assert.rejects(server.send({ kind: "reply", thread }, { ...text, images: [other] as never }, id), { status: 409, reason: "image_unavailable" });
    says = { error: "No", code: "other" };
    await assert.rejects(server.send({ kind: "reply", thread }, { ...text, images: [] }, id), (cause: object) => !("reason" in cause));
  });

  it("ask for the likes of the artifact, and like it also after it was left", async () => {
    says = { count: 2, liked: true, activity: [{ id: "x", name: "Mei" }] };
    assert.deepEqual(await server.likes.read(), { count: 2, liked: true });
    assert.deepEqual(was(), ["alex", "GET", "a%20b/likes"]);
    stop.abort();
    assert.deepEqual(await server.likes.save(true), { count: 2, liked: true });
    assert.deepEqual(was(), ["alex", "PUT", "a%20b/likes", { liked: true }]);
    await assert.rejects(server.likes.read());
    for (says of [{ count: "2", liked: true }, { count: 2 }, { count: -1, liked: true }, "no JSON"]) await assert.rejects(server.likes.save(false), { status: 502 });
    for (status of [401, 403, 404]) await assert.rejects(server.likes.save(false), { status });
  });

  it("add an emoji or take it back, and give what the comment has then", async () => {
    const react = (reacted: boolean) => server.react("t1", "m/1", "👍", reacted), taken = [{ emoji: "👍", count: 2, reacted: true }];
    stop.abort();
    says = [...taken, { emoji: "", count: 1, reacted: false }, { emoji: "👀", count: 0, reacted: false }];
    assert.deepEqual(await react(true), taken);
    assert.deepEqual(was(), ["alex", "PUT", "a%20b/comments/t1/messages/m%2F1/reactions", { emoji: "👍", reacted: true }]);
    says = {};
    await assert.rejects(react(false), { status: 502 });
    for (status of [401, 403, 404, 409]) await assert.rejects(react(false), { status });
  });

  it("take a new comment, whether it is new to the server or there already", async () => {
    const target = { kind: "create", scope, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } } as const, id = crypto.randomUUID();
    const create = () => server.create(target, { body: "Yes", format: "lightweight", mentions: [], images: [] }, id);
    says = row;
    stop.abort();
    for (status of [201, 200]) assert.equal((await create()).thread.id, "t1");
    assert.deepEqual(was(), ["alex", "POST", "a%20b/comments", { scope, anchor: target.anchor, body: "Yes", bodyFormat: "lightweight", mentions: [], clientRequestId: id }]);
    says = message;
    await assert.rejects(create(), { status: 502 });
    for (status of [202, 401, 403, 409]) await assert.rejects(create(), { status });
  });

  it("tell who can be named, without a name that the app would show in another way", async () => {
    says = { items: [{ userId: "mei", label: "Mei Tanaka" }, { userId: "eve", label: "Eve\u202e" }, { userId: "bo", label: "Bo  Li" }, { userId: "long", label: "x".repeat(100) }], truncated: true };
    assert.deepEqual((await server.people(scope, "m&i")).map(({ userId }) => userId), ["mei", "long"]);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/mentions?versionId=v2&q=m%26i"]);
  });

  it("keep what this person has begun to write for the account", () => {
    const draft = { kind: "reply", scope, threadId: "t1", body: "Half", requestId: null, updatedAt: Date.now() } as const;
    server.drafts("alex", "site").write([draft]);
    assert.deepEqual([server.drafts("alex", "site").read(), server.drafts("mei", "site").read()], [[draft], []]);
  });

  it("bring nothing of another host and no name that hides something, and one that cannot be read leaves the others", async () => {
    const resolution = { status: "resolved", resolvedBy: "x", resolvedByDisplayName: "\u202e\n", resolvedAt: 7 }, place = { ...row.thread, id: "t2", anchor: { kind: "hologram" }, resolution };
    const picture = { id: "../p", name: "a", mimeType: "image/svg+xml", byteSize: 1, width: 1, height: 1 }, mentions = [{ userId: "a b", label: "", start: 0, end: 1 }];
    const said = { ...message, authorDisplayName: "Mei\u202e\nTan", authorAvatarUrl: "https://elsewhere.example.test/a.png", attachments: [picture], content: { ...message.content, mentions } };
    says = { items: [null, 7, {}, { ...row, thread: null }, { ...row, thread: place, messages: { items: [said, { id: "m2" }], nextCursor: null }, permissions: {} }], nextCursor: null, counts: "many" };
    const { items: [read, ...more], counts } = await server.list({ everyDiscussion: false, query: {} }), [first, ...rest] = read!.messages.items;
    assert.deepEqual([more, rest, counts, read!.thread.anchor.kind, read!.permissions.canReply], [[], [], undefined, "document", false]);
    assert.deepEqual(read!.thread.resolution, { ...resolution, resolvedByDisplayName: null });
    assert.deepEqual([first!.authorDisplayName, first!.attachments, first!.content], ["Mei Tan", [], { ...message.content, mentions: undefined }]);
    assert.ok(!JSON.stringify(read).includes("elsewhere"));
  });

  it("are asked for ten threads at a time, which come whole when they are long", async () => {
    const long = Array.from({ length: 10 }, (_, at) => ({ ...row, thread: { ...row.thread, id: `t${at}` },
      messages: { nextCursor: null, items: Array.from({ length: 30 }, (_, place) => ({ ...message, id: `m${place}`, threadId: `t${at}`, isRoot: !place, content: { state: "visible", body: "字".repeat(10_000) } })) } }));
    says = { items: long, nextCursor: null };
    assert.equal((await server.list({ everyDiscussion: false, query: { status: "open" } })).items.length, 10);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments?status=open&limit=10"]);
  });

  it("have pictures from this server only, told by their first bytes and at most 5 MiB large", async () => {
    const png = (more = 0) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: more }, () => 1)]), kept = [...phone.files], picture = (id = "p 1") => server.picture(id, stop.signal), limit = 5 * 1024 * 1024;
    says = png();
    assert.equal(await picture(), "data:image/png;base64,iVBORw0KGgo=");
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/attachments/p%201"]);
    await assert.rejects(picture("../p"));
    says = png(limit - 8);
    assert.ok(await picture());
    says = png(limit - 7);
    assert.equal(await picture(), undefined);
    for (says of ["", "<svg onload=alert(1)>", "GIF89a", { url: "https://elsewhere.example.test/a.png" }]) assert.equal(await picture(), undefined);
    says = png();
    for (status of [302, 401, 403, 500]) assert.equal(await picture(), undefined);
    status = 404;
    await assert.rejects(picture(), { status: 404 });
    assert.deepEqual([...phone.files], [...kept], "nothing of it is written to the phone");
    stop.abort();
    await assert.rejects(picture());
  });

  it("do not begin with an answer that is too long", async () => {
    says = { slug: "a b", title: "A", description: null, kind: "single", version: { id: "v2" }, discussion: { siteId: "site", userId: "alex", filePath: "index.html", packagePaths: false, oidcEnabled: false }, more: "x".repeat(17 * 1024 * 1024) };
    await assert.rejects(server.who("v2"));
  });

  it("leave out a thread whose first comment cannot be read, and keep one whose answer cannot", async () => {
    const answer = { ...message, id: "m2", isRoot: false, authorUserId: "sam" }, broken = { content: { state: "from a newer server" } };
    says = { items: [{ ...row, messages: { items: [{ ...message, ...broken }, answer], nextCursor: null } }, { ...row, messages: { items: [message, { ...answer, ...broken }], nextCursor: null } }], nextCursor: null };
    assert.deepEqual((await server.list({ everyDiscussion: false, query: {} })).items.map(({ messages }) => messages.items.map(({ id }) => id)), [["m1"]]);
  });

  it("say which version they were written on and whether it can be opened, and are there without that", async () => {
    const numbers = [{ number: 3, preview: { entry: "index.html", packagePaths: false } }, { number: 2, preview: null }, { number: 1, preview: "yes" }, { number: "3" }, undefined];
    says = { items: numbers.map((originalVersion, at) => ({ ...row, thread: { ...row.thread, id: `t${at}` }, originalVersion })), nextCursor: null };
    assert.deepEqual((await server.list({ everyDiscussion: false, query: { versionId: "v2" } })).items.map(({ originalVersion: from }) => from && [from.number, from.preview !== null]), [[3, true], [2, false], [1, false], undefined, undefined]);
  });

  it("have nothing more that is unread if the server lists nothing", async () => {
    says = { since: 1, snapshotAt: 2, hasMore: true, messages: [] };
    assert.equal((await server.unread(scope)).hasMore, false);
  });

  it("say why there is no answer", async () => {
    const why = () => server.list({ everyDiscussion: false, query: {} }).then(() => "an answer", (error: { status?: number }) => error.status);
    for (status of [401, 403, 404, 500, 429]) assert.equal(await why(), status);
    status = 200;
    for (says of ["no json", "null", {}, { items: {}, nextCursor: null }, { items: [], nextCursor: null, more: "x".repeat(17 * 1024 * 1024) }]) assert.equal(await why(), 502);
    phone.fetch = async () => { throw new TypeError("No route"); };
    assert.equal(await why(), undefined);
    says = {};
    await assert.rejects(server.who("v2"));
    await requests.signOut((await connections.list())[0]!.id);
    assert.equal(await why(), 401);
  });

  it("are given up when the artifact is left", async () => {
    says = { items: [], nextCursor: null };
    const on = server.list({ everyDiscussion: false, query: {} });
    stop.abort();
    await assert.rejects(on);
    const before = asked.length;
    await assert.rejects(server.unread(scope));
    assert.equal(asked.length, before);
  });
});

describe("the comments of the artifact on the screen", () => {
  /** What was asked, and the timers that are set. */
  let asked: string[], timers: { at: number; run: () => void }[], time: number, server: CommentServer, fails: Partial<Record<keyof CommentServer, unknown>>;
  let comments: ReturnType<typeof createComments>, leave: () => void;
  const clock: FeedClock = {
    now: () => time, visible: phoneClock.visible,
    after(ms, run) { const timer = { at: time + ms, run }; timers.push(timer); return () => { timers = timers.filter(each => each !== timer); }; },
  };
  const settled = () => new Promise(done => setTimeout(done, 2));
  /** Lets this many seconds pass, and gives what was asked meanwhile. */
  async function pass(seconds: number) {
    const from = asked.length, end = time + seconds * 1000;
    for (await settled(); ; await settled()) {
      const next = timers.sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      timers.shift();
      time = Math.max(time, next.at);
      next.run();
    }
    time = end;
    return asked.slice(from).join(" ");
  }
  function show(state: "visible" | "hidden") {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new window.Event("visibilitychange"));
  }
  function open(answers = sampleComments()) {
    server = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, name === "drafts" ? answer : async (...given: unknown[]) => {
      const query = (given[0] as { query?: { status?: string } })?.query;
      asked.push(query ? `${name}-${query.status}` : name);
      if (fails[name as keyof CommentServer]) throw fails[name as keyof CommentServer];
      return (answer as (...given: unknown[]) => unknown)(...given);
    }])) as unknown as CommentServer;
    comments = createComments(() => server, "v4", clock);
    leave = comments.start();
  }
  const unread = () => comments.unread.getState().messages.map(({ threadId }) => threadId);
  const rows = (list: "open" | "resolved") => comments.now()[list]!.getState().rows.map(({ thread }) => thread.id);
  beforeEach(() => { [asked, timers, time, fails] = [[], [], Date.now(), {}]; });
  afterEach(() => { leave(); show("visible"); });

  it("does not poll a covered reader when another shortcut activates the app", async () => {
    open();
    await pass(0);
    show("hidden");
    comments.focus(false);
    show("visible");
    assert.deepEqual([await pass(180), timers], ["", []]);
    comments.focus(true);
    assert.equal(await pass(0), "unread");
    comments.focus(false);
    assert.deepEqual([await pass(180), timers], ["", []]);
  });

  it("say what is unread, once a minute, and nothing of the lists before somebody looks", async () => {
    open();
    assert.equal(await pass(0), "who access unread");
    assert.deepEqual([comments.now().canRead, unread()], [true, ["vienna", "split"]]);
    assert.equal(await pass(180), "unread unread unread");
  });

  it("are listed while somebody looks at them, the resolved ones only on demand", async () => {
    open();
    await pass(0);
    comments.look(true);
    assert.equal(await pass(0), "unread access list-open");
    assert.deepEqual([rows("open"), rows("resolved")], [["vienna", "split", "board", "cycle"], []]);
    assert.deepEqual(comments.now().open!.getState().counts, { open: 4, resolved: 2 });
    comments.showResolved(true);
    assert.equal(await pass(0), "access list-resolved");
    assert.deepEqual(rows("resolved"), ["title", "plan"]);
    comments.showResolved(false);
    assert.ok(!(await pass(60)).includes("resolved"));
    comments.look(false);
    assert.equal(await pass(60), "unread");
  });

  it("are read once they were on the screen", async () => {
    open();
    await pass(0);
    comments.unread.see(["vienna-0"]);
    assert.equal(await pass(2), "markRead");
    assert.deepEqual(unread(), ["split"]);
  });

  it("are asked for no more once the server has said no", async () => {
    for (const no of [{ access: refusal(403) }, { access: refusal(404) }, { who: refusal(404) }, { who: refusal(401) }]) {
      fails = no;
      open();
      comments.look(true);
      await pass(600);
      assert.deepEqual([comments.now(), asked.at(-1), timers], [{ canRead: false, barred: true }, Object.keys(no)[0], []]);
      leave();
      asked = [];
    }
    for (const other of [{ canRead: false }, { userId: "somebody else" }]) {
      fails = {};
      const sample = sampleComments();
      open({ ...sample, access: async scope => ({ ...await sample.access(scope), ...other }) });
      assert.equal(await pass(600), "who access");
      leave();
      asked = [];
    }
  });

  it("wait longer after every failure, and begin with the question whether the person may read them", async () => {
    fails = { who: new Error("No route") };
    open();
    assert.equal(await pass(19), "who");
    // After 20 s, 40 s and 80 s, and then every 2 minutes.
    assert.equal(await pass(1), "who");
    assert.equal(await pass(39), "");
    assert.equal(await pass(1), "who");
    assert.equal(await pass(79), "");
    assert.equal(await pass(1 + 240), "who who who");
    assert.equal(comments.now().canRead, undefined);
    fails = {};
    assert.equal(await pass(120), "who access unread");
    fails = { unread: refusal(403) };
    assert.equal(await pass(60), "unread");
    assert.deepEqual([comments.now().canRead, unread()], [undefined, []]);
    fails.access = refusal(403);
    assert.equal(await pass(600), "who access");
    assert.equal(comments.now().canRead, false);
  });

  it("are not asked for while the app is not in front, or after the artifact", async () => {
    open();
    await pass(0);
    comments.look(true);
    comments.showResolved(true);
    await pass(30);
    show("hidden");
    assert.deepEqual([await pass(3600), timers], ["", []]);
    show("visible");
    assert.deepEqual((await pass(0)).split(" ").sort(), ["access", "access", "list-open", "list-resolved", "unread"]);
    leave();
    show("hidden");
    show("visible");
    assert.deepEqual([await pass(3600), timers], ["", []]);
  });

  /** The first of these questions waits for its answer, which `settle` gives. */
  function holding(name: "who" | "access" | "unread", sample = sampleComments()) {
    const { promise, resolve, reject } = Promise.withResolvers<never>(), answer = sample[name] as (...given: unknown[]) => Promise<never>;
    let held = false;
    return { sample: { ...sample, [name]: (...given: unknown[]) => held ? answer(...given) : (held = true, promise) }, async settle(no?: Error) { if (no) reject(no); else resolve(await answer()); } };
  }

  it("are not touched by an answer to somebody who has left meanwhile", async () => {
    for (const name of ["who", "access", "unread"] as const) for (const no of [refusal(401), refusal(403), new Error("No route"), undefined]) {
      const { sample, settle } = holding(name);
      open(sample);
      await pass(0);
      leave();
      leave = comments.start();
      comments.look(true);
      await pass(0);
      const before = [comments.now(), unread(), timers.length, asked.length];
      assert.deepEqual([comments.now().canRead, unread(), rows("open").length], [true, ["vienna", "split"], 4]);
      await settle(no);
      await pass(0);
      assert.deepEqual([comments.now(), unread(), timers.length, asked.length], before);
      leave();
      asked = [];
    }
    const { sample, settle } = holding("who");
    open(sample);
    await pass(0);
    leave();
    await settle();
    assert.deepEqual([await pass(600), comments.now(), timers], ["", {}, []]);
  });

  it("wait with the rest of the first question until the app is in front again", async () => {
    const first = { since: 1, snapshotAt: 1, hasMore: false, messages: [], initialized: false };
    for (const [name, back] of [["who", "who access unread"], ["access", "who access unread"], ["unread", "unread markRead"]] as const) for (const no of [undefined, refusal(403), new Error("No route")]) {
      const { sample, settle } = holding(name, { ...sampleComments(), ...(name === "unread" && { unread: async () => first }) });
      open(sample);
      await pass(0);
      show("hidden");
      await settle(no);
      assert.deepEqual([await pass(3600), timers], ["", []]);
      show("visible");
      assert.equal(await pass(0), back);
      assert.equal(comments.now().canRead, true);
      leave();
      asked = [];
    }
  });

  it("ask for nothing more of a list while the app is away, and keep what was there until it is back", async () => {
    for (const no of [undefined, refusal(403), new Error("No route")]) {
      const sample = sampleComments(), { promise, resolve, reject } = Promise.withResolvers<void>();
      let holds = false;
      open({ ...sample, async list(request, cursor) {
        const { items, ...page } = await sample.list(request);
        if (cursor) return { ...page, items: items.slice(2) };
        if (holds) await promise;
        return { ...page, items: items.slice(0, 2), nextCursor: "2" };
      } });
      await pass(0);
      comments.look(true);
      await pass(0);
      void comments.now().open!.loadMore();
      await pass(0);
      const all = ["vienna", "split", "board", "cycle"];
      assert.deepEqual(rows("open"), all);
      holds = true;
      await pass(15);
      show("hidden");
      if (no) reject(no); else resolve();
      assert.deepEqual([await pass(3600), timers, rows("open")], ["", [], all]);
      holds = false;
      show("visible");
      assert.deepEqual([(await pass(0)).split(" ").sort(), rows("open"), comments.now().canRead], [["access", "list-open", "list-open", "unread"], all, true]);
      leave();
      asked = [];
    }
  });

  it("go away as soon as the server refuses to take what was read", async () => {
    for (const status of [401, 403, 404]) {
      open();
      await pass(0);
      comments.unread.see(["vienna-0"]);
      fails = { access: refusal(status), unread: refusal(status), markRead: refusal(status) };
      assert.equal(await pass(2), "markRead");
      assert.deepEqual([comments.now().canRead, unread()], [undefined, []]);
      assert.equal(await pass(20), "who access");
      assert.deepEqual([comments.now(), timers], [{ canRead: false }, []]);
      leave();
      [asked, fails] = [[], {}];
    }
  });

  it("go away when the person may not read them any more, at once if a list is refused", async () => {
    for (const status of [401, 403, 404]) {
      open();
      await pass(0);
      fails = { access: refusal(status), list: refusal(status), unread: refusal(status) };
      await pass(60);
      assert.deepEqual([comments.now().canRead, unread()], [undefined, []]);
      assert.equal(await pass(19), "");
      await pass(1);
      assert.deepEqual([comments.now(), timers], [{ canRead: false }, []]);
      leave();
      fails = {};
      open();
      await pass(0);
      comments.look(true);
      await pass(1);
      fails = { list: refusal(status) };
      await pass(14);
      assert.deepEqual([comments.now(), timers], [{ canRead: false }, []]);
      assert.equal(await pass(600), "");
      leave();
      [asked, fails] = [[], {}];
    }
  });

  it("go away with a no to a list that was stopped before the answer, unless the artifact was left", async () => {
    const sample = sampleComments(), no = { canRead: false }, other = { userId: "somebody else" };
    const stops = { filter: () => comments.showResolved(false), close: () => comments.look(false), away: () => show("hidden"), leave: () => leave() };
    for (const [stop, end] of Object.entries(stops)) for (const [name, answer] of [["list", refusal(403)], ["access", refusal(401)], ["access", no], ["access", other]] as const) {
      const { promise, resolve } = Promise.withResolvers<void>();
      let holds = false;
      const held = (question: "list" | "access") => async (...given: [never]) => {
        const says = await sample[question](...given);
        if (!holds || question !== name) return says;
        await promise;
        if (answer instanceof Error) throw answer;
        return { ...says, ...answer };
      };
      open({ ...sample, list: held("list"), access: held("access") } as CommentServer);
      await pass(0);
      comments.look(true);
      await pass(1);
      holds = true;
      comments.showResolved(true);
      await pass(0);
      end();
      fails = { access: new Error("No route"), list: new Error("No route") };
      const before = comments.now();
      resolve();
      await pass(0);
      assert.deepEqual(comments.now(), stop === "filter" || stop === "close" ? { canRead: false } : before, `${stop} ${name}`);
      leave();
      show("visible");
      fails = {};
    }
  });

  it("go at once with a 401 to a resolve or a reply, also while the app is away, unless the artifact was left", async () => {
    for (const what of ["setStatus", "send"]) for (const [status, end, now] of [[401, "stay", { canRead: false }], [401, "away", { canRead: false }], [401, "leave", {}], [403, "stay", undefined], [403, "away", undefined]] as const) {
      const { promise, reject } = Promise.withResolvers<never>(), offline = new Error("No route");
      open({ ...sampleComments(), [what]: () => promise });
      await pass(0);
      comments.look(true);
      await pass(0);
      const list = comments.now().open!, thread = list.getState().rows[1]!;
      if (what === "send") {
        comments.choose(list, thread);
        comments.now().composer!.type("Yes");
        void comments.send(comments.now().composer!);
      } else void comments.end(list, thread, true);
      if (end === "away") show("hidden");
      if (end === "leave") leave();
      fails = { access: offline, list: offline, unread: offline };
      reject(refusal(status));
      await pass(0);
      show("visible");
      await pass(60);
      if (now) assert.deepEqual(comments.now(), now, end);
      else assert.deepEqual([comments.now().canRead, rows("open").length], [true, 4]);
      leave();
      fails = {};
    }
  });

  it("go when more replies are refused while the app is away, also without a network after that", async () => {
    for (const status of [401, 403]) for (const left of [false, true]) {
      const { promise, reject } = Promise.withResolvers<never>();
      open({ ...sampleComments("long"), replies: () => promise });
      await pass(0);
      comments.look(true);
      await pass(0);
      const list = comments.now().open!;
      comments.choose(list, list.getState().rows.find(({ thread }) => thread.id === "long")!);
      void list.loadReplies();
      if (left) leave(); else show("hidden");
      fails = { who: new Error("No route"), access: new Error("No route"), list: new Error("No route"), unread: new Error("No route") };
      reject(refusal(status));
      await pass(0);
      show("visible");
      await pass(60);
      assert.deepEqual(comments.now(), left ? {} : { canRead: false });
      leave();
      fails = {};
    }
  });

  it("have one thread open, also if a row of each list is tapped in the same moment", async () => {
    open();
    await pass(0);
    comments.look(true);
    comments.showResolved(true);
    await pass(0);
    const { open: list, resolved } = comments.now();
    comments.choose(list!, list!.getState().rows[0]!);
    comments.choose(resolved!, resolved!.getState().rows[0]!);
    assert.deepEqual([list!.getState().selected, resolved!.getState().selected?.thread.id], [null, "title"]);
  });

  it("have what somebody began to write on the phone as soon as the app goes away", async () => {
    const sample = sampleComments(), kept = () => sample.drafts("alex", "report").read().map(({ body }) => body);
    open(sample);
    await pass(0);
    comments.look(true);
    await pass(0);
    const list = comments.now().open!;
    comments.choose(list, list.getState().rows[1]!);
    comments.now().composer!.type("Half");
    assert.deepEqual(kept(), []);
    show("hidden");
    assert.deepEqual(kept(), ["Half"]);
  });

  it("are resolved also if the app goes away before the answer, and the lists tell when it is back", async () => {
    const sample = sampleComments(), { promise, resolve } = Promise.withResolvers<void>();
    open({ ...sample, async setStatus(...given) { await promise; return sample.setStatus(...given); } });
    await pass(0);
    comments.look(true);
    await pass(0);
    const list = comments.now().open!, row = list.getState().rows[1]!;
    comments.choose(list, row);
    void comments.end(list, row, true);
    show("hidden");
    resolve();
    assert.deepEqual([await pass(3600), list.getState().selected, list.getState().busy], ["", null, false]);
    show("visible");
    await pass(0);
    assert.deepEqual([rows("open"), list.getState().counts], [["vienna", "board", "cycle"], { open: 3, resolved: 3 }]);
  });

  it("are not there before the first one", async () => {
    open(sampleComments("none"));
    comments.look(true);
    await pass(1);
    assert.deepEqual([rows("open"), unread(), comments.now().open!.getState().counts], [[], [], { open: 0, resolved: 0 }]);
  });
});

it("has the web's rules for links in comments", () => assert.deepEqual(wrongLinks(), []));
