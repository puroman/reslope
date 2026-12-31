import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { PreviewCommentCommand, PreviewCommentEvent, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { askPage, followPlaces, inRoom, marking, readPage, wayToPage, type Places, type PageAnswer, type PageQuestion } from "../src/page-comments.ts";
import { at, heading } from "./page-script.ts";

const markLook = { line: "teal", fill: "aqua", corner: 4 };

let posted: PreviewCommentCommand[], answers: PageAnswer[], marks: (PreviewPlace | undefined)[], tapped: boolean, asked: ReturnType<typeof askPage>;
const ask = (question: PageQuestion) => { asked = askPage(question, { newId: () => crypto.randomUUID(), post: command => { posted.push(command); }, tapped: () => tapped, mark: place => { marks.push(place); }, answer: said => { answers.push(said); } }); };
const say = (event: object, change: object = {}) => { const { channelId, scope } = posted.at(-1)!; asked.hear([{ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event, ...change }]); };
/** Each time that words can be selected is said too, which is never here. */
const did = () => posted.map(({ command }) => command.type).filter(type => type !== "text-selection"), ready: PreviewCommentEvent["event"] = { type: "ready", filePath: "index.html" };
const chosen = (anchor: object = heading) => say({ type: "selected", anchor, position: { x: 1, y: 2 } });
const sought = () => posted.flatMap(({ command }) => command.type === "locate" ? [command] : []).at(-1)!, thread = () => sought().threadId;

/** Timers that others have set count too. */
const wait = (ms: number) => { for (let time = 0; time < ms; time += 50) mock.timers.tick(50); };

beforeEach(() => { mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] }); [posted, answers, marks, tapped] = [[], [], [], true]; });
afterEach(() => { asked?.close(); mock.timers.reset(); });

describe("the question for a place", () => {
  it("is answered with what the person has tapped, once they have seen it marked", () => {
    ask({ covered: { top: 90, bottom: 500 } });
    say(ready);
    assert.equal(did().at(-1), "select");
    chosen();
    const { command } = posted.at(-1)!;
    assert.deepEqual([command.type === "locate" && command.anchor, command.type === "locate" && command.covered, answers], [heading, { top: 90, bottom: 500 }, []]);
    say(at(thread()));
    say(at(thread(), 80));
    // Not at the place that it has scrolled away from.
    mock.timers.tick(150);
    assert.deepEqual(marks.map(mark => mark?.y), [undefined, undefined, 80]);
    mock.timers.tick(299);
    assert.deepEqual(answers, []);
    mock.timers.tick(1);
    assert.deepEqual(answers, [{ place: heading }]);
    // Nothing more counts.
    chosen({ ...heading, selector: "p" });
    wait(5000);
    assert.equal(answers.length, 1);
  });

  it("does not wait long for a page that never says where the place is, or that never stops to say so", () => {
    for (const moves of [false, true]) {
      ask({});
      say(ready);
      chosen();
      for (let time = 0; time < 1500; time += 100) { if (moves) say(at(thread(), time)); mock.timers.tick(100); }
      assert.deepEqual(answers.splice(0), [{ place: heading }]);
      asked.close();
    }
  });

  it("goes on without a tap, and takes no place that a file of the artifact cannot have", () => {
    ask({});
    say(ready);
    tapped = false;
    chosen();
    tapped = true;
    for (const filePath of ["../a.html", "/a.html", "a//b.html", ""]) chosen({ ...heading, filePath });
    wait(5000);
    assert.deepEqual([answers, did().at(-1), did().includes("locate")], [[], "select", false]);
    chosen();
    assert.equal(did().at(-1), "locate");
  });

  it("keeps the next tap in the page from the artifact, until it is over", () => {
    ask({});
    say(ready);
    chosen();
    assert.deepEqual(did().slice(-2), ["select", "locate"]);
    asked.close();
    assert.equal(did().at(-1), "cancel");
  });

  it("hears nothing before the page is ready, of another question, of another kind or too long", () => {
    ask({});
    chosen();
    say(ready);
    say({ type: "selected", anchor: heading, position: { x: 1, y: 2 } }, { channelId: "4d2f7a8e-0f0e-4b43-9a4e-0d3a5b1c2d3e" });
    say({ type: "text-selected", anchor: heading, position: { x: 1, y: 2 } });
    say({ type: "key", key: "comment" });
    chosen({ ...heading, quote: { exact: "x".repeat(200_000) } });
    for (const each of [null, 1, "selected", {}, { event: null }, { event: { type: "selected" } }]) asked.hear([each]);
    wait(5000);
    assert.deepEqual([answers, did().at(-1)], [[], "select"]);
  });

  it("ends when the page goes, stops it, or never answers", () => {
    for (const end of [() => asked.hear(null), () => say({ type: "cancelled" })]) {
      ask({});
      say(ready);
      end();
      assert.deepEqual(answers.splice(0), [{ ended: "by the page" }]);
      asked.close();
    }
    ask({});
    wait(5000);
    assert.deepEqual(answers, [{ ended: "silent" }]);
  });

  it("says nothing after it was taken back", () => {
    ask({});
    say(ready);
    chosen();
    const marked = at(thread());
    asked.close();
    say(marked);
    wait(5000);
    assert.deepEqual([answers, marks], [[], []]);
  });
});

describe("the question where a comment is", () => {
  const find = () => { ask({ find: heading, covered: { top: 60, bottom: 0 } }); say(ready); }, located = (outcome: "exact" | "missing", threadId = thread()) => say({ type: "located", threadId, outcome });

  it("is answered at once, and again when the mark is gone, which follows the page until then", () => {
    tapped = false;
    find();
    const { anchor, covered, threadId: id } = sought();
    assert.deepEqual([[anchor, covered], did().includes("select")], [[heading, { top: 60, bottom: 0 }], false]);
    located("exact", crypto.randomUUID());
    assert.deepEqual(answers, []);
    located("exact");
    assert.deepEqual(answers, [{ found: true }]);
    for (const y of [40, 80]) { say(at(id, y)); mock.timers.tick(150); }
    assert.deepEqual([marks.at(-1)?.y, answers.length], [80, 1]);
    say({ type: "places", places: [] });
    assert.deepEqual(answers, [{ found: true }, { ended: "seen" }]);
    wait(5000);
    assert.equal(answers.length, 2);
  });

  it("is a no if the place is gone or the page does not say, and names a place in another file", () => {
    find();
    located("missing");
    assert.deepEqual(answers.splice(0), [{ found: false }]);
    asked.close();
    find();
    wait(4000);
    assert.deepEqual(answers.splice(0), [{ found: false }]);
    asked.close();
    const { length } = posted;
    for (const find of [{ ...heading, filePath: "more/b.html" }, { kind: "image", schemaVersion: 1, filePath: "plan.png", region: { kind: "point", point: { x: 0.5, y: 0.5 } } } as const]) {
      ask({ find });
      say(ready);
      assert.deepEqual([answers.splice(0), posted.slice(length).some(({ command }) => command.type === "locate")], [[{ found: false, elsewhere: true }], false]);
      asked.close();
    }
  });

  it("does not last for ever if the page never takes the mark away", () => {
    find();
    const id = thread();
    located("exact");
    for (let time = 0; time < 4000; time += 100) { say(at(id, time)); mock.timers.tick(100); }
    assert.deepEqual(answers, [{ found: true }, { ended: "seen" }]);
  });
});

describe("the way to a page that is opened by itself", () => {
  /** The window of such a page. */
  const page = () => {
    const heard: unknown[] = [], own = (message: unknown) => { heard.push(message); }, window = Object.assign(new EventTarget(), { postMessage: own, location: { origin: "https://a.test" } }) as unknown as Record<string, unknown> & EventTarget & { postMessage: typeof own };
    const results: unknown[] = [], run = (script: string) => { results.push(new Function("window", "MessageEvent", `return eval(${JSON.stringify(script)})`)(window, MessageEvent)); };
    return { heard, own, window, results, run };
  };
  const spoken = (event: object) => ({ protocol: "artifact-comments", event });

  it("keeps what the script says in the page until the app fetches it, and leaves nothing behind", () => {
    const { heard, own, window, results, run } = page(), way = wayToPage(run), texts = () => results.filter(each => typeof each === "string").map(each => readPage(each as string));
    window.postMessage("its own");
    window.postMessage(spoken({ type: "ready" }));
    assert.deepEqual([heard, texts()], [["its own"], []]);
    mock.timers.tick(100);
    mock.timers.tick(100);
    assert.deepEqual(texts(), [[spoken({ type: "ready" })], []]);
    for (let each = 0; each < 50; each++) window.postMessage(spoken({ each }));
    mock.timers.tick(100);
    assert.equal((texts().at(-1) as unknown[]).length, 20);
    way.close();
    mock.timers.tick(1000);
    assert.deepEqual([window.postMessage, Object.keys(window).includes("reslopeComments"), texts().length], [own, false, 3]);
  });

  it("gets no answer to what it says, only to what it fetches", () => {
    const { results, run } = page(), way = wayToPage(run);
    way.post({ command: { type: "cancel" } } as PreviewCommentCommand);
    run(marking(markLook));
    way.close();
    assert.deepEqual(results, [undefined, undefined, undefined, undefined]);
  });

  it("says so if the page is another one now", () => {
    const { window, results, run } = page(), way = wayToPage(run);
    delete window.reslopeComments;
    mock.timers.tick(100);
    assert.equal(readPage(results.at(-1) as string), null);
    way.close();
  });

  it("says which part of the page a person sees who has zoomed in, from where its places count", t => {
    Object.assign(document, { scrollingElement: { clientWidth: 402, clientHeight: 778 } });
    t.after(() => { Reflect.deleteProperty(document, "scrollingElement"); });
    // Both have scrolled by 14 and moved by 53 and 201 in it. An iPhone counts that as scrolled too, as a real one said.
    for (const [scrolled, part] of [[[53, 215], [0, 0]], [[0, 14], [53, 201]]] as const) {
      const { window, results, run } = page(), way = wayToPage(run, true);
      Object.assign(window, { scrollX: scrolled[0], scrollY: scrolled[1], visualViewport: { offsetLeft: 53, offsetTop: 201, pageLeft: 53, pageTop: 215, width: 284 } });
      mock.timers.tick(100);
      way.close();
      const [view] = readPage(results.find(each => typeof each === "string") as string) as [number[]];
      assert.deepEqual(view, [...part, 284, 402, 778]);
    }
  });

  it("reads what it fetches on both systems, and no nonsense", () => {
    const text = JSON.stringify([{ a: "“x”" }]);
    // Android gives a text as it is written in a script.
    assert.deepEqual([text, JSON.stringify(text), "", "{", "null", JSON.stringify("null"), "x".repeat(10_000_000)].map(readPage), [[{ a: "“x”" }], [{ a: "“x”" }], [], [], null, null, []]);
  });
});

it("marks a place with a part that nobody can tap and that a page which publishes itself leaves out", () => {
  const run = (script: string) => { new Function("document", script)(document); return document.getElementById("reslope-mark"); };
  const place = at("thread").places[0]!;
  assert.deepEqual([run(marking(markLook, place))!.style.top, run(marking(markLook, { ...place, y: 90 }))!.style.top], ["40px", "90px"]);
  const mark = document.getElementById("reslope-mark")!;
  assert.deepEqual([document.querySelectorAll("#reslope-mark").length, mark.style.pointerEvents, { ...mark.dataset }], [1, "none", { artifactCommentOverlay: "true", artifactBootstrap: "" }]);
  // A point has no size of its own.
  const { left, top, width, height } = run(marking(markLook, { ...place, x: 100, y: 90, width: 0, height: 0 }))!.style;
  assert.deepEqual([left, top, width, height], ["86px", "76px", "28px", "28px"]);
  assert.equal(run(marking(markLook)), null);
});

describe("the places of the pins", () => {
  const room = { width: 400, height: 800 }, place = { threadId: "a", x: 20, y: 100, width: 200, height: 20, edge: 300, seen: true };
  const drawn = (view: number[], inset = 0, more = {}) => inRoom({ view, places: [{ ...place, ...more }] }, room, inset).map(({ x, y, width, edge }) => [x, y, width, edge])[0];

  it("are where the web view shows them: in a page that is wider than the phone, zoomed in, and below the clock if the system keeps that free", () => {
    assert.deepEqual(drawn([0, 0, 400, 400, 800]), [20, 100, 200, 300]);
    assert.deepEqual(drawn([0, 0, 800, 800, 1600]), [10, 50, 100, 150]);
    assert.deepEqual(drawn([10, 50, 200, 400, 800]), [20, 100, 400, 580]);
    assert.deepEqual(drawn([0, 0, 400, 400, 707], 59), [20, 159, 200, 300]);
    // The page wants all of the screen.
    assert.deepEqual(drawn([0, 0, 400, 400, 800], 59), [20, 100, 200, 300]);
  });

  it("are none outside of it, or with what is no number", () => {
    for (const more of [{ y: 801 }, { y: -30 }, { x: 401 }, { x: -300 }, { edge: Infinity }, { height: Number.NaN }]) assert.equal(drawn([0, 0, 400, 400, 800], 0, more), undefined);
    for (const view of [[0, 0, 0, 400, 800], [0, 0, -1, 400, 800], [], [0, 0, 1e-320, 400, 800]]) assert.equal(drawn(view, 59), undefined, String(view));
  });

  it("are at most 300, and the page hears no more once it is over", () => {
    const shown: (Places | undefined)[] = [], anchor = heading;
    let over = 0;
    const follows = followPlaces({ newId: () => crypto.randomUUID(), post: command => { posted.push(command); }, show: now => { shown.push(now); }, end: () => { over++; } });
    const hears = (event: object) => { const { channelId, scope } = posted.at(-1)!; follows.hear([[0, 0, 400, 400, 800], { protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event }]); };
    follows.tell(Array.from({ length: 400 }, (_, index) => ({ threadId: `ours-${index}`, anchor })));
    hears(ready);
    const { command } = posted.findLast(each => each.command.type === "markers")!;
    assert.ok(command.type === "markers" && command.markers.length === 300);
    const markers = command.type === "markers" ? command.markers : [];
    hears({ type: "places", places: markers.map(({ threadId }) => ({ ...place, threadId })) });
    wait(300);
    assert.deepEqual([shown.at(-1)!.places.length, shown.at(-1)!.places[299]!.threadId, JSON.stringify(posted).includes("ours-")], [300, "ours-299", false]);
    follows.hear(null);
    assert.equal(over, 1);
    follows.close();
    assert.deepEqual(did().slice(-2), ["markers", "cancel"]);
    const { length } = shown;
    hears({ type: "places", places: [] });
    wait(300);
    assert.equal(shown.slice(length).filter(Boolean).flatMap(now => now!.places).length, 0);
  });

  it("end if the page never says a word", () => {
    let over = 0;
    const follows = followPlaces({ newId: () => crypto.randomUUID(), post() {}, show() {}, end: () => { over++; } });
    wait(5000);
    follows.close();
    assert.equal(over, 1);
  });
});
