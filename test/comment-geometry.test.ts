import { describe, expect, it } from "vitest";
import { bridgeGeometry } from "@/lib/comment-bridge/geometry";
describe("anchor geometry", () => {
  const { rotate, unrotate, region, project, picture } = bridgeGeometry();
  const page = { left: 20, top: -100, width: 200, height: 400 };
  it.each([0, 90, 180, 270, -90, 450])("round trips rotation %s without changing the original point", angle => {
    const point = { x: .2, y: .7 }, result = unrotate(rotate(point, angle), angle);
    expect(result.x).toBeCloseTo(point.x); expect(result.y).toBeCloseTo(point.y);
  });
  it.each([0, 90, 180, 270])("shows a region of a page rotated by %s where it was drawn", angle => {
    const drawn = project(region({ x: 40, y: -20 }, { x: 120, y: 200 }, page, page, angle)!, page, angle);
    expect(drawn.left).toBeCloseTo(40); expect(drawn.top).toBeCloseTo(-20); expect(drawn.width).toBeCloseTo(80); expect(drawn.height).toBeCloseTo(220);
  });
  it("starts only on the page, ends at its edge and turns a line into a point", () => {
    expect(region({ x: 60, y: 100 }, { x: 60, y: 100 }, page, page, 0)).toEqual({ kind: "point", point: { x: .2, y: .5 } });
    expect(region({ x: 0, y: 100 }, { x: 60, y: 100 }, page, page, 0)).toBeNull();
    expect(region({ x: 120, y: 100 }, { x: 900, y: 900 }, page, page, 0)).toEqual({ kind: "rect", rect: { x: .5, y: .5, width: .5, height: .5 } });
    expect(region({ x: 60, y: 100 }, { x: 120, y: 100 }, page, page, 0)).toMatchObject({ kind: "point" });
  });
  it("finds the whole picture for each way CSS can fit it", () => {
    const box = { left: 0, top: 0, width: 200, height: 200 }, natural = { width: 100, height: 50 };
    expect(picture(box, natural, "fill", "50% 50%")).toEqual(box);
    expect(picture(box, natural, "contain", "50% 50%")).toEqual({ left: 0, top: 50, width: 200, height: 100 });
    expect(picture(box, natural, "cover", "0% 50%")).toEqual({ left: 0, top: 0, width: 400, height: 200 });
    expect(picture(box, natural, "none", "10px 100%")).toEqual({ left: 10, top: 150, width: 100, height: 50 });
    expect(picture(box, natural, "scale-down", "50% 50%")).toEqual({ left: 50, top: 75, width: 100, height: 50 });
  });
});
