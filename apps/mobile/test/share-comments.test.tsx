import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Copy } from "../src/copies.ts";
import { DataProvider, type CommentServer, type Data, type Version } from "../src/data.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { ArtifactPage } from "../src/screens/artifact.tsx";
import { press } from "./press.ts";

const settle = (ms = 10) => act(() => new Promise(done => setTimeout(done, ms)));
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name && !each.closest("[aria-hidden=true]"));
const sheet = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const field = () => document.querySelector("textarea") as unknown as HTMLTextAreaElement | null;
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const own = { siteId: "report", versionId: "v4", entry: { kind: "main" } } as const, scopeOf = (shareId: string): CommentScope => ({ ...own, entry: { kind: "share", shareId } });
const board = { id: "board-link", site: "report", file: "index.html", name: "Board review" };
const whole = { kind: "document", schemaVersion: 1, filePath: "index.html" } as const, ours = "This link has its own comments. Readers of other links do not see them.";
const gone = "You can’t open this discussion any more";

const line = "There’s a newer version. New comments go there.", way = "Open the newer version";

describe("the comments of a link that somebody shared", () => {
  /** A version that nobody gets any more. */
  let missing: string | undefined;
  /** The version that the link shows, if a newer one has come since then. */
  let newest: string | undefined;
  /** What the server says about the list of versions if it gives none, and about a new copy. */
  let unlisted: "missing" | "unreachable" | "problem", keeps: "missing" | "unreachable" | "problem";
  let root: Root, server: CommentServer, drafts: Draft[], did: string[], versions: Version[] | undefined, ended: boolean, copy: Copy | undefined, cut: boolean, /** Only the comments have ended. */ stays: boolean, goal: Parameters<typeof ArtifactPage>[0]["goal"];
  /** Those of the artifact itself, of "Board review" and of another link. Each has threads of its own: "split", "board-link/split", "other/split". */
  let talks: Map<string, CommentServer>;
  const nameOf = ({ entry }: CommentScope) => entry.kind === "share" ? entry.shareId : "main", idIn = (talk: string, id: string) => talk === "main" ? id : `${talk}/${id}`;
  const split = (id: string) => { const at = id.lastIndexOf("/"); return at < 0 ? ["main", id] as const : [id.slice(0, at), id.slice(at + 1)] as const; };
  const row = (talk: string, { thread, ...rest }: CommentThreadDetail): CommentThreadDetail => ({ ...rest, thread: { ...thread, id: idIn(talk, thread.id) }, space: { ...rest.space, ...(talk === "main" ? own : scopeOf(talk)) } });
  const version = (id: string, current = false): Version => ({ id, number: Number(id.slice(1)), current, official: false, createdAt: 0, own: true });
  const kept = () => drafts.map(({ body, scope }) => `${body} (${nameOf(scope)})`).sort();
  const reply = (body: string, talk: string): Draft => ({ kind: "reply", scope: talk === "main" ? own : scopeOf(talk), threadId: idIn(talk, "split"), body, requestId: null, updatedAt: Date.now() });
  const fresh = (body: string, talk: string): Draft => ({ kind: "create", scope: talk === "main" ? own : scopeOf(talk), anchor: whole, body, requestId: null, updatedAt: Date.now() });

  function Page() {
    return <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {},
      previewAddress: async (_library, _slug, _signal, { version: id = "v5" }) => cut ? { ok: false, reason: "unreachable" } : ended || id === missing ? { ok: false, reason: "missing" } : { ok: true, address: { url: `https://team.example.test/api/preview/${id}~key/`, versionId: id, binding: "b", expiresAt: Date.now() + 1_800_000, uses: [] } },
      readVersions: async () => { did.push("versions"); return versions ? { ok: true, versions } : { ok: false, reason: unlisted }; },
      copies: { ...sampleData.copies, keep: async () => ({ ok: false, reason: keeps }), find: async () => copy, open: () => ({ folder: "one", server: team.baseUrl, path: "/index.html", kept: "{}" }) },
      isGone: async (_library, _slug, _signal, id) => { did.push(`gone ${id}`); return ended && !stays || newest !== undefined && id === "v4"; },
      commentServer: () => server, share: (...link) => { did.push(`share ${link.join(" ")}`); }, openInBrowser: (base, page) => { did.push(`browser ${base}${page}`); } } as Data}>
      <ArtifactPage library={team} slug="a" title="Title of a" kind="folder" version="v4" goal={goal} onCopies={() => {}} onBack={() => {}} onLeave={() => { did.push("leave"); }} />
    </DataProvider>;
  }
  async function comes() {
    await act(async () => {
      webView.told.onLoadStart!({} as never);
      webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
      (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top: "#ffffff", bottom: "#ffffff" } });
    });
    await settle(30);
    if (named("Full screen")) await press(() => named("Full screen"));
  }
  async function open() {
    await act(async () => root.render(<Page />));
    await settle();
    await comes();
  }
  const leave = () => act(async () => root.render(null));
  /** The person swipes the comments away and opens the controls. */
  const controls = async () => { await act(async () => { document.querySelector("[role=dialog]")?.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })); }); await press(() => document.querySelector("[aria-label^='Show controls']")); };
  const menu = async () => { await controls(); await press(() => named("More")); }, list = async () => { await controls(); await press(() => document.querySelector("[aria-label^='Comments']")); await settle(); };
  const turn = (value: string) => act(async () => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await new Promise(done => setTimeout(done, 20)); });

  beforeEach(() => {
    [drafts, did, versions, ended, copy, cut, stays, newest] = [[], [], undefined, false, undefined, false, false, undefined];
    [missing, unlisted, keeps] = [undefined, "missing", "missing"];
    goal = { thread: "board-link/split", message: "split-2", link: board, page: "/notifications/n1", onThere: () => { did.push("there"); }, onGone: () => { did.push("lost"); } };
    talks = new Map(["main", board.id, "other"].map(name => [name, sampleComments()]));
    const at = (scope: CommentScope) => { if (ended) throw refusal(404); return talks.get(nameOf(scope))!; }, of = (id: string) => { const [talk, rest] = split(id); if (ended) throw refusal(404); return [talk, rest, talks.get(talk)!] as const; };
    const sample = sampleComments();
    server = { ...sample, drafts: () => ({ read: () => drafts, write(next) { drafts = next; } }),
      async who() { did.push("who"); if (!versions) throw refusal(403); return sample.who("v4"); },
      async access(scope) { did.push(`access ${nameOf(scope)}`); if (nameOf(scope) === "main" && !versions) throw refusal(404); const access = await at(scope).access(scope); return newest ? { ...access, canCreate: scope.versionId === newest } : access; },
      async list(request, cursor) { const talk = request.query.shareId ?? "main"; did.push(`list ${talk}`); if (newest) return { items: [], nextCursor: null, total: 0, counts: { open: 0, resolved: 0 } }; const page = await at(talk === "main" ? own : scopeOf(talk)).list(request, cursor); return { ...page, items: page.items.map(each => row(talk, each)) }; },
      async thread(id) { const [talk, rest, from] = of(id); if (newest) throw refusal(404); return row(talk, await from.thread(rest)); },
      async create(target, ...rest) { did.push(`create ${nameOf(target.scope)}: ${rest[0].body}${newest ? ` in ${target.scope.versionId}` : ""}`); return row(nameOf(target.scope), await at(target.scope).create(target, ...rest)); },
      async send(target, ...rest) { const { thread } = target.thread, [talk, id, from] = of(thread.id); did.push(`send ${talk}: ${rest[0].body}`); return { ...await from.send({ ...target, thread: { ...target.thread, thread: { ...thread, id } } }, ...rest), threadId: thread.id }; },
      async react(id, ...rest) { const [talk, thread, from] = of(id); did.push(`react ${talk}`); return from.react(thread, ...rest); },
      async people(scope, word) { did.push(`people ${nameOf(scope)}`); return at(scope).people(scope, word); },
      async unread(scope) { did.push(`unread ${nameOf(scope)}`); return at(scope).unread(scope); },
      async markRead(scope, ...rest) { did.push(`read ${nameOf(scope)}`); return at(scope).markRead(scope, ...rest); },
    };
    root = createRoot(document.body.appendChild(document.createElement("main")));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });
  /** Whatever was asked of the server was about this discussion. */
  const talksOf = () => [...new Set(did.flatMap(each => /^(?:access|list|create|send|react|people|unread|read) ([\w-]+)/.exec(each)?.[1] ?? []))];

  it("open at the one that the person came for, and name the link in the thread, by the field and above the list", async () => {
    await open();
    assert.match(sheet(), /Rounded to one decimal is enough\./);
    assert.ok(did.includes("there"));
    assert.ok(sheet().includes("Shared discussion · Board review"));
    assert.equal(field()!.getAttribute("aria-label"), "Reply, Shared discussion · Board review");
    await list();
    assert.ok(sheet().includes(ours) && sheet().includes("Shared discussion · Board review"));
    assert.equal(field()!.getAttribute("aria-label"), "Add a comment, Shared discussion · Board review");
    assert.deepEqual([talksOf(), did.includes("who")], [["board-link"], false]);
  });

  it("have no such words where they are the artifact's own", async () => {
    versions = [version("v4", true)];
    goal = { ...goal!, thread: "split", link: undefined };
    await open();
    assert.match(sheet(), /Rounded to one decimal is enough\./);
    assert.doesNotMatch(sheet(), /Shared discussion/);
    assert.deepEqual([field()!.getAttribute("aria-label"), talksOf()], ["Reply", ["main"]]);
  });

  it("take a reply, a new comment, a name, a reaction and what was read for the readers of that link only", async () => {
    await open();
    await settle(1100);
    await type("Thanks @Jo");
    await settle(400);
    await type("Thanks all");
    await press(() => named("Send"));
    await press(() => document.querySelector<HTMLElement>("[role=dialog] [aria-label^='👍']"));
    await list();
    await type("A new one");
    await press(() => named("Send"));
    for (const each of ["send board-link: Thanks all", "react board-link", "create board-link: A new one", "people board-link", "read board-link", "unread board-link", "list board-link"]) assert.ok(did.includes(each), `${each} in ${did.join(", ")}`);
    assert.deepEqual([talksOf(), (await talks.get("main")!.thread("split")).messages.items.length], [["board-link"], 3]);
  });

  it("show nothing that was begun elsewhere, and leave it as it is", async () => {
    drafts = [reply("Own reply", "main"), fresh("Own comment", "main"), reply("Other reply", "other"), fresh("Other comment", "other"), reply("Board reply", board.id)];
    const before = kept();
    await open();
    assert.equal(field()!.value, "Board reply");
    await type("Board reply, longer");
    await leave();
    assert.deepEqual(kept(), before.map(each => each.replace("Board reply", "Board reply, longer")));
    goal = { ...goal!, thread: "none", message: "none" };
    await open();
    await list();
    assert.deepEqual([[...document.querySelectorAll("[aria-label^='Draft, ']")].map(each => each.getAttribute("aria-label")), field()!.value], [["Draft, Board reply, longer"], ""]);
    await type("Board comment");
    await press(() => named("Discard draft, Board reply, longer"));
    await press(() => [...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")].find(each => each.textContent === "Discard"));
    await leave();
    assert.deepEqual(kept(), ["Board comment (board-link)", "Other comment (other)", "Other reply (other)", "Own comment (main)", "Own reply (main)"]);
  });

  it("are not begun on in the artifact's own ones either", async () => {
    versions = [version("v4", true)];
    drafts = [reply("Board reply", board.id), fresh("Board comment", board.id), fresh("Own comment", "main")];
    goal = undefined;
    await open();
    await list();
    assert.deepEqual([field()!.value, document.querySelector("[aria-label=Drafts]"), talksOf()], ["Own comment", null, ["main"]]);
    await type("Own comment, longer");
    await leave();
    assert.deepEqual(kept(), ["Board comment (board-link)", "Board reply (board-link)", "Own comment, longer (main)"]);
  });

  it("are not opened from another discussion, whatever the server gives", async () => {
    for (const thread of ["split", "other/split"]) {
      goal = { ...goal!, thread };
      await open();
      assert.ok(sheet().includes(gone), thread);
      assert.doesNotMatch(sheet(), /Rounded to one decimal/);
      await leave();
    }
  });

  it("go at once when the server says no, and only the person's own text stays, to be copied or thrown away", async () => {
    await open();
    await type("Not sent yet");
    ended = stays = true;
    await press(() => named("Send"));
    await settle(30);
    assert.ok(sheet().includes(gone));
    assert.doesNotMatch(sheet(), /Rounded to one decimal|Board review/);
    assert.match(sheet(), /DraftNot sent yet/);
    assert.deepEqual([kept(), field(), did.includes("lost")], [["Not sent yet (board-link)"], null, true]);
    await press(() => named("Discard draft, Not sent yet"));
    await press(() => [...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")].find(each => each.textContent === "Discard"));
    assert.deepEqual([kept(), sheet().includes("Not sent yet")], [[], false]);
  });

  it("go with their page too when it is not there any more, and the text stays", async () => {
    await open();
    await type("Not sent yet");
    await turn("hidden");
    ended = true;
    await turn("visible");
    await settle(30);
    assert.ok(did.includes("gone v4"));
    assert.match(readable(), /This artifact isn’t here.*DraftNot sent yet/s);
    assert.doesNotMatch(document.body.textContent!, /Rounded to one decimal/);
    assert.deepEqual(kept(), ["Not sent yet (board-link)"]);
  });

  it("offer a guest of the link nothing that needs more than the link, and lead to the browser by the notice", async () => {
    await open();
    await menu();
    assert.deepEqual([named("Keep offline"), named("Versions"), named("Share")], [undefined, undefined, undefined]);
    await press(() => named("Open in browser"));
    assert.equal(did.at(-1), `browser ${team.baseUrl}/notifications/n1`);
  });

  const offered = () => ["Keep offline", "Versions", "Share"].filter(named);
  /** The menu with all that a person's own access gives, and then that ends. The link goes on. */
  const ends = async () => {
    versions = [version("v5", true), version("v4")];
    await open();
    await menu();
    assert.deepEqual(offered(), ["Keep offline", "Versions", "Share"]);
    [versions, missing] = [undefined, "v5"];
    did.length = 0;
  };
  for (const [what, tap] of [
    ["a copy", () => press(() => named("Keep offline"))],
    ["another version", async () => { await press(() => named("Close the menu")); await press(() => named("Open the latest version")); }],
  ] as const) it(`take what needs the person's own access away once the server refuses ${what}, and leave the page`, async () => {
    await ends();
    await tap();
    await settle();
    assert.ok(did.includes("versions") && did.includes("gone v4"));
    await menu();
    assert.deepEqual([offered(), named("Open in browser") !== undefined, document.querySelector("iframe") !== null], [[], true, true]);
  });

  it("leave it there if the server is only away or in trouble", async () => {
    for (const reason of ["unreachable", "problem"] as const) {
      await ends();
      [keeps, unlisted] = [reason, reason];
      await press(() => named("Keep offline"));
      await settle();
      assert.deepEqual(did.filter(each => each !== "versions" && !/^(access|unread|list|read)/.test(each)), []);
      await menu();
      assert.deepEqual(offered(), ["Keep offline", "Versions", "Share"]);
      await leave();
    }
  });

  it("have the server asked about the artifact itself once the page is gone, if the phone keeps a copy of it", async () => {
    for (const has of [true, false]) {
      copy = has ? { account: team.id, name: "one", slug: "a", title: "Title of a", kind: "folder", version: "v3", uses: [], person: "alex", size: 10, keptAt: 0 } : undefined;
      ended = false;
      await open();
      did.length = 0;
      ended = true;
      await turn("hidden");
      await turn("visible");
      await settle();
      assert.match(readable(), /This artifact isn’t here/);
      assert.deepEqual(did.filter(each => each.startsWith("gone")), has ? ["gone v4", "gone undefined"] : ["gone v4"]);
      await leave();
    }
  });

  it("leave everything as it is for who may open the artifact anyway, and stay with their version", async () => {
    versions = [version("v5", true), version("v4")];
    await open();
    await menu();
    assert.ok(named("Keep offline") && named("Versions") && named("Share"));
    await press(() => named("Close the menu"));
    did.length = 0;
    await press(() => named("Open the latest version"));
    await comes();
    await list();
    assert.doesNotMatch(sheet(), /Shared discussion|This link has/);
    assert.deepEqual([talksOf(), field()!.getAttribute("aria-label")], [["main"], "Add a comment"]);
  });

  it("do not come back after another version, and what the person began in the artifact's own ones goes on there", async () => {
    versions = [version("v5", true), version("v4")];
    drafts = [{ ...fresh("About the chart", "main"), anchor: { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "#chart", quote: { exact: "Net revenue" }, viewport: { width: 390, height: 700 } } }];
    await open();
    await controls();
    did.length = 0;
    await press(() => named("Open the latest version"));
    await comes();
    await list();
    await press(() => document.querySelector("[aria-label^='Draft, About the chart']"));
    await comes();
    assert.match(webView.told.source && "uri" in webView.told.source ? webView.told.source.uri! : "", /preview\/v4~key/);
    assert.deepEqual([field()!.value, field()!.getAttribute("aria-label"), sheet().includes("Shared discussion")], ["About the chart", "Add a comment, Net revenue", false]);
    await press(() => named("Send"));
    assert.ok(did.includes("create main: About the chart"), did.join(", "));
    assert.deepEqual([talksOf(), kept()], [["main"], []]);
  });

  it("do not come back when the person chooses their version again, and then the page is asked about like any other", async () => {
    versions = [version("v5", true), version("v4")];
    await open();
    await controls();
    did.length = 0;
    await press(() => named("Open the latest version"));
    await comes();
    await press(() => document.querySelector("[aria-label^='Show controls']"));
    await press(() => named("More"));
    await press(() => named("Versions"));
    await press(() => [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=dialog] [role=button]")].find(each => /(?:^|\D)4(?:\D|$)/.test(each.getAttribute("aria-label") ?? each.textContent!)));
    await comes();
    assert.match(webView.told.source && "uri" in webView.told.source ? webView.told.source.uri! : "", /preview\/v4~key/);
    await list();
    assert.deepEqual([talksOf(), field()!.getAttribute("aria-label"), sheet().includes("Shared discussion")], [["main"], "Add a comment", false]);
    ended = true;
    await turn("hidden");
    await turn("visible");
    await settle(30);
    assert.ok(did.includes("gone undefined"), did.join(", "));
    assert.match(readable(), /This artifact isn’t here/);
  });

  it("take their page along at once when the server says no to them, if that has gone too", async () => {
    await open();
    await type("Not sent yet");
    did.length = 0;
    ended = true;
    await press(() => named("Send"));
    await settle(30);
    assert.deepEqual(did.filter(each => each.startsWith("gone")), ["gone v4"]);
    assert.match(readable(), /This artifact isn’t here.*DraftNot sent yet/s);
  });

  const again = async () => { await turn("hidden"); await turn("visible"); await settle(30); }, canSend = () => named("Send")?.getAttribute("aria-disabled") !== "true" && !(named("Send") as HTMLButtonElement | undefined)?.disabled;

  it("stay open when a newer version comes, and one tap goes on with the text there, for the same readers", async () => {
    await open();
    await list();
    await type("Why is Bas");
    newest = "v5";
    await again();
    assert.ok(did.includes("gone v4") && sheet().includes(line), readable());
    assert.deepEqual([field()!.value, canSend()], ["Why is Bas", false]);
    await type("Why is Basic 38");
    await press(() => named(way));
    await comes();
    assert.deepEqual([field()!.value, canSend(), sheet().includes(line), field()!.getAttribute("aria-label")], ["Why is Basic 38", true, false, "Add a comment, Shared discussion · Board review"]);
    await press(() => named("Send"));
    assert.ok(did.includes("create board-link: Why is Basic 38 in v5"), did.join(", "));
    assert.deepEqual([talksOf(), kept()], [["board-link"], []]);
  });

  it("keep a text for an old thread, and say that it cannot go there any more", async () => {
    await open();
    await type("Yes, one is en");
    newest = "v5";
    await again();
    assert.ok(sheet().includes("There’s a newer version. Replies can’t go to this thread any more."), sheet());
    assert.deepEqual([field()!.value, canSend(), kept()], ["Yes, one is en", false, ["Yes, one is en (board-link)"]]);
  });

  it("take a text with pictures along without them", async () => {
    drafts = [{ ...fresh("See this", board.id), attachments: [{ id: "p1", name: "a.png", mimeType: "image/png", byteSize: 1, width: 1, height: 1 }] }];
    await open();
    await list();
    newest = "v5";
    await again();
    await press(() => named(way));
    await comes();
    await press(() => document.querySelector("[aria-label^='Draft, See this']"));
    assert.ok(sheet().includes("Add its pictures again."), sheet());
    await press(() => named("Send"));
    assert.ok(did.includes("create board-link: See this in v5"), did.join(", "));
  });

  it("end in the newer version too when the link ends, and never turn into the artifact's own ones under a text", async () => {
    await open();
    await list();
    newest = "v5";
    await again();
    await press(() => named(way));
    await comes();
    await type("Not sent yet");
    ended = true;
    await press(() => named("Send"));
    await settle(30);
    assert.match(readable(), /This artifact isn’t here.*DraftNot sent yet/s);
    assert.deepEqual([talksOf(), kept()], [["board-link"], ["Not sent yet (board-link)"]]);
  });

  for (const [what, isOpen] of [["go on with it", true], ["give way to the artifact's own ones if the link does not open it", false]] as const) it(`when a page that is gone brings the newest version by itself: ${what}`, async () => {
    versions = [version("v5", true)];
    await open();
    await controls();
    const { access } = server;
    server = { ...server, access: async scope => { if (!isOpen && nameOf(scope) !== "main") throw refusal(404); return access(scope); } };
    missing = "v4";
    newest = "v5";
    await act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode: 404 } } as never); });
    await settle(30);
    await comes();
    await list();
    assert.equal(field()!.getAttribute("aria-label"), isOpen ? "Add a comment, Shared discussion · Board review" : "Add a comment", readable());
  });

  for (const [whose, link] of [["the artifact's own", undefined], ["a link's", board]] as const) it(`wait while the phone shows its own copy without a connection, and open with the server's page: ${whose}`, async () => {
    versions = [version("v4", true)];
    if (!link) goal = { ...goal!, thread: "split", link };
    copy = { account: team.id, name: "one", slug: "a", title: "Title of a", kind: "folder", version: "v4", number: 4, uses: [], person: "alex", size: 1, keptAt: 0 };
    cut = true;
    await open();
    assert.deepEqual([sheet(), document.querySelector("[aria-label^='Show controls']") !== null, did], ["", true, []]);
    assert.match(readable(), /Offline · v4/);
    cut = false;
    await turn("hidden");
    await turn("visible");
    assert.equal(sheet(), "");
    await press(() => document.querySelector("[aria-label^='Show controls']"));
    await press(() => named("More"));
    await press(() => named(`Open from ${team.name}`));
    await comes();
    assert.match(sheet(), /Rounded to one decimal is enough\./);
    assert.deepEqual([talksOf(), did.includes("there")], [[link ? link.id : "main"], true]);
  });
});
