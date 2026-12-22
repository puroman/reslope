import { describe, expect, it } from "vitest";
import { menuPosition } from "@reslope/ui/menu-position";

const desktop = { left: 0, top: 0, width: 800, height: 600 };
const topRow = { top: 40, bottom: 72, right: 790 };

describe("Placing the action menu beside a 32px button", () => {
  it("starts six pixels below the first row", () => {
    expect(menuPosition(topRow, 220, 280, desktop)).toEqual({
      left: 570, top: 78, maxWidth: 784, maxHeight: 584,
    });
  });

  it("leaves room for the last action by opening above the bottom row", () => {
    const button = { top: 450, bottom: 482, right: 790 };
    const menu = menuPosition(button, 220, 280, desktop);
    expect(menu.top).toBe(164);
    expect(menu.top + 280).toBeLessThanOrEqual(592);
  });

  it("switches sides as the available height shrinks, including an exact fit", () => {
    const button = { top: 300, bottom: 332, right: 790 };
    const place = (height: number) => menuPosition(button, 220, 200, { ...desktop, height }).top;
    expect(place(700)).toBe(338);
    expect(place(400)).toBe(94);
    expect(place(546)).toBe(338);
    expect(place(545)).toBe(94);
  });

  it("stops at the left margin on a narrow screen", () => {
    const menu = menuPosition({ ...topRow, right: 32 }, 220, 100, { ...desktop, width: 320 });
    expect(menu.left).toBe(8);
  });

  it("keeps both edges inside a panned viewport", () => {
    const window = { left: 100, top: 200, width: 320, height: 300 };
    const place = (right: number) => menuPosition({ top: 420, bottom: 452, right }, 220, 180, window);
    expect(place(450)).toEqual({ top: 234, left: 192, maxHeight: 284, maxWidth: 304 });
    expect(place(120).left).toBe(108);
  });

  it.each([
    { reason: "short window", viewport: { left: 0, top: 0, width: 320, height: 240 },
      button: { top: 110, bottom: 142, right: 310 }, expected: { left: 90, top: 8, maxHeight: 224, maxWidth: 304 } },
    { reason: "software keyboard", viewport: { left: 0, top: 0, width: 390, height: 180 },
      button: { top: 140, bottom: 172, right: 380 }, expected: { left: 160, top: 8, maxHeight: 164, maxWidth: 374 } },
    { reason: "zoom", viewport: { left: 200, top: 80, width: 160, height: 200 },
      button: { top: 110, bottom: 142, right: 350 }, expected: { left: 208, top: 88, maxHeight: 184, maxWidth: 144 } },
  ])("limits a tall menu to the space left by a $reason", ({ button, viewport, expected }) => {
    const menu = menuPosition(button, 220, 400, viewport);
    expect(menu).toEqual(expected);
    expect(menu.top + menu.maxHeight).toBe(viewport.top + viewport.height - 8);
  });

  it("cannot offer a negative size when the margins take all available space", () => {
    const menu = menuPosition(topRow, 220, 280, { ...desktop, width: 12, height: 12 });
    expect(menu).toMatchObject({ maxWidth: 0, maxHeight: 0 });
  });
});
