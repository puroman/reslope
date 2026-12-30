import { readFileSync } from "node:fs";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { schemaProblems } from "./fixtures/openapi-schema";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { expect, it } from "vitest";
import { artworkNames, coverDesign, coverType, coverTypes, nextCoverColors } from "@reslope/contracts/covers";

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

it("keeps the tallest bar visible when the accent matches the paper", () => {
  for (const paper of ["#ffffff", "#000000", "#786e7c"]) {
    const { layers } = coverDesign({ template: "dashboard", headline: "Dawn", series: [0, 10], colors: { paper, accent: paper } });
    const bar = layers.find(item => "height" in item && item.y > 70 && item.height > 60);
    expect(bar?.color).toBeDefined();
    expect(bar?.color).not.toBe(paper);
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

it("gives papers with the same title their own drawing and inks, stable across locales", () => {
  const study = { template: "research" as const, headline: "Field notes", summary: "Wetland survey" };
  const ink = new Set<string>(), drawings = new Set<string>();
  for (let i = 1; i <= 60; i++) {
    const slug = "field-study-" + i;
    const press = coverDesign(study, slug);
    expect(press.artwork).toBe("wetland");
    expect(coverDesign(study, slug)).toEqual(press);
    ink.add(press.colors.paper);
    drawings.add(JSON.stringify(press.layers.map(({ x, y, width }) => [x, y, width])));
  }
  expect(ink.size).toBe(60);
  expect(drawings.size).toBe(60);
  expect(coverDesign({ ...study, summary: "Planetary orbits" }).artwork).toBe("astronomy");
  expect(coverDesign({ ...study, summary: "Coral reef" }).artwork).toBe("reef");
  const fixed = { ...study, edition: 4, artwork: "mountain" as const };
  expect(coverDesign(fixed, "a")).toEqual(coverDesign(fixed, "b"));
  const geometry = (colors?: { paper: string; accent: string }) => coverDesign({ ...fixed, colors }).layers
    .map(item => [item.x, item.y, item.width, "angle" in item && item.angle]);
  expect(geometry()).toEqual(geometry({ paper: "#224d56", accent: "#fac723" }));
});

it("uses either a live description or a fixed footer", () => {
  const card = { template: "research", useDescription: true };
  expect(illustrationSchema.parse(card)).toEqual(card);
  expect(illustrationSchema.safeParse({ ...card, summary: "Old" }).success).toBe(false);
});

it("fits every subject on every stock without forging labels or remote image references", () => {
  for (const artwork of artworkNames) for (const template of coverTypes) {
    const { layers } = coverDesign({ template, artwork, headline: "Notes", summary: "Public", edition: 11 });
    expect(layers.length).toBeLessThan(100);
    expect(layers.flatMap(item => "text" in item ? [item.text] : [])).toEqual(["Notes", "Public"]);
    expect(layers.every(item => /^#[\da-f]{6}([\da-f]{2})?$/i.test(item.color))).toBe(true);
    expect(layers.every(item => Number.isFinite(item.x + item.y + item.width))).toBe(true);
  }
});

it("contains even rotated strokes inside the shared 240 by 120 drawing area", () => {
  for (const artwork of artworkNames) for (let edition = 0; edition < 48; edition++) {
    const { art } = coverDesign({ template: "generic", headline: "A", artwork, edition });
    for (const mark of art) {
      if ("text" in mark) throw Error("A preset must not supply its own labels");
      const angle = mark.angle * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const r = Math.min(mark.radius, mark.width / 2, mark.height / 2);
      const x = mark.width / 2 - r, y = mark.height / 2 - r;
      const right = Math.abs(mark.x + mark.width / 2 - 192) + x * c + y * s + r;
      const bottom = Math.abs(mark.y + mark.height / 2 - 125) + y * c + x * s + r;
      if (!(right <= 120.001 && bottom <= 60.001)) throw Error(artwork + " exceeds the artboard in edition " + edition);
    }
  }
});

it("keeps the original camera print portable, bounded and independent of key order", () => {
  const skill = readFileSync(new URL("../src/content/preview-skill.md", import.meta.url), "utf8");
  const pattern = /\x60\x60\x60json\s+(\{[\s\S]*?\})\s+\x60\x60\x60/;
  const camera = illustrationSchema.parse(JSON.parse(skill.match(pattern)![1]));
  expect(schemaProblems(document, document.components.schemas.IllustratedCover, camera)).toEqual([]);
  const cover = coverDesign({ ...camera, headline: "Journal" });
  expect(cover.colors.paper).toBe("#e5c9ff");
  expect(cover.layers.some(item => item.color === "#ff5827")).toBe(true);
  expect(cover.artwork).toEqual(camera.artwork);
  const mark = { x: 0, y: 0, w: 240, h: 120, fill: "accent", angle: -45 };
  expect(illustrationSchema.safeParse({ ...camera, artwork: Array(40).fill(mark) }).success).toBe(true);
  for (const artwork of [[], Array(41).fill(mark), "https://invalid.test", "<svg/>", [{ ...mark, x: 1 }], [{ ...mark, h: -1 }],
    [{ ...mark, fill: "url(http://invalid)" }], [{ ...mark, angle: 181 }], [{ ...mark, radius: 0.5 }], [{ ...mark, href: "link" }]]) {
    expect(illustrationSchema.safeParse({ ...camera, artwork }).success).toBe(false);
  }
  for (const edit of [{ colors: { ...camera.colors, accent: "url(#x)" } }, { edition: 65536 }, { edition: -1 },
    { template: "dashboard", series: [1, 2] }, { template: "todo", facts: ["One"] }]) {
    expect(illustrationSchema.safeParse({ ...camera, ...edit }).success).toBe(false);
  }
});

it("keeps heading and footer legible even on the midtones between dark and light stocks", () => {
  function luminance(hex: string) {
    const [r, g, b] = hex.slice(1).match(/../g)!.map(h => parseInt(h, 16) / 255)
      .map(x => x < .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b + .05;
  }
  for (let i = 0; i < 256; i++) {
    const paper = "#" + i.toString(16).padStart(2, "0").repeat(3);
    const { layers } = coverDesign({ template: "research", headline: "Notes", colors: { paper, accent: "#ff572a" } });
    for (const item of layers) if ("text" in item) {
      const a = luminance(paper), b = luminance(item.color);
      expect(Math.max(a / b, b / a)).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it("varies the illustration as well as the paper for every type when the title gives no subject", () => {
  for (const template of coverTypes) {
    const prints = Array.from({ length: 20 }, (_, n) => coverDesign({ template, headline: "Matter" }, "sample-" + n));
    expect(new Set(prints.map(run => run.colors.paper)).size, template).toBe(20);
    const image = prints.map(print => JSON.stringify(print.layers.flatMap(part =>
      "text" in part ? [] : [[part.x, part.y, part.width, part.height, part.angle, part.radius]])));
    expect(new Set(image).size, template).toBe(20);
  }
});

it("gives everyday work its own subject without obscuring a supplied chart or list", () => {
  for (const [headline, name] of [
    ["Shared report", "writing"], ["Directions", "navigation"], ["Customer pipeline", "team"],
    ["Roadmap calendar", "calendar"], ["Project budget", "finance"], ["API reference", "code"],
    ["Photography log", "camera"], ["Espresso notes", "coffee"], ["Handbook", "books"],
  ]) {
    const model = { template: "generic" as const, headline };
    expect(coverDesign(model, "library-copy").artwork, headline).toBe(name);
    expect(coverDesign({ ...model, artwork: "mountain" }).artwork).toBe("mountain");
  }
  expect(coverDesign({ template: "research", headline: "Survey report", summary: "Tidal wetland" }).artwork).toBe("wetland");
  expect(coverDesign({ template: "dashboard", headline: "Team budget", series: [12, 17] }).artwork).toBeUndefined();
  expect(coverDesign({ template: "app", headline: "Team roster", facts: ["Ari", "Jules"] }).artwork).toBeUndefined();
});

it("changes the arrangement of untyped work and handbooks, beyond color and position", () => {
  for (const headline of ["Handbook", "Untitled", "Field notes"]) {
    const compositions = new Set<number>();
    for (let index = 0; index < 60; index++) {
      const print = coverDesign({ template: "generic", headline }, "saved-" + index);
      compositions.add(print.art.length);
    }
    expect(compositions.size, headline).toBeGreaterThanOrEqual(6);
  }
});


it("uses the chosen accent on an automatic route and keeps the pin legible", () => {
  for (const accent of ["#dd0055", "#384aca", "#ffffff"]) {
    const print = coverDesign({ template: "map", headline: "Routes", colors: { paper: "#ffffff", accent } }, "walk");
    expect(print.art.some(item => item.color === accent)).toBe(true);
  }
});

it("varies entire scenes for the same brief and follows a specific subject until the author redraws it", () => {
  const study = { template: "research" as const, headline: "Field notes", summary: "Wetland survey" };
  const scenes = new Set<string>();
  for (let i = 1; i <= 8; i++) {
    const { art } = coverDesign(study, "wetland-study-" + i);
    // Ignore color and small variations in position and size.
    scenes.add(JSON.stringify(art.map(mark => [Math.round(mark.width / 20), "height" in mark && Math.round(mark.height / 20)])));
  }
  expect(scenes.size).toBe(8);
  const subjects = ["Frogs", "Dragonflies", "Water lilies", "Herons", "Reeds", "Ducks", "Wetland fish", "Turtles"];
  for (const [i, summary] of subjects.entries()) {
    const card = { ...study, summary };
    const cover = coverDesign(card, "same-id");
    expect(cover.artwork).toBe("wetland");
    expect(cover.nextEdition % 8).toBe((i + 1) % 8);
    expect(coverDesign({ ...card, edition: 65535 }).nextEdition).toBe(0);
    expect(coverDesign({ ...card, colors: cover.colors }, "same-id").art).toEqual(cover.art);
    expect(coverDesign({ ...card, edition: cover.nextEdition, colors: cover.colors }).art).not.toEqual(cover.art);
  }
});

it("preserves the navigation route when the accent matches the paper", () => {
  const route = { template: "map" as const, headline: "Routes", artwork: "navigation" as const, edition: 1 };
  const marks = (accent: string) => coverDesign({ ...route, colors: { paper: "#ffffff", accent } })
    .art.map(({ color, ...geometry }) => geometry);
  expect(marks("#ffffff")).toEqual(marks("#0316a5"));
});

it("changes both inks without redrawing the image even if a color roll repeats", () => {
  for (const artwork of artworkNames) {
    const card = { template: "research" as const, headline: "Notes", artwork, edition: 5 };
    const { colors, art } = coverDesign(card);
    const fresh = nextCoverColors(colors, 37);
    expect(fresh.accent).not.toBe(colors.accent);
    expect(fresh.paper).not.toBe(colors.paper);
    expect(coverDesign({ ...card, colors: fresh }).art.map(({ color, ...mark }) => mark))
      .toEqual(art.map(({ color, ...mark }) => mark));
  }
});
