import { readFileSync } from "node:fs";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { expect, it } from "vitest";
import { coverDesign, coverType, coverTypes } from "@reslope/contracts/covers";

it("defaults to a neutral jacket and distinguishes document metadata and declared types", () => {
  expect(coverType({ kind: "single" })).toBe("generic");
  expect(coverType({ kind: "folder", tags: ["project:app", "type:to-do-list"] })).toBe("todo");
  expect(coverType({ kind: "document" })).toBe("document");
  expect(coverType({ kind: "document", documentFormat: "pptx" })).toBe("deck");
  expect(coverType({ kind: "document", tags: ["type:research-paper"] })).toBe("research");
});

it("fits every design in the phone crop, with no made-up labels or data", () => {
  for (const template of coverTypes) {
    const title = "東京 — فهرس 👩🏾‍💻 ".repeat(25);
    const cover = coverDesign({ template, headline: title, summary: "Budget" });
    expect(cover.layers.length).toBeGreaterThan(5);
    expect(cover.layers.length).toBeLessThan(100);
    for (const layer of cover.layers) {
      if (!("text" in layer)) continue;
      expect(layer.y + layer.size * 0.25).toBeLessThan(225);
      expect(layer.text === "Budget" || title.startsWith(layer.text.replace(/…$/, ""))).toBe(true);
    }
  }
});

it("varies the drawing with the title and plots only supplied values", () => {
  const first = { template: "dashboard" as const, headline: "Week 1" };
  const art = (input: Parameters<typeof coverDesign>[0]) => coverDesign(input).layers.filter(layer => !("text" in layer));
  expect(art(first)).not.toEqual(art({ ...first, headline: "Week 2" }));
  expect(art(first)).toEqual(art(first));
  expect(art({ ...first, series: [3, 0, 4] })).not.toEqual(art({ ...first, series: [4, 0, 3] }));
  expect(JSON.stringify(art({ ...first, series: [0, 0] }))).not.toMatch(/NaN|Infinity|null/);
});

it("keeps a valid, renderable example for each template in the discoverable preview skill", () => {
  const skill = readFileSync(new URL("../src/content/preview-skill.md", import.meta.url), "utf8");
  const examples = Array.from(skill.matchAll(/`(\{"template":[^`]+\})`/g), match => illustrationSchema.parse(JSON.parse(match[1])));
  expect(examples.map(example => example.template).sort()).toEqual([...coverTypes].sort());
  for (const example of examples) {
    const { layers } = coverDesign({ ...example, headline: example.headline ?? "Untitled" });
    expect(layers.some(layer => "text" in layer && layer.text === example.headline)).toBe(true);
  }
});
