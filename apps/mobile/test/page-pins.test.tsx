import assert from "node:assert/strict";
import { it } from "node:test";
import { clearOf, listAt } from "../src/screens/page-pins.tsx";

const room = { width: 400, height: 800 }, at = (x: number, y: number, ...ids: string[]) => ({ x, y, ids });
const back = { x: 16, y: 60, width: 44, height: 44 }, row = { x: 192, y: 640, width: 200, height: 52 }, button = { x: 340, y: 640, width: 44, height: 44 }, menu = { x: 118, y: 340, width: 274, height: 352 };

it("a pin steps out from under the controls: to the side of the button, above or below the row and the way back", () => {
  const far = at(356, 200, "far");
  assert.deepEqual(clearOf([button], "rest", [far, at(356, 650, "a")], room), [far, at(304, 650, "a")]);
  assert.deepEqual(clearOf([{ ...button, x: 16 }], "rest", [at(20, 650, "a")], room), [at(68, 650, "a")]);
  assert.deepEqual(clearOf([row, back], "open", [far, at(356, 645, "a"), at(300, 680, "b"), at(20, 70, "c")], room), [far, at(356, 604, "a"), at(300, 700, "b"), at(20, 112, "c")]);
});

it("behind the menu, and where no place is free, there is none, and two that meet share one", () => {
  assert.deepEqual(clearOf([menu, back], "more", [at(356, 400, "a"), at(356, 200, "b")], room), [at(356, 200, "b")]);
  assert.deepEqual(clearOf([{ ...row, y: 30 }], "open", [at(356, 40, "a")], { width: 400, height: 100 }), []);
  assert.deepEqual(clearOf([row], "open", [at(356, 600, "a"), at(356, 645, "b")], room), [at(356, 600, "a", "b")]);
  for (const spot of clearOf([row, back], "open", Array.from({ length: 200 }, (_, index) => at(index * 7 % 370, index * 13 % 770, String(index))), room))
    for (const box of [row, back]) assert.ok(spot.x >= box.x + box.width || spot.x + 28 <= box.x || spot.y >= box.y + box.height || spot.y + 28 <= box.y);
});

it("none stands above the free top, where an iPhone has its clock and battery", () => {
  const top = 62, high = { ...row, y: 62 };
  assert.deepEqual(clearOf([], "rest", [at(356, 40, "a"), at(356, 62, "b"), at(356, 200, "c")], room, top), [at(356, 62, "a", "b"), at(356, 200, "c")]);
  // Above the row there is room only behind the clock.
  assert.deepEqual(clearOf([high, back], "open", [at(356, 63, "a"), at(20, 50, "b")], room, top), [at(356, 122, "a"), at(20, 112, "b")]);
});

const upright = { width: 393, height: 852, top: 59, right: 0, bottom: 34 }, turned = { width: 852, height: 393, top: 0, right: 59, bottom: 21 }, entries = (count: number, each = 56) => count * each + 2;

it("the list at a shared pin stays beside it where it fits, and else moves up as far as it needs", () => {
  // Two, three and six comments. Six need more than the list may have, and scroll.
  const tops = (y: number, screen: typeof upright) => [2, 3, 6].map(count => listAt({ x: 100, y }, entries(count), screen).top);
  assert.deepEqual([59, 400, 780].map(y => tops(y, upright)), [[59, 59, 59], [400, 400, 400], [696, 640, 586]]);
  assert.deepEqual([0, 180, 340].map(y => tops(y, turned)), [[0, 0, 0], [180, 180, 140], [250, 194, 140]]);
  // The last place where it fits is still its own.
  assert.deepEqual([696, 697].map(y => listAt({ x: 100, y }, entries(2), upright).top), [696, 696]);
});

it("the list begins at its pin from left to right too, and moves left only as far as it needs", () => {
  // Pins at the left, in the middle and at the right of the page. Beside the panel the page ends earlier.
  const lefts = (screen: typeof upright, ...pins: number[]) => pins.map(x => listAt({ x, y: 100 }, entries(3), screen).left);
  assert.deepEqual(lefts(upright, 20, 180, 349), [20, 117, 117]);
  assert.deepEqual(lefts(turned, 79, 400, 749), [79, 400, 517]);
  assert.deepEqual(lefts({ ...turned, right: 390 }, 79, 260, 418), [79, 186, 186]);
  assert.deepEqual(lefts(turned, 517, 518), [517, 517]);
});

it("the whole list is on the screen, also with large text, after a turn and where there is little room", () => {
  for (const screen of [upright, turned, { width: 320, height: 200, top: 24, right: 48, bottom: 48 }]) for (const count of [2, 3, 6]) for (const each of [56, 110]) for (let y = screen.top; y < 900; y += 7) {
    const { left, top, width, maxHeight } = listAt({ x: y, y }, entries(count, each), screen), height = Math.min(maxHeight, entries(count, each)), end = screen.height - screen.bottom - 8;
    assert.ok(maxHeight <= 224 && top >= screen.top && top + height <= end && left + width <= screen.width - screen.right - 12, JSON.stringify({ screen, count, each, y, left, top, maxHeight }));
    assert.ok(top === y || top + height === end, "no farther up than it needs");
  }
});
