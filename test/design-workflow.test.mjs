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

test("Design runs on both protected branches and reports all four required contexts", () => {
  assert.deepEqual(workflow.on.push.branches, ["main", "dev"]);
  assert.equal(workflow.on.pull_request.paths, undefined);
  for (const name of ["rules", "components", "panels", "website"]) {
    const job = workflow.jobs[name];
    assert.equal(job.name ?? name, name);
    assert.equal(job.needs, "changes");
    assert.equal(job.if, "needs.changes.outputs.ui == 'true'");
    assert.ok(workflow.jobs["ci-pass"].needs.includes(name));
  }
});

test("the temporary verification job uses the components environment and uploads fresh references", () => {
  const verify = workflow.jobs["verify-gallery"];
  assert.deepEqual(verify.container, workflow.jobs.components.container);
  assert.deepEqual(verify.env, workflow.jobs.components.env);
  assert.equal(verify.steps.find(step => step.run?.includes("bun run update:gallery")).env.GALLERY_IMAGE, image);
  assert.ok(verify.steps.some(step => step.with?.name === "generated-gallery-baselines"));
});
