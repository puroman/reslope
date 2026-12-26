import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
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
  let asked: { address: string; method: string; person?: string; body?: unknown }[], says: unknown, status: number, server: CommentServer, stop: AbortController;
  beforeEach(async () => {
    [asked, says, status, stop] = [[], {}, 200, new AbortController()];
    phone.fetch = async (address, init) => {
      const { origin, pathname } = new URL(address), headers = new Headers(init.headers), person = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1];
      const answer = (body: string, code = 200, more = {}) => new Response(body, { status: code, headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "", ...more } });
      if (pathname === "/api/v1/auth/app-session") return answer(JSON.stringify({ account: { id: person }, expiresAt: Date.now() + 1e6 }), 200, { "set-cookie": `__Host-reslope_session=${person}; Path=/` });
      if (pathname === "/api/v1/auth/me") return answer(JSON.stringify({ user: person ? { id: person } : null }));
      if (!pathname.startsWith("/api/v1/artifacts/")) return new Response(null, { status: 404 });
      asked.push({ address: address.slice(`${origin}/api/v1/artifacts/`.length), method: init.method ?? "GET", person, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
      return answer(typeof says === "string" ? says : JSON.stringify(says), status);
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
    assert.deepEqual(await server.who(), { siteId: "site", userId: "alex" });
    says = rights;
    assert.deepEqual(await server.access(scope), { ...rights, canAggregate: false });
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/permissions?versionId=v2"]);
    says = { items: [row], nextCursor: "next", total: 4, counts: { open: 4, resolved: 2 } };
    const { items, ...page } = await server.list({ everyDiscussion: false, query: { versionId: "v2", history: "true" } }, "a/b");
    assert.deepEqual([items.map(({ thread }) => thread.id), page], [["t1"], { nextCursor: "next", total: 4, counts: { open: 4, resolved: 2 } }]);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments?versionId=v2&history=true&cursor=a%2Fb"]);
    says = row;
    assert.equal((await server.thread("t/1")).messages.items[0]!.authorDisplayName, "Mei Tanaka");
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/t%2F1"]);
    says = { items: [message], nextCursor: null, permissions: { m1: { canEdit: true } } };
    assert.deepEqual((await server.replies("t1", "c")).permissions, { m1: { canEdit: true, canDelete: false } });
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/t1/messages?cursor=c"]);
    says = { since: 1, initialized: true, snapshotAt: 9, hasMore: false, messages: [{ id: "m1", threadId: "t1", createdAt: 5 }] };
    assert.deepEqual(await server.unread(scope), says);
    assert.deepEqual(was(), ["alex", "GET", "a%20b/comments/unread?versionId=v2&history=true"]);
    assert.deepEqual(await server.markRead(scope, "alex", { messageIds: ["m1"] }), says);
    assert.deepEqual(was(), ["alex", "POST", "a%20b/comments/unread", { versionId: "v2", history: true, readerId: "alex", messageIds: ["m1"] }]);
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

  it("say why there is no answer", async () => {
    const why = () => server.list({ everyDiscussion: false, query: {} }).then(() => "an answer", (error: { status?: number }) => error.status);
    for (status of [401, 403, 404, 500]) assert.equal(await why(), status);
    status = 200;
    for (says of ["no json", "null", {}, { items: {}, nextCursor: null }, { items: [], nextCursor: null, more: "x".repeat(9 * 1024 * 1024) }]) assert.equal(await why(), undefined);
    says = {};
    await assert.rejects(server.who());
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
    server = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, async (...given: unknown[]) => {
      const query = (given[0] as { query?: { status?: string } })?.query;
      asked.push(query ? `${name}-${query.status}` : name);
      if (fails[name as keyof CommentServer]) throw fails[name as keyof CommentServer];
      return (answer as (...given: unknown[]) => unknown)(...given);
    }])) as unknown as CommentServer;
    comments = createComments(server, "v4", clock);
    leave = comments.start();
  }
  const unread = () => comments.unread.getState().messages.map(({ threadId }) => threadId);
  const rows = (list: "open" | "resolved") => comments.now()[list]!.getState().rows.map(({ thread }) => thread.id);
  beforeEach(() => { [asked, timers, time, fails] = [[], [], Date.now(), {}]; });
  afterEach(() => { leave(); show("visible"); });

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
      assert.deepEqual([comments.now(), asked.at(-1), timers], [{ canRead: false }, Object.keys(no)[0], []]);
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

  it("are not there before the first one", async () => {
    open(sampleComments({ none: true }));
    comments.look(true);
    await pass(1);
    assert.deepEqual([rows("open"), unread(), comments.now().open!.getState().counts], [[], [], { open: 0, resolved: 0 }]);
  });
});

it("has the web's rules for links in comments", () => assert.deepEqual(wrongLinks(), []));
