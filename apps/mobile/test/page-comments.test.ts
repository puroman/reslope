import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { PreviewCommentCommand, PreviewCommentEvent, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { askPage, marking, readPage, wayToPage, type PageAnswer, type PageQuestion } from "../src/page-comments.ts";
import { at, heading } from "./page-script.ts";

let posted: PreviewCommentCommand[], answers: PageAnswer[], marks: (PreviewPlace | undefined)[], tapped: boolean, asked: ReturnType<typeof askPage>;
const ask = (question: PageQuestion) => { asked = askPage(question, { post: command => { posted.push(command); }, tapped: () => tapped, mark: place => { marks.push(place); }, answer: said => { answers.push(said); } }); };
const say = (event: object, change: object = {}) => { const { channelId, scope } = posted.at(-1)!; asked.hear([{ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event, ...change }]); };
/** Each time that words can be selected is said too, which is never here. */
const did = () => posted.map(({ command }) => command.type).filter(type => type !== "text-selection"), ready: PreviewCommentEvent["event"] = { type: "ready", filePath: "index.html" };
const chosen = (anchor: object = heading) => say({ type: "selected", anchor, position: { x: 1, y: 2 } });
const thread = () => { const { command } = posted.at(-1)!; assert.ok(command.type === "locate"); return command.threadId; };

/** Timers that others have set count too. */
const wait = (ms: number) => { for (let time = 0; time < ms; time += 50) mock.timers.tick(50); };

beforeEach(() => { mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] }); [posted, answers, marks, tapped] = [[], [], [], true]; });
afterEach(() => { asked?.close(); mock.timers.reset(); });

describe("the question for a place", () => {
  it("is answered with what the person has tapped, once they have seen it marked", () => {
    ask({ op: "choose", covered: { top: 90, bottom: 500 } });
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
      ask({ op: "choose" });
      say(ready);
      chosen();
      for (let time = 0; time < 1500; time += 100) { if (moves) say(at(thread(), time)); mock.timers.tick(100); }
      assert.deepEqual(answers.splice(0), [{ place: heading }]);
      asked.close();
    }
  });

  it("goes on without a tap, and takes no place that a file of the artifact cannot have", () => {
    ask({ op: "choose" });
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
    ask({ op: "choose" });
    say(ready);
    chosen();
    assert.deepEqual(did().slice(-2), ["select", "locate"]);
    asked.close();
    assert.equal(did().at(-1), "cancel");
  });

  it("hears nothing before the page is ready, of another question, of another kind or too long", () => {
    ask({ op: "choose" });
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
      ask({ op: "choose" });
      say(ready);
      end();
      assert.deepEqual(answers.splice(0), [{ ended: "by the page" }]);
      asked.close();
    }
    ask({ op: "choose" });
    wait(5000);
    assert.deepEqual(answers, [{ ended: "silent" }]);
  });

  it("says nothing after it was taken back", () => {
    ask({ op: "choose" });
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
  const marker = { threadId: "thread", anchor: heading };

  it("is answered by the page, or with no after a while", () => {
    for (const outcome of ["exact", "missing"] as const) {
      ask({ op: "find", marker });
      say(ready);
      say({ type: "located", threadId: "other", outcome: "exact" });
      assert.deepEqual(answers, []);
      say({ type: "located", threadId: "thread", outcome });
      assert.deepEqual(answers.splice(0), [{ found: outcome === "exact" }]);
      asked.close();
    }
    ask({ op: "find", marker });
    say(ready);
    mock.timers.tick(4000);
    assert.deepEqual(answers, [{ found: false }]);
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
    run(marking());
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

  it("reads what it fetches on both systems, and no nonsense", () => {
    const text = JSON.stringify([{ a: "“x”" }]);
    // Android gives a text as it is written in a script.
    assert.deepEqual([text, JSON.stringify(text), "", "{", "null", JSON.stringify("null"), "x".repeat(10_000_000)].map(readPage), [[{ a: "“x”" }], [{ a: "“x”" }], [], [], null, null, []]);
  });
});

it("marks a place with a part that nobody can tap and that a page which publishes itself leaves out", () => {
  const run = (script: string) => { new Function("document", script)(document); return document.getElementById("reslope-mark"); };
  const place = at("thread").places[0]!;
  assert.deepEqual([run(marking(place))!.style.top, run(marking({ ...place, y: 90 }))!.style.top], ["40px", "90px"]);
  const mark = document.getElementById("reslope-mark")!;
  assert.deepEqual([document.querySelectorAll("#reslope-mark").length, mark.style.pointerEvents, { ...mark.dataset }], [1, "none", { artifactCommentOverlay: "true", artifactBootstrap: "" }]);
  // A point has no size of its own.
  const { left, top, width, height } = run(marking({ ...place, x: 100, y: 90, width: 0, height: 0 }))!.style;
  assert.deepEqual([left, top, width, height], ["86px", "76px", "28px", "28px"]);
  assert.equal(run(marking()), null);
});
