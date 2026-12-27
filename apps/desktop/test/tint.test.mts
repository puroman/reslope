import assert from "node:assert/strict";
import { it } from "node:test";
import { contrast, tint } from "../src/app/tint.ts";

it("keeps the strip readable on every background", () => {
  const steps = Array.from({ length: 18 }, (_, step) => step * 15), hex = (part: number) => part.toString(16).padStart(2, "0"), bad: unknown[] = [];
  for (const red of steps) for (const green of steps) for (const blue of steps) {
    const background = "#" + [red, green, blue].map(hex).join(""), { back, text, quiet, line, hover, press } = tint(background);
    assert.equal(back, background);
    for (const color of [text, quiet]) for (const under of [back, hover, press]) if (contrast(color, under) < 4.5) bad.push([background, color, under]);
    // A person sees where the strip ends, and which button is under the pointer or pressed.
    for (const color of [line, hover, press]) if (contrast(color, back) < 1.03) bad.push([background, color]);
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

it("knows the contrast of WCAG", () => {
  assert.equal(contrast("#000000", "#ffffff"), 21);
  assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48");
  assert.deepEqual([tint("#ffffff").text, tint("#000000").text, tint("#ff5a36").text], ["#000000", "#ffffff", "#000000"]);
});
