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

const upright = { height: 852, top: 59, bottom: 34 }, turned = { height: 393, top: 0, bottom: 21 }, entries = (count: number, each = 56) => count * each + 2;

it("the list at a shared pin stays beside it where it fits, and else moves up as far as it needs", () => {
  // Two, three and six comments. Six need more than the list may have, and scroll.
  const tops = (y: number, screen: typeof upright) => [2, 3, 6].map(count => listAt(y, entries(count), screen).top);
  assert.deepEqual([59, 400, 780].map(y => tops(y, upright)), [[59, 59, 59], [400, 400, 400], [704, 648, 594]]);
  assert.deepEqual([0, 180, 340].map(y => tops(y, turned)), [[0, 0, 0], [180, 180, 148], [258, 202, 148]]);
  // The last place where it fits is still its own.
  assert.deepEqual([704, 705].map(y => listAt(y, entries(2), upright).top), [704, 704]);
});

it("the whole list is on the screen, also with large text, after a turn and where there is little room", () => {
  for (const screen of [upright, turned, { height: 200, top: 24, bottom: 48 }]) for (const count of [2, 3, 6]) for (const each of [56, 110]) for (let y = screen.top; y < 900; y += 7) {
    const { top, maxHeight } = listAt(y, entries(count, each), screen), height = Math.min(maxHeight, entries(count, each));
    assert.ok(maxHeight <= 224 && top >= screen.top && top + height <= screen.height - screen.bottom, JSON.stringify({ screen, count, each, y, top, maxHeight }));
    assert.ok(top === y || top + height === screen.height - screen.bottom, "no farther up than it needs");
  }
});
