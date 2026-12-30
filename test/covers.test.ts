import { readFileSync } from "node:fs";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { schemaProblems } from "./fixtures/openapi-schema";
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
      expect(layer.text === "Budget" || title.includes(layer.text.replace(/…$/, ""))).toBe(true);
    }
    const heading = cover.layers.flatMap(layer => "text" in layer && layer.text !== "Budget" ? [layer.text] : []).join(" ");
    expect(title.startsWith(heading.replace(/…$/, ""))).toBe(true);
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
  const preview = document.paths["/api/v1/artifacts/{slug}/preview"].put.requestBody.content["application/json"].schema;
  const schemas = document.components.schemas;
  for (const example of examples) {
    expect(schemaProblems(document, schemas.PublicationInput.properties.preview, example)).toEqual([]);
    expect(schemaProblems(document, preview, { card: example })).toEqual([]);
    expect(schemaProblems(document, schemas.SavedPreviewCard, example)).toEqual([]);
    const { layers } = coverDesign({ ...example, headline: example.headline ?? "Untitled" });
    expect(layers.some(layer => "text" in layer && layer.text === example.headline)).toBe(true);
  }
});

it("charts only explicit report percentages with a known denominator", () => {
  const report = (fact: string) => coverDesign({ template: "report", headline: "March", facts: [fact] }).layers;
  const count = (fact: string) => report(fact).length;
  expect(count("0%")).toBeLessThan(count("50%"));
  expect(count("50%")).toBeLessThan(count("100%"));
  expect(count("100%")).toBeLessThan(100);
  for (const fact of ["120%", "+35%", "$450", "84"]) {
    expect(count(fact)).toBe(count("Revenue"));
    expect(report(fact).some(layer => "text" in layer && layer.text === fact)).toBe(true);
  }
});

it("lets portrait covers use the second line before shortening a title", () => {
  for (const template of ["document", "research"] as const) {
    const lines = (headline: string) => coverDesign({ template, headline }).layers
      .flatMap(item => "text" in item && item.weight === 700 ? [item.text] : []);
    expect(lines("Handbook")).toEqual(["Handbook"]);
    expect(lines("Second handbook")).toEqual(["Second", "handbook"]);
    expect(lines("  Second\nhandbook  ")).toEqual(["Second", "handbook"]);
    expect(lines("A long guide to the Atlantic coast").join(" ")).toMatch(/^A long guide.*…$/);
    expect(lines("a".repeat(90))).toHaveLength(1);
  }
});
