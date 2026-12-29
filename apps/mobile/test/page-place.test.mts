import assert from "node:assert/strict";
import { describe, it } from "node:test";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { keepsPlace } from "@reslope/contracts/page-place";

/** The size of the screen, how high the page is, and where the part that the person reads is in it and how high. */
type Layout = [wide: number, tall: number, page: number, from: number, high: number];
/** After so many milliseconds the page is laid out like that, and the system may have scrolled it. */
type Step = [time: number, layout: Layout, scrolled?: number];

/** What an iPhone 17 Pro on iOS 27.2 did with a long text at paragraph 31, or 30 of the last one, before the reader had its least width.
    Left out: one point more at 400 ms, in a page that nothing held any more. */
const upright: Layout = [402, 812, 7163, 3590, 102], sideways: Layout = [750, 402, 7883, 3950, 114], narrow: Layout = [278, 812, 10223, 5120, 153], fixed: Layout = [402, 812, 7163, 3471, 102];
const recorded: Record<string, { from: Layout; at: number; steps: Step[] }> = {
  "sideways": { from: upright, at: 3400, steps: [[-17, [402, 812, 7883, 3950, 114], 3860], [0, sideways, 3510], [30, sideways, 3859]] },
  "back upright": { from: sideways, at: 3859, steps: [[-38, [750, 402, 10223, 5120, 153], 4988], [0, narrow], [32, narrow, 6059], [116, upright, 4182]] },
  "back upright, with a late scroll": { from: sideways, at: 3859, steps: [[-17, [750, 402, 10223, 5120, 153], 5004], [0, narrow, 4951], [34, narrow, 6081], [133, upright, 4197], [167, upright, 2412]] },
  // Then the comments come in beside the page, and it gets two more widths.
  "sideways, with the comments open": { from: upright, at: 3462, steps: [[-41, [402, 812, 8693, 4355, 128], 4202], [-25, [402, 812, 10223, 5120, 153], 4941], [-17, [402, 812, 7883, 3950, 114], 3810], [0, sideways, 3462],
    [135, [462, 402, 5633, 2825, 77]], [191, [462, 402, 7163, 3590, 102]], [201, [416, 402, 7163, 3590, 102]]] },
  "sideways, with text that does not grow": { from: fixed, at: 3291, steps: [[-26, [402, 812, 4103, 1992, 51], 3291], [0, [750, 402, 4103, 1992, 51]]] },
};

const around = (part: Element): Element[] => part.parentElement ? [part.parentElement, ...around(part.parentElement)] : [];

/** A page with a clock of its own. `snap`: it rests only at multiples of so much of the screen's height.
    As on an iPhone the page is really where the system has it, and hears of that one frame late, in whole points. Until then it takes its own word for
    done. A fixed place replaces the real one. A distance is added to it, wherever it is by then. */
function open([...first]: Layout, start: number, snap = false, body = "<p>Text</p>") {
  const { window: page } = new JSDOM(body, { runScripts: "outside-only" }), root = page.document.documentElement, part = page.document.querySelector<HTMLElement>("#part") ?? page.document.querySelector("p")!;
  let now = first as Layout, at = start, real = start, shown = start, clock = 0, last = 0, grows = () => {}, moves = 0;
  const waiting = new Map<number, [number, () => void]>();
  const after = (time: number, run: () => void) => { waiting.set(++last, [clock + time, run]); return last; };
  const pass = (time: number) => {
    for (const until = clock + time;;) {
      const [next] = [...waiting].filter(([, [due]]) => due <= until).sort(([, a], [, b]) => a[0] - b[0]);
      if (!next) { clock = until; return; }
      waiting.delete(next[0]);
      clock = Math.max(clock, next[1][0]);
      next[1][1]();
    }
  };
  const fit = (to: number) => Math.max(0, Math.min(snap ? Math.round(to / now[1]) * now[1] : to, now[2] - now[1]));
  const set = (to: number) => {
    const before = at;
    at = real = shown = fit(to);
    return at !== before;
  };
  const asks = (to: number, then: number) => {
    if (Math.round(fit(to)) !== at) moves++;
    at = Math.round(fit(to));
    real = fit(then);
  };
  const scrolls = () => root.ownerDocument.dispatchEvent(new page.Event("scroll"));
  Object.defineProperties(page.document, { scrollingElement: { value: root }, elementsFromPoint: { value: () => [part, ...around(part)] } });
  Object.defineProperties(root, {
    scrollTop: { get: () => at }, scrollHeight: { get: () => now[2] },
    scrollBy: { value: ({ top }: { top: number }) => asks(at + top, real + top) }, scrollTo: { value: ({ top }: { top: number }) => asks(top, Math.round(top)) },
  });
  const frame = () => {
    const heard = Math.round(shown);
    shown = real;
    after(16, frame);
    if (heard === at) return;
    at = heard;
    scrolls();
  };
  Object.defineProperties(page, {
    innerWidth: { get: () => now[0] }, innerHeight: { get: () => now[1] }, performance: { value: { now: () => clock } },
    setTimeout: { value: (run: () => void, time: number) => after(time, run) }, clearTimeout: { value: (id: number) => waiting.delete(id) },
    requestAnimationFrame: { value: (run: () => void) => after(16, run) },
    ResizeObserver: { value: class { constructor(run: () => void) { grows = run; } observe() {} } },
  });
  part.getBoundingClientRect = () => ({ top: now[3] - at, height: now[4] }) as DOMRect;
  page.eval(keepsPlace);
  frame();
  const one = {
    page, part, pass, moves: () => moves, at: () => at,
    scroll(to: number) { set(to); scrolls(); },
    lay([...next]: Layout, to?: number) {
      const [wide, tall, high] = now, before = at;
      now = next as Layout;
      if (to !== undefined) set(to);
      else [at, real, shown] = [fit(at), fit(real), fit(shown)];
      const moved = at !== before;
      if (wide !== now[0] || tall !== now[1]) page.dispatchEvent(new page.Event("resize"));
      if (moved) scrolls();
      if (high !== now[2]) grows();
    },
    play(steps: Step[]) {
      let time = steps[0]![0];
      for (const [next, layout, to] of steps) { pass(next - time); one.lay(layout, to); time = next; }
    },
    /** Which part of the paragraph is at the line, a quarter down the screen. */
    down: () => (at + now[1] / 4 - now[3]) / now[4],
  };
  // As a person comes there.
  one.scroll(start);
  pass(300);
  return one;
}
const same = (one: ReturnType<typeof open>, before: number, name?: string) => assert.ok(Math.abs(one.down() - before) < 0.03, `${name ?? "at the line"}: ${before.toFixed(2)} → ${one.down().toFixed(2)} paragraphs`);

describe("the script that keeps an iPhone's page at its place while the phone turns", () => {
  for (const [name, { from, at, steps }] of Object.entries(recorded)) it(`does so against all that a real one did: ${name}`, () => {
    const one = open(from, at), before = one.down();
    one.play(steps);
    one.pass(100);
    same(one, before);
    one.pass(3000);
    same(one, before);
  });

  it("comes back to the same line after three turns, and adds up no small errors", () => {
    const one = open(upright, 3400), before = one.down(), first = one.at();
    for (let turn = 0; turn < 3; turn++) for (const which of ["sideways", "back upright, with a late scroll"]) {
      one.play(recorded[which]!.steps);
      one.pass(2000);
      same(one, before, `${which} ${turn}`);
    }
    assert.ok(Math.abs(one.at() - first) <= 1);
  });

  it("comes back to a place that the turned page was too short to show at the line", () => {
    const one = open(upright, 3400), before = one.down();
    one.lay([750, 402, 3900, 3700, 114]);
    one.pass(1000);
    assert.equal(one.at(), 3900 - 402);
    one.lay(upright);
    one.pass(1000);
    same(one, before);
  });

  it("stays on a slide where the page snaps, also after the system has gone to another", () => {
    // Slide 4 of 9, each as high as the screen, and its heading.
    const slide = (wide: number, tall: number): Layout => [wide, tall, 9 * tall, 3 * tall + 0.2 * tall, 60], one = open(slide(402, 812), 3 * 812, true);
    for (let turn = 0; turn < 3; turn++) {
      one.play([[0, slide(750, 402), 5 * 402], [33, slide(750, 402), 6 * 402]]);
      one.pass(1000);
      assert.equal(one.at(), 3 * 402);
      one.play([[0, slide(402, 812), 1 * 812], [33, slide(402, 812), 2 * 812]]);
      one.pass(1000);
      assert.equal(one.at(), 3 * 812);
    }
  });

  it("leaves the page to a finger, a wheel and a key at once, and notes the place where they left it", () => {
    for (const kind of ["touchstart", "touchmove", "wheel", "keydown"]) {
      const one = open(upright, 3400);
      one.lay(sideways, 3510);
      one.pass(50);
      one.page.dispatchEvent(new one.page.Event(kind));
      one.scroll(3800);
      one.pass(1000);
      assert.equal(one.at(), 3800, kind);
      const before = one.down();
      one.play(recorded["back upright"]!.steps);
      one.pass(1000);
      same(one, before, kind);
    }
  });

  it("leaves a page where it scrolls itself, once all sizes have been the same for a moment", () => {
    const one = open(upright, 3400);
    one.lay(sideways, 3510);
    one.pass(200);
    one.scroll(1200);
    one.pass(1000);
    assert.equal(one.at(), 1200);
  });

  it("does nothing if somebody still scrolls when the phone turns", () => {
    const one = open(upright, 3400);
    for (let to = 3300; to > 1000; to -= 100) { one.scroll(to); one.pass(16); }
    one.lay(sideways, 1500);
    one.pass(1000);
    assert.deepEqual([one.at(), one.moves()], [1500, 0]);
  });

  it("goes by what the person sees also if the page has grown above it", () => {
    const one = open(upright, 3400);
    one.lay([402, 812, 7263, 3690, 102]);
    one.pass(300);
    const before = one.down();
    one.play(recorded.sideways!.steps);
    one.pass(1000);
    same(one, before);
  });

  it("ends after a second and a half, however long the page goes on changing", () => {
    const one = open(upright, 3400), change = (step: number) => { one.lay([750, 402, 7883 + step, 3950 + step, 114]); one.pass(100); };
    one.lay(sideways, 3510);
    for (let step = 5; step < 90; step += 5) change(step);
    const moves = one.moves();
    assert.ok(moves > 5);
    change(300);
    assert.equal(one.moves(), moves);
  });

  it("does nothing at the start of a page, without a turn, or if the part is gone", () => {
    const top = open(upright, 0);
    top.lay(sideways, 40);
    top.pass(1000);
    assert.deepEqual([top.at(), top.moves()], [40, 0]);
    const calm = open(upright, 3400);
    calm.lay([402, 500, 7163, 3590, 102]);
    calm.pass(1000);
    assert.deepEqual([calm.at(), calm.moves()], [3400, 0]);
    const gone = open(upright, 3400);
    gone.part.getBoundingClientRect = () => ({ top: 0, height: 0 }) as DOMRect;
    gone.lay(sideways, 3510);
    gone.pass(1000);
    assert.deepEqual([gone.at(), gone.moves()], [3510, 0]);
  });

  /** Slides of a document one below the other, 14 points between them, each with a layer of text that is made anew for a new width, as in our viewer. Slide 4 of 9 is read. */
  function slides() {
    const wide = [402, 402, 402, 402, 402, 402, 402, 402, 402], high = (each: number) => Math.floor((each - 24) * 9 / 16), top = (slide: number) => 54 + wide.slice(0, slide).reduce((sum, each) => sum + high(each) + 14, 0);
    const layout = (across: number, tall: number): Layout => [across, tall, top(9) + 26, top(3) + 40, 30];
    const one = open(layout(402, 700), 0, false, `<main>${Array.from({ length: 9 }, (_, slide) => `<section><div><p${slide === 3 ? " id=part" : ""}>Text</p></div></section>`).join("")}</main>`), { page, part } = one, root = page.document.documentElement, frame = part.closest("section")!;
    const box = (from: number, height: number) => ({ top: from - root.scrollTop, height }) as DOMRect;
    // Until its slide is drawn anew the text has the size that it had.
    let text = 402;
    part.getBoundingClientRect = () => part.isConnected ? box(top(3) + 0.2 * high(text), 0.1 * high(text)) : box(root.scrollTop, 0);
    frame.getBoundingClientRect = () => box(top(3), high(wide[3]!));
    frame.parentElement!.getBoundingClientRect = () => box(54, top(9) - 54);
    one.scroll(top(3) + 0.25 * high(402) - 175);
    one.pass(300);
    return { ...one, down: () => (one.at() + page.innerHeight / 4 - top(3)) / high(wide[3]!),
      /** One slide after the other gets its new size, and then its text. */
      turn(across: number, tall: number, each: number, screen = across) {
        one.lay(layout(screen, tall));
        for (let slide = 0; slide < 9; slide++) {
          wide[slide] = across;
          one.lay(layout(screen, tall));
          one.pass(each);
          if (slide === 3) { frame.querySelector("div")?.remove(); text = across; }
        }
        one.pass(1000);
      } };
  }

  it("keeps the slide of a document whose text is made anew while its slides grow one after the other", () => {
    const one = slides(), before = one.down();
    for (let turn = 0; turn < 3; turn++) for (const [across, tall] of [[750, 402], [402, 700]] as const) {
      one.turn(across, tall, 40);
      same(one, before, `${across} ${turn}`);
    }
  });

  it("goes by what is around a part that the page takes out, as long as this turn lasts, and never by the whole page", () => {
    // A row is dropped from a list: the list is held, and somebody who scrolls still ends it.
    const one = open(upright, 3400, false, "<ul><p>Text</p></ul>"), list = one.page.document.querySelector("ul")!, root = one.page.document.documentElement;
    let [from, high] = [3000, 1200];
    list.getBoundingClientRect = () => ({ top: from - root.scrollTop, height: high }) as DOMRect;
    one.scroll(3401);
    one.pass(300);
    const share = () => (one.at() + one.page.innerHeight / 4 - from) / high, before = share();
    one.lay(sideways, 3510);
    [from, high] = [3300, 1100];
    one.part.getBoundingClientRect = () => ({ top: 0, height: 0 }) as DOMRect;
    one.pass(100);
    assert.ok(Math.abs(share() - before) < 0.01, `${before} → ${share()}`);
    one.page.dispatchEvent(new one.page.Event("touchstart"));
    one.scroll(1200);
    one.pass(1000);
    assert.equal(one.at(), 1200);
    // A section that closes keeps the heights of what it hides.
    const closed = open(upright, 3400, false, "<details><p>Text</p></details>"), section = closed.part.parentElement!;
    let tall = 1200;
    section.getBoundingClientRect = () => ({ top: 3000 - closed.at(), height: tall }) as DOMRect;
    closed.scroll(3401);
    closed.pass(300);
    const at = (closed.at() + 203 - 3000) / tall;
    closed.lay(sideways, 3510);
    tall = 40;
    closed.part.checkVisibility = () => false;
    closed.pass(1000);
    assert.ok(Math.abs((closed.at() + 100.5 - 3000) / tall - at) < 0.03);
    // Nothing of it is left but the body: the page is another one.
    const other = open(upright, 3400, false, "<ul><p>Text</p></ul>");
    other.page.document.body.getBoundingClientRect = () => ({ top: -other.at(), height: 7163 }) as DOMRect;
    other.scroll(3401);
    other.pass(300);
    other.part.getBoundingClientRect = () => ({ top: 0, height: 0 }) as DOMRect;
    other.lay(sideways, 3510);
    other.pass(1000);
    assert.deepEqual([other.at(), other.moves()], [3510, 0]);
  });

  it("asks nothing of the page but sizes, and has no word for the app", () => {
    assert.doesNotMatch(keepsPlace, /webkit|postMessage|text|html|value|location|cookie|fetch|window\./i);
  });
});
