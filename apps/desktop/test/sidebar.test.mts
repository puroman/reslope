import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { createSidebar, scripts } from "../src/sidebar.ts";

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
type Question = { script: string; answer(value?: unknown): void; fail(): void };

/** A page that answers when the test says so. `asks` are the questions that wait. */
function setup(options = {}) {
  const asks: Question[] = [], states: unknown[] = [];
  let count = 0;
  const sidebar = createSidebar(script => new Promise((resolve, reject) => {
    count++;
    const over = <T,>(act: (value: T) => void) => (value: T) => { asks.splice(asks.indexOf(question), 1); act(value); };
    const question: Question = { script, answer: over(resolve), fail: over(() => reject(new Error("gone"))) as () => void };
    asks.push(question);
  }), () => states.push(sidebar.state()), { patience: 60, rest: 10, ...options });
  const waiting = (script: string) => asks.filter(ask => ask.script === script);
  /** Answers the last question of this kind. */
  async function answer(script: string, value?: unknown) {
    for (const end = Date.now() + 1000; !waiting(script).length && Date.now() < end;) await pause(1);
    waiting(script).at(-1)!.answer(value);
    await pause(1);
  }
  return { sidebar, states, asks, waiting, answer, count: () => count };
}

it("follows the page on the screen, with one question that waits", async () => {
  const { sidebar, states, waiting, answer } = setup();
  sidebar.watch(true);
  assert.equal(waiting(scripts.read).length, 0, "There is no page yet");
  sidebar.page(true);
  await answer(scripts.read, "open");
  for (const next of ["closed", "open", undefined, "closed"]) {
    assert.equal(waiting(scripts.change).length, 1);
    await answer(scripts.change);
    await answer(scripts.read, next);
  }
  assert.deepEqual(states, ["open", "closed", "open", null, "closed"]);
});

it("takes nothing but the two words", async () => {
  const { sidebar, states, answer } = setup();
  sidebar.watch(true);
  sidebar.page(true);
  await answer(scripts.read, "open");
  for (const next of ["OPEN", true, { toString: () => "open" }, ["closed"], "", "open;dark", ",", 1]) {
    await answer(scripts.change);
    await answer(scripts.read, next);
    assert.equal(sidebar.state(), null);
  }
  assert.deepEqual(states, ["open", null]);
});

it("takes the theme that the person has chosen, in three words, and keeps the last one", async () => {
  const { sidebar, answer, waiting } = setup(), themes: unknown[] = [];
  sidebar.watch(true);
  sidebar.page(true);
  assert.equal(sidebar.theme(), undefined);
  await answer(scripts.read, ",dark");
  for (const next of ["open,light", "open,system", "closed,DARK", "closed,red", "open", ["open", "dark"], ",light"]) {
    await answer(scripts.change);
    await answer(scripts.read, next);
    themes.push([sidebar.state(), sidebar.theme()]);
  }
  assert.deepEqual(themes, [["open", "light"], ["open", "system"], ["closed", "system"], ["closed", "system"], ["open", "system"], [null, "system"], [null, "light"]]);
  // A choice that changes nothing on the page is found when the system changes.
  sidebar.look();
  await answer(scripts.read, ",dark");
  assert.deepEqual([sidebar.theme(), waiting(scripts.change).length], ["dark", 1]);
  sidebar.page(false);
  assert.equal(sidebar.theme(), "dark");
  sidebar.look();
  assert.equal(waiting(scripts.read).length, 0, "There is no page to ask");
});

it("takes only a colour that was read from an artifact", async () => {
  const { sidebar, answer } = setup(), colors: unknown[] = [];
  sidebar.watch(true);
  sidebar.page(true);
  await answer(scripts.read, ",dark,page,rgb(255, 90, 54)");
  assert.equal(sidebar.color(), "#ff5a36");
  // The white with a "#" is what older servers say for a colour that they do not know.
  for (const next of ["#ffffff", "rgb(255, 255, 255)", "#000000", "rgb(256, 0, 0)", "rgba(1, 2, 3, 0.5)", "rgb(1, 2, 3);--x:url(//a.example)", "red", "", "rgb(0, 9, 16)"]) {
    await answer(scripts.change);
    await answer(scripts.read, "open,dark,library," + next);
    colors.push(sidebar.color());
  }
  assert.deepEqual(colors, [undefined, "#ffffff", ...Array(6).fill(undefined), "#000910"]);
  sidebar.page(false);
  assert.equal(sidebar.color(), undefined);
});

it("knows what the page shows, and keeps that while the page is late", async () => {
  const { sidebar, answer } = setup(), shown: unknown[] = [];
  const now = () => [sidebar.kind(), sidebar.drawer(), sidebar.dialog()];
  sidebar.watch(true);
  sidebar.page(true);
  assert.deepEqual(now(), ["", false, false]);
  await answer(scripts.read, ",light,");
  for (const next of ["", "page", "library", "library drawer", "library dialog", "library drawer dialog", "LIBRARY", "else"]) {
    await answer(scripts.change);
    await answer(scripts.read, "open,light," + next + ",#ffffff");
    shown.push(now());
  }
  assert.deepEqual(shown, [["", false, false], ["page", false, false], ["library", false, false], ["library", true, false], ["library", false, true], ["library", true, true], ["", false, false], ["", false, false]]);
  await answer(scripts.change);
  await answer(scripts.read, "open,light,library,");
  await answer(scripts.change);
  await pause(90);
  assert.deepEqual([sidebar.state(), sidebar.kind()], [null, "library"]);
  sidebar.page(false);
  assert.equal(sidebar.kind(), "");
});

it("reads the theme under the name that the interface uses", () => {
  const key = readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/theme")), "utf8").match(/THEME_KEY = ("[^"]+")/)![1];
  assert.ok(scripts.read.includes(`localStorage.getItem(${key})`));
});

it("does not count an answer of the page before, and asks the new one once", async () => {
  const { sidebar, states, asks, waiting, answer } = setup();
  sidebar.watch(true);
  sidebar.page(true);
  await pause(1);
  const old = [...asks];
  sidebar.page(false);
  sidebar.page(true);
  await answer(scripts.read, "closed");
  for (const question of old) question.answer("open");
  await pause(30);
  assert.deepEqual([states, waiting(scripts.change).length, waiting(scripts.read).length], [["closed"], 1, 0]);
  sidebar.page(false);
  assert.equal(sidebar.state(), null);
});

it("asks nothing while another server is on the screen, and never waits twice", async () => {
  const { sidebar, states, waiting, answer, count } = setup();
  sidebar.watch(true);
  sidebar.page(true);
  await answer(scripts.read, "open");
  for (let round = 0; round < 3; round++) {
    sidebar.watch(false);
    const before = count();
    await pause(30);
    assert.equal(count(), before);
    sidebar.watch(true);
    await answer(scripts.read, "open");
    assert.equal(waiting(scripts.change).length, 1);
  }
  // It closes meanwhile, for example because the window became narrow.
  sidebar.watch(false);
  await answer(scripts.change);
  await pause(30);
  assert.deepEqual([states, waiting(scripts.read).length], [["open"], 0]);
  sidebar.watch(true);
  await answer(scripts.read, "closed");
  assert.deepEqual([states, waiting(scripts.change).length], [["open", "closed"], 1]);
});

it("asks a page that always answers only some times a second", async () => {
  let asked = 0;
  const sidebar = createSidebar(async () => asked++ % 2 ? "open" : "closed", () => {});
  sidebar.watch(true);
  sidebar.page(true);
  await pause(1000);
  sidebar.page(false);
  assert.ok(asked >= 10 && asked <= 24, String(asked));
  const before = asked;
  await pause(300);
  assert.equal(asked, before);
});

it("is off while the page does not answer, and comes back with the answer", async () => {
  const { sidebar, states, waiting, answer } = setup();
  sidebar.watch(true);
  sidebar.page(true);
  await answer(scripts.read, "open");
  const pressed = sidebar.toggle();
  await pause(100);
  assert.deepEqual(states, ["open", null]);
  await answer(scripts.toggle);
  await pressed;
  await answer(scripts.read, "closed");
  assert.deepEqual([states, waiting(scripts.change).length], [["open", null, "closed"], 1]);
});

it("ends without a sound when the page is gone", async () => {
  const lost: unknown[] = [], note = (error: unknown) => lost.push(error);
  process.on("unhandledRejection", note);
  for (const script of [scripts.read, scripts.change]) {
    const { sidebar, asks, answer } = setup();
    sidebar.watch(true);
    sidebar.page(true);
    if (script === scripts.change) {
      await answer(scripts.read, "open");
      void sidebar.toggle();
    }
    for (const question of [...asks]) question.fail();
    await pause(20);
    assert.deepEqual([sidebar.state(), asks.length], [null, 0]);
  }
  process.off("unhandledRejection", note);
  assert.deepEqual(lost, []);
});

it("presses nothing on a page without a sidebar or behind another one", async () => {
  const { sidebar, waiting, answer } = setup();
  await sidebar.toggle();
  sidebar.watch(true);
  sidebar.page(true);
  await answer(scripts.read);
  await sidebar.toggle();
  await answer(scripts.change);
  await answer(scripts.read, "open");
  sidebar.watch(false);
  await sidebar.toggle();
  assert.equal(waiting(scripts.toggle).length, 0);
});

it("tells the page what is on a server, whatever the name of the server is", () => {
  const words = { plan: { server: `"); alert(1); ("\u2028</script>\\`, state: "same" as const } }, window: { reslopeMoves?: unknown } = {}, events: string[] = [];
  new Function("window", "dispatchEvent", scripts.moves(words))(window, (event: Event) => events.push(event.type));
  assert.deepEqual(window.reslopeMoves, { plan: words.plan });
  assert.deepEqual(events, ["reslope:moves"]);
});

it("gives the keyboard back to a field of the sidebar on macOS, unless something else has it", async () => {
  /** What the script needs of a page. The sidebar opens and closes with the event. */
  function page(window: string) {
    const body = { closest: () => null, matches: () => false }, field = { closest: (where: string) => where === "#feed-filters" ? {} : null, matches: () => true, blur() { document.activeElement = body; }, focus() { document.activeElement = field; } };
    const root = { dataset: { window, sidebar: "open" } }, document = { documentElement: root, body, activeElement: field as object };
    const context: Record<string, unknown> = { document, setTimeout, Event, MutationObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: (then: () => void) => setTimeout(then, 1),
      dispatchEvent: () => { root.dataset.sidebar = root.dataset.sidebar === "open" ? "closed" : "open"; } };
    context.window = context;
    return { document, field, body, toggle: () => runInNewContext(scripts.toggle, context) as Promise<string> };
  }
  const mac = page("mac");
  assert.deepEqual([await mac.toggle(), mac.document.activeElement === mac.body], ["closed", true]);
  assert.deepEqual([await mac.toggle(), mac.document.activeElement === mac.field], ["open", true]);
  await mac.toggle();
  const other = mac.document.activeElement = { closest: () => null, matches: () => false };
  await mac.toggle();
  assert.equal(mac.document.activeElement, other);
  // A field that lost the keyboard before the sidebar closed does not get it.
  await mac.toggle();
  mac.document.activeElement = mac.body;
  await mac.toggle();
  assert.equal(mac.document.activeElement, mac.body);
  const linux = page("");
  await linux.toggle();
  await linux.toggle();
  assert.equal(linux.document.activeElement, linux.body);
});
