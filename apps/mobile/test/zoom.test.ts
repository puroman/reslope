import assert from "node:assert/strict";
import { it } from "node:test";
import { fit, zoom, type Place } from "../src/parts/zoom.ts";

const room = { width: 400, height: 800 }, picture = fit({ width: 1600, height: 1200 }, room), middle = { x: 0, y: 0 }, start: Place = { scale: 1, x: 0, y: 0 };
const go = (place: Place, by: number, from = middle, to = from) => { const { scale, x, y } = zoom(place, by, from, to, picture, room, 4); return [scale, x + 0, y + 0]; };

it("a picture fits into its room with all of it", () => {
  assert.deepEqual(picture, { width: 400, height: 300 });
  assert.deepEqual(fit({ width: 100, height: 1000 }, room), { width: 80, height: 800 });
});

it("what is under the fingers stays there while a picture gets larger, and goes with them", () => {
  assert.deepEqual(go(start, 2, { x: 100, y: 0 }), [2, -100, 0]);
  assert.deepEqual(go({ scale: 2, x: -100, y: 0 }, 1.5, { x: 100, y: 0 }), [3, -200, 0]);
  assert.deepEqual(go(start, 2, { x: 100, y: 0 }, { x: 150, y: 0 }), [2, -50, 0]);
  assert.deepEqual(go({ scale: 4, x: 0, y: 0 }, 1, middle, { x: 30, y: -40 }), [4, 30, -40]);
});

it("a picture gets no smaller than its room and no larger than the limit, and its edges stay outside", () => {
  assert.deepEqual(go({ scale: 2, x: 100, y: 0 }, 0.1), [1, 0, 0]);
  assert.deepEqual(go(start, 9), [4, 0, 0]);
  assert.deepEqual(go({ scale: 2, x: 0, y: 0 }, 1, middle, { x: 999, y: 999 }), [2, 200, 0]);
  assert.deepEqual(go({ scale: 4, x: 0, y: 0 }, 1, middle, { x: -999, y: -999 }), [4, -600, -200]);
});
