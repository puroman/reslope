import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

const panel = ".activity-panel", separator = '[role="separator"]', grabber = ".activity-grabber", sizeKey = "reslope:activity-size", sideKey = "reslope:activity-side";

describe.skipIf(!process.env.E2E_CHROME)("The discussion panel in the browser", () => {
  const { api, page: current, visit, painted, focused, photograph, withKeyboard } = discussionBrowser();
  let page: Page, held: { identifier: string } | undefined;
  beforeEach(async () => { page = current(); held = undefined; await remember(null, "float"); });

  /** Opens the panel and waits until it stands still. */
  async function open({ width = 1280, height = 800, query = "" } = {}) {
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    if (!api.log.length) api.add("u-ben", "Please check the numbers.", { minutesAgo: 5 });
    await visit(query);
    await page.waitForSelector(".comment-summary");
    await still();
  }
  async function still() {
    await painted();
    await page.evaluate(() => { document.getAnimations().forEach(animation => animation.finish()); });
    await painted();
  }
  async function box(selector = panel) {
    const { x, y, width, height } = await page.$eval(selector, node => node.getBoundingClientRect().toJSON());
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  }
  /** Presses on the middle of an element, or on a point inside it, and moves by this much. */
  async function pull(selector: string, dx: number, dy: number, { release = true, at }: { release?: boolean; at?: { x: number; y: number } } = {}) {
    const { x, y, width, height } = await box(selector), from = { x: x + (at?.x ?? width / 2), y: y + (at?.y ?? height / 2) };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
    await page.mouse.move(from.x + dx, from.y + dy);
    if (release) await page.mouse.up();
    await still();
  }
  const header = ".comment-panel-header", free = { at: { x: 200, y: 16 } };
  const mode = () => page.$eval(panel, node => { const { mode, side, detent } = (node as HTMLElement).dataset; return mode === "sheet" ? detent : side ?? mode; });
  const place = async (side: "left" | "right" | "float") => {
    await page.locator('[aria-label="List options"]').click();
    await page.waitForSelector(".comment-list-menu");
    await page.select('.comment-list-menu select:has(option[value="float"])', side);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-list-menu", { hidden: true });
    await still();
  };
  const press = (label: string) => page.locator(`[aria-label="${label}"]`).click().then(still);
  /** What the rest of the reader knows about the docked panel. */
  const reserved = () => page.$eval("[data-floating]", node => [(node as HTMLElement).dataset.dock ?? null, (node as HTMLElement).style.getPropertyValue("--activity-dock")]);
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), sizeKey);
  /** What the browser holds when the test starts. A reload keeps what the panel saved since. */
  async function remember(value: string | null, side: string | null = null) {
    if (held) await page.removeScriptToEvaluateOnNewDocument(held.identifier);
    held = await page.evaluateOnNewDocument((key, value, sideKey, side) => {
      if (sessionStorage.getItem("started")) return;
      sessionStorage.setItem("started", "yes");
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      if (side === null) localStorage.removeItem(sideKey); else localStorage.setItem(sideKey, side);
    }, sizeKey, value, sideKey, side);
  }

  describe("floating", () => {
    it("starts in the lower right corner, as high as its contents", async () => {
      await open();
      const { x, y, width, height } = await box();
      expect([x + width, y + height, width]).toEqual([1260, 792, 380]);
      expect(height).toBeLessThan(500);
    });

    it("follows the header and stays inside the window", async () => {
      await open();
      const start = await box();
      await pull(header, -300, -200, free);
      expect(await box()).toEqual({ ...start, x: start.x - 300, y: start.y - 200 });
      await pull(header, 200, -2000, free);
      expect((await box()).y).toBe(60);
      await page.setViewport({ width: 800, height: 600 });
      await still();
      const { x, width } = await box();
      expect(x + width).toBeLessThanOrEqual(792);
    });

    it("selects no text while it is moved or resized", async () => {
      await open();
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
      const selected = () => page.evaluate(() => getSelection()!.toString());
      await pull(header, -300, -200, free);
      expect(await selected()).toBe("");
      await pull('[data-handle="s"]', 0, 60);
      expect(await selected()).toBe("");
    });

    it("does not move when a control in the header is dragged", async () => {
      await open();
      const start = await box();
      await pull(".comment-tabs button", -100, -100);
      expect(await box()).toEqual(start);
    });

    it("changes its size at every edge, within limits", async () => {
      await open();
      await pull(header, -300, -300, free);
      const start = await box();
      await pull('[data-handle="e"]', 50, 0);
      expect(await box()).toEqual({ ...start, width: 430 });
      await pull('[data-handle="w"]', -50, 0);
      expect(await box()).toEqual({ ...start, x: start.x - 50, width: 480 });
      await pull('[data-handle="s"]', 0, 200);
      const tall = await box();
      expect(tall).toEqual({ ...start, x: start.x - 50, width: 480, height: start.height + 200 });
      await pull('[data-handle="sw"]', 30, 20);
      expect(await box()).toEqual({ ...tall, x: tall.x + 30, width: 450, height: tall.height + 20 });
      await pull('[data-handle="se"]', -400, -600);
      expect(await box()).toMatchObject({ x: tall.x + 30, width: 300, height: 200 });
    });

    it("keeps its size through a reload, and returns to the usual one on a double click", async () => {
      await open();
      await pull('[data-handle="sw"]', -120, -100);
      await pull('[data-handle="s"]', 0, 60);
      const changed = await box();
      expect(changed.width).toBe(500);
      await open();
      const { width, height } = await box();
      expect([width, height]).toEqual([changed.width, changed.height]);
      const grip = await box('[data-handle="w"]');
      await page.mouse.click(grip.x + 3, grip.y + 30, { count: 2 });
      await still();
      expect((await box()).width).toBe(380);
      expect(await stored()).toEqual({ width: 380, height: 0, dock: 380 });
    });

    it.each(["broken", "null", '{"width":500}', '{"width":"500","height":0,"dock":380}'])("starts as usual when the browser holds %s", async value => {
      await remember(value);
      await open();
      expect((await box()).width).toBe(380);
    });
  });

  describe("docked", () => {
    it("starts at the right side, and stays where the reader put it through a reload", async () => {
      await remember(null);
      await open();
      expect(await mode()).toBe("right");
      expect(await reserved()).toEqual(["right", "380px"]);
      await place("left");
      await open();
      expect(await mode()).toBe("left");
    });

    it("floats at first where a docked panel would leave the page no room", async () => {
      await remember(null);
      await open({ width: 900 });
      expect(await mode()).toBe("float");
    });

    it("docks where the header is dropped at an edge, and shows where before", async () => {
      await open();
      await pull(header, -1100, 0, { ...free, release: false });
      expect((await box(".activity-dock-guide[data-side=left]")).x).toBe(0);
      expect(await mode()).toBe("float");
      await page.mouse.up();
      await still();
      expect(await mode()).toBe("left");
      expect(await page.$(".activity-dock-guide")).toBeNull();
      expect(await reserved()).toEqual(["left", "380px"]);
    });

    it("leaves the line that asks for a place the room beside it", async () => {
      for (const side of ["left", "right"] as const) {
        await open({ width: 1024, query: "&select" });
        await place(side);
        await page.keyboard.press("c");
        await page.waitForSelector(".comment-selection");
        // The panel stays beside the page when the window is made narrower while a place is being chosen.
        for (const width of [1024, 900]) {
          await page.setViewport({ width, height: 800 });
          await still();
          const line = await box(".comment-selection"), dock = await box();
          expect(line.x).toBeGreaterThanOrEqual(side === "left" ? dock.x + dock.width : 0);
          expect(line.x + line.width).toBeLessThanOrEqual(side === "left" ? width : dock.x);
        }
      }
    });

    it("changes sides, floats again and frees the space", async () => {
      await open();
      await place("left");
      expect(await box()).toMatchObject({ x: 0, width: 380 });
      await place("right");
      expect(await box()).toMatchObject({ x: 900, width: 380 });
      expect(await reserved()).toEqual(["right", "380px"]);
      await place("float");
      expect(await mode()).toBe("float");
      expect(await reserved()).toEqual([null, ""]);
      await place("left");
      await press("Close comments");
      expect(await reserved()).toEqual([null, ""]);
    });

    it("is resized with the pointer, the arrow keys and a double click", async () => {
      await open();
      await place("left");
      await pull(separator, 100, 0);
      const wide = (await box()).width;
      expect(Math.abs(wide - 480)).toBeLessThanOrEqual(8);
      const width = () => page.$eval(separator, node => Number(node.getAttribute("aria-valuenow")));
      await page.focus(separator);
      await page.keyboard.press("ArrowRight");
      expect(await width()).toBe(wide + 16);
      await place("right");
      await page.focus(separator);
      await page.keyboard.press("ArrowRight");
      expect(await width()).toBe(wide);
      for (let n = 0; n < 30; n++) await page.keyboard.press("ArrowLeft");
      expect(await width()).toBe(720);
      for (let n = 0; n < 30; n++) await page.keyboard.press("ArrowRight");
      expect(await width()).toBe(300);
      expect(await page.$eval(separator, node => [node.getAttribute("aria-valuemin"), node.getAttribute("aria-valuemax")])).toEqual(["300", "720"]);
      await still();
      const grip = await box(separator);
      await page.mouse.click(grip.x + 3, grip.y + 200, { count: 2 });
      expect(await width()).toBe(380);
    });
  });

  describe("on a phone", () => {
    const phone = { width: 390, height: 844 };
    it("is a sheet that a tap on the handle or Enter opens fully", async () => {
      await open(phone);
      expect(await mode()).toBe("peek");
      await pull(grabber, 0, 0);
      expect(await mode()).toBe("full");
      await pull(grabber, 0, 0);
      expect(await mode()).toBe("peek");
      await page.focus(grabber);
      await page.keyboard.press("Enter");
      expect(await mode()).toBe("full");
      expect(await focused()).toBe("Adjust sheet height");
      expect(await page.$(separator)).toBeNull();
    });

    it("does not press what comes under the finger when a tap on the handle opens it", async () => {
      for (const minutesAgo of [1, 2, 3, 4, 5, 6]) api.add("u-ben", `Comment ${minutesAgo}`, { minutesAgo });
      await open({ width: 375, height: 667 });
      await page.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true });
      await still();
      api.log.length = 0;
      for (const [part, wanted] of [[.92, "full"], [.5, "peek"], [.5, "full"]] as const) {
        const { x, y, width, height } = await box(grabber);
        await page.touchscreen.tap(x + width * part, y + height / 2);
        await still();
        expect(await mode()).toBe(wanted);
      }
      expect(api.log.filter(({ method }) => method !== "GET")).toEqual([]);
      expect(await page.$(".comment-conversation")).toBeNull();
    });

    it.each([[320, 568, 0], [375, 667, 0], [320, 568, 300], [480, 360, 0], [844, 390, 0]])("keeps Send in reach under a long comment and failed pictures at %i by %i with a keyboard of %i", async (width, height, keyboard) => {
      const show = await withKeyboard();
      for (const minutesAgo of [1, 2, 3, 4, 5, 6]) api.add("u-ben", `Comment ${minutesAgo}`, { minutesAgo });
      await open({ width, height });
      const write = '.comment-composer[data-kind="create"] textarea';
      await page.focus(write);
      await show(keyboard);
      await page.keyboard.type("Line");
      for (let line = 0; line < 11; line++) { await page.keyboard.press("Enter"); await page.keyboard.type("Line"); }
      const inReach = async () => {
        await still();
        const { top, bottom } = await page.$eval('.comment-composer[data-kind="create"] button[type="submit"]', node => node.getBoundingClientRect().toJSON());
        expect(top).toBeGreaterThan(0);
        expect(bottom).toBeLessThanOrEqual(height - keyboard);
      };
      await inReach();
      api.refuse(500, ({ method, path }) => method === "POST" && path.endsWith("/attachments"), 9);
      await page.$eval(write, node => {
        const files = new DataTransfer();
        for (const name of ["a", "b", "c", "d"]) files.items.add(new File([name], `${name}.png`, { type: "image/png" }));
        node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: files, bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => document.querySelectorAll('.comment-upload-pending [role="alert"]').length === 4);
      await inReach();
    });

    it("moves by one step with a short swipe and by two with a long one", async () => {
      await open(phone);
      await pull(grabber, 0, -20);
      expect(await mode()).toBe("peek");
      await pull(grabber, 0, -90);
      expect(await mode()).toBe("full");
      await pull(grabber, 0, 90);
      expect(await mode()).toBe("peek");
      await pull(grabber, 0, 90);
      expect(await mode()).toBe("mini");
      await pull(grabber, 0, -300);
      expect(await mode()).toBe("full");
      await pull(grabber, 0, 465);
      expect(await mode()).toBe("mini");
      await pull(grabber, 0, 90);
      expect(await page.$(panel)).toBeNull();
    });

    it("follows the finger from anywhere in its heading, and settles at the nearest height", async () => {
      await open(phone);
      const start = await box(), foot = phone.height;
      await page.mouse.move(60, start.y + 44);
      await page.mouse.down();
      for (const by of [40, 100, -60, -245]) {
        await page.mouse.move(60, start.y + 44 + by);
        const { y, height } = await box();
        expect([y, y + height]).toEqual([start.y + by, foot]);
      }
      await new Promise(resolve => setTimeout(resolve, 150));
      await page.mouse.up();
      await still();
      expect([await mode(), await box()]).toEqual(["full", { x: 0, y: 0, width: 390, height: 844 }]);
    });

    it("slides to its height, and does not without motion", async () => {
      await open(phone);
      const sliding = () => page.$eval(panel, node => node.getAnimations().map(({ effect }) => effect!.getTiming().duration));
      const release = async (by: number) => {
        await pull(grabber, 0, by, { release: false });
        await page.mouse.up();
        await painted();
        return sliding();
      };
      expect(await release(-90)).toEqual([]);
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
      const durations = await release(90);
      expect(new Set(durations)).toEqual(new Set([240]));
    });

    it("opens as a sheet in a low window, and fully when a phone is turned on its side", async () => {
      await open(phone);
      expect(await mode()).toBe("peek");
      await page.setViewport({ width: 844, height: 390 });
      await still();
      expect([await mode(), (await box()).width]).toEqual(["full", 844]);
    });

    it("gives every control in the heading its own 44px of height, and none the place of another", async () => {
      await page.setViewport({ ...phone, hasTouch: true, isMobile: true });
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      api.add("u-ben", "Please check the numbers.", { quote: "Release checklist" });
      await visit();
      await page.waitForSelector(".comment-summary");
      await still();
      /** How much height answers for an element, and whether 44px of the row, or its whole width, are its own. */
      const reach = (selector: string) => page.$eval(selector, node => {
        const { left, right, top, bottom } = node.getBoundingClientRect(), x = (left + right) / 2;
        const mine = (x: number, y: number) => node.contains(document.elementFromPoint(x, y));
        let height = 0;
        for (let y = Math.round(top) - 30; y < bottom + 30; y++) if (mine(x, y + 0.5)) height++;
        // The edge between two rows of pixels may count twice.
        return { height: Math.min(height, 44), wide: right - left > 43 && [left + 1, right - 1].every(x => mine(x, (top + bottom) / 2)) };
      });
      const right = { height: 44, wide: true };
      expect(await reach(grabber)).toEqual(right);
      for (const label of ["Search", "List options", "Close comments"]) expect([label, await reach(`[aria-label="${label}"]`)]).toEqual([label, right]);
      await page.$eval(".comment-summary", node => { (node as HTMLElement).click(); });
      await page.waitForSelector(".thread-passage");
      await still();
      expect((await reach("button.thread-passage")).height).toBe(44);
      for (const label of ["Next comment", "Comment options", "Close comments"]) expect([label, await reach(`[aria-label="${label}"]`)]).toEqual([label, right]);
    });

    it("leaves the page dimmed only while it is fully open", async () => {
      await open(phone);
      expect(await page.$(".activity-scrim")).toBeNull();
      await pull(grabber, 0, 0);
      await page.setViewport({ ...phone, height: 900 });
      await page.$eval(".activity-scrim", node => { (node as HTMLElement).click(); });
      await still();
      expect(await mode()).toBe("peek");
      expect(await page.$(".activity-scrim")).toBeNull();
    });

    it("grows from its smallest height when a discussion opens", async () => {
      await open(phone);
      await pull(grabber, 0, 90);
      expect(await mode()).toBe("mini");
      await page.$eval(".comment-summary", node => { (node as HTMLElement).click(); });
      await page.waitForSelector(".comment-conversation");
      expect(await mode()).toBe("peek");
    });
  });

  it("lets go of the panel when the window crosses the width of a phone", async () => {
    const phone = { width: 390, height: 844 }, desk = { width: 1280, height: 800 };
    await open();
    await place("left");
    await pull(separator, 40, 0, { release: false });
    await page.setViewport(phone);
    await still();
    await page.mouse.up();
    await pull(grabber, 0, -60);
    expect(await mode()).toBe("full");
    await pull(grabber, 0, 0);
    await pull(grabber, 0, -20, { release: false });
    await page.setViewport(desk);
    await still();
    await page.mouse.up();
    const before = (await box()).width;
    await pull(separator, 50, 0);
    expect((await box()).width).toBeGreaterThan(before + 40);
  });

  it("measures from the edge of the window as it is, also when that moves during a resize", async () => {
    await open();
    await place("left");
    await place("right");
    await pull(separator, -20, 0, { release: false });
    await page.setViewport({ width: 1000, height: 800 });
    await still();
    await page.mouse.move(600, 400);
    await page.mouse.up();
    await still();
    expect((await stored()).dock).toBe(400);
  });

  it("leaves the choice of who can comment to the Share dialog", async () => {
    await open();
    await page.locator('[aria-label="List options"]').click();
    await page.waitForSelector("::-p-text(Show pins on the page)");
    expect(await page.$eval(".comment-list-menu", menu => menu.textContent)).not.toMatch(/who can comment|site members/i);
    expect(await page.$(".comment-list-menu option[value=login]")).toBeNull();
  });

  it.runIf(process.env.PANEL_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.PANEL_SHOTS!, async (shot, width) => {
      api.add("u-ben", "The chart needs a legend.", { minutesAgo: 90, replies: [["u-cleo", "I will add one."]] });
      api.add("u-ben", "Please check the numbers.", { minutesAgo: 5, quote: "Release checklist" });
      await visit();
      await page.waitForSelector(".comment-summary");
      if (width === 390) {
        await shot("first");
        await pull(grabber, 0, 90);
        await shot("second");
        await pull(grabber, 0, -300);
        await shot("third");
        return;
      }
      await shot("first");
      await place("float");
      await pull(header, -400, -250, free);
      await pull('[data-handle="se"]', 60, 120);
      await shot("second");
      await place("right");
      await shot("third");
    });
  }, 120_000);
});
