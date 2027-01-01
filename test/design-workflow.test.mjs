import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { YAML } from "bun";
import { image, chrome } from "../scripts/design/gallery-container.json";

const workflow = YAML.parse(readFileSync(".github/workflows/design.yml", "utf8"));

test("CI and contributors capture the gallery with the same Linux image and Chrome", () => {
  assert.match(image, /@sha256:[a-f0-9]{64}$/);
  assert.match(chrome, /^chrome-headless-shell@\d+\.\d+\.\d+\.\d+$/);
  assert.equal(workflow.jobs.components.container.image, image);
  assert.equal(workflow.jobs.components.env.CHROME, chrome);
});
