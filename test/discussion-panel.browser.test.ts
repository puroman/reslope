import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

const panel = ".activity-panel", separator = '[role="separator"]', grabber = ".activity-grabber", sizeKey = "reslope:activity-size";

describe.skipIf(!process.env.E2E_CHROME)("The discussion panel in the browser", () => {
  const { api, page: current, visit, painted, focused, photograph } = discussionBrowser();
  let page: Page;
  beforeEach(async () => { page = current(); await remember(null); });

  /** Opens the panel and waits until it stands still. */
  async function open({ width = 1280, height = 800, query = "" } = {}) {
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    if (!api.log.length) api.add("u-ben", "Please check the numbers.", { minutesAgo: 5 });
    await visit(query);
    await page.waitForSelector(".activity-row");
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
  const press = (label: string) => page.locator(`[aria-label="${label}"]`).click().then(still);
  /** What the rest of the reader knows about the docked panel. */
  const reserved = () => page.$eval("[data-floating]", node => [(node as HTMLElement).dataset.dock ?? null, (node as HTMLElement).style.getPropertyValue("--activity-dock")]);
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), sizeKey);
  /** What the browser holds when the test starts. A reload keeps what the panel saved since. */
  const remember = (value: string | null) => page.evaluateOnNewDocument((key, value) => {
    if (sessionStorage.getItem("started") === String(value)) return;
    sessionStorage.setItem("started", String(value));
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  }, sizeKey, value);

  describe("floating", () => {
    it("starts in the lower right corner, as high as its contents", async () => {
      await open();
      const { x, y, width, height } = await box();
      expect([x + width, y + height, width]).toEqual([1260, 716, 380]);
      expect(height).toBeLessThan(200);
    });

    it("follows the header and stays inside the window", async () => {
      await open();
      const start = await box();
      await pull(header, -300, -200, free);
      expect(await box()).toEqual({ ...start, x: start.x - 300, y: start.y - 200 });
      await pull(header, 200, -2000, free);
      expect((await box()).y).toBe(62);
      await page.setViewport({ width: 800, height: 600 });
      await still();
      const { x, width } = await box();
      expect(x + width).toBeLessThanOrEqual(792);
    });

    it("does not move when a control in the header is dragged", async () => {
      await open();
      const start = await box();
      await pull(".activity-filter select", -100, -100);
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

    it("changes sides, floats again and frees the space", async () => {
      await open();
      await press("Dock panel");
      expect(await box()).toMatchObject({ x: 0, width: 380 });
      await press("Switch side");
      expect(await box()).toMatchObject({ x: 900, width: 380 });
      expect(await reserved()).toEqual(["right", "380px"]);
      await press("Float panel");
      expect(await mode()).toBe("float");
      expect(await reserved()).toEqual([null, ""]);
      await press("Dock panel");
      await press("Close comments");
      expect(await reserved()).toEqual([null, ""]);
    });

    it("is resized with the pointer, the arrow keys and a double click", async () => {
      await open();
      await press("Dock panel");
      await pull(separator, 100, 0);
      const wide = (await box()).width;
      expect(Math.abs(wide - 480)).toBeLessThanOrEqual(8);
      const width = () => page.$eval(separator, node => Number(node.getAttribute("aria-valuenow")));
      await page.focus(separator);
      await page.keyboard.press("ArrowRight");
      expect(await width()).toBe(wide + 16);
      await press("Switch side");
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
    it("is a sheet that a tap on the handle, the button or Enter opens fully", async () => {
      await open(phone);
      expect(await mode()).toBe("peek");
      await pull(grabber, 0, 0);
      expect(await mode()).toBe("full");
      await press("Collapse comments");
      expect(await mode()).toBe("peek");
      await page.focus(grabber);
      await page.keyboard.press("Enter");
      expect(await mode()).toBe("full");
      expect(await focused()).toBe("Adjust sheet height");
      expect(await page.$(separator)).toBeNull();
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
      await pull(grabber, 0, 300);
      expect(await mode()).toBe("mini");
      await pull(grabber, 0, 90);
      expect(await page.$(panel)).toBeNull();
    });

    it("leaves the page dimmed only while it is fully open", async () => {
      await open(phone);
      expect(await page.$(".activity-scrim")).toBeNull();
      await press("Expand comments");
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
      await page.$eval(".activity-row[data-thread-id]", node => { (node as HTMLElement).click(); });
      await page.waitForSelector(".comment-conversation");
      expect(await mode()).toBe("peek");
    });
  });

  it("lets go of the panel when the window crosses the width of a phone", async () => {
    const phone = { width: 390, height: 844 }, desk = { width: 1280, height: 800 };
    await open();
    await press("Dock panel");
    await pull(separator, 40, 0, { release: false });
    await page.setViewport(phone);
    await still();
    await page.mouse.up();
    await pull(grabber, 0, -60);
    expect(await mode()).toBe("full");
    await press("Collapse comments");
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
    await press("Dock panel");
    await press("Switch side");
    await pull(separator, -20, 0, { release: false });
    await page.setViewport({ width: 1000, height: 800 });
    await still();
    await page.mouse.move(600, 400);
    await page.mouse.up();
    await still();
    expect((await stored()).dock).toBe(400);
  });

  it("opens the comment permissions from the header of the floating panel", async () => {
    await open();
    await page.select(".activity-filter select", "Comments");
    await page.waitForSelector(".comment-settings summary");
    await still();
    await page.click(".comment-settings summary");
    expect(await page.$eval(".comment-settings", node => (node as HTMLDetailsElement).open)).toBe(true);
  });

  it.runIf(process.env.PANEL_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.PANEL_SHOTS!, async (shot, width) => {
      api.add("u-ben", "The chart needs a legend.", { minutesAgo: 90, replies: [["u-cleo", "I will add one."]] });
      api.add("u-ben", "Please check the numbers.", { minutesAgo: 5, quote: "Release checklist" });
      await visit();
      await page.waitForSelector(".activity-row");
      if (width === 390) {
        await shot("first");
        await pull(grabber, 0, 90);
        await shot("second");
        await pull(grabber, 0, -300);
        await shot("third");
        return;
      }
      await shot("first");
      await pull(header, -400, -250, free);
      await pull('[data-handle="se"]', 60, 120);
      await shot("second");
      await press("Dock panel");
      await press("Switch side");
      await shot("third");
    });
  }, 120_000);
});
