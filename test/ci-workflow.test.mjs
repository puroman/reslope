import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";

const load = async name => Bun.YAML.parse(await Bun.file(`.github/workflows/${name}.yml`).text());
const check = await load("check");

test("publishing requires manual dispatch from main and environment approval", async () => {
  const workflow = await load("publish-cli");
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.equal(workflow.permissions["id-token"], "write");
  assert.match(workflow.jobs.npm.if, /github.ref == 'refs\/heads\/main'/);
  assert.equal(workflow.jobs.registry.needs, "npm");
  for (const job of Object.values(workflow.jobs)) assert.equal(job.environment, "npm-publish");
  assert.doesNotMatch(JSON.stringify(workflow), /NPM_TOKEN|NODE_AUTH_TOKEN/);
  assert.deepEqual((await load("release-versions")).on.pull_request.branches, ["dev", "main"]);
});

test("automatic CI only targets main and retargets run the same jobs", async () => {
  for (const name of ["check", "design", "desktop-postgres", "desktop-mac"]) {
    const workflow = await load(name);
    const { on, concurrency, jobs } = workflow;
    // Promotion identifies real PR runs even when GitHub omits the PR association.
    assert.ok(workflow["run-name"].includes("format('PR #{0} into main', github.event.number)"));
    assert.deepEqual(on.pull_request.branches, ["main"]);
    assert.deepEqual(on.pull_request.types, ["opened", "synchronize", "reopened", "edited"]);
    assert.ok("workflow_dispatch" in on);
    if (on.push) assert.deepEqual(on.push.branches, ["main"]);
    assert.ok(concurrency.group.includes("github.event.action == 'edited' && !github.event.changes.base && github.run_id || github.ref"));
    assert.equal(concurrency["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}");
    for (const [key, job] of Object.entries(jobs)) {
      if (key !== "ci-pass") assert.equal(job.if, "github.event.action != 'edited' || github.event.changes.base != null");
    }
  }
});

test("the main source guard accepts forks and named promotion or hotfix branches", () => {
  const guard = check.jobs["ci-pass"].steps.find(step => step.name === "Check the source of PRs into main");
  assert.equal(guard.if, "always() && github.event_name == 'pull_request'");
  const repo = "puroman/reslope";
  for (const [head, branch, allowed, base = "main"] of [
    ["contributor/reslope", "topic", true], [repo, "dev", true], [repo, "promote/x", true],
    [repo, "hotfix/x", true], [repo, "topic", false], [repo, "hotfix/", false],
    ["", "dev", false], [repo, "topic", true, "dev"],
  ]) {
    const run = Bun.spawnSync(["bash", "-e", "-c", guard.run], {
      env: { GITHUB_BASE_REF: base, GITHUB_REPOSITORY: repo, HEAD_REPO: head, GITHUB_HEAD_REF: branch },
    });
    assert.equal(run.success, allowed, `${head}:${branch} into ${base}`);
    if (!allowed) assert.equal(run.stdout.toString().trim(),
      "::error::Internal PRs target dev. Retarget this PR to dev; it reaches main through a promotion.");
  }
});

test("static checks the generated CI documentation before installing dependencies", () => {
  const steps = check.jobs.static.steps;
  const index = steps.findIndex(step => step.run === "bun run ci:docs --check");
  assert.ok(index >= 0 && index < steps.findIndex(step => step.run === "bun install --frozen-lockfile"));
  assert.ok(!steps[index].if && !steps[index]["continue-on-error"]);
});

test("only direct PR instructions with reversed targets fail", async () => {
  const { wrongTarget } = await import("../scripts/ci-docs.mjs");
  for (const line of [
    "Open internal PRs into `main`.", "Fork PRs target dev.",
    "Branch internal work from the latest `dev` and open PRs into `main`.",
    "Fork Reslope, create a branch from `main` in your fork and open a pull request\ninto `puroman/reslope:dev`.",
  ]) assert.ok(wrongTarget(line), line);
  for (const line of [
    "Internal PRs target dev.", "Fork PRs target main.", "Never open internal PRs into main.",
    "Promotion PRs target main.", "Retarget internal PRs to dev.",
  ]) assert.ok(!wrongTarget(line), line);
});

test("the workflow reference follows YAML and preserves prose outside its markers", async () => {
  const cwd = mkdtempSync(`${tmpdir()}/ci-docs-`);
  try {
    const doc = Bun.file(`${cwd}/docs/CI.md`);
    await Bun.write(doc, "before\n<!-- ci-docs:start -->\nstale\n<!-- ci-docs:end -->\nafter\n");
    await Bun.write(`${cwd}/.github/dependabot.yml`, "updates: []");
    await Bun.write(`${cwd}/.github/workflows/sample.yml`, `
on: {push: {branches: [topic]}}
jobs:
  sample:
    runs-on: ubuntu-latest
    strategy: {matrix: {shard: [1, 2]}}
`);
    const run = Bun.spawnSync([process.execPath, import.meta.resolveSync("../scripts/ci-docs.mjs")], { cwd });
    assert.equal(run.exitCode, 0, run.stderr.toString());
    const generated = await doc.text();
    assert.ok(generated.startsWith("before\n<!-- ci-docs:start -->"));
    assert.match(generated, /push.*topic.*sample.*ubuntu-latest.*shard.*1.*2/);
    assert.ok(generated.endsWith("<!-- ci-docs:end -->\nafter\n"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
