import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

type Options = NonNullable<Parameters<typeof administrator>[1]>;
const ann = "ann@example.com", ben = "ben@example.com";
const comments = (server: FakeServer, email = ann, options: Options = {}) => administrator(server, { token: server.token(email), ...options }, "comments");
const id = "0b5f9d1e-7c1a-4d55-9f0e-3a1b2c3d4e5f";
/** An artifact of Ann that everybody can open, with a thread that Ben started and Ann answered. */
async function fixture(server: FakeServer) {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(ann) }), { slug } = await c.createPaste("<p>Tide</p>", "Tide");
  await c.setVisibility(slug, "public");
  const { threadId, messageId } = (await comments(server, ben)("add", slug, "More contrast", "--json")).value;
  const answer = (await comments(server)("reply", slug, threadId, "Use blue", "--json")).value.messageId as string;
  server.state.requests = [];
  return { c, slug, thread: threadId as string, first: messageId as string, answer, stored: server.state.threads[0] };
}
const changes = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").map(({ method, path }) => method + " " + path.split("/comments")[1]);
/** Does this once, before or after the server handles the first call with this method. */
function atFirst(method: string, then: () => Response | void) {
  let calls = 0;
  return (sent: string) => { if (sent === method && ++calls === 1) return then(); };
}
const lose = (): never => { throw new TypeError("socket closed"); };

it("add starts a thread about the artifact, or about a page of a folder, with the text as it is", async ({ server }) => {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(ann) }), { slug } = await c.createPaste("<p>Tide</p>", "Tide");
  const { code, value } = await comments(server)("add", slug, "**Bold** & <b>", "--json"), [thread] = server.state.threads;
  expect({ code, value }).toEqual({ code: 0, value: { slug, threadId: thread.id, messageId: thread.messages[0].id, versionId: expect.any(String), file: "index.html", shareId: null } });
  expect(thread).toMatchObject({ scope: { siteId: "site_" + slug, versionId: value.versionId, entry: { kind: "main" } }, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" }, messages: [{ body: "**Bold** & <b>", format: undefined }] });
  expect(await comments(server, ann, { stdin: "From a file\n\nSecond part\n" })("add", slug, "-", "--file", "./index.html")).toMatchObject({ code: 0, out: expect.stringContaining("Comment written about index.html. Thread: cth_") });
  expect(server.state.threads[1].messages[0].body).toBe("From a file\n\nSecond part");
  expect(await comments(server)("add", slug, "x", "--file", "../secret", "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect(await comments(server)("add", slug, "x", "--file", "none.html", "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("Comment file does not exist") } });
  expect(server.state.threads).toHaveLength(2);
});

/** Ben, with the token of a link that lets him comment. */
const through = (server: FakeServer, token: string, options: Options = {}) => { const cli = administrator(server, { token: server.token(ben), ...options }, "--share-token=" + token); return (...args: string[]) => cli("comments", ...args); };

it("add through a link takes version, first page and discussion of that link", async ({ server }) => {
  const { c, slug } = await fixture(server), page = server.state.sites.get(slug)!, [first] = page.versions;
  first.files = { "a.html": first.files["index.html"], "b.html": first.files["index.html"] };
  page.versions.push({ ...first, id: "ver_new", files: { "b.html": first.files["a.html"] } });
  const { share, token } = await c.createShare(slug, { policy: "public", mode: "comment", versionId: first.id });
  expect((await through(server, token)("add", slug, "Through it", "--json")).value).toMatchObject({ shareId: share.id, versionId: first.id, file: "a.html" });
  expect(server.state.threads.at(-1)).toMatchObject({ scope: { versionId: first.id, entry: { kind: "share", shareId: share.id } }, anchor: { filePath: "a.html" } });
  expect((await comments(server)("add", slug, "Main", "--json")).value).toMatchObject({ shareId: null, versionId: "ver_new", file: "b.html" });

  // Somebody publishes between the two answers.
  const { token: latest } = await c.createShare(slug, { policy: "public", mode: "comment" }), before = server.state.threads.length;
  const publishing = through(server, latest, { intercept: (_, url) => { if (url.pathname.endsWith("/agent-list")) page.versions.push({ ...first, id: "ver_newer" }); } });
  expect(await publishing("add", slug, "Late", "--json")).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/Nothing was written[^]*needs the share token too/) } });
  expect(server.state.threads).toHaveLength(before);
});

it("after a lost answer, next names the version and the link that was written to, and never shows the token", async ({ server }) => {
  const { c, slug, thread } = await fixture(server), { share, token } = await c.createShare(slug, { policy: "public", mode: "comment" }), version = server.state.sites.get(slug)!.versions[0].id;
  const broken = { intercept: (method: string) => method === "GET" ? undefined : new Response("{}") }, notice = "needs the share token too: set RESLOPE_SHARE_TOKEN";
  const { error } = await through(server, token, broken)("add", slug, "Lost", "--json");
  expect(error.next).toMatch(new RegExp(` comments list --version-id=${version} --share-id=${share.id} ${slug}$`));
  expect(error.message).toContain(notice);
  for (const args of [["reply", slug, thread, "x"], ["edit", slug, thread, server.state.threads[0].messages[0].id, "x"], ["resolve", slug, thread], ["resolve", slug, "cth_none", "cth_nil"], ["edit", slug, thread, "cmsg_none", "x"], ["react", slug, thread, server.state.threads[0].messages[0].id, "👍"]]) {
    const { code, error } = await through(server, token, broken)(...args, "--json");
    expect({ code, message: error.message }, args[0]).toEqual({ code: 1, message: expect.stringContaining(notice) });
    expect(JSON.stringify(error)).not.toContain(token);
  }
  expect(JSON.stringify(error)).not.toContain(token);
  expect((await comments(server, ann, broken)("add", slug, "Lost", "--json")).error.message).not.toContain("share token");
});

it("refuses wrong texts, emoji and identifiers before anything is sent", async ({ server }) => {
  const { slug, thread, first } = await fixture(server), long = "x".repeat(10_001);
  for (const args of [["add", slug, " \n"], ["add", slug, long], ["reply", slug, thread, ""], ["reply", slug, thread, long], ["edit", slug, thread, first, " "], ["edit", slug, thread, first, long],
    ["add", slug, "x", "--request-id", "1"], ["reply", slug, "..", "x"], ["edit", slug, thread, ".", "x"], ["delete", slug, "..", first, "--yes"], ["resolve", slug, thread, ".."], ["react", slug, thread, first, "ok"],
    ["react", slug, thread, first, "👍👍"], ["react", slug, thread, first, "7"], ["delete", slug, thread, first]]) expect(await comments(server)(...args, "--json"), args.join(" ").slice(0, 80)).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
  expect(await comments(server)("reply", slug, thread, " " + "x".repeat(10_000) + "\n")).toMatchObject({ code: 0 });
});

it("writes one comment when an answer is lost, and says how to look when all are lost", async ({ server }) => {
  const { slug, thread, stored } = await fixture(server), before = server.state.threads.length;
  expect(await comments(server, ann, { after: atFirst("POST", lose) })("add", slug, "Once", "--json")).toMatchObject({ code: 0, value: { threadId: server.state.threads.at(-1)!.id } });
  expect(await comments(server, ann, { after: atFirst("POST", lose) })("reply", slug, thread, "Once", "--json")).toMatchObject({ code: 0, value: { messageId: stored.messages.at(-1)!.id } });
  expect([server.state.threads.length - before, stored.messages.length, changes(server).length]).toEqual([1, 3, 4]);

  for (const [args, next] of [[["add", slug, "Lost"], ` comments list --version-id=${server.state.sites.get(slug)!.versions[0].id} ${slug}`], [["reply", slug, thread, "Lost"], ` comments read ${slug} ${thread}`]] as const) for (const broken of [{ after: (method: string) => { if (method === "POST") lose(); } },
    { intercept: (method: string) => method === "POST" ? new Response("{}") : undefined }, { intercept: (method: string) => method === "POST" ? new Response("gateway", { status: 502 }) : undefined }]) {
    const { code, value, error } = await comments(server, ann, broken)(...args, "--request-id", id, "--json");
    expect({ code, value }).toEqual({ code: 1, value: undefined });
    expect(error.message).toContain("may have been written");
    expect(error.message).toContain("--request-id " + id);
    expect(error.next.endsWith(next)).toBe(true);
  }
  // The ones that arrived before the answer was lost are there once.
  expect([server.state.threads.filter(row => row.messages[0].body === "Lost").length, stored.messages.filter(row => row.body === "Lost").length]).toEqual([1, 0]);
});

it("the same request ID gives the same comment, and never another one", async ({ server }) => {
  const { slug, thread, stored } = await fixture(server), cli = comments(server), send = async (text: string) => cli("reply", slug, thread, text, "--request-id", id, "--json");
  const once = await send("Done");
  expect((await send("Done")).value).toEqual(once.value);
  expect(await send("Other")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/used before[^]*can be in another version or thread/), next: expect.stringContaining("comments read") } });
  expect(stored.messages).toHaveLength(3);
});

it("edit keeps format, images and the mentions around the change, and never guesses who is meant", async ({ server }) => {
  const { slug, thread, answer, stored } = await fixture(server), message = stored.messages[1], cli = comments(server);
  const at = (body: string, start: number, userId: string, label = "Sam") => { expect(body.slice(start).startsWith("@" + label)).toBe(true); return { userId, label, start, end: start + label.length + 1 }; };
  const edit = async (body: string, mentions: typeof message.mentions, after: string) => {
    Object.assign(message, { body, mentions, format: "lightweight", images: ["img_1"] });
    const { code, value } = await cli("edit", slug, thread, answer, "  " + after + "\n", "--json");
    expect({ code, value }).toMatchObject({ code: 0, value: { slug, threadId: thread, messageId: answer, changed: true } });
    expect(message).toMatchObject({ body: after, format: "lightweight", images: ["img_1"] });
    return [message.mentions, value.mentionsRemoved];
  };
  const two = "first @Sam, second @Sam", both = [at(two, 6, "u_a"), at(two, 19, "u_b")];
  expect(await edit(two, both, "second @Sam")).toEqual([[at("second @Sam", 7, "u_b")], ["Sam"]]);
  const mail = "mail a@Ann.com, ask @Ann today", later = "mail a@Ann.com, ask @Ann tomorrow";
  expect(await edit(mail, [at(mail, 20, "u_ann", "Ann")], later)).toEqual([[at(later, 20, "u_ann", "Ann")], []]);
  expect(await edit(two, both, "first @Sam, then second @Sam")).toEqual([[both[0], at("first @Sam, then second @Sam", 24, "u_b")], []]);
  expect(await edit(two, both, "Ask @Sam later")).toEqual([[], ["Sam", "Sam"]]);
  server.state.requests = [];
  expect((await cli("edit", slug, thread, answer, "Ask @Sam later", "--json")).value).toMatchObject({ changed: false });
  expect(changes(server)).toEqual([]);
  expect(await comments(server, ben)("edit", slug, thread, answer, "Mine", "--json")).toMatchObject({ code: 1, error: { code: "forbidden" } });
  expect(changes(server)).toEqual([]);
});

it("edit and delete say that somebody deleted the message meanwhile, and send the change once", async ({ server }) => {
  const { slug, thread, answer, stored } = await fixture(server), message = stored.messages[1], next = expect.stringMatching(new RegExp(` comments read ${slug} ${thread}$`));
  const gone = () => { message.body = null; message.revision++; }, meanwhile = { code: 4, value: undefined, error: { code: "conflict", message: expect.stringContaining("Somebody deleted the message meanwhile"), next } };
  expect(await comments(server, ann, { ask: async () => { gone(); return "yes"; } })("delete", slug, thread, answer)).toMatchObject({ code: 4, err: expect.stringContaining("Somebody deleted the message meanwhile") });
  for (const [method, args] of [["PATCH", ["edit", slug, thread, answer, "New"]], ["DELETE", ["delete", slug, thread, answer, "--yes"]]] as const) {
    message.body = "Use blue";
    server.state.requests = [];
    expect(await comments(server, ann, { intercept: atFirst(method, gone) })(...args, "--json"), args[0]).toMatchObject(meanwhile);
    expect(changes(server)).toHaveLength(1);
    // Without a deletion it stays a refusal.
    message.body = "Use blue";
    expect(await comments(server, ann, { intercept: atFirst(method, () => { server.state.silenced.add("account_" + ann); }) })(...args, "--json"), args[0]).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringMatching(/does not let you[^]*may only read/) } });
    server.state.silenced.clear();
  }
});

it("edit, delete and resolve send nothing again when something changed meanwhile, and never call a lost answer done", async ({ server }) => {
  const { slug, thread, answer, stored } = await fixture(server), bump = () => { stored.revision++; stored.messages[1].revision++; };
  for (const args of [["edit", slug, thread, answer, "New"], ["delete", slug, thread, answer, "--yes"], ["resolve", slug, thread]]) {
    const method = args[0] === "delete" ? "DELETE" : "PATCH", next = expect.stringMatching(new RegExp(` comments read ${slug} ${thread}$`));
    server.state.requests = [];
    expect(await comments(server, ann, { intercept: atFirst(method, bump) })(...args, "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("changed meanwhile"), next } });
    expect(changes(server)).toHaveLength(1);
    for (const broken of [lose, () => new Response("{}"), () => new Response("", { status: 503 })])
      expect(await comments(server, ann, { intercept: atFirst(method, broken) })(...args, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next } });
  }
  expect(stored).toMatchObject({ status: "open", messages: [{ body: "More contrast" }, { body: "Use blue" }] });
});

it("delete shows the message, asks, and says what stays", async ({ server }) => {
  const { slug, thread, first, answer, stored } = await fixture(server), asked: string[] = [];
  const reply = (word: string, email = ann) => comments(server, email, { ask: async question => { asked.push(question); return word; } });
  stored.messages[0].body = "\n" + nasty + "\nsecond line";
  expect(await reply("no")("delete", slug, thread, first)).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/^Delete this message\?\nben, \d{4}-[^\n]*: Eve[^\n]*\n[^]*name of its author[^]*It is the first message[^]*answers stay/);
  expect(asked[0]).not.toContain("second line");
  expect(asked[0]).not.toMatch(controls);
  const preview = await comments(server)("delete", slug, thread, answer, "--dry-run", "--json");
  expect(preview.value).toMatchObject({ threadId: thread, message: { id: answer, author: "ann", firstLine: "Use blue", images: 0 }, changed: true, dryRun: true });
  expect(preview.value.effects.join()).not.toContain("first message");
  expect(changes(server)).toEqual([]);

  // Ben may not delete what Ann wrote, and is not asked. Ann edits the artifact, so she may delete what Ben wrote.
  expect(await reply("yes", ben)("delete", slug, thread, answer)).toMatchObject({ code: 1, err: expect.stringContaining("does not let you delete") });
  expect(asked).toHaveLength(1);
  expect(await reply("yes")("delete", slug, thread, first)).toMatchObject({ code: 0, out: expect.stringMatching(/^Deleted:\n/) });
  expect(stored.messages.map(row => row.body)).toEqual([null, "Use blue"]);
  server.state.requests = [];
  expect((await comments(server)("delete", slug, thread, first, "--yes", "--json")).value).toMatchObject({ changed: false });
  expect(await comments(server)("edit", slug, thread, first, "x", "--json")).toMatchObject({ code: 1, error: { code: "deleted" } });
  expect(changes(server)).toEqual([]);
});

it("finds a message on a later page, and says when it is not there", async ({ server }) => {
  const { slug, thread, stored } = await fixture(server);
  for (let n = 0; n < 140; n++) stored.messages.push({ ...stored.messages[1], id: "cmsg_more_" + n });
  expect(await comments(server)("edit", slug, thread, "cmsg_more_139", "Last", "--json")).toMatchObject({ code: 0 });
  expect(stored.messages.at(-1)!.body).toBe("Last");
  expect(await comments(server)("edit", slug, thread, "cmsg_none", "x", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("resolve and reopen change each thread on its own", async ({ server }) => {
  const { slug, thread, stored } = await fixture(server), cli = comments(server), other = (await cli("add", slug, "Second", "--json")).value.threadId;
  expect((await cli("resolve", slug, thread, "--json")).value).toEqual({ slug, status: "resolved", threads: [{ id: thread, changed: true }], changed: true });
  server.state.requests = [];
  expect((await cli("resolve", slug, thread, "--json")).value).toMatchObject({ threads: [{ id: thread, changed: false }], changed: false });
  expect(changes(server)).toEqual([]);

  const some = await cli("resolve", slug, "cth_none", thread, other, other, "--json");
  expect(some).toMatchObject({ code: 5, value: { changed: true, threads: [{ id: "cth_none", changed: false, error: { code: "not_found" } }, { id: thread, changed: false }, { id: other, changed: true }] }, error: { code: "partly_done", message: "Threads that failed: 1 of 3." } });
  expect((await cli("reopen", slug, "cth_none", thread)).out.split("\n")).toEqual([expect.stringMatching(/^cth_none  failed: .*not found/), thread + "  open again"]);
  expect(await cli("reopen", slug, "cth_none", "cth_nil", "--json")).toMatchObject({ code: 1, value: { changed: false }, error: { code: "not_found" } });
  expect(await comments(server, ann, { after: atFirst("PATCH", lose) })("resolve", slug, thread, other, "--json")).toMatchObject({ code: 5, value: { changed: null, threads: [{ id: thread, changed: null }, { id: other, changed: false }] } });
  expect(stored.status).toBe("resolved");
  // Ben started the first thread, not the second.
  expect(await comments(server, ben)("reopen", slug, thread, other, "--json")).toMatchObject({ code: 5, value: { threads: [{ changed: true }, { changed: false, error: { code: "forbidden" } }] } });
});

it("react adds an emoji once and takes it back", async ({ server }) => {
  const { slug, thread, first, stored } = await fixture(server), react = (...args: string[]) => comments(server)("react", slug, thread, first, ...args, "--json"), { reactions } = stored.messages[0];
  reactions.push(["account_" + ann, "❤️"]);
  expect((await react("❤")).value).toMatchObject({ changed: false, reacted: true });
  expect((await react("👍", "--remove")).value).toMatchObject({ changed: false, reacted: false });
  expect(changes(server)).toEqual([]);
  expect((await react("👍")).value).toEqual({ slug, threadId: thread, messageId: first, emoji: "👍", reacted: true, changed: true });
  expect((await react("👍", "--remove")).value).toMatchObject({ changed: true });
  stored.messages[0].reactions = [["account_" + ann, "👍"]];
  // Then no reaction is left, which is an empty answer and not a lost one.
  expect(await react("👍", "--remove")).toMatchObject({ code: 0, value: { changed: true } });
  stored.messages[0].reactions = [..."😀😁😂😃😄😅😆😇😈😉😊😋"].map(emoji => ["account_" + ann, emoji]);
  expect(await react("👍")).toMatchObject({ code: 1, error: { code: "too_many_reactions", message: expect.stringContaining("up to 12") } });
  expect(await comments(server, ann, { intercept: method => method === "PUT" ? new Response("[]") : undefined })("react", slug, thread, first, "👍", "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("may have been saved") } });
});

it("says why the operator token, a read-only sign-in and comments that are off cannot write", async ({ server }) => {
  const { c, slug, thread, answer } = await fixture(server), emoji = ["react", slug, thread, answer, "👍"], all = [["add", slug, "x"], ["reply", slug, thread, "x"], ["edit", slug, thread, answer, "x"], ["delete", slug, thread, answer, "--yes"], ["resolve", slug, thread], emoji];
  for (const args of all) expect(await administrator(server, {}, "comments")(...args, "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("operator token has no name") } });
  expect(changes(server)).toEqual([]);
  server.state.silenced.add("account_" + ann);
  for (const args of all) expect(await comments(server)(...args, "--json"), args[0]).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringMatching(/does not let you[^]*may only read/) } });
  server.state.silenced.clear();
  await c.setCommentPolicy(slug, "off");
  for (const args of [all[0], all[1], emoji]) expect(await comments(server, ben)(...args, "--json"), args[0]).toMatchObject({ code: 1, error: { message: expect.stringContaining("Comments may also be off") } });
  await c.setCommentPolicy(slug, "members");
  expect(await comments(server, ben)("add", slug, "x", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("Comments may also be off or limited here") } });
});
