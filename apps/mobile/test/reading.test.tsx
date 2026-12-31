import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { Copy } from "../src/copies.ts";
import type { Unopened } from "../src/data.ts";
import { createReading } from "../src/screens/reading.ts";

const minute = 60_000, start = Date.UTC(2026, 11, 25);
type Which = Parameters<Parameters<typeof createReading>[0]>[1];

/** What was asked, each with the function that answers it. */
let asked: { which: Which; signal: AbortSignal; answer: (value: string | Unopened, version?: string, life?: number) => Promise<void> }[];
let reading: ReturnType<typeof createReading>;
/** Whether the server itself says that the artifact is gone, and how often it was asked. */
let gone: Promise<boolean> | boolean, looks: number;
/** Whether a passcode would open it, and how often that was asked. */
let locked: Promise<boolean> | boolean, locks: number;
/** What the phone keeps of it. */
let copy: Awaited<ReturnType<Parameters<typeof createReading>[3]>>;
const later = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };
/** What is asked to renew the page, and for the newest version. */
const same = { version: "v1", binding: "same" }, newest = { version: undefined };
const problems = ["missing", "unreachable", "problem"];
/** One of the problems, or the name of an address. */
const answer = (value: string, version?: string, life?: number) => asked.at(-1)!.answer(value, version, life);
const pass = async (time: number) => { mock.timers.tick(time); await later(); };
const url = () => reading.now().address?.url;
const what = () => reading.now().problem ?? url() ?? "loading";

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: start });
  asked = [];
  [gone, looks, copy] = [true, 0, undefined];
  [locked, locks] = [false, 0];
  reading = createReading((signal, which) => new Promise(resolve => {
    asked.push({ which, signal, answer: async (value, versionId = "v1", life = 30 * minute) => {
      resolve(problems.includes(value) ? { ok: false, reason: value as Unopened } : { ok: true, address: { url: value, versionId, binding: "same", expiresAt: Date.now() + life, uses: value === "first" ? ["db", "preview-frame"] : ["db"] } });
      await later();
    } });
  }), async () => { looks++; return gone; }, async () => { locks++; return locked; }, async () => copy);
  void reading.open();
});
afterEach(() => {
  reading.stop();
  mock.timers.reset();
});

describe("the address of an open artifact", () => {
  it("is renewed for the same page before it ends, again and again, and that page stays what it is", async () => {
    await answer("first");
    reading.shown();
    for (const [count, name] of ["second", "third"].entries()) {
      await pass(27 * minute);
      assert.equal(asked.length, count + 1);
      await pass(minute);
      assert.deepEqual([asked.length, asked.at(-1)!.which], [count + 2, same]);
      await answer(name);
      assert.deepEqual(reading.now(), { address: { url: name, versionId: "v1", binding: "same", expiresAt: Date.now() + 30 * minute, uses: ["db", "preview-frame"] }, shown: true, stopped: false });
    }
  });

  it("lives for half an hour if the phone's clock is wrong, and a dead link is still one", async () => {
    for (const [count, wrong] of [-60 * minute, 600 * minute].entries()) {
      await answer("again", "v1", wrong);
      reading.shown();
      await pass(27 * minute);
      assert.equal(asked.length, count + 1);
      await pass(minute);
      assert.equal(asked.length, count + 2);
    }
    await answer("last", "v1", -60 * minute);
    void reading.failed("missing");
    await answer("other");
    assert.equal(what(), "deadlink");
  });

  it("is not taken from an answer that was on its way while the phone slept", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    const ends = Date.now() + 30 * minute;
    reading.leave();
    mock.timers.setTime(start + 240 * minute);
    reading.comeBack();
    await answer("old", "v1", ends - Date.now());
    void reading.failed("missing");
    await answer("fresh");
    assert.equal(what(), "fresh");
  });

  it("is asked for again soon after an answer that came too late", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    mock.timers.setTime(start + 240 * minute);
    await answer("old");
    assert.equal(what(), "first");
    await pass(minute / 2);
    assert.deepEqual([asked.length, asked.at(-1)!.which], [3, same]);
  });

  it("is not asked for without a pause if it ends soon", async () => {
    await answer("first", "v1", 1);
    await pass(minute - 1);
    assert.equal(asked.length, 1);
    await pass(1);
    assert.equal(asked.length, 2);
  });

  it("is asked for as soon as the person is back after a long time, and the page stays", async () => {
    await answer("first");
    reading.shown();
    reading.leave();
    // The system stops the clock of an app that is away.
    mock.timers.setTime(start + 50 * minute);
    reading.comeBack();
    await later();
    assert.deepEqual([asked.at(-1)!.which, what()], [same, "first"]);
    await answer("second");
    assert.deepEqual([what(), reading.now().shown], ["second", true]);
    reading.leave();
    reading.comeBack();
    assert.equal(asked.length, 2);
  });

  it("takes the page away only if the person may not open the artifact any more", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    await answer("unreachable");
    assert.equal(what(), "first");
    await pass(minute / 2);
    await answer("problem");
    assert.equal(what(), "first");
    await pass(minute / 2);
    // The version, and then the newest one.
    await answer("missing");
    assert.deepEqual([asked.at(-1)!.which, what()], [newest, "first"]);
    await answer("missing");
    assert.equal(what(), "missing");
    await pass(60 * minute);
    assert.equal(asked.length, 5);
  });

  it("leaves the page when something else than the server says that it is missing", async () => {
    await answer("first");
    reading.shown();
    gone = false;
    await pass(28 * minute);
    await answer("missing");
    await answer("missing");
    assert.deepEqual([what(), looks], ["first", 1]);
    await pass(minute / 2);
    await answer("second");
    assert.equal(what(), "second");
  });

  it("is asked for on the way back, before it is due, whether the person may still open the artifact", async () => {
    await answer("first");
    reading.shown();
    reading.comeBack();
    await later();
    assert.equal(looks, 0);
    gone = false;
    reading.leave();
    reading.comeBack();
    await later();
    assert.deepEqual([what(), looks, asked.length], ["first", 1, 1]);
    gone = true;
    reading.leave();
    reading.comeBack();
    await later();
    assert.deepEqual([what(), looks, asked.length], ["missing", 2, 1]);
  });

  it("does not let a late word about that take away another page", async () => {
    await answer("first");
    reading.shown();
    let say = (_: boolean) => {};
    gone = new Promise(done => { say = done; });
    reading.leave();
    reading.comeBack();
    void reading.open();
    await answer("again");
    say(true);
    await later();
    assert.equal(what(), "again");
  });

  it("leaves the person with the version they read when a newer one takes its place, until a link in it fails", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    await answer("missing");
    await answer("newer", "v2");
    assert.equal(what(), "first");
    void reading.failed("missing");
    await answer("newest", "v2");
    assert.equal(what(), "newest");
  });

  it("opens the version that was replaced again if it is back, as the page's own address has ended", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    await answer("missing");
    await answer("newer", "v2");
    await pass(5 * minute);
    void reading.failed("missing");
    await answer("back", "v1");
    assert.equal(what(), "back");
  });

  it("goes on asking after a newer version came, and takes the page away once the artifact is gone", async () => {
    await answer("first");
    reading.shown();
    await pass(28 * minute);
    await answer("missing");
    await answer("newer", "v2");
    await pass(28 * minute);
    assert.deepEqual([asked.length, asked.at(-1)!.which], [4, newest]);
    await answer("newer still", "v3");
    assert.equal(what(), "first");
    await pass(28 * minute);
    // Without a second question: this one was for the newest already.
    await answer("missing");
    assert.deepEqual([asked.length, what()], [5, "missing"]);
  });
});

describe("an artifact that asks for a passcode", () => {
  beforeEach(() => { locked = true; });

  it("says so in place of missing, and nothing else of the server is asked about it", async () => {
    for (const why of ["unreachable", "problem"]) {
      await answer(why);
      assert.deepEqual([what(), locks], [why, 0]);
      void reading.open();
    }
    await answer("missing");
    assert.deepEqual([what(), locks], ["passcode", 1]);
    locked = false;
    void reading.open();
    await answer("missing");
    assert.deepEqual([what(), locks], ["missing", 2]);
  });

  it("stays the page that asks when the person comes back, until they open it", async () => {
    await answer("missing");
    reading.leave();
    reading.comeBack();
    await pass(60 * minute);
    assert.deepEqual([what(), asked.length, looks], ["passcode", 1, 0]);
    void reading.open();
    await answer("first");
    assert.equal(what(), "first");
  });

  it("asks again in place of the open page, which goes as soon as the server says that it is gone", async () => {
    await answer("first");
    reading.shown();
    let say!: (asks: boolean) => void;
    locked = new Promise(done => { say = done; });
    reading.leave();
    reading.comeBack();
    await later();
    assert.deepEqual([what(), locks], ["loading", 1]);
    // Another version could be out of reach, and the lost page would stay.
    assert.equal(await reading.choose("v2"), undefined);
    say(true);
    await later();
    assert.equal(what(), "passcode");
    await pass(60 * minute);
    assert.equal(asked.length, 1);
  });

  it("opens the version of the link, also after the newest was asked for in vain", async () => {
    reading.stop();
    asked = [];
    const linked = createReading(async (signal, which) => { asked.push({ which, signal, answer: async () => {} }); return { ok: false, reason: "missing" }; }, async () => true, async () => true, async () => undefined, "v2");
    await linked.open();
    await later();
    assert.equal(linked.now().problem, "passcode");
    await linked.open();
    linked.stop();
    assert.deepEqual(asked.map(({ which }) => which.version), ["v2", undefined, "v2", undefined]);
  });

  it("does not lose the version of the link if the person leaves while the newest is asked for", async () => {
    reading.stop();
    asked = [];
    const linked = createReading((signal, which) => new Promise(done => { asked.push({ which, signal, answer: async () => { done({ ok: false, reason: "missing" }); await later(); } }); }), async () => true, async () => true, async () => undefined, "v2");
    void linked.open();
    await asked[0]!.answer("missing");
    linked.leave();
    linked.comeBack();
    await later();
    linked.stop();
    assert.deepEqual(asked.map(({ which }) => which.version), ["v2", undefined, "v2"]);
  });

  it("is no late word over a page that has gone, or has been opened again", async () => {
    let say!: (asks: boolean) => void;
    locked = new Promise(done => { say = done; });
    await answer("missing");
    void reading.open();
    await answer("first");
    say(true);
    await later();
    assert.equal(what(), "first");
    locked = new Promise(done => { say = done; });
    void reading.open();
    await answer("missing");
    reading.stop();
    say(true);
    await later();
    assert.equal(what(), "loading");
  });
});

describe("another version", () => {
  beforeEach(async () => {
    await answer("first");
    reading.shown();
  });

  it("takes the page's place once its address is there, and is the one that opens from then on", async () => {
    const chosen = reading.choose("v2");
    assert.deepEqual([asked.at(-1)!.which, what(), reading.now().shown], [{ version: "v2" }, "first", true]);
    await answer("second", "v2");
    assert.deepEqual([await chosen, what(), reading.now().version, reading.now().shown], [undefined, "second", "v2", false]);
    void reading.failed("problem");
    void reading.open();
    assert.deepEqual(asked.at(-1)!.which, { version: "v2" });
  });

  it("finds a dead link in it, and does not jump to the newest", async () => {
    void reading.choose("v2");
    await answer("second", "v2");
    reading.shown();
    void reading.failed("missing");
    assert.deepEqual(asked.at(-1)!.which, { version: "v2" });
    await answer("again", "v2");
    assert.equal(what(), "deadlink");
  });

  it("leaves the page as it is if it does not open, and that one is renewed as before", async () => {
    await pass(27 * minute);
    for (const problem of problems) {
      const chosen = reading.choose("v2");
      await answer(problem);
      assert.deepEqual([await chosen, what(), reading.now().shown, reading.now().version], [{ ok: false, reason: problem }, "first", true, undefined]);
    }
    const { length } = asked;
    await pass(minute - 1);
    assert.equal(asked.length, length);
    await pass(1);
    assert.deepEqual([asked.length, asked.at(-1)!.which], [length + 1, same]);
  });

  it("cannot be chosen without a page, and what brings that back goes on", async () => {
    void reading.failed("missing");
    const { length } = asked;
    assert.deepEqual([await reading.choose("v2"), asked.length], [undefined, length]);
    await answer("other", "v2");
    assert.equal(what(), "other");
  });

  it("says nothing if the page went away meanwhile", async () => {
    const chosen = reading.choose("v2");
    await reading.failed("problem");
    await answer("second", "v2");
    assert.deepEqual([await chosen, what()], [undefined, "problem"]);
  });
});

describe("a page that does not come", () => {
  it("says why, and asks for a new address when the person tries again", async () => {
    for (const problem of problems) {
      await answer(problem);
      assert.equal(what(), problem);
      void reading.open();
      assert.deepEqual([what(), asked.at(-1)!.which], ["loading", newest]);
    }
    await answer("first");
    await reading.failed("unreachable");
    assert.equal(what(), "unreachable");
  });

  it("ends a renewal that was on its way, and asks nothing behind the page that says so", async () => {
    await answer("first");
    await pass(28 * minute);
    const renewal = asked.at(-1)!;
    await reading.failed("unreachable");
    assert.equal(renewal.signal.aborted, true);
    await renewal.answer("second");
    await pass(60 * minute);
    assert.deepEqual([asked.length, what()], [2, "unreachable"]);
  });

  it("is a dead link if the artifact is there and was open", async () => {
    await answer("first");
    reading.shown();
    void reading.failed("missing");
    assert.equal(what(), "loading");
    await answer("second");
    assert.equal(what(), "deadlink");
    void reading.open();
    await answer("third");
    assert.deepEqual([what(), reading.now().shown], ["third", false]);
  });

  it("is a missing artifact if that is gone meanwhile", async () => {
    await answer("first");
    reading.shown();
    void reading.failed("missing");
    await answer("missing");
    assert.equal(what(), "missing");
  });

  it("gets one more address if the first one had ended, and no third", async () => {
    await answer("first");
    void reading.failed("missing");
    await answer("second");
    assert.equal(what(), "second");
    void reading.failed("missing");
    await answer("third");
    assert.equal(what(), "problem");
  });

  it("is no dead link after the address has ended", async () => {
    await answer("first");
    reading.shown();
    mock.timers.setTime(start + 31 * minute);
    void reading.failed("missing");
    await answer("second");
    assert.equal(what(), "second");
  });
});

describe("a person who comes back to the app", () => {
  it("gets a new address for a page that had not come, also if the way was cut meanwhile", async () => {
    await answer("first");
    reading.leave();
    reading.comeBack();
    assert.deepEqual([what(), asked.length], ["loading", 2]);
    await answer("second");
    reading.leave();
    await reading.failed("unreachable");
    reading.comeBack();
    assert.deepEqual([what(), asked.length], ["loading", 3]);
  });

  it("finds a stopped page stopped, and one that did not open as it was", async () => {
    gone = false;
    await answer("first");
    reading.shown();
    reading.stopped();
    reading.leave();
    reading.comeBack();
    assert.deepEqual([asked.length, reading.now().stopped, what()], [1, true, "first"]);
    reading.shown();
    assert.equal(reading.now().stopped, false);
    await reading.failed("problem");
    reading.leave();
    reading.comeBack();
    assert.deepEqual([asked.length, what()], [1, "problem"]);
  });
});

it("ends with the page: no late answer, no more questions", async () => {
  const [first] = asked;
  reading.stop();
  await first!.answer("first");
  assert.deepEqual([first!.signal.aborted, what()], [true, "loading"]);
  void reading.open();
  await answer("second");
  reading.stop();
  await pass(60 * minute);
  assert.equal(asked.length, 2);
});

describe("the copy that the phone keeps", () => {
  const kept = { copy: { name: "one", version: "v1" } as Copy, view: { folder: "one", server: "https://team.example.test", path: "", kept: "{}" } }, open = () => reading.now().kept === kept;
  beforeEach(() => { copy = kept; gone = false; });

  it("shows a pin before the network responds and hands over only when the live page appears", async () => {
    void reading.openPinned();
    await later();
    assert.equal(reading.now().preview, kept);
    await answer("live");
    assert.equal(url(), "live");
    assert.equal(reading.now().preview, kept);
    reading.shown();
    assert.equal(reading.now().preview, undefined);
  });

  it("keeps the page someone has started using even when a late live page arrives", async () => {
    void reading.openPinned();
    await later();
    reading.stay();
    assert.equal(asked.at(-1)!.signal.aborted, false);
    await answer("live");
    assert.equal(reading.now().online, "v1");
    assert.equal(open(), true);
    assert.equal(url(), undefined);
    assert.equal(reading.now().preview, undefined);
  });

  it("still checks access after touching a pin and retries a lost connection", async () => {
    void reading.openPinned();
    await later();
    reading.stay();
    await answer("unreachable");
    const before = asked.length;
    await pass(minute);
    assert.equal(asked.length, before + 1);
    await answer("live");
    assert.equal(reading.now().online, "v1");
    void reading.openPinned();
    await later();
    reading.stay();
    await answer("missing");
    assert.equal(what(), "missing");
    assert.equal(open(), false);
  });

  it("keeps the visible pin if the system stops the web view loading behind it", async () => {
    void reading.openPinned();
    await later();
    await answer("live");
    reading.stopped();
    assert.equal(open(), true);
    assert.equal(reading.now().online, "v1");
    assert.equal(reading.now().stopped, false);
  });

  it("checks the preview for edits even when a different version arrives", async () => {
    void reading.openPinned();
    await later();
    await answer("live", "v2");
    assert.equal(reading.now().preview, kept);
    assert.equal(url(), "live");
  });

  it("keeps a pin on a lost connection and clears the preview on a refusal", async () => {
    void reading.openPinned();
    await later();
    await answer("unreachable");
    assert.equal(open(), true);
    void reading.openPinned();
    await later();
    await answer("missing");
    assert.equal(reading.now().preview, undefined);
    assert.equal(open(), false);
    assert.equal(what(), "missing");
  });

  it("gives way to the page for a passcode, a pin that the person has touched too", async () => {
    locked = true;
    for (const touched of [false, true]) {
      void reading.openPinned();
      await later();
      if (touched) reading.stay();
      await answer("missing");
      assert.deepEqual([what(), open(), reading.now().preview], ["passcode", false, undefined]);
    }
  });

  it("opens if the server gives no page, and never if it says that there is none", async () => {
    for (const [why, opens] of [["unreachable", true], ["problem", true], ["missing", false]] as const) {
      void reading.open();
      await later();
      await answer(why);
      assert.deepEqual([open(), reading.now().address, reading.now().problem], [opens, undefined, opens ? undefined : why], why);
    }
  });

  it("says that the phone cannot show it, not that the server had a problem, and asks nobody again", async () => {
    void reading.openCopy();
    await later();
    asked = [];
    await reading.failed("problem");
    await pass(5 * minute);
    assert.deepEqual([reading.now().kept, what(), asked.length], [undefined, "copy", 0]);
  });

  it("opens at once if the server did not answer a moment ago, and only then is the server asked", async () => {
    asked = [];
    void reading.openCopy();
    await later();
    assert.deepEqual([open(), asked.length], [true, 0]);
    await pass(0);
    await answer("first", "v2");
    assert.deepEqual([open(), reading.now().online], [true, "v2"]);
    void reading.openCopy();
    await later();
    gone = true;
    await pass(0);
    await answer("missing");
    assert.equal(what(), "missing");
  });

  it("takes the place of a page that did not come", async () => {
    await answer("first");
    void reading.failed("unreachable");
    await later();
    assert.equal(open(), true);
    void reading.failed("problem");
    await later();
    assert.equal(what(), "copy");
  });

  it("is no copy if the phone has none, or if the person has gone meanwhile", async () => {
    copy = undefined;
    await answer("unreachable");
    assert.equal(what(), "unreachable");
    copy = kept;
    void reading.open();
    await later();
    const said = answer("unreachable");
    reading.stop();
    await said;
    assert.equal(open(), false);
  });

  it("stays when the server is there again, which it says, until the person wants the server's page", async () => {
    await answer("unreachable");
    reading.shown();
    await pass(minute);
    await answer("unreachable");
    assert.deepEqual([open(), reading.now().online], [true, undefined]);
    await pass(minute);
    await answer("second", "v2");
    assert.deepEqual([open(), reading.now().online, reading.now().shown], [true, "v2", true]);
    const count = asked.length;
    await pass(60 * minute);
    assert.equal(asked.length, count);
    void reading.open();
    await later();
    await answer("third", "v2");
    assert.deepEqual([open(), url()], [false, "third"]);
  });

  it("asks when the person comes back, and goes only by the server's own word", async () => {
    await answer("unreachable");
    reading.shown();
    for (const [is, stays] of [[false, true], [true, false]] as const) {
      gone = is;
      reading.leave();
      reading.comeBack();
      await later();
      await answer("missing");
      assert.deepEqual([open(), reading.now().problem], [stays, stays ? undefined : "missing"]);
    }
  });
});
