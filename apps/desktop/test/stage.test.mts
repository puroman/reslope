import assert from "node:assert/strict";
import { it } from "node:test";
import type { ServerView } from "../src/server-view.ts";
import { createStage, lights, showLights, strip, type Form } from "../src/stage.ts";

interface View { name: string; bounds: { x: number; y: number; width: number; height: number }; webContents: { getZoomFactor(): number; isFocused(): boolean; focus(): void }; setBounds(bounds: View["bounds"]): void }
/** A window with the app's own view and one page. `log` has what happens, each with the view that is in front at that moment. */
function draw(first: Form, says: { kind: "library" | "page" | ""; sidebar?: "open" | "closed"; dialog?: boolean; full?: boolean; drawer?: boolean; away?: boolean; reloads?: boolean }, zoom = 1, clear = false) {
  const log: string[] = [], alone: boolean[] = [], bars: number[] = [];
  let stands = "", ready = 0;
  const view = (name: string): View => ({ name, bounds: { x: 0, y: 0, width: 0, height: 0 }, webContents: { getZoomFactor: () => zoom, isFocused: () => false, focus() {} }, setBounds(bounds) { this.bounds = bounds; } });
  const own = view("own"), server = view("page"), children = [server, own];
  const contentView = { children, addChildView(view: View) { children.splice(children.indexOf(view), 1); children.push(view); } };
  const note = (what: string) => { log.push(`${what}: ${children.at(-1)!.name}`); };
  const place = () => says.kind === "library" ? "top" : "below";
  const page = { view: server, reading: () => says.kind === "page" ? { said: { full: says.full } } : undefined, stands: () => stands === place(),
    stand: async (at: string) => { note("stand " + at); const changed = stands !== at; stands = at; return changed; },
    sidebar: { kind: () => says.kind, state: () => says.sidebar ?? null, dialog: () => !!says.dialog, drawer: () => !!says.drawer, narrow: async () => !!says.drawer,
      toggle: async () => { note("toggle"); says.sidebar = says.sidebar === "open" ? "closed" : "open"; } } } as unknown as ServerView;
  const other = { ...page, sidebar: { ...page.sidebar, toggle: async () => { note("toggle of the other"); } } } as ServerView;
  const stage = createStage({ window: { isDestroyed: () => false, getContentBounds: () => ({ width: 1200, height: 800 }), contentView } as never,
    own: { view: own as never, paint: async () => { note("paint " + (stage.rail() ?? (stage.full() ? "full" : "below"))); if (says.reloads) stands = ""; return stage.rail() ? { width: stage.rail() === "open" ? 243 : 44, height: stage.rail() === "open" ? 84 : strip } : null; } },
    page: () => says.away ? other : page, front: () => server as never, views: () => [server] as never, state: async () => ({}) as never, ready: () => { ready++; }, alone: on => { alone.push(on); }, bar: height => { bars.push(height); }, clear }, first);
  return { stage, log, says, alone, bars, ready: () => ready, order: () => children.map(({ name }) => name), own: () => own.bounds, page: () => server.bounds };
}
const whole = { x: 0, y: 0, width: 1200, height: 800 };

it("gives the library the whole window, with the strip on its sidebar", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  assert.deepEqual([at.page(), at.own(), at.order(), at.ready()], [whole, { ...whole, width: 243, height: 84 }, ["page", "own"], 1]);
});

it("changes the strip only behind the page when the sidebar opens or closes", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  for (let n = 0; n < 20; n++) {
    at.log.length = 0;
    await at.stage.toggle();
    // Whatever the strip draws, and while the page moves its sidebar, the page is in front.
    assert.deepEqual(at.log, n % 2 ? ["paint open: page", "toggle: page", "paint open: page"] : ["toggle: page", "paint closed: page"]);
    assert.deepEqual([at.page(), at.order(), at.own().width], [whole, ["page", "own"], n % 2 ? 243 : 44]);
  }
});

it("keeps the strip in front of a page that is see-through, with its rows only on an open sidebar", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" }, 1, true);
  await at.stage.follow();
  for (let n = 0; n < 20; n++) {
    at.log.length = 0;
    await at.stage.toggle();
    assert.deepEqual(at.log, n % 2 ? ["toggle: own", "paint open: own"] : ["paint closed: own", "toggle: own"]);
    assert.deepEqual([at.order(), at.own().width, at.stage.rail()], [["page", "own"], n % 2 ? 243 : 44, at.says.sidebar]);
  }
});

it("puts the round buttons of macOS back in their place when they come back", () => {
  // As macOS does: a button that comes back stands where a window with a title bar has it.
  let place: { x: number; y: number } | null = lights;
  const window = { setWindowButtonVisibility: (on: boolean) => { place = on ? { x: 9, y: 9 } : null; }, setWindowButtonPosition: (at: typeof place) => { place = at; } };
  showLights(window, false);
  assert.equal(place, null);
  showLights(window, true);
  assert.deepEqual(place, { x: 14, y: 16 });
});

it("leaves the sidebar of another server alone when a press comes late", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  at.log.length = 0;
  const press = at.stage.toggle();
  at.says.away = true;
  await press;
  assert.deepEqual([at.log, at.says.sidebar], [[], "open"]);
});

it("puts an artifact under the strip, and lets it have the window for itself", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  at.says.kind = "page";
  at.log.length = 0;
  await at.stage.follow();
  assert.deepEqual(at.log, ["paint below: page", "stand below: page"]);
  assert.deepEqual([at.page(), at.own()], [{ x: 0, y: strip, width: 1200, height: 800 - strip }, whole]);
  at.says.full = true;
  await at.stage.follow();
  assert.deepEqual([at.page(), at.order(), at.stage.full(), at.alone], [whole, ["own", "page"], true, [true]]);
  at.says.full = false;
  await at.stage.follow();
  assert.deepEqual([at.page().y, at.stage.full(), at.alone], [strip, false, [true, false]]);
});

it("makes the window's first row as high as the bar of a larger page, and only over the library", async () => {
  const at = draw("open", { kind: "library", sidebar: "closed" }, 1.25);
  await at.stage.follow();
  assert.deepEqual(at.bars, [55]);
  at.says.kind = "page";
  await at.stage.follow();
  assert.deepEqual(at.bars, [55, strip]);
});

it("goes behind the page while a dialog of the page darkens the window", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  at.says.dialog = true;
  await at.stage.follow();
  assert.deepEqual(at.order(), ["own", "page"]);
  at.says.dialog = false;
  await at.stage.follow();
  assert.deepEqual(at.order(), ["page", "own"]);
});

it("keeps everything while a page has not said what it shows", async () => {
  const at = draw("closed", { kind: "" });
  await at.stage.follow();
  assert.deepEqual([at.log, at.stage.rail(), at.ready()], [[], "closed", 0]);
});

it("says that a page is ready that took the place of another one while the strip was drawn", async () => {
  const at = draw("open", { kind: "library", sidebar: "open" });
  await at.stage.follow();
  Object.assign(at.says, { sidebar: "closed", reloads: true });
  await at.stage.follow();
  assert.deepEqual([at.order(), at.ready()], [["page", "own"], 2]);
});
