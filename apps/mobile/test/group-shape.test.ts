import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clear, fit, gap, pad, seenWords, shape, type Area, type Parts } from "../src/parts/group-shape.ts";

const size = 44, parts: Parts = { size, row: 4 * size + 3 * gap, tag: { width: 80, height: 20 }, menu: { width: 274, height: 220 } }, bare = { ...parts, tag: undefined };
const area: Area = { left: 16, top: 60, right: 386, bottom: 840 };
const sides = [0, 1].flatMap(right => [0, 1].map(down => ({ right, down })));
const inside = (at: { x: number; y: number }, { surface }: ReturnType<typeof shape>) => ({ x: at.x + surface.x, y: at.y + surface.y, right: at.x + surface.x + surface.width, bottom: at.y + surface.y + surface.height });

describe("the shape of the reader's group", () => {
  it("is a circle at rest, or a pill with its words towards the middle", () => {
    for (const way of sides) {
      assert.deepEqual(shape({ open: 0, more: 0, ...way }, bare).surface, { x: 0, y: 0, width: size, height: size });
      const { surface, tag, button } = shape({ open: 0, more: 0, ...way }, parts);
      assert.equal(surface.width, size + 80 + 14);
      // The words are on the side to which it opens, and the button at the other end.
      assert.deepEqual([button.x, tag.x].map(Math.abs), way.right ? [0, size] : [94, 14]);
    }
  });

  it("holds all of its buttons, words and menu when it is open, on the side where there is room", () => {
    for (const way of sides) for (const more of [0, 1]) for (const each of [parts, bare]) {
      const { surface, button, step, tag, menu } = shape({ open: 1, more, ...way }, each);
      assert.equal(Math.sign(step), way.right ? 1 : -1);
      for (let at = 0; at < 4; at++) assert.ok(button.x + at * step >= pad && button.x + at * step + size <= surface.width - pad, "a button");
      assert.ok(button.y >= pad && button.y + size <= surface.height - pad);
      // The button that was there at rest is still at the same edge.
      assert.equal(way.right ? button.x : surface.width - button.x - size, pad);
      assert.equal(way.down ? button.y : surface.height - button.y - size, pad);
      if (each.tag) assert.ok(tag.x >= 14 && tag.y >= pad && tag.y + 20 <= surface.height && (tag.y >= button.y + size || tag.y + 20 <= button.y), "its words have a line of their own");
      if (more) assert.deepEqual([menu.x, menu.width, menu.y], [0, surface.width, way.down ? surface.height - 220 : 0]);
    }
  });

  it("keeps its words and its button in the surface on the whole way, also when it turns to the other side", () => {
    const steps = Array.from({ length: 11 }, (_, at) => at / 10);
    for (const open of steps) for (const right of steps) for (const down of steps) {
      const { surface, tag, button } = shape({ open, more: 0, right, down }, parts);
      for (const [{ x, y }, width, height] of [[tag, 80, 20], [button, size, size]] as const) assert.ok(x >= -0.01 && y >= -0.01 && x + width <= surface.width + 0.01 && y + height <= surface.height + 0.01, `${open} ${right} ${down}`);
    }
  });

  it("shows nothing that crosses something else while it turns", () => {
    const seen = (open: number, right: number, down: number) => shape({ open, more: 0, right, down }, parts).seen;
    for (const { right, down } of sides) assert.deepEqual([seen(0, right, down), seen(1, right, down)], [1, 1]);
    assert.deepEqual([seen(0, 0.5, 0), seen(1, 0.5, 0), seen(1, 0, 0.5)], [0, 0, 0]);
    // At rest its words are beside the button, above and below.
    assert.equal(seen(0, 0, 0.5), 1);
  });

  it("hides the menu before it crosses the buttons in either direction", () => {
    for (const each of [parts, bare]) for (let frame = 0; frame <= 100; frame++) {
      const { menu, button } = shape({ open: 1, more: 1, right: 1, down: frame / 100 }, each);
      const overlaps = menu.y < button.y + size && menu.y + each.menu.height > button.y;
      if (overlaps) assert.equal(menu.opacity, 0);
      if (!frame || frame === 100) assert.equal(menu.opacity, 1);
    }
  });

  it("changes without a jump", () => {
    for (const way of sides) for (const from of ["open", "more"] as const) {
      let before = shape({ open: 1, more: 0, ...way, [from]: 0 }, parts);
      for (let part = 0.02; part <= 1; part += 0.02) {
        const now = shape({ open: 1, more: 0, ...way, [from]: part }, parts);
        for (const key of ["x", "y", "width", "height"] as const) assert.ok(Math.abs(now.surface[key] - before.surface[key]) < 8, `${from} ${key}`);
        // The button stays where it is on the screen, whatever the surface does.
        assert.deepEqual([now.button.x + now.surface.x, now.button.y + now.surface.y].map(Math.abs), [0, 0]);
        before = now;
      }
    }
  });
});

describe("the place of the reader's group", () => {
  it("is always in the area with all that is open", () => {
    for (const way of sides) for (const at of [{ x: -900, y: -900 }, { x: 900, y: 900 }, { x: 342, y: 400 }]) {
      const open = shape({ open: 1, more: 1, ...way }, parts), box = inside(fit(at, open.surface, area, pad), open);
      assert.ok(box.x >= area.left - pad && box.right <= area.right + pad && box.y >= area.top - pad && box.bottom <= area.bottom + pad);
    }
    // Then the buttons do not move at all when it opens at an edge.
    assert.deepEqual(fit({ x: 342, y: 60 }, shape({ open: 1, more: 0, right: 0, down: 1 }, bare).surface, area, pad), { x: 342, y: 60 });
  });

  it("is beside the way back if there is room, below it if not, and nowhere else because of it", () => {
    const back = { right: area.left + size, bottom: area.top + size };
    for (const [width, more, beside] of [[402, 0, true], [402, 1, true], [320, 0, false], [320, 1, false]] as const) {
      const screen = { ...area, right: width - 16 }, open = shape({ open: 1, more, right: 1, down: 1 }, bare), at = clear(fit({ x: 16, y: 60 }, open.surface, screen, pad), open, screen, size), box = inside(at, open);
      assert.equal(beside ? box.x : box.y, (beside ? back.right : back.bottom) + 8);
      assert.ok(box.right <= screen.right + pad);
    }
    // On a turned phone there is no height below it for a long menu.
    const turned = { left: 63, top: 16, right: 789, bottom: 372 }, long = shape({ open: 1, more: 1, right: 1, down: 1 }, { ...bare, menu: { width: 274, height: 300 } }), start = { x: 63, y: 40 };
    assert.deepEqual(clear(fit(start, long.surface, turned, pad), long, turned, size), { x: 63 + size + 8 + pad, y: 372 + pad - long.surface.height + pad });
    // A little lower it only goes down a bit, not to the side.
    const near = shape({ open: 1, more: 0, right: 1, down: 1 }, bare);
    assert.deepEqual(clear({ x: 16, y: 100 }, near, area, size), { x: 16, y: back.bottom + 8 + pad });
    const right = shape({ open: 1, more: 0, right: 0, down: 1 }, bare), low = shape({ open: 1, more: 1, right: 1, down: 0 }, bare);
    assert.deepEqual([clear({ x: 342, y: 60 }, right, area, size), clear({ x: 16, y: 700 }, low, area, size)], [{ x: 342, y: 60 }, { x: 16, y: 700 }]);
  });
});

it("words beside the dots are seen only once they no longer reach them", () => {
  const { button, tag } = shape({ open: 0, more: 0, right: 0, down: 1 }, { ...parts, tag: { width: 66, height: 20 } });
  // With room for 66 of 80 they end where the dots begin.
  assert.equal(tag.x + 80, button.x + 14);
  assert.deepEqual([0, 66, 69.5, 73, 80, 95].map(room => seenWords(80, room)), [0, 0, 0.5, 1, 1, 1]);
});
