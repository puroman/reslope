import { describe, expect, it } from "vitest";
import { dockWidth, floatingBox, parseSize, resized, sideAt, swiped, usualSize, type Edge } from "@reslope/ui/comments/core/panel";

const room = { width: 1280, height: 800 };
const place = (change: Partial<Parameters<typeof floatingBox>[0]> = {}) => floatingBox({ size: usualSize, contents: 300, put: null, pin: null, room, ...change });

describe("where the floating panel stands", () => {
  it("starts in the lower right corner and follows its contents up to a limit", () => {
    expect(place()).toEqual({ left: 880, top: 416, width: 380, height: 300, mostHeight: 656 });
    expect(place({ contents: 5000 })).toMatchObject({ top: 60, height: 656 });
  });

  it("opens beside a pin, on the side with room, without covering it", () => {
    expect(place({ pin: { x: 900, y: 400 } })).toMatchObject({ left: 504, top: 250 });
    expect(place({ pin: { x: 200, y: 400 } })).toMatchObject({ left: 216, top: 250 });
    expect(place({ pin: { x: 900, y: 790 } })).toMatchObject({ top: 416 });
  });

  it("stays where the reader put it, but inside the window", () => {
    expect(place({ put: { x: 100, y: 100 }, pin: { x: 900, y: 400 } })).toMatchObject({ left: 100, top: 100 });
    expect(place({ put: { x: -500, y: -500 } })).toMatchObject({ left: 8, top: 60 });
    expect(place({ put: { x: 5000, y: 5000 } })).toMatchObject({ left: 892, top: 416 });
  });

  it("keeps a usable size in a small window", () => {
    expect(place({ size: { ...usualSize, width: 900, height: 900 }, room: { width: 500, height: 300 } })).toMatchObject({ left: 8, top: 60, width: 484, height: 200 });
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
    expect(drag("se", 9000, 9000).size).toMatchObject({ width: 772, height: 524 });
  });
});

it("docks near a side, no wider than three fifths of the window", () => {
  expect([63, 64, 1216, 1217].map(x => sideAt(x, room))).toEqual(["left", null, null, "right"]);
  expect([100, 500, 5000].map(width => dockWidth(width, room))).toEqual([300, 500, 720]);
  expect(dockWidth(5000, { width: 1000, height: 800 })).toBe(600);
});

it("moves the sheet by the length of the swipe", () => {
  const ways = (step: "mini" | "peek" | "full") => [-300, -100, -20, 0, 50, 100, 300].map(down => swiped(step, down));
  expect(ways("mini")).toEqual(["full", "peek", "mini", "full", "mini", null, null]);
  expect(ways("peek")).toEqual(["full", "full", "peek", "full", "peek", "mini", "mini"]);
  expect(ways("full")).toEqual(["full", "full", "full", "peek", "full", "peek", "mini"]);
});

it("reads the size that browsers hold, and nothing else", () => {
  expect(parseSize('{"width":500,"height":0,"dock":420}')).toEqual({ width: 500, height: 0, dock: 420 });
  for (const text of [null, "", "broken", "null", "7", '{"width":500}', '{"width":"500","height":0,"dock":1}']) expect(parseSize(text)).toEqual(usualSize);
});
