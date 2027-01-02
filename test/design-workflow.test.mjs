import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import sharp from "sharp";
import { difference } from "./design-gallery/compare.mts";
import { YAML } from "bun";
import { image, chrome } from "../scripts/design/gallery-container.json";

const workflow = YAML.parse(readFileSync(".github/workflows/design.yml", "utf8"));

test("PRs into dev run the same rules under a name that main does not ask for", () => {
  const { jobs, on } = YAML.parse(readFileSync(".github/workflows/dev-rules.yml", "utf8"));
  assert.deepEqual(on.pull_request.branches, ["dev"]);
  assert.deepEqual(Object.keys(jobs), ["dev-rules"]);
  assert.deepEqual(jobs["dev-rules"].steps, workflow.jobs.rules.steps);
});

test("CI and contributors capture the gallery with the same Linux image and Chrome", () => {
  assert.match(image, /@sha256:[a-f0-9]{64}$/);
  assert.match(chrome, /^chrome-headless-shell@\d+\.\d+\.\d+\.\d+$/);
  assert.equal(workflow.jobs.components.container.image, image);
  assert.equal(workflow.jobs.components.env.CHROME, chrome);
});

test("the gallery flags even one pixel off by one shade", async () => {
  const image = red => sharp(Buffer.from([red, 40, 80]), { raw: { width: 1, height: 1, channels: 3 } });
  const saved = await image(20).webp({ lossless: true }).toBuffer();
  const same = await difference(saved, await image(20).png().toBuffer());
  assert.equal(same.changed, 0);
  assert.equal(same.image, undefined);
  const changed = await difference(saved, await image(21).png().toBuffer());
  assert.equal(changed.changed, 1);
  assert.equal(changed.max, 1);
  assert.ok(changed.image);
});
