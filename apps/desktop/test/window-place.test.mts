import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fit, readPlace } from "../src/window-place.ts";

const main = { x: 0, y: 25, width: 1440, height: 800 }, right = { x: 1440, y: 0, width: 1920, height: 1080 };

it("opens where it was while all of it is on a screen", () => {
  for (const place of [{ x: 100, y: 100, width: 900, height: 600 }, { x: 0, y: 25, width: 1440, height: 800 }, { x: 2000, y: 0, width: 1360, height: 1080 },
    // Over two screens.
    { x: 1000, y: 100, width: 1000, height: 600 }]) assert.deepEqual(fit(place, [main, right]), place);
});

it("comes back to a screen that is there, and never smaller than the minimum", () => {
  const cases: [string, Parameters<typeof fit>[0], ReturnType<typeof fit>][] = [
    ["the first start", { width: 1280, height: 860 }, { x: 80, y: 25, width: 1280, height: 800 }],
    ["on a screen that is gone", { x: 2000, y: 100, width: 900, height: 600 }, { x: 270, y: 125, width: 900, height: 600 }],
    ["partly outside", { x: 1000, y: 500, width: 900, height: 600 }, { x: 540, y: 225, width: 900, height: 600 }],
    ["above the top", { x: 100, y: -300, width: 900, height: 600 }, { x: 100, y: 25, width: 900, height: 600 }],
    ["larger than the screen, as after a change of its scale", { x: 10, y: 30, width: 2000, height: 1500 }, { x: 0, y: 25, width: 1440, height: 800 }],
    ["smaller than the minimum", { x: 100, y: 100, width: 10, height: 0 }, { x: 480, y: 245, width: 480, height: 360 }],
  ];
  for (const [name, place, expected] of cases) assert.deepEqual(fit(place, [main]), expected, name);
  // The screen that shows the most of it, not the main one.
  assert.deepEqual(fit({ x: 1300, y: 600, width: 900, height: 600 }, [main, right]), { x: 1440, y: 480, width: 900, height: 600 });
  // A screen that is smaller than the minimum shows the top left corner.
  assert.deepEqual(fit({ x: 50, y: 50, width: 900, height: 600 }, [{ x: 0, y: 0, width: 400, height: 300 }]), { x: 0, y: 0, width: 480, height: 360 });
});

it("takes only what it has written itself", () => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-place-")), file = join(folder, "window.json");
  const first = { bounds: { width: 1280, height: 860 }, maximized: false, theme: "system" }, bounds = { x: 1, y: -2, width: 600, height: 500 };
  assert.deepEqual(readPlace(file), first);
  for (const content of ["", "{", "null", "[]", "{}", `{"bounds":{"x":1,"y":2,"width":"600","height":500}}`, `{"bounds":{"x":1,"y":2,"width":1e999,"height":500}}`]) {
    writeFileSync(file, content);
    assert.deepEqual(readPlace(file), first, content);
  }
  writeFileSync(file, JSON.stringify({ bounds: { ...bounds, more: 1 }, maximized: "yes", theme: "url(x)" }));
  assert.deepEqual(readPlace(file), { bounds, maximized: false, theme: "system" });
  writeFileSync(file, JSON.stringify({ bounds, maximized: true, theme: "dark" }));
  assert.deepEqual(readPlace(file), { bounds, maximized: true, theme: "dark" });
  // Whether the library on this computer was on the screen.
  for (const [here, expected] of [[true, { here: true }], [false, {}], ["yes", {}]] as const) {
    writeFileSync(file, JSON.stringify({ bounds, maximized: true, theme: "dark", here }));
    assert.deepEqual(readPlace(file), { bounds, maximized: true, theme: "dark", ...expected });
  }
  // The form of the window before the first page has said its own.
  for (const [rail, expected] of [["open", { rail: "open" }], ["closed", { rail: "closed" }], ["below", {}], [true, {}]] as const) {
    writeFileSync(file, JSON.stringify({ bounds, maximized: true, theme: "dark", rail }));
    assert.deepEqual(readPlace(file), { bounds, maximized: true, theme: "dark", ...expected });
  }
  rmSync(folder, { recursive: true });
});
