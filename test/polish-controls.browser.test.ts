import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

const CONTROLS = "main :is(button, input, textarea, select, a, [role=tab], [role=radio])";

describe.skipIf(!process.env.E2E_CHROME)("Shared controls in the browser", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  beforeAll(async () => { screen = await openScreen("test/fixtures/polish-controls.tsx", async () => {}); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => { await page?.close(); page = await screen.browser.newPage(); });

  const open = async (width: number, touch: boolean, motion = "reduce") => {
    await page.setViewport({ width, height: 800, isMobile: touch, hasTouch: touch });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: motion }]);
    await page.goto(screen.origin);
    await page.waitForSelector(".ds-banner");
  };
  /** The area that answers: the control, its larger area and the label around it. Hidden twins of radios do not count. */
  const areas = () => page.$$eval(CONTROLS, nodes => nodes.filter(node => !node.closest("[aria-hidden=true]")).map(node => {
    const own = node.getBoundingClientRect(), label = node.closest("label")?.getBoundingClientRect(), before = getComputedStyle(node, "::before");
    const extra = before.content !== "none" && before.display !== "none" && before.position === "absolute";
    const size = (side: "width" | "height") => Math.max(own[side], label?.[side] ?? 0, extra ? parseFloat(before[side]) : 0);
    return { name: node.getAttribute("aria-label") || node.textContent || node.className, width: size("width"), height: size("height"), own: own.height };
  }));

  it.each([390, 820])("gives every control 44px under a finger at %ipx", async width => {
    await open(width, true);
    const found = await areas();
    expect(found.length).toBeGreaterThan(14);
    expect(found.filter(area => area.width < 44 || area.height < 44)).toEqual([]);
    expect(found.find(area => area.name === "Note")!.own).toBeGreaterThanOrEqual(120);
  });

  it("keeps the desktop sizes with a mouse", async () => {
    await open(1280, false);
    const own = Object.fromEntries((await areas()).map(area => [area.name, area.own]));
    expect(own).toMatchObject({ Small: 24, Secondary: 28, Close: 28, "Menu row": 32, Name: 32, Role: 32, Search: 32, Yours: 28 });
  });

  it.each(["light", "dark"])("outlines fields strongly and leaves buttons and tabs quiet in the %s theme", async theme => {
    await open(1280, false);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    const strong = (selector: string) => page.$$eval(selector, nodes => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--color-border-field)";
      const wanted = getComputedStyle(probe).color;
      probe.remove();
      return nodes.map(node => getComputedStyle(node).borderTopColor === wanted);
    });
    expect(await strong("main :is(.ds-control, .ds-checkbox, .ds-choice [role=radio][aria-checked=false])")).toEqual(Array(6).fill(true));
    expect(await strong("main :is([data-variant=secondary], [data-variant=glass], .ds-tab, .ds-segment)")).toEqual(Array(6).fill(false));
  });

  it("shows a ring of two pixels on every control the keyboard reaches", async () => {
    await open(1280, false);
    const seen = new Set<string>();
    for (let step = 0; step < 20; step++) {
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const node = document.activeElement!, style = getComputedStyle(node);
        return node === document.body ? null : { name: node.getAttribute("aria-label") || node.textContent || node.className, drawn: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
      });
      if (!ring) break;
      expect(ring).toMatchObject({ drawn: true });
      seen.add(ring.name);
    }
    expect(seen.size).toBeGreaterThan(12);
  });

  it("fades a spinner instead of turning it when motion is reduced", async () => {
    const spinner = () => page.$eval(".spin", node => getComputedStyle(node).animationName);
    await open(1280, false, "no-preference");
    expect(await spinner()).toBe("spin");
    await open(1280, false);
    expect(await spinner()).toBe("spin-fade");
  });

  it("puts the button of a banner under the text on a phone and beside it on a desktop", async () => {
    const places = () => page.evaluate(() => {
      const text = document.querySelector(".ds-banner > div")!.getBoundingClientRect(), button = document.querySelector(".ds-banner button")!.getBoundingClientRect();
      return { under: button.top >= text.bottom, share: text.width / document.querySelector(".ds-banner")!.clientWidth };
    });
    await open(390, true);
    const phone = await places();
    expect(phone.under).toBe(true);
    expect(phone.share).toBeGreaterThan(0.7);
    await open(1280, false);
    expect((await places()).under).toBe(false);
  });
});
