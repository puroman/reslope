import { describe, expect, it } from "vitest";
import { placeAfter, placeAt, RIM, shapeOf, USUAL, type Box, type Parts, type Place, type Shape, type Stage } from "../apps/web/src/reader-shape";

const SIZE = 44, GAP = 8;
const room = (width: number, height: number): Box => ({ left: 12, top: 12, right: width - 12, bottom: height - 12 });
const parts: Parts = { button: SIZE, row: { width: 262, height: SIZE }, words: 100, line: { width: 240, height: SIZE }, menu: 300 };
const outline = ({ x, y, surface }: Shape): Box => ({ left: x + surface.left, top: y + surface.top, right: x + surface.right, bottom: y + surface.bottom });
const apart = (one: Box, other: Box) => one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top;
const stages: Stage[] = ["rest", "open", "menu"];
const places = (["left", "right", "top", "bottom"] as const).flatMap(edge => [0, .3, .5, .88, 1].map((along): Place => ({ edge, along })));
const back = ({ left, top }: Box): Box => ({ left, top, right: left + SIZE, bottom: top + SIZE });

describe("the shape of the reader's controls", () => {
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1440, 900]]) it(`stays in a window of ${width} by ${height} and off Back`, () => {
    const area = room(width, height);
    for (const place of places) for (const stage of stages) {
      const taken = stage === "rest" ? [] : [back(area)], name = `${stage} at ${place.edge} ${place.along}`;
      const shape = shapeOf(stage, place, area, taken, parts)!, { left, top, right, bottom } = outline(shape), rim = stage === "rest" ? 0 : RIM;
      expect([left >= area.left - rim, top >= area.top - rim, right <= area.right + rim, bottom <= area.bottom + rim], name).toEqual([true, true, true, true]);
      if (taken.length) expect(apart(outline(shape), taken[0]), name).toBe(true);
      // The button is a part of the surface, always.
      expect(shape.surface.left <= 0 && shape.surface.top <= 0 && shape.surface.right >= SIZE && shape.surface.bottom >= SIZE, name).toBe(true);
    }
  });

  it("leaves the button where the person put it, whatever opens", () => {
    for (const area of [room(390, 844), room(1440, 900)]) for (const place of [USUAL, { edge: "left", along: .88 }, { edge: "right", along: .3 }] as Place[]) {
      const spots = stages.map(stage => shapeOf(stage, place, area, [back(area)], parts)!).map(({ x, y }) => [x, y]);
      expect(spots[1]).toEqual(spots[0]);
      expect(spots[2]).toEqual(spots[0]);
    }
  });

  it("makes way for Back at the top left, beside it or below it, and returns", () => {
    const place: Place = { edge: "left", along: 0 }, wide = room(1440, 900), narrow = room(320, 568);
    expect(shapeOf("rest", place, wide, [], parts)).toMatchObject({ x: 12, y: 12 });
    expect(shapeOf("open", place, wide, [back(wide)], parts)).toMatchObject({ x: 12 + SIZE + GAP + RIM, y: 12 });
    expect(shapeOf("open", place, narrow, [back(narrow)], parts)).toMatchObject({ x: 12, y: 12 + SIZE + GAP + RIM });
  });

  it("grows to the middle, and the menu into the larger half", () => {
    const area = room(1440, 900);
    const ways = (edge: Place["edge"], along: number) => { const { leftwards, upwards } = shapeOf("menu", { edge, along }, area, [], parts)!; return [leftwards, upwards]; };
    expect([ways("left", 0), ways("right", 0), ways("left", 1), ways("right", 1)]).toEqual([[false, false], [true, false], [false, true], [true, true]]);
  });

  it("stands clear of an open panel, and is gone when only the panel has room", () => {
    const area = room(1440, 900), dock = { left: 1060, top: 0, right: 1440, bottom: 900 };
    const beside = shapeOf("rest", USUAL, area, [dock], { ...parts, words: 0 })!;
    expect(beside.x).toBe(1060 - GAP - SIZE);
    expect(beside.y).toBe(shapeOf("rest", USUAL, area, [], parts)!.y);
    const phone = room(390, 844), sheet = { left: 0, top: 440, right: 390, bottom: 844 };
    expect(outline(shapeOf("rest", USUAL, phone, [sheet], parts)!).bottom).toBe(440 - GAP);
    expect(shapeOf("rest", USUAL, room(844, 390), [{ left: 0, top: 0, right: 844, bottom: 390 }], parts)).toBeNull();
  });

  it("gives the menu the room that is left", () => {
    const area = room(667, 320), { menu, surface } = shapeOf("menu", USUAL, area, [back(area)], { ...parts, menu: 900 })!;
    expect(menu).toBe(320 - 24 + 2 * RIM - (SIZE + 2 * RIM) - SIZE);
    expect(surface.bottom - surface.top).toBe(320 - 24 + 2 * RIM);
  });

  it("keeps the nearest edge of a drop, at rest and open", () => {
    const area = room(1440, 900);
    for (const place of places) for (const stage of ["rest", "open"] as const) {
      const shape = shapeOf(stage, place, area, [], { ...parts, words: 0 })!;
      // A drop on the spot changes nothing, except in a corner, which belongs to two edges.
      const { x, y } = shapeOf(stage, placeAt(shape.x, shape.y, shape.surface, stage === "rest" ? 0 : RIM, area, SIZE), area, [], { ...parts, words: 0 })!;
      expect([Math.round(x), Math.round(y)], `${stage} at ${place.edge} ${place.along}`).toEqual([Math.round(shape.x), Math.round(shape.y)]);
    }
    const surface = { left: 0, top: 0, right: SIZE, bottom: SIZE };
    expect(placeAt(700, 40, surface, 0, area, SIZE).edge).toBe("top");
    expect(placeAt(100, 40, surface, 0, room(390, 844), SIZE).edge, "a phone has two sides").toBe("left");
  });

  it("keeps an open row where it was dropped, and turns it round only when it has to grow the other way", () => {
    const area = room(1440, 900), low: Place = { edge: "bottom", along: .3 };
    const open = shapeOf("open", low, area, [], parts)!, surface = outline(open);
    const dropped = (by: number) => shapeOf("open", placeAt(open.x + by, open.y, open.surface, RIM, area, SIZE), area, [], parts)!;
    expect(dropped(60)).toMatchObject({ leftwards: false, y: open.y });
    for (const by of [60, 400, 700]) expect(Math.round(outline(dropped(by)).left), `${by}`).toBe(Math.round(surface.left + by));
    expect(dropped(700).leftwards).toBe(true);
  });

  it("moves with the arrow keys along its edge and across", () => {
    const area = room(1440, 900);
    expect(placeAfter(USUAL, "ArrowLeft", area)).toEqual({ edge: "left", along: .88 });
    expect(placeAfter(USUAL, "ArrowDown", area)!.along).toBeCloseTo(.98);
    expect(placeAfter({ edge: "right", along: .98 }, "ArrowDown", area)).toEqual({ edge: "right", along: 1 });
    expect(placeAfter({ edge: "top", along: .5 }, "ArrowDown", area)).toEqual({ edge: "bottom", along: .5 });
    expect(placeAfter(USUAL, "Enter", area)).toBeNull();
  });
});
