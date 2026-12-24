import { describe, expect, it } from "vitest";
import { cardBox, cardStage, dockWidth, floatingBox, parseSide, parseSize, resized, settled, sheetHeights, sideAt, usualSize, type Edge } from "@reslope/ui/comments/core/panel";

const room = { width: 1280, height: 800 };
const place = (change: Partial<Parameters<typeof floatingBox>[0]> = {}) => floatingBox({ size: usualSize, contents: 300, put: null, room, ...change });

describe("where the floating panel stands", () => {
  it("starts in the lower right corner and follows its contents up to a limit", () => {
    expect(place()).toEqual({ left: 880, top: 492, width: 380, height: 300, mostHeight: 732 });
    expect(place({ contents: 5000 })).toMatchObject({ top: 60, height: 732 });
  });

  it("stays where the reader put it, but inside the window", () => {
    expect(place({ put: { x: 100, y: 100 } })).toMatchObject({ left: 100, top: 100 });
    expect(place({ put: { x: -500, y: -500 } })).toMatchObject({ left: 8, top: 60 });
    expect(place({ put: { x: 5000, y: 5000 } })).toMatchObject({ left: 892, top: 492 });
  });

  it("keeps a usable size in a small window", () => {
    expect(place({ size: { ...usualSize, width: 900, height: 900 }, room: { width: 500, height: 300 } })).toMatchObject({ left: 8, top: 60, width: 484, height: 232 });
  });
});

describe("resizing", () => {
  const from = { left: 500, top: 200, width: 380, height: 300 };
  const drag = (edge: Edge, x: number, y: number) => resized(edge, from, { x, y }, usualSize, room);
  it("moves only the pulled edge", () => {
    expect(drag("e", 50, 70)).toEqual({ size: { width: 430, height: 0, dock: 380 }, put: { x: 500, y: 200 } });
    expect(drag("w", -50, 70)).toEqual({ size: { width: 430, height: 0, dock: 380 }, put: { x: 450, y: 200 } });
    expect(drag("s", 50, 70)).toEqual({ size: { width: 380, height: 370, dock: 380 }, put: { x: 500, y: 200 } });
    expect(drag("sw", 30, -20)).toEqual({ size: { width: 350, height: 280, dock: 380 }, put: { x: 530, y: 200 } });
  });
  it("stops at the smallest size and at the window", () => {
    expect(drag("sw", 900, -900)).toEqual({ size: { width: 300, height: 200, dock: 380 }, put: { x: 580, y: 200 } });
    expect(drag("w", -900, 0)).toMatchObject({ size: { width: 872 }, put: { x: 8 } });
    expect(drag("se", 9000, 9000).size).toMatchObject({ width: 772, height: 592 });
  });
});

it("docks near a side, no wider than three fifths of the window", () => {
  expect([63, 64, 1216, 1217].map(x => sideAt(x, room))).toEqual(["left", null, null, "right"]);
  expect([100, 500, 5000].map(width => dockWidth(width, room))).toEqual([300, 500, 720]);
  expect(dockWidth(5000, { width: 1000, height: 800 })).toBe(600);
});

it("starts docked at the right unless the window is narrow or the reader chose otherwise", () => {
  const narrow = { width: 999, height: 800 };
  expect([null, "left", "right", "float", "top"].map(text => parseSide(text, room))).toEqual(["right", "left", "right", null, "right"]);
  expect([null, "left", "float"].map(text => parseSide(text, narrow))).toEqual([null, "left", null]);
});

describe("where a card stands", () => {
  const stage = cardStage(room, { side: "right", width: 380 }, 60), size = { width: 340, height: 300 };
  const spot = (left: number, top: number, kept?: "left" | "below") => cardBox({ stage, size, kept, place: { left, top, width: 28, height: 28 } });

  it("keeps to the part of the window that the bar and a docked panel leave free", () => {
    expect(stage).toEqual({ left: 8, top: 68, width: 884, height: 724 });
    expect(cardStage(room, { side: "left", width: 380 }, 60)).toMatchObject({ left: 388, width: 884 });
    expect(cardStage(room, null, 60)).toMatchObject({ left: 8, width: 1264 });
    expect(cardStage(room, null, 0)).toMatchObject({ top: 8, height: 784 });
  });

  it("stands beside its place without covering it", () => {
    expect(spot(200, 200)).toEqual({ x: 238, y: 200, side: "right" });
    expect(spot(200, 700)).toEqual({ x: 238, y: 492, side: "right" });
    expect(spot(700, 200)).toEqual({ x: 388, y: 238, side: "below" });
    expect(spot(700, 700)).toEqual({ x: 388, y: 390, side: "above" });
  });

  it("keeps its side while that has room, so it does not jump", () => {
    expect(spot(500, 200, "left")).toMatchObject({ side: "left", x: 150 });
    expect(spot(200, 200, "left")).toMatchObject({ side: "right" });
  });

  it("stands in the upper corner without a place, and where there is more room below or above a wide one", () => {
    expect(cardBox({ stage, size, place: null })).toEqual({ x: 552, y: 68, side: null });
    const wide = { left: 20, top: 100, width: 860, height: 500 };
    expect(cardBox({ stage, size, place: wide })).toEqual({ x: 540, y: 492, side: "below" });
    expect(cardBox({ stage, size, place: { ...wide, top: 280 } })).toEqual({ x: 540, y: 68, side: "above" });
  });

  it("moves no farther than its place while the page scrolls", () => {
    const place = { left: 20, top: 700, width: 860, height: 60 };
    let { side, ...at } = cardBox({ stage, size, place });
    for (let top = 700; top > -60; top -= 10) {
      const next = cardBox({ stage, size, place: { ...place, top }, kept: side, scrolling: true });
      expect(Math.abs(next.y - at.y) + Math.abs(next.x - at.x)).toBeLessThanOrEqual(10);
      expect(next.side).toBe(side);
      ({ side, ...at } = next);
    }
  });
});

describe("where the sheet settles", () => {
  const rests = sheetHeights(844, 795), at = (height: number, speed = 0) => settled(rests, height, speed);
  it("rests at the height nearest to where the finger left it, and closes far below the lowest", () => {
    expect(rests.map(({ step, height }) => [step, Math.round(height)])).toEqual([["mini", 253], ["peek", 405], ["full", 795]]);
    expect([780, 640, 590, 420, 300, 130, 120].map(height => at(height))).toEqual(["full", "full", "peek", "peek", "mini", "mini", null]);
  });
  it("goes on in the direction of a fast finger", () => {
    expect([260, 420, 795].map(height => at(height, -1))).toEqual(["peek", "full", "full"]);
    expect([780, 400, 250].map(height => at(height, 1))).toEqual(["peek", "mini", null]);
  });
  it("leaves out the lowest height where it is almost the same as the next", () => {
    expect(sheetHeights(390, 341).map(({ step }) => step)).toEqual(["peek", "full"]);
  });
});

it("reads the size that browsers hold, and nothing else", () => {
  expect(parseSize('{"width":500,"height":0,"dock":420}')).toEqual({ width: 500, height: 0, dock: 420 });
  for (const text of [null, "", "broken", "null", "7", '{"width":500}', '{"width":"500","height":0,"dock":1}']) expect(parseSize(text)).toEqual(usualSize);
});
