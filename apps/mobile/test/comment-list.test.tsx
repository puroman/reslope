import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { act, Fragment, StrictMode, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LayoutChangeEvent } from "react-native";
import { DataProvider, type CommentServer, type Data } from "../src/data.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { Comments, type Goal } from "../src/screens/comment-list.tsx";
import { hold } from "../src/screens/comment-thread.tsx";
import { CommentText } from "../src/screens/comment-text.tsx";
import { useComments } from "../src/screens/comments.ts";
import { isInSight, useSights } from "../src/screens/sights.ts";
import { press } from "./press.ts";

const settle = () => act(() => new Promise(done => setTimeout(done, 10)));
const button = (name: string) => [...document.querySelectorAll("button, [role=button], [role=switch]")].find(each => [each.textContent, each.getAttribute("aria-label")].includes(name));
const sheet = () => document.querySelector("[role=dialog]")?.textContent ?? "";
/** What a screen reader says of each comment. */
const rows = () => [...document.querySelectorAll("[role=dialog] [aria-label*=', ']")].map(row => row.getAttribute("aria-label")!);

let root: Root, show: (open: boolean) => void, askUnread: () => void, refresh: () => void;
/** The comment that a notification leads to, and what came of it. */
let goal: Goal | undefined, went: string[] = [];
function Page({ library = team }) {
  const comments = useComments(library, "q3-revenue-review", "v4"), [open, setOpen] = useState(true);
  useEffect(() => { show = setOpen; askUnread = comments.unread.poll.soon; refresh = () => void comments.now().open!.refresh(); }, [comments]);
  return <Comments library={library} comments={comments} open={open} goal={open ? goal : undefined} onLeave={() => went.push("left")} onClose={() => { goal = undefined; setOpen(false); }} />;
}
const opened: string[] = [];
/** Settled when the browser over the app is closed. */
let browser: Promise<void> | undefined;
async function open(server: CommentServer = sampleComments(), connect = (_: AbortSignal) => server, Mode = Fragment) {
  const data = { ...sampleData, openLink: async (address: string) => { opened.push(address); await browser; }, commentServer: (_library: unknown, _slug: string, signal: AbortSignal) => connect(signal) } as unknown as Data;
  await act(async () => root.render(<Mode><DataProvider value={data}><Page /></DataProvider></Mode>));
  await settle();
}
const change = (list: CommentServer["list"]): CommentServer => ({ ...sampleComments(), list });
async function turn(value: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { value, configurable: true });
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
}
/** The app was away, and what it shows asks again. */
async function comeBack() {
  await turn("hidden");
  await turn("visible");
  await settle();
}
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });

beforeEach(() => { goal = undefined; went = []; root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens a thread from a browser link without a notification or a particular reply", async () => {
  goal = { thread: "split" };
  await open();
  assert.match(sheet(), /Rounded to one decimal is enough/);
  assert.deepEqual(went, []);
});

describe("the comment that a notification leads to", () => {
  const come = (thread: string, message: string) => { goal = { thread, message, onThere: () => went.push("there"), onGone: () => went.push("gone") }; };

  it("opens in its thread, and the arrow leads back to the notifications", async () => {
    come("split", "split-2");
    await open();
    assert.match(sheet(), /Rounded to one decimal is enough/);
    assert.ok(!sheet().includes("Vienna"));
    assert.deepEqual(went, ["there"]);
    assert.deepEqual([...document.querySelectorAll('[aria-selected="true"]:not([role=button])')].map(row => row.getAttribute("aria-label")), ["Priya Nair, 40 minutes ago"]);
    await press(() => button("Back"));
    assert.deepEqual(went, ["there", "left"]);
  });

  it("comes into sight, but not before the phone has placed it", async () => {
    const before = viewSize, scrolled = () => [...document.querySelectorAll("*")].map(({ scrollTop }) => scrollTop).filter(Boolean);
    const frames: (() => void)[] = [], frame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = run => frames.push(() => run(0));
    viewSize = { ...before, y: 500 };
    try {
      come("split", "split-2");
      await open();
      assert.deepEqual(scrolled(), []);
      for (const run of frames) run();
      assert.deepEqual(scrolled(), [440]);
    } finally { viewSize = before; globalThis.requestAnimationFrame = frame; }
  });

  it("opens also where the list has not got it: resolved, or a later reply", async () => {
    come("plan", "plan-1");
    await open();
    assert.match(sheet(), /the approved one from March/);
    assert.ok(button("Reopen"));
    come("long", "long-3");
    await act(async () => root.render(null));
    await open(sampleComments("long"));
    assert.match(sheet(), /The first one\./);
    assert.deepEqual(went, ["there", "there"]);
  });

  it("stays current in its thread also if that is resolved", async () => {
    const asked: unknown[] = [];
    come("plan", "plan-1");
    await open(change(async (...which) => { asked.push(which); return sampleComments().list(...which); }));
    const before = asked.length;
    await comeBack();
    assert.match(JSON.stringify(asked.slice(before)), /resolved/);
  });

  it("counts as there only once it is on the page", async () => {
    let answers = false;
    const sample = sampleComments("long");
    come("long", "long-3");
    await open({ ...sample, thread: async id => { if (!answers) throw new Error("No route"); return sample.thread(id); }, replies: async (...asked) => { if (!answers) throw new Error("No route"); return sample.replies(...asked); } });
    assert.match(sheet(), /Team can’t be reached/);
    assert.equal(button("Filter"), undefined);
    assert.deepEqual(went, []);
    answers = true;
    await press(() => button("Try again"));
    assert.deepEqual([sheet().includes("The first one."), went], [true, ["there"]]);
  });

  it("says that it is gone, or that the person may not read it", async () => {
    let no = refusal(404);
    const server = { ...sampleComments(), thread: async () => { throw no; } };
    come("split", "split-2");
    await open(server);
    assert.match(sheet(), /You can’t open this discussion any more/);
    await act(async () => root.render(null));
    no = refusal(403);
    await open(server);
    assert.match(sheet(), /You can’t read these comments/);
    assert.deepEqual(went, ["gone"]);
  });

  it("says that it is gone also if the thread goes while its replies load, or later", async () => {
    const sample = sampleComments("long");
    let isGone = false;
    const thread: CommentServer["thread"] = async id => { if (isGone) throw refusal(404); return sample.thread(id); };
    come("long", "long-3");
    await open({ ...sample, thread, replies: async () => { isGone = true; throw refusal(404); } });
    assert.match(sheet(), /You can’t open this discussion any more/);
    assert.deepEqual(went, ["gone"]);
    await act(async () => root.render(null));
    isGone = false;
    await open({ ...sample, thread, list: async () => ({ items: [], nextCursor: null }) });
    assert.match(sheet(), /The first one\./);
    isGone = true;
    await comeBack();
    assert.match(sheet(), /You can’t open this discussion any more/);
    assert.deepEqual(went, ["gone", "there", "gone"]);
  });

  it("is not there for the person while the app is away", async () => {
    const sample = sampleComments(), late = Promise.withResolvers<CommentThreadDetail>();
    come("split", "split-2");
    await open({ ...sample, thread: () => late.promise });
    await turn("hidden");
    late.resolve(await sample.thread("split"));
    await settle();
    assert.deepEqual(went, []);
    await turn("visible");
    await settle();
    assert.deepEqual(went, ["there"]);
  });

  for (const when of ["before", "after"]) it(`goes on loading if the network cut it off while the app was away, and said so ${when} it was back`, async () => {
    const sample = sampleComments("long"), late = Promise.withResolvers<never>(), again = Promise.withResolvers<void>();
    let calls = 0;
    come("long", "long-3");
    await open({ ...sample, replies: async (...asked) => { if (++calls === 1) return late.promise; await again.promise; return sample.replies(...asked); } });
    await turn("hidden");
    // The list is there again before that.
    if (when === "after") { await turn("visible"); await settle(); }
    late.reject(new Error("Offline"));
    await settle();
    assert.equal(calls > 1, when === "after");
    if (when === "before") await turn("visible");
    await settle();
    assert.deepEqual([calls > 1, went, sheet().includes("Some replies didn’t load")], [true, [], false]);
    again.resolve();
    await settle();
    assert.deepEqual(went, ["there"]);
  });

  it("leaves a comment alone that was begun in another version", async () => {
    const sample = sampleComments(), store = sample.drafts("alex", "report"), late = Promise.withResolvers<CommentThreadDetail>();
    const begun = { kind: "create" as const, scope: { siteId: "report", versionId: "v5", entry: { kind: "main" as const } }, body: "Check this spike", requestId: null, updatedAt: 1, anchor: { kind: "html" as const, schemaVersion: 1 as const, selector: "#chart", quote: { exact: "Net revenue" }, viewport: { width: 390, height: 700 }, filePath: "index.html" } };
    store.write([begun]);
    come("split", "split-2");
    await open({ ...sample, thread: () => late.promise });
    late.resolve(await sample.thread("split"));
    await settle();
    assert.deepEqual(went, ["there"]);
    await act(async () => show(false));
    await settle();
    await act(async () => root.render(null));
    assert.deepEqual(store.read(), [begun]);
  });

  it("is found also if the app was away before its answer came", async () => {
    const sample = sampleComments();
    let who = () => new Promise<never>(() => {}) as ReturnType<CommentServer["who"]>;
    come("split", "split-2");
    await open({ ...sample, who: version => who() ?? sample.who(version) });
    who = () => sample.who("v4");
    await comeBack();
    assert.match(sheet(), /Rounded to one decimal is enough/);
  });

  it("is left with its thread: the next time the comments start with the list", async () => {
    come("split", "split-2");
    await open();
    await press(() => button("Resolve"));
    assert.equal(rows().length, 3);
    await press(() => button("Close"));
    await act(async () => show(true));
    await settle();
    assert.deepEqual([rows().length, went], [3, ["there"]]);
  });
});

describe("the sheet with comments", () => {
  it("lists the open ones with their place, what is unread and how many replies there are", async () => {
    await open();
    assert.match(sheet(), /^.*Comments4/);
    assert.deepEqual(rows(), [
      "Sam Okafor, 25 minutes ago, Unread, Central Europe, @Alex does this include the Vienna office?",
      "Priya Nair, 2 hours ago, Unread, Net revenue closed at $4.82M, Can we split expansion from new business here? The board will ask which one moved., 2 replies",
      "Jonas Weber, 1 day ago, Can this go to the board on Friday? If so, let’s settle the open numbers first.",
      "Mei Tanaka, 1 day ago, 41 days, The approval step alone is nine of these days., 1 reply",
    ]);
    assert.ok([...document.querySelectorAll("[role=dialog] *")].some(({ textContent }) => textContent === "@Alex"), "the person named in it is set apart");
  });

  it("shows the resolved ones below on demand, until it is closed", async () => {
    await open();
    assert.equal(button("Show resolved (2)")!.getAttribute("aria-checked"), "false");
    await press(() => button("Show resolved (2)"));
    assert.equal(button("Show resolved (2)")!.getAttribute("aria-checked"), "true");
    assert.ok(sheet().includes("Resolved"));
    assert.deepEqual(rows().slice(4).map(row => row.split(", ")[0]), ["Lena Fischer", "Priya Nair"]);
    await press(() => button("Close"));
    assert.equal(sheet(), "");
    await act(async () => show(true));
    await settle();
    assert.equal(rows().length, 4);
    assert.equal(button("Show resolved (2)")!.getAttribute("aria-checked"), "false");
  });

  it("says that there are none, or none that are open", async () => {
    await open(sampleComments("none"));
    assert.match(sheet(), /No comments yet/);
    assert.equal(button("Show resolved (0)"), undefined);
    const sample = sampleComments();
    await open(change(async request => request.query.status === "open" ? { items: [], nextCursor: null, counts: { open: 0, resolved: 2 } } : sample.list(request)));
    assert.match(sheet(), /No open comments/);
    await press(() => button("Show resolved (2)"));
    assert.ok(!sheet().includes("No open comments"));
    assert.equal(rows().length, 2);
  });

  it("offers the resolved ones without a number if the server does not count", async () => {
    const sample = sampleComments();
    await open(change(async request => ({ ...await sample.list(request), counts: undefined })));
    assert.match(sheet(), /Comments4/);
    assert.ok(button("Show resolved"));
  });

  it("waits, and says why there is no list", async () => {
    await open(change(() => new Promise(() => {})));
    assert.ok(document.querySelector("[aria-label='Loading…']"));
    let cause: unknown = new Error("No route");
    const sample = sampleComments();
    await open(change(async request => { if (cause) throw cause; return sample.list(request); }));
    assert.match(sheet(), /Team can’t be reached/);
    cause = refusal(502);
    await press(() => button("Try again"));
    assert.match(sheet(), /The comments didn’t load/);
    cause = undefined;
    await press(() => button("Try again"));
    assert.equal(rows().length, 4);
    for (const no of [{ ...sample, access: async () => { throw refusal(403); } }, change(async () => { throw refusal(403); })]) {
      await open(no);
      assert.match(sheet(), /You can’t read these comments/);
      assert.ok(!sheet().includes("Comments4"));
    }
  });

  it("says so when the person may not read them any more", async () => {
    const sample = sampleComments();
    let canRead = true;
    await open({ ...sample, access: async scope => ({ ...await sample.access(scope), canRead }) });
    assert.equal(rows().length, 4);
    await act(async () => show(false));
    canRead = false;
    await act(async () => show(true));
    await settle();
    assert.match(sheet(), /You can’t read these comments/);
    assert.equal(rows().length, 0);
  });

  it("hides them while it is open whether the person may still read them", async () => {
    const sample = sampleComments();
    let refuses = false;
    await open({ ...sample, unread: async scope => { if (refuses) throw refusal(404); return sample.unread(scope); } });
    assert.equal(rows().length, 4);
    refuses = true;
    await act(async () => askUnread());
    await settle();
    assert.equal(rows().length, 0);
    assert.ok(document.querySelector("[aria-label='Loading…']"));
    assert.ok(!sheet().includes("Comments4"));
  });

  it("keeps its rows when the app was away, and offers what is new", async () => {
    const sample = sampleComments();
    let from = 1;
    await open(change(async request => { const page = await sample.list(request); return { ...page, items: page.items.slice(from) }; }));
    const before = rows();
    from = 0;
    await comeBack();
    assert.deepEqual(rows(), before);
    await press(() => button("1 new comment"));
    assert.equal(rows().length, 4);
  });

  it("says why there is nothing if the first question fails, and asks again at once", async () => {
    const sample = sampleComments();
    for (const first of ["who", "access"] as const) {
      let cause: unknown = new Error("No route");
      const answer = sample[first] as (...given: unknown[]) => Promise<never>;
      await open({ ...sample, [first]: async (...given: unknown[]) => { if (cause) throw cause; return answer(...given); } });
      assert.match(sheet(), /Team can’t be reached/);
      cause = refusal(502);
      await press(() => button("Try again"));
      assert.match(sheet(), /The comments didn’t load/);
      cause = undefined;
      await press(() => button("Try again"));
      assert.equal(rows().length, 4);
      cause = refusal(403);
      await open({ ...sample, [first]: async () => { throw cause; } });
      assert.match(sheet(), /You can’t read these comments/);
    }
  });

  it("works when React runs its effects twice", async () => {
    let signal: AbortSignal;
    const sample = sampleComments();
    await open(sample, given => {
      signal = given;
      return { ...sample, who: async version => { given.throwIfAborted(); return sample.who(version); } };
    }, StrictMode);
    assert.equal(rows().length, 4);
    await act(async () => root.render(null));
    assert.ok(signal!.aborted);
  });

  it("drops both lists for good once the server refuses one of them", async () => {
    const sample = sampleComments();
    let canRead = true, offline = false;
    await open({ ...sample, async access(scope) { if (offline) throw new Error("No route"); return { ...await sample.access(scope), canRead }; } });
    canRead = false;
    await press(() => button("Show resolved (2)"));
    offline = true;
    for (const again of [true, false]) {
      assert.match(sheet(), /^CommentsYou can’t read these comments/);
      assert.equal(rows().length, 0);
      if (!again) break;
      await act(async () => show(false));
      await act(async () => show(true));
      await settle();
    }
  });

  it("shows a thread among the resolved ones when somebody resolves it meanwhile", async () => {
    const sample = sampleComments();
    await open({ ...sample, list: async request => structuredClone(await sample.list(request)), thread: async id => structuredClone(await sample.thread(id)) });
    await press(() => button("Show resolved (2)"));
    (await sample.thread("vienna")).thread.resolution = { status: "resolved", resolvedAt: Date.now(), resolvedBy: "alex" };
    await comeBack();
    assert.deepEqual(rows().map(row => row.split(",")[0]), ["Priya Nair", "Jonas Weber", "Mei Tanaka", "Sam Okafor", "Lena Fischer", "Priya Nair"]);
    assert.ok(!sheet().includes("new comment"));
    for (const { thread } of (await sample.list({ everyDiscussion: false, query: {} })).items) thread.resolution = { status: "open" };
    await comeBack();
    await press(() => button("3 new comments"));
    assert.equal(rows().length, 6);
    assert.ok(!sheet().endsWith("Resolved"));
  });

  it("draws an empty list anew when a comment arrives, also after that has failed", async () => {
    let now = sampleComments("none"), asked = 0;
    await open(change(async request => { asked++; return now.list(request); }));
    assert.match(sheet(), /No comments yet/);
    const page = await sampleComments().list({ everyDiscussion: false, query: { status: "open" } });
    now = change(async () => { if (asked === 3) throw new Error("No route"); return page; });
    await comeBack();
    assert.equal(asked, 3);
    assert.match(sheet(), /Comments4Some comments didn’t load\.Try again$/);
    await comeBack();
    assert.equal(rows().length, 4);
    assert.ok(!sheet().includes("No comments yet"));
  });

  it("says that there are none, and no more, if none are left in both lists", async () => {
    for (const counts of [false, true]) {
      let now = sampleComments();
      await open({ ...now, list: async request => ({ ...await now.list(request), ...(!counts && { counts: undefined }) }), thread: async () => { throw refusal(404); } });
      await press(() => button(counts ? "Show resolved (2)" : "Show resolved"));
      assert.equal(rows().length, 6);
      now = sampleComments("none");
      await comeBack();
      assert.match(sheet(), /CommentsNo comments yet$/);
    }
  });

  it("tells the reader's own ones from those of somebody who is called You", async () => {
    const page = await sampleComments().list({ everyDiscussion: false, query: { status: "open" } }), [own, other] = page.items.slice(2).map(({ messages }) => messages.items[0]!);
    Object.assign(own!, { authorUserId: "alex", authorDisplayName: "Alex Morgan" });
    other!.authorDisplayName = "You";
    await open(change(async () => page));
    assert.match(rows()[2]!, /^Alex Morgan \(you\), 1 day ago/);
    assert.match(rows()[3]!, /^You, 1 day ago/);
    assert.match(sheet(), /AAlex Morgan\(you\)1d.*YYou1d/);
  });

  it("writes no word twice if two mentions overlap", async () => {
    const page = await sampleComments().list({ everyDiscussion: false, query: { status: "open" } }), [first] = page.items[0]!.messages.items;
    const mention = (label: string, start: number, end: number) => ({ userId: label, label, start, end });
    first!.content = { state: "visible", format: "lightweight", body: "Ask `@Al @Bo!` now", mentions: [mention("Al @Bo", 5, 4), mention("Bo", 9, 12)] };
    await open(change(async () => page));
    assert.match(sheet(), /Ask @Al @Bo! now/);
  });

  it("brings the rest on demand, and keeps what is there if that fails", async () => {
    const sample = sampleComments();
    let fails = true;
    await open(change(async (request, cursor) => {
      const { items, ...page } = await sample.list(request);
      if (cursor && fails) throw new Error("No route");
      return cursor ? { ...page, items: items.slice(2) } : { ...page, items: items.slice(0, 2), nextCursor: "2" };
    }));
    assert.equal(rows().length, 2);
    await press(() => button("Load more comments"));
    assert.equal(rows().length, 2);
    fails = false;
    await press(() => button("Some comments didn’t load.Try again"));
    assert.equal(rows().length, 4);
    assert.equal(button("Load more comments"), undefined);
  });

  it("has what is new when it opens again", async () => {
    const sample = sampleComments();
    let from = 1;
    await open(change(async request => { const page = await sample.list(request); return { ...page, items: page.items.slice(from) }; }));
    assert.equal(rows().length, 3);
    await act(async () => show(false));
    from = 0;
    await act(async () => show(true));
    await settle();
    assert.equal(rows().length, 4);
  });

  it("shows what a comment says without its marks, and what it is without a text", async () => {
    await open(sampleComments("long"));
    const [long, , marks, picture, deleted] = rows();
    assert.match(long!, /^Maximiliane-Charlotte von Hohenberg-Wittelsbach, /);
    assert.match(marks!, /@Alex see the plan and run total\(q3\) again\.$/);
    assert.match(picture!, /41 days, 2 pictures$/);
    assert.match(deleted!, /This comment was deleted\., 1 reply$/);
    assert.equal(document.querySelectorAll("[role=dialog] a, [role=dialog] img").length, 0);
  });

  it("names what it does not know", async () => {
    const sample = sampleComments(), { items } = await sample.list({ everyDiscussion: false, query: { status: "open" } });
    const base = { schemaVersion: 1, filePath: "a.pdf" } as const, region = { kind: "point", point: { x: 0, y: 0 } } as const;
    const altered = (at: number, author: string | null, anchor: CommentThreadDetail["thread"]["anchor"], also: Partial<CommentThreadDetail["messages"]> = {}): CommentThreadDetail => {
      const row = items[at]!;
      return { ...row, thread: { ...row.thread, anchor, context: undefined as never }, messages: { ...row.messages, ...also, items: row.messages.items.map(each => ({ ...each, authorUserId: author ?? "someone", authorDisplayName: null })) } };
    };
    await open(change(async () => ({ nextCursor: null, items: [
      altered(0, null, { ...base, kind: "pdf", page: 7, region }), altered(1, "alex", { ...base, kind: "image", region }, { nextCursor: "more" }),
    ] })));
    assert.match(rows()[0]!, /^Participant, 25 minutes ago, Unread, Page 7, /);
    assert.match(rows()[1]!, /^Participant \(you\), 2 hours ago, Unread, Part of the page, .*, 2\+ replies$/);
  });
});

describe("a thread in the sheet", () => {
  const row = (name: string) => [...document.querySelectorAll("[role=dialog] [role=button]")].find(each => each.getAttribute("aria-label")?.startsWith(name));
  const look = () => act(() => new Promise(done => setTimeout(done, 450)));

  it("opens from its row with all that was said, and goes back to the list", async () => {
    await open();
    await press(() => row("Priya Nair"));
    assert.match(sheet(), /Net revenue closed at \$4\.82M.*Can we split expansion.*Alex Morgan\(you\)1h.*Yes\. I will put both numbers in this line\..*@Alex thanks\./);
    assert.equal(button("Show resolved (2)"), undefined);
    assert.ok(document.querySelector("[aria-label='Priya Nair, 40 minutes ago']"));
    await press(() => button("Back to comments"));
    assert.ok(!sheet().includes("Yes. I will put"));
    assert.ok(button("Show resolved (2)"));
    assert.equal(rows().length, 4);
  });

  it("says who resolved it", async () => {
    await open();
    await press(() => button("Show resolved (2)"));
    await press(() => row("Lena Fischer"));
    assert.match(sheet(), /Done in version 3\..*Resolved by you · 2d/);
    await press(() => button("Back to comments"));
    await press(() => row("Priya Nair, 6 days"));
    assert.match(sheet(), /Resolved by Priya Nair · 5d/);
  });

  it("is resolved, which closes it, and opened again by who may do that", async () => {
    await open();
    await press(() => button("Show resolved (2)"));
    await press(() => row("Priya Nair"));
    await press(() => button("Resolve"));
    assert.equal(button("Back to comments"), undefined);
    assert.match(sheet(), /Comments3.*ResolvedUndo$/);
    assert.deepEqual(rows().map(name => name.split(", ")[0]), ["Sam Okafor", "Jonas Weber", "Mei Tanaka", "Priya Nair", "Lena Fischer", "Priya Nair"]);
    await press(() => button("Undo"));
    assert.match(sheet(), /Comments4.*Open again$/);
    assert.equal(rows().length, 6);
    await press(() => row("Lena Fischer"));
    await press(() => button("Reopen"));
    assert.ok(button("Back to comments"), "it stays, now as an open one");
    assert.doesNotMatch(sheet(), /Resolved by/);
    await press(() => button("Resolve"));
    assert.match(sheet(), /Comments4.*ResolvedUndo$/);
    await press(() => button("Close"));
    await act(async () => show(true));
    await settle();
    assert.doesNotMatch(sheet(), /Undo/);
  });

  it("has no button for who may not resolve it or open it again", async () => {
    const sample = sampleComments(), may = (rights: object): CommentServer => ({ ...sample, async list(request) { const page = await sample.list(request); return { ...page, items: page.items.map(each => ({ ...each, permissions: { ...each.permissions, ...rights } })) }; } });
    await open(may({ canResolve: false, canReopen: false }));
    await press(() => button("Show resolved (2)"));
    for (const name of ["Priya Nair", "Lena Fischer"]) {
      await press(() => row(name));
      assert.deepEqual([button("Resolve"), button("Reopen")], [undefined, undefined]);
      await press(() => button("Back to comments"));
    }
    await act(async () => root.render(null));
    await open(may({ canReopen: false }));
    await press(() => row("Priya Nair"));
    await press(() => button("Resolve"));
    assert.match(sheet(), /Resolved$/);
  });

  it("says why it is not resolved, and stays as it is", async () => {
    for (const [no, words] of [[new Error("No route"), "No answer from the server. Try again."], [refusal(502), "The server had a problem. Try again in a moment."], [refusal(403), "You can’t do that any more."], [refusal(409), "Somebody changed this thread. Try again."]] as const) {
      const sample = sampleComments();
      let fails = true;
      await open({ ...sample, setStatus: async (...asked) => { if (fails) throw no; return sample.setStatus(...asked); } });
      await press(() => row("Priya Nair"));
      await press(() => button("Resolve"));
      assert.ok(sheet().endsWith(words), sheet());
      assert.doesNotMatch(sheet(), /didn’t load/);
      fails = false;
      await press(() => button("Resolve"));
      assert.match(sheet(), /ResolvedUndo$/);
      fails = true;
      await press(() => button("Undo"));
      assert.ok(sheet().endsWith(no instanceof Error && !("status" in no) || words.startsWith("The server") ? `${words}Try again` : words), sheet());
      assert.equal(rows().length, 3);
      await act(async () => root.render(null));
    }
  });

  it("goes back to the list if somebody else resolved it before, and takes a lost answer for its own", async () => {
    for (const [by, words] of [["sam", "Already resolved by Sam Okafor"], ["alex", "ResolvedUndo"]]) {
      const sample = sampleComments();
      await open({ ...sample, async setStatus(row, status) {
        const { resolution } = await sample.setStatus(row, status);
        if (status === "open") throw refusal(409);
        Object.assign(resolution, by === "sam" && { resolvedBy: "sam", resolvedByDisplayName: "Sam Okafor" });
        throw refusal(409);
      } });
      await press(() => row("Priya Nair"));
      await press(() => button("Resolve"));
      assert.ok(sheet().endsWith(words!), sheet());
      assert.equal(rows().length, 3);
      await act(async () => root.render(null));
    }
  });

  it("is resolved once, however often the button is pressed, and leaves a thread open that was opened meanwhile", async () => {
    const sample = sampleComments(), { promise, resolve } = Promise.withResolvers<void>();
    let times = 0;
    await open({ ...sample, async setStatus(...asked) { times++; await promise; return sample.setStatus(...asked); } });
    await press(() => row("Priya Nair"));
    await press(() => button("Resolve"));
    await press(() => button("Resolve"));
    assert.equal(times, 1);
    await press(() => button("Back to comments"));
    await press(() => row("Jonas Weber"));
    resolve();
    await settle();
    assert.match(sheet(), /Can this go to the board/);
    await press(() => button("Back to comments"));
    assert.equal(rows().length, 3);
  });

  it("says nothing of a late answer over another thread or after the comments were closed", async () => {
    for (const fails of [false, true]) for (const closes of [false, true]) for (const next of ["Jonas Weber", closes ? undefined : "Lena Fischer"]) {
      const sample = sampleComments(), { promise, resolve } = Promise.withResolvers<void>();
      await open({ ...sample, async setStatus(...asked) { await promise; if (fails) throw new Error("No route"); return sample.setStatus(...asked); } });
      await press(() => button("Show resolved (2)"));
      await press(() => row("Priya Nair"));
      await press(() => button("Resolve"));
      await press(() => button("Back to comments"));
      if (closes) {
        await press(() => button("Close"));
        await act(async () => show(true));
        await settle();
      }
      if (next) await press(() => row(next));
      resolve();
      await settle();
      assert.deepEqual([button("Undo"), button("Try again")], [undefined, undefined]);
      assert.doesNotMatch(sheet(), /No answer|Resolved$/);
      if (next) await press(() => button("Back to comments"));
      await act(async () => root.render(null));
    }
  });

  it("is in one list only, even if the other one cannot be read again", async () => {
    const sample = sampleComments();
    let changed = false;
    await open({ ...sample, async setStatus(...asked) { changed = true; return sample.setStatus(...asked); }, async list(request) { if (changed && request.query.status === "open") throw refusal(502); return sample.list(request); } });
    await press(() => button("Show resolved (2)"));
    await press(() => row("Priya Nair"));
    await press(() => button("Resolve"));
    assert.equal(rows().filter(name => name.includes("Can we split")).length, 1);
    assert.equal(rows().length, 6);
  });

  it("is gone if somebody deleted it before", async () => {
    const sample = sampleComments(), gone = async () => { throw refusal(404); };
    let deleted = false;
    await open({ ...sample, setStatus: gone, thread: id => deleted ? gone() : sample.thread(id), async list(request) { const page = await sample.list(request); return { ...page, items: page.items.filter(({ thread }) => !deleted || thread.id !== "split") }; } });
    await press(() => row("Priya Nair"));
    deleted = true;
    await press(() => button("Resolve"));
    assert.equal(button("Back to comments"), undefined);
    assert.match(sheet(), /This thread is gone\.$/);
    assert.equal(rows().length, 3);
  });

  it("is closed when the sheet opens again, or when somebody has deleted it", async () => {
    const sample = sampleComments();
    let gone = false;
    const missing = async () => { throw refusal(404); };
    await open({ ...sample, thread: id => gone ? missing() : sample.thread(id), async list(request) {
      const page = await sample.list(request);
      return { ...page, items: page.items.filter(({ thread }) => !gone || thread.id !== "split") };
    } });
    await press(() => row("Priya Nair"));
    await act(async () => show(false));
    await act(async () => show(true));
    await settle();
    assert.equal(button("Back to comments"), undefined);
    await press(() => row("Priya Nair"));
    assert.ok(button("Back to comments"));
    gone = true;
    await act(async () => refresh());
    await settle();
    assert.equal(button("Back to comments"), undefined);
    assert.equal(rows().length, 3);
  });

  it("brings more replies on demand, and offers them again if they do not come", async () => {
    const sample = sampleComments("long");
    let fails = true;
    await open({ ...sample, async replies(id, cursor) { if (fails) throw new Error("No route"); return sample.replies(id, cursor); } });
    await press(() => row("Maximiliane"));
    await press(() => button("Load more replies"));
    fails = false;
    await press(() => button("Some replies didn’t load.Try again"));
    assert.match(sheet(), /The first one\./);
    assert.equal(button("Load more replies"), undefined);
  });

  it("goes with all the others if the server refuses its replies, and alone if only it is gone", async () => {
    for (const [status, canRead] of [[401, true], [403, true], [404, false], [404, true]] as const) {
      const sample = sampleComments("long");
      let fails = false;
      await open({ ...sample, access: async scope => ({ ...await sample.access(scope), canRead: canRead || !fails }), replies: async () => { throw refusal(status); },
        async list(request) { const page = await sample.list(request); return { ...page, items: page.items.filter(({ thread }) => !fails || thread.id !== "long") }; } });
      const before = rows().length;
      await press(() => row("Maximiliane"));
      fails = true;
      await press(() => button("Load more replies"));
      assert.equal(button("Back to comments"), undefined);
      assert.doesNotMatch(sheet(), /didn’t load/);
      if (status === 404 && canRead) assert.equal(rows().length, before - 1);
      else assert.match(sheet(), /You can’t read/);
      await act(async () => root.render(null));
    }
  });

  it("cannot be opened again once it is gone, even if the person left it before the answer", async () => {
    const sample = sampleComments("long"), gone = Promise.withResolvers<never>();
    let away = false;
    await open({ ...sample, replies: () => gone.promise, async list(request) { if (away) throw new Error("No route"); return sample.list(request); } });
    const before = rows().length;
    await press(() => row("Maximiliane"));
    await press(() => button("Load more replies"));
    await press(() => button("Back to comments"));
    away = true;
    gone.reject(refusal(404));
    await settle();
    assert.equal(rows().length, before - 1);
    assert.equal(row("Maximiliane"), undefined);
  });

  it("goes with all the others if the server refuses to say what became of it", async () => {
    const sample = sampleComments();
    let fails = false;
    await open({ ...sample, thread: async id => { if (fails) throw refusal(403); return sample.thread(id); },
      async list(request) { const page = await sample.list(request); return { ...page, items: page.items.filter(({ thread }) => !fails || thread.id !== "split") }; } });
    fails = true;
    await act(async () => comeBack());
    assert.match(sheet(), /You can’t read/);
  });

  it("keeps what went wrong or is still on its way to itself", async () => {
    for (const no of [async () => { throw new Error("No route"); }, () => new Promise<never>(() => {})]) {
      const sample = sampleComments("long");
      (await sample.thread("marks")).messages.nextCursor = "marks";
      let fails = true;
      await open({ ...sample, replies: (id, cursor) => fails ? no() : sample.replies(id, cursor) });
      await press(() => row("Maximiliane"));
      await press(() => button("Load more replies"));
      await press(() => button("Back to comments"));
      assert.doesNotMatch(sheet(), /didn’t load/);
      await press(() => row("Priya Nair"));
      assert.doesNotMatch(sheet(), /didn’t load/);
      assert.ok(button("Load more replies"));
      await press(() => button("Back to comments"));
      fails = false;
      await press(() => row("Maximiliane"));
      await press(() => button("Load more replies"));
      assert.match(sheet(), /The first one\./);
      await act(async () => root.render(null));
    }
  });

  it("shows where a link leads if its words are not plainly that address, and names people in it", () => {
    const shown = (words: string, href: string, mentions: string[] = []) => {
      const body = `[${words}](${href})`, page = document.createElement("div"), inside = createRoot(page);
      act(() => inside.render(<CommentText onLink={() => {}} content={{ state: "visible", format: "lightweight", body, mentions: mentions.map(label => ({ label, start: body.indexOf(`@${label}`), end: 0, userId: label })) }} />));
      return [page.textContent, page.querySelectorAll("[role=link] > *").length];
    };
    const plain = "https://example.test/";
    for (const [words, says] of [["https:/example.test", plain], ["https:example.test", plain], ["https:\\\\example.test", plain], ["https:/\\example.test", plain], ["https://ex\u0430mple.test/https://xn--exmple-4nf.test/", undefined],
      ["https://example.test", "https://example.test"], ["HTTPS://Example.test", "HTTPS://Example.test"], ["https:", "https:"], ["https://", "https://"], ["/", "/"], ["our page", "our page"]] as const) {
      const href = says ? plain : new URL(words).href;
      assert.equal(shown(words, href)[0], says ?? href, words);
    }
    assert.deepEqual(shown("ask @Alex", plain, ["Alex"]), ["ask @Alex", 1]);
  });

  it("opens links, and shows an address as the browser takes it if its letters could pass for others", async () => {
    await open(sampleComments("long"));
    assert.equal(document.querySelector("[role=link]"), null);
    await press(() => row("Maximiliane"));
    const links = [...document.querySelectorAll("[role=link]")];
    assert.deepEqual(links.map(link => link.textContent), ["the handbook", "https://handbook.example.test/totals", new URL("https://h\u0430ndbook.example.test/totals").href]);
    assert.match(links[2]!.textContent!, /^https:\/\/xn--/);
    opened.length = 0;
    for (const link of links) await press(() => link);
    assert.deepEqual(opened, ["https://handbook.example.test/totals", "https://handbook.example.test/totals", links[2]!.textContent]);
  });

  it("does not count as read what comes under the browser over the app", async () => {
    const sample = sampleComments(), marked: unknown[] = [], closed = Promise.withResolvers<void>();
    (await sample.thread("split")).messages.items[0]!.content = { state: "visible", format: "lightweight", body: "https://example.test" };
    browser = closed.promise;
    await open({ ...sample, markRead: async (scope, userId, read) => { marked.push(read.messageIds); return sample.markRead(scope, userId, read); } });
    await press(() => row("Priya Nair"));
    await press(() => document.querySelector("[role=link]"));
    for (const seen of [[], [["split-2"]]]) {
      await look();
      await look();
      await act(async () => askUnread());
      await settle();
      assert.deepEqual(marked, seen);
      await act(async () => closed.resolve());
    }
    browser = undefined;
  });

  it("counts as read again once somebody touches it, even if the browser never says that it is closed", async () => {
    const sample = sampleComments(), marked: unknown[] = [];
    (await sample.thread("split")).messages.items[0]!.content = { state: "visible", format: "lightweight", body: "https://example.test" };
    browser = new Promise(() => {});
    await open({ ...sample, markRead: async (scope, userId, read) => { marked.push(read.messageIds); return sample.markRead(scope, userId, read); } });
    await press(() => row("Priya Nair"));
    await press(() => document.querySelector("[role=link]"));
    for (const seen of [[], [["split-2"]]]) {
      await look();
      await look();
      await act(async () => askUnread());
      await settle();
      assert.deepEqual(marked, seen);
      await act(async () => document.querySelector("[role=link]")!.dispatchEvent(new window.Event("touchstart", { bubbles: true })));
    }
    browser = undefined;
  });

  it("shows a picture once its comment is on the screen, and asks again in the same place for one that does not come", async () => {
    // The looks come twenty times as fast here.
    const { setInterval } = globalThis, look = () => act(() => new Promise(done => setTimeout(done, 70)));
    globalThis.setInterval = ((run: () => void, ms: number) => setInterval(run, ms / 20)) as typeof setInterval;
    const images = () => [...document.querySelectorAll("[role=dialog] img")].map(each => each.getAttribute("src")!.slice(0, 22)), words = () => sheet().split("Picture").length - 1;
    const asked: string[] = [], waiting: (() => void)[] = [], sample = sampleComments("long"), sizes = new Set<string>();
    const again = () => button("Picture, photo.png, Try again") as HTMLElement | undefined, place = () => again() ?? document.querySelector<HTMLElement>("[aria-label='Picture, photo.png']");
    const measure = () => sizes.add(`${place()?.style.width} ${place()?.style.height}`);
    let gone: AbortSignal[] = [];
    const picture: CommentServer["picture"] = async (id, signal) => {
      asked.push(id);
      gone.push(signal);
      await new Promise<void>(done => waiting.push(done));
      if (id === "gone") throw new Error("No route");
      return sample.picture(id, signal);
    };
    await open({ ...sample, picture });
    await look();
    await look();
    assert.deepEqual(asked, []);
    await press(() => row("Mei Tanaka"));
    assert.deepEqual(asked, []);
    await look();
    await look();
    assert.deepEqual([asked, images(), words()], [["chart", "gone"], [], 0]);
    measure();
    await act(async () => waiting.forEach(done => done()));
    await settle();
    assert.deepEqual([images(), words()], [["data:image/png;base64,"], 1]);
    measure();
    assert.equal(sizes.size, 1, [...sizes].join());
    await press(() => again());
    assert.deepEqual([asked, words()], [["chart", "gone", "gone"], 0]);
    measure();
    await act(async () => waiting.forEach(done => done()));
    await settle();
    assert.equal(words(), 1);
    measure();
    assert.equal(sizes.size, 1, [...sizes].join());
    assert.ok(document.querySelector("[aria-label='Picture, chart.png']"));
    await look();
    assert.equal(asked.length, 3);
    await act(async () => { document.querySelector("[role=dialog] img")!.dispatchEvent(new window.Event("error")); });
    assert.deepEqual([images(), words()], [[], 2]);
    gone = [];
    await press(() => button("Back to comments"));
    await press(() => row("Mei Tanaka"));
    await look();
    await look();
    assert.deepEqual(gone.map(({ aborted }) => aborted), [false, false]);
    await press(() => button("Back to comments"));
    assert.deepEqual(gone.map(({ aborted }) => aborted), [true, true]);
    globalThis.setInterval = setInterval;
  });

  it("opens a picture over everything until it is closed, and what comes under it is not read", async () => {
    const sample = sampleComments("long"), marked: unknown[] = [], thread = await sample.thread("picture");
    const full = () => document.querySelector("[aria-modal=true]"), picture = () => document.querySelector("[role=dialog] [aria-label='Picture, chart.png']");
    // The looks come twenty times as fast here.
    const { setInterval } = globalThis, looks = () => act(() => new Promise(done => setTimeout(done, 70)));
    globalThis.setInterval = ((run: () => void, ms: number) => setInterval(run, ms / 20)) as typeof setInterval;
    let later = false;
    await open({ ...sample,
      list: async asked => structuredClone(await sample.list(asked)),
      thread: async id => structuredClone(await sample.thread(id)),
      unread: async scope => ({ ...await sample.unread(scope), messages: later ? [{ id: "later", threadId: "picture", createdAt: Date.now() }] : [] }),
      markRead: async (scope, userId, read) => { marked.push(read.messageIds); return sample.markRead(scope, userId, read); },
    });
    await press(() => row("Mei Tanaka"));
    assert.equal(picture()!.getAttribute("aria-disabled"), "true");
    await looks();
    globalThis.setInterval = setInterval;
    await press(() => picture());
    assert.ok(full()!.querySelector("[aria-label='Picture, chart.png'] img[src^='data:image/png']"));
    // One that cannot be drawn at its full size says so, and a tap tries it again.
    await act(async () => { full()!.querySelector("img")!.dispatchEvent(new window.Event("error")); });
    assert.equal(full()!.querySelector("img"), null);
    await press(() => [...full()!.querySelectorAll("[role=button]")].find(each => each.textContent === "PictureTry again"));
    assert.ok(full()!.querySelector("img"));
    later = true;
    thread.messages.items = [...thread.messages.items, { ...thread.messages.items[0]!, id: "later", attachments: undefined, content: { state: "visible", body: "Look here" } }];
    await act(async () => { refresh(); askUnread(); });
    for (const seen of [[], [["later"]]]) {
      await looks();
      await act(async () => askUnread());
      await settle();
      assert.deepEqual([marked, sheet().includes("Look here")], [seen, true]);
      if (full()) await press(() => full()!.querySelector("[aria-label=Close]"));
      assert.deepEqual([Boolean(full()), Boolean(picture())], [false, true]);
    }
    // Android's way back and VoiceOver's.
    for (const back of [() => document.dispatchEvent(new window.KeyboardEvent("keyup", { key: "Escape" })), () => voiceOverBack!()]) {
      await press(() => picture());
      assert.ok(full());
      await act(async () => { back(); });
      assert.equal(Boolean(full()), false);
    }
    await press(() => picture());
    thread.messages.items = thread.messages.items.map(message => ({ ...message, attachments: undefined }));
    await act(async () => refresh());
    await settle();
    assert.equal(Boolean(full()), false, "it goes with its comment");
  });

  it("stays to be seen while the sheet slides away, and does not count as read then", async t => {
    phone.slides = true;
    t.after(() => { phone.slides = false; });
    const sample = sampleComments(), marked: unknown[] = [];
    await open({ ...sample, markRead: async (scope, userId, read) => { marked.push(read.messageIds); return sample.markRead(scope, userId, read); } });
    await press(() => row("Priya Nair"));
    const before = sheet();
    await act(async () => show(false));
    assert.equal(sheet(), before);
    await look();
    await look();
    await act(async () => askUnread());
    await settle();
    assert.deepEqual([sheet(), marked], [before, []]);
    await act(async () => show(true));
    await settle();
    assert.equal(button("Back to comments"), undefined);
    assert.equal(rows().length, 4);
  });

  it("counts as read what was on the screen at two looks, and nothing in the list", async () => {
    const sample = sampleComments(), marked: unknown[] = [];
    await open({ ...sample, markRead: async (scope, userId, read) => { marked.push(read.messageIds); return sample.markRead(scope, userId, read); } });
    await look();
    await look();
    await look();
    await act(async () => askUnread());
    await settle();
    assert.deepEqual(marked, []);
    await press(() => row("Priya Nair"));
    await look();
    await act(async () => askUnread());
    await settle();
    assert.deepEqual(marked, []);
    await look();
    await act(async () => askUnread());
    await settle();
    assert.deepEqual(marked, [["split-2"]]);
    await press(() => button("Back to comments"));
    assert.deepEqual(rows().map(each => each.includes("Unread")), [true, false, false, false]);
  });
});

it("the pictures of what is on the screen are held, and the last four before them", () => {
  const comment = (id: string, count = 1) => ({ id, attachments: Array.from({ length: count }, (_, at) => ({ id: `${id}${at}` })) }) as CommentMessage;
  let held: string[] = [];
  for (const seen of [["a"], ["b"], ["c", "d"], ["e"], ["f"]]) held = hold(held, seen.map(id => comment(id)));
  assert.deepEqual(held, ["b0", "c0", "d0", "e0", "f0"]);
  assert.equal(hold(held, [comment("f")]), held, "the same ones draw nothing anew");
  assert.deepEqual(hold(held, [comment("words", 0)]), ["c0", "d0", "e0", "f0"]);
  for (const id of ["g", "h", "i"]) held = hold(held, [comment(id, 4)]);
  assert.deepEqual(held, ["h0", "h1", "h2", "h3", "i0", "i1", "i2", "i3"]);
});

it("a thing that is gone does not count as seen in the place that it had", async () => {
  const seen: string[] = [], layout = (y: number, height: number) => ({ nativeEvent: { layout: { y, height } } }) as LayoutChangeEvent;
  let sights: ReturnType<typeof useSights>;
  function Probe({ there }: { there: string[] }) { const now = useSights(ids => { seen.push(...ids); }, there); useEffect(() => { sights = now; }); return null; }
  await act(async () => root.render(<Probe there={["a", "b"]} />));
  sights!.onBox(layout(0, 200));
  sights!.onThing("a")(layout(0, 50));
  sights!.onThing("b")(layout(50, 50));
  await act(async () => root.render(<Probe there={["b"]} />));
  await act(() => new Promise(done => setTimeout(done, 900)));
  assert.deepEqual([...new Set(seen)], ["b"]);
});

it("a thing is in sight with half of it, or with a strip of a long one", () => {
  const box = { y: 100, height: 200 };
  const cases: [y: number, height: number, seen: boolean][] = [[100, 50, true], [75, 50, true], [74, 50, false], [275, 50, true], [276, 50, false], [220, 1000, true], [221, 1000, false], [0, 1000, true], [150, 0, false]];
  for (const [y, height, seen] of cases) assert.equal(isInSight({ y, height }, box), seen, `${y} ${height}`);
});
