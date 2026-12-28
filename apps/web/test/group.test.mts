import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "puppeteer-core";
import { startFixtureApi, startWeb } from "./fixtures.mts";
import { frameOf, openChromium, openReader, openReaderMore, readerItem, readerMenu, restingReader, revealReader } from "./chromium.mts";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const kept = "reslope:reader-indicator";

async function start(t: TestContext, { width = 1280, height = 800, motion = "reduce", place, account = "owner", touch = false }:
  { width?: number; height?: number; motion?: string; place?: object; account?: string; touch?: boolean } = {}) {
  const api = await startFixtureApi(t, { readerFixture: true, liveSetup: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.setViewport({ width, height, isMobile: touch, hasTouch: touch });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: motion }]);
  if (account) await browser.setCookie({ name: "reslope_session", value: account, domain: "127.0.0.1" });
  const open = async (address = "/s/q3") => {
    await page.goto(api.apiUrl + address);
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.waitForSelector(restingReader);
  };
  if (place) {
    await page.goto(api.apiUrl + "/favicon.ico");
    await page.evaluate((key, value) => localStorage.setItem(key, value), kept, JSON.stringify(place));
  }
  await open();
  return { api, page, open };
}

const box = (page: Page, selector: string) => page.$eval(selector, node => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { left, top, right, bottom }; });
const spot = async (page: Page) => { const { left, top } = await box(page, ".reader-toggle"); return [Math.round(left), Math.round(top)]; };
const apart = (one: DOMRectLike, other: DOMRectLike) => one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top;
type DOMRectLike = Awaited<ReturnType<typeof box>>;
/** Waits until nothing moves. */
const still = (page: Page) => page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
const tell = async (page: Page, message: object) => (await frameOf(await page.waitForSelector(".fs-frame"))).evaluate(message => window.parent.postMessage(message, "*"), message);
const place = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), kept);
async function drag(page: Page, selector: string, x: number, y: number) {
  const { left, top, right, bottom } = await box(page, selector);
  await page.mouse.move((left + right) / 2, (top + bottom) / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector(".reader-group:not([data-dragging])");
}

for (const [width, height, touch] of [[1280, 800, false], [390, 844, true], [320, 568, true]] as const) {
  test(`one group changes its shape around its button at ${width}px`, async t => {
    const { page } = await start(t, { width, height, touch });
    const at = await spot(page);
    assert.equal(await page.$("[data-viewer-return]").then(link => link!.isVisible()), false);
    await revealReader(page);
    await page.waitForSelector("[data-viewer-return]", { visible: true });
    assert.deepEqual(await spot(page), at, "the row grows out of the button");
    await openReaderMore(page);
    assert.deepEqual(await spot(page), at, "the menu grows out of the row");
    // Everything has its name, is large enough and lies on the one surface.
    const surface = await box(page, ".reader-surface");
    const parts = await page.$$eval(".reader-group :is(button, a, [role=menuitem]), .reader-back a", nodes => nodes.filter(node => node.checkVisibility({ visibilityProperty: true })).map(node => {
      const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
      return { name: node.getAttribute("aria-label") ?? node.textContent, left, top, right, bottom, small: Math.min(width, height) < 44, back: Boolean(node.closest(".reader-back")) };
    }));
    assert.deepEqual(parts.slice(0, 6).map(part => part.name), ["Back to previous page", "Hide artifact actions", "More", "Share. Who can open it: Private", "Comments", "Like this artifact"]);
    assert.deepEqual(parts.filter(part => part.small || !part.name).map(part => part.name), []);
    for (const part of parts) assert.equal(part.back ? apart(part, surface) : part.left >= surface.left && part.right <= surface.right && part.top >= surface.top && part.bottom <= surface.bottom, true, part.name!);
    await page.locator(".reader-toggle").click();
    await page.waitForSelector(readerMenu, { hidden: true });
    await page.waitForSelector(openReader, { hidden: true });
    await page.waitForSelector("[data-viewer-return]", { hidden: true });
    assert.deepEqual(await spot(page), at);
  });
}

test("the group makes way for Back at the top left and returns to its place", async t => {
  const { page } = await start(t, { width: 390, height: 844, place: { edge: "left", along: 0 } });
  assert.deepEqual(await spot(page), [12, 12]);
  await revealReader(page);
  assert.ok(apart(await box(page, ".reader-back"), await box(page, ".reader-surface")));
  await page.locator(".reader-toggle").click();
  await page.waitForSelector(openReader, { hidden: true });
  assert.deepEqual(await spot(page), [12, 12]);
});

test("Back counts no click right after it came up, but the keyboard always works", async t => {
  const { page } = await start(t, { place: { edge: "left", along: 0 } });
  // The second press of a double click falls on Back.
  await page.mouse.click(34, 34);
  await page.waitForSelector("[data-viewer-return]", { visible: true });
  await page.mouse.click(34, 34);
  await wait(300);
  assert.equal(new URL(page.url()).pathname, "/s/q3");
  await page.locator(".reader-toggle").click();
  await page.waitForSelector(openReader, { hidden: true });
  await page.focus(".reader-toggle");
  await page.keyboard.press("Enter");
  await page.waitForSelector("[data-viewer-return]", { visible: true });
  await page.keyboard.down("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.up("Shift");
  assert.equal(await page.evaluate(() => document.activeElement!.matches("[data-viewer-return]")), true, "Back stands before the group");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.pathname === "/");
});

test("the group can be dragged to every edge, at rest and open, and stays there", async t => {
  const { page, open } = await start(t);
  for (const [edge, x, y] of [["left", 60, 300], ["top", 640, 30], ["bottom", 500, 780], ["right", 1250, 400]] as const) {
    await drag(page, ".reader-toggle", x, y);
    assert.equal((await place(page)).edge, edge);
    assert.equal(await page.$(openReader).then(row => row?.isVisible() ?? false), false, "a drag is no click");
    const at = await spot(page);
    await open();
    assert.deepEqual(await spot(page), at, edge);
  }
  // Also a quick drag ends under the finger, whatever is drawn of it.
  await page.evaluate(() => {
    const button = document.querySelector(".reader-toggle")!, { left, top } = button.getBoundingClientRect(), [x, y] = [left + 22, top + 22];
    button.setPointerCapture = () => {};
    const send = (type: string, clientX: number, clientY: number) => button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, clientX, clientY }));
    send("pointerdown", x, y); send("pointermove", x - 40, y); send("pointermove", x, 200); send("pointerup", x, 600);
  });
  assert.equal((await spot(page))[1], 600 - 22);
  await revealReader(page);
  // A drag may begin on any button of the row, which then does nothing.
  await drag(page, "#reader-tools .reader-share", 60, 500);
  assert.equal(await page.$(".unified-share"), null);
  assert.equal(await page.$(readerMenu), null);
  assert.equal((await place(page)).edge, "left");
  assert.ok(await page.$(openReader), "it stays open");
  await openReaderMore(page);
});

for (const edge of ["top", "bottom"]) test(`at the ${edge}, a press counts where a button or an entry is about to stand`, { timeout: 90_000 }, async t => {
  const { page, open } = await start(t, { width: 1000, motion: "no-preference", place: { edge, along: .5 } });
  const button = (name: string) => `#reader-tools [aria-label^="${name}"]`, more = button("More");
  const entry = '.reader-menu [role="menuitem"]:has(.lucide-history)';
  const opens = { [more]: readerMenu, [button("Share")]: ".unified-share", [button("Comments")]: ".activity-panel", [button("Like")]: "", [entry]: ".version-list" };
  const lost: string[] = [];
  const liked = () => page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/likes"), { timeout: 1500 });
  for (const [aim, opened] of Object.entries(opens)) {
    // Where it stands in the end.
    await open();
    await revealReader(page);
    if (aim === entry) await page.locator(more).click();
    await page.waitForSelector(aim, { visible: true });
    await still(page);
    const { left, top, right, bottom } = await box(page, aim), x = (left + right) / 2, y = (top + bottom) / 2;
    for (const [later, delay, touch] of [[0, 0, false], [30, 90, false], [60, 0, true], [100, 0, false], [0, 0, true]] as const) {
      await open();
      if (aim === entry) { await revealReader(page); await still(page); }
      await page.evaluate(async (selector, later) => {
        document.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        await new Promise(resolve => setTimeout(resolve, later));
      }, aim === entry ? more : ".reader-toggle", later);
      const done = (opened ? page.waitForSelector(opened, { visible: true, timeout: 1500 }) : liked()).catch(() => null);
      if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y, { delay });
      if (!await done) lost.push(`${aim} after ${later} ms${delay ? ", held" : ""}${touch ? ", touch" : ""}`);
    }
  }
  assert.deepEqual(lost, []);
});

test("nothing leaves the surface while words come or the group turns to the other side of its button", async t => {
  const { api, page, open } = await start(t, { motion: "no-preference" });
  /** Looks for parts of the group beside its surface, in every frame. Only what can be seen can be hit. */
  async function nothingBeside(act: () => Promise<unknown>) {
    await page.evaluate(() => {
      const beside: string[] = [], group = document.querySelector(".reader-group")!, surface = group.querySelector(".reader-surface")!;
      let frame = 0;
      const look = () => {
        const { left, right } = surface.getBoundingClientRect(), { top, bottom } = group.querySelector(".reader-toggle")!.getBoundingClientRect();
        for (let by = 3; by < 260; by += 8) for (const at of [left - by, right + by]) {
          if (document.elementFromPoint(at, (top + bottom) / 2)?.closest(".reader-group")) beside.push(`frame ${frame}: ${Math.round(at)} beside ${Math.round(left)} to ${Math.round(right)}`);
        }
        frame++;
        (window as any).looking = requestAnimationFrame(look);
      };
      look();
      (window as any).looked = () => { cancelAnimationFrame((window as any).looking); return { beside, frame }; };
    });
    await act();
    await wait(400); // The movement takes 320 ms and may begin a frame later.
    await still(page);
    const { beside, frame } = await page.evaluate(() => (window as any).looked());
    assert.deepEqual(beside, []);
    assert.ok(frame > 10);
  }
  const turn = (selector: string, x: number) => nothingBeside(async () => {
    const side = () => page.$eval(".reader-group", group => (group as HTMLElement).dataset.side), before = await side();
    await drag(page, selector, x, 300);
    assert.notEqual(await side(), before);
  });
  await page.waitForSelector(".reader-group[data-live]");
  const status = (state: object) => ({ status: { lifecycle: { state: "active" }, official: null, recommended: null, selected: { versionId: "ver-current", role: "latest" }, ...state } });
  for (const [word, state] of [["Draft", { draft: true }], ["Retired", { lifecycle: { state: "superseded" } }]] as const) await nothingBeside(async () => {
    api.changeReader(status(state));
    await page.evaluate(() => window.dispatchEvent(new Event("reslope:official-changed")));
    await page.waitForSelector(`.reader-word ::-p-text(${word})`);
  });
  api.changeReader({});
  await open("/s/q3?version=ver-prior");
  await page.waitForSelector(".reader-word");
  await page.waitForSelector(".reader-group[data-live]");
  await still(page);
  await turn(".reader-toggle", 40);
  await turn(".reader-toggle", 1240);
  await revealReader(page);
  await still(page);
  await turn("#reader-tools .reader-share", 100);
  await turn("#reader-tools .reader-share", 1180);
});

test("a place from the earlier version counts, and the arrow keys move the button", async t => {
  const { page } = await start(t, { place: { side: "left", height: .5 } });
  assert.deepEqual(await spot(page), [12, 378]);
  await page.focus(".reader-toggle");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await spot(page), [1280 - 12 - 44, 378]);
  await page.keyboard.press("ArrowUp");
  assert.ok((await spot(page))[1] < 378);
});

test("a tap on the page and scrolling fold the group, and Escape goes one step at a time", async t => {
  const { page } = await start(t);
  const folded = () => page.waitForSelector(openReader, { hidden: true });
  await openReaderMore(page);
  await page.mouse.click(300, 300);
  await folded();
  await page.waitForSelector(readerMenu, { hidden: true });
  await revealReader(page);
  await tell(page, { type: "artifact:preview-interaction", dismissReader: true });
  await folded();
  await revealReader(page);
  await page.focus(".reader-share");
  await tell(page, { type: "artifact:preview-scroll", direction: "down" });
  await folded();
  const atToggle = () => page.evaluate(() => document.activeElement!.matches(".reader-toggle"));
  assert.equal(await atToggle(), true, "the keyboard stays with the group");
  await openReaderMore(page);
  await page.keyboard.press("Escape");
  await page.waitForSelector(readerMenu, { hidden: true });
  assert.ok(await page.$(openReader), "only the menu closed");
  await page.keyboard.press("Escape");
  await folded();
  assert.equal(await atToggle(), true);
});

for (const [width, height] of [[1280, 800], [390, 844]]) {
  test(`the group folds and stands clear of what opens at ${width}px`, async t => {
    const { page } = await start(t, { width, height });
    const at = await spot(page);
    const clear = async (panel: string, name: string) => {
      await page.waitForSelector(panel, { visible: true });
      await page.waitForSelector(openReader, { hidden: true });
      await still(page);
      assert.ok(apart(await box(page, panel), await box(page, ".reader-surface")), name);
    };
    await revealReader(page);
    await page.locator('#reader-tools [aria-label="Comments"]').click();
    await clear(".activity-panel", "the comments");
    if (width > 1000) for (const side of ["left", "float", "right"]) {
      await page.locator('[aria-label="List options"]').click();
      await page.select('.comment-list-menu select:has(option[value="float"])', side);
      await page.keyboard.press("Escape");
      await page.waitForSelector(side === "float" ? '.activity-panel[data-mode="float"]' : `.activity-panel[data-mode="dock"][data-side="${side}"]`);
      await clear(".activity-panel", side);
    }
    await page.locator('.activity-panel [aria-label="Close comments"]').click();
    await page.waitForSelector(".activity-panel", { hidden: true });
    assert.deepEqual(await spot(page), at, "it returns");
    await openReaderMore(page);
    await page.locator(readerItem("Connections")).click();
    await clear(".reader-data-panel", "the connections");
  });
}

test("the first comment: its field is in sight at once, and who may not write is told so", async t => {
  const { page, open } = await start(t, { width: 390, height: 844 });
  await revealReader(page);
  await page.locator('#reader-tools [aria-label="Comments"]').click();
  await page.waitForSelector(".activity-panel textarea, .activity-panel [contenteditable=true]", { visible: true });
  await page.browserContext().deleteCookie(...await page.browserContext().cookies());
  await page.browserContext().setCookie({ name: "reslope_session", value: "viewer", domain: "127.0.0.1" });
  await open();
  await revealReader(page);
  await page.locator('#reader-tools [aria-label="Comments"]').click();
  await page.waitForSelector(".activity-panel", { visible: true });
  await page.waitForFunction(() => document.querySelector(".activity-panel")!.textContent!.includes("New comments are off here."));
  assert.equal(await page.$(".activity-panel textarea, .activity-panel [contenteditable=true]"), null);
});

test("in a low window the box to write in stands at the lower edge, also under the message of an empty list", async t => {
  const { page } = await start(t, { width: 480, height: 324 });
  await revealReader(page);
  await page.locator('#reader-tools [aria-label="Comments"]').click();
  await page.locator(".comment-tabs ::-p-text(Resolved)").click();
  await page.waitForSelector(".comment-empty", { visible: true });
  for (const [width, height] of [[480, 324], [700, 500], [844, 390], [1280, 540]]) {
    await page.setViewport({ width, height });
    // The panel takes the shape for the new size a moment later, so all three are read at once until they stand.
    const stands = () => {
      const [panel, field, empty] = [".activity-panel", ".comment-panel-footer textarea", ".comment-empty"].map(part => document.querySelector(part)!.getBoundingClientRect());
      return field.bottom < innerHeight && panel.bottom - field.bottom < 24 && empty.bottom <= field.top;
    };
    await page.waitForFunction(stands).catch(() => assert.fail(`${width} × ${height}`));
    await still(page);
    assert.ok(await page.evaluate(stands), `${width} × ${height}, at rest`);
  }
});

test("at rest the button tells what is new, and the open comments are counted beside Comments", async t => {
  const { api, page, open } = await start(t);
  const rest = () => page.$eval(".reader-toggle", button => (button as HTMLElement).innerText.trim());
  assert.equal(await rest(), "");
  api.addReaderActivity();
  await open();
  await page.waitForSelector(".reader-toggle .indicator-badge", { visible: true });
  await revealReader(page);
  await page.waitForSelector(".reader-toggle .indicator-badge", { hidden: true });
  assert.equal(await page.$eval('#reader-tools [aria-label="Comments"]', button => [...button.childNodes].map(node => node.textContent).join("|")), "|1|1");
  assert.equal(await page.$eval('#reader-tools [aria-label="Comments"]', button => button.getAttribute("aria-description")), "1 open comment, 1 unread");
});

test("a low window lets the menu scroll above the row", async t => {
  const { page } = await start(t, { width: 667, height: 320, touch: true });
  await openReaderMore(page);
  const menu = await box(page, readerMenu), row = await box(page, "#reader-tools");
  assert.ok(menu.top >= 0 && menu.bottom <= row.top, JSON.stringify([menu, row]));
  await page.$eval(readerItem("Delete"), item => item.scrollIntoView());
  const last = await box(page, readerItem("Delete"));
  assert.ok(last.bottom <= menu.bottom + 1 && last.top >= menu.top);
});

test("the shape changes in 200 to 400ms, turns round at any moment, and only fades with reduced motion", async t => {
  const { page, open } = await start(t, { motion: "no-preference" });
  const timing = () => page.$eval(".reader-surface", node => Math.max(...getComputedStyle(node).transitionDuration.split(",").map(parseFloat)));
  await page.waitForSelector(".reader-group[data-live]");
  const grow = await timing();
  assert.ok(grow >= .2 && grow <= .4, String(grow));
  // Presses in the middle of a change. The surface never jumps, and what was pressed last counts.
  const widths = await page.evaluate(async () => {
    const surface = document.querySelector(".reader-surface")!, button = document.querySelector<HTMLElement>(".reader-toggle")!, widths: [number, number][] = [];
    for (const begin = performance.now(); performance.now() < begin + 1100;) {
      if (widths.length % 7 === 0 && widths.length < 35) button.click();
      await new Promise(requestAnimationFrame);
      widths.push([performance.now(), surface.getBoundingClientRect().width]);
    }
    return widths;
  });
  for (let index = 1; index < widths.length; index++) {
    const [before, from] = widths[index - 1], [now, to] = widths[index];
    if (now - before < 34) assert.ok(Math.abs(to - from) < 90, `a jump from ${from} to ${to}`);
  }
  assert.equal(await page.$(openReader).then(row => row?.isVisible()), true, "five presses open it");
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await open();
  await page.waitForSelector(".reader-group[data-live]");
  assert.equal(await timing(), 0);
  assert.equal(await page.$eval("#reader-tools", node => getComputedStyle(node).transitionDuration.split(",")[0]), "0.14s");
});

test("a phone gives its whole screen to choosing a place for a comment", async t => {
  const { page } = await start(t, { width: 390, height: 844, touch: true });
  // The artifact of this fixture does not answer, so only the bar that asks for a place stands here.
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement("div"), { className: "comment-selection" })); });
  await page.waitForSelector(".reader-toggle", { hidden: true });
  await page.evaluate(() => document.querySelector(".comment-selection")!.remove());
  await page.waitForSelector(".reader-toggle", { visible: true });
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement("div"), { className: "comment-selection" })); });
  assert.equal(await page.$(".reader-toggle").then(button => button!.isVisible()), true, "a wide window has room for both");
});
