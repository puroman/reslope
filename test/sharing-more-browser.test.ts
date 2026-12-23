import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "puppeteer-core";
import { openScreen } from "./fixtures/screen";

const dialog = '[role="dialog"]', menu = '[role="menu"]', options = menu + ' [role="menuitem"]';
const button = 'button[aria-label="More sharing options"]';
const actions = [["links", 1], ["views", 2]] as const;

describe.skipIf(!process.env.E2E_CHROME)("more options in the sharing dialog", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => {
    screen = await openScreen("test/fixtures/sharing-more-browser.tsx", async (_, response) => { response.end(); });
    page = await screen.browser.newPage();
    page.setDefaultTimeout(2000);
  }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    await page.setViewport({ isMobile: true, hasTouch: true, width: 390, height: 844 });
    await page.goto(screen.origin);
    await page.waitForSelector(dialog);
  });

  const dismissed = () => page.waitForSelector(menu, { hidden: true });
  const focused = (selector: string) => page.waitForFunction(s => document.querySelector(s) === document.activeElement, {}, selector);
  async function expand() {
    await page.tap(button);
    await page.waitForSelector(options, { visible: true });
  }
  async function verify(action: string) {
    expect(await page.$eval("#selected", node => node.textContent)).toBe(action);
  }
  async function choose(name: string, index: number, target = "") {
    await page.tap(options + ":nth-child(" + index + ")" + target);
    await verify(name);
    await dismissed();
  }

  for (const [name, index] of actions) {
    it.each(["none", "dialog"])("tapping the " + name + " icon survives focus moving to %s", async destination => {
      await expand();
      await page.evaluate(where => {
        document.addEventListener("mousedown", e => {
          if (!(e.target as Element).closest('[role="menuitem"]')) return;
          e.preventDefault();
          if (where === "none") (document.activeElement as HTMLElement).blur();
          else document.querySelector<HTMLElement>('[role="dialog"]')!.focus();
        }, { once: true, capture: true });
      }, destination);
      await choose(name, index, " svg");
    });
  }
  it("can use both actions in succession on a touch screen", async () => {
    for (const [name, index] of actions) {
      await expand();
      await choose(name, index);
    }
  });
  it.each(["outside tap", "cancel followed by focus change"])("closes without selecting after %s", async how => {
    await expand();
    if (how === "outside tap") await page.tap("#outside-text");
    else await page.evaluate(() => {
      const first = document.querySelector<HTMLElement>('[role="menuitem"]')!;
      first.focus();
      for (const type of ["pointerdown", "pointercancel"]) {
        first.dispatchEvent(new PointerEvent(type, { pointerType: "touch", bubbles: true }));
      }
      document.getElementById("outside")!.focus();
    });
    await dismissed();
    await verify("");
  });

  it("returns focus after Enter and Escape, and lets Tab reach the next control", async () => {
    await page.setViewport({ width: 1280, height: 800 });
    await page.focus(button);
    await page.keyboard.press("ArrowDown");
    await focused(options);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await verify("views");
    await focused(button);
    for (const key of ["Escape", "Tab"] as const) {
      await page.keyboard.press("ArrowUp");
      await focused(options + ":last-child");
      await page.keyboard.press(key);
      await dismissed();
      if (key === "Escape") {
        expect(await page.$(dialog)).not.toBeNull();
        await focused(button);
      } else expect(await page.$eval("#outside", node => document.activeElement === node)).toBe(true);
    }
  });
});
