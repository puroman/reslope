import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";

const load = async name => Bun.YAML.parse(await Bun.file(`.github/workflows/${name}.yml`).text());
const check = await load("check");
/** A fork can call its branch hotfix/x too, and never gets the short check. */
const HOTFIX = "startsWith(github.head_ref, 'hotfix/') && github.event.pull_request.head.repo.full_name == github.repository";
const SLOW = ["postgres", "electron", "integration"];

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
      const all = "github.event.action != 'edited' || github.event.changes.base != null";
      if (key !== "ci-pass") assert.equal(job.if, (name === "check" && SLOW.includes(key)) || (name === "design" && key === "website") ? `(${all}) && !(${HOTFIX})` : all);
    }
  }
});

test("only a hotfix of this repository skips the slow jobs, and nothing else", () => {
  const summary = check.jobs["ci-pass"].steps.find(step => step.name === "Summarize required jobs");
  assert.equal(summary.env.HOTFIX, `\${{ ${HOTFIX} }}`);
  assert.equal(check.jobs.unit.steps.at(-1).env.RELATED_TO, `\${{ ${HOTFIX} && 'origin/main' || '' }}`);
  const passes = (hotfix, results) => Bun.spawnSync(["bash", "-e", "-c", summary.run], { env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: "/dev/null", HOTFIX: String(hotfix),
    NEEDS: JSON.stringify(Object.fromEntries(check.jobs["ci-pass"].needs.map(name => [name, { result: results[name] ?? "success" }]))) } }).success;
  const skipped = Object.fromEntries(SLOW.map(name => [name, "skipped"]));
  assert.ok(passes(true, skipped));
  assert.ok(!passes(false, skipped));
  for (const name of check.jobs["ci-pass"].needs) for (const result of ["failure", "cancelled"]) assert.ok(!passes(true, { ...skipped, [name]: result }), `${name} ${result}`);
  for (const name of ["static", "unit"]) assert.ok(!passes(true, { ...skipped, [name]: "skipped" }), name);
});

test("the postgres runners share every part, and one failed part fails its runner", () => {
  const { strategy, steps } = check.jobs.postgres, parts = strategy.matrix.shards.flatMap(shards => shards.split(" "));
  assert.deepEqual(parts, parts.map((_, i) => `${i + 1}/${parts.length}`));
  const run = steps.at(-1).run.replace("${{ matrix.shards }}", "1/2 2/2");
  const passes = failing => Bun.spawnSync(["bash", "-e", "-c", run.replace("make test-pg", `test ${failing} !=`).replace("SHARD=", "")]).success;
  assert.ok(passes("none"));
  for (const part of ["1/2", "2/2"]) assert.ok(!passes(part), part);
});

test("the main source guard accepts forks and named promotion or hotfix branches", () => {
  const guard = check.jobs["ci-pass"].steps.find(step => step.name === "Check the source of PRs into main");
  assert.equal(guard.if, "always() && github.event_name == 'pull_request'");
  const repo = "puroman/reslope";
  for (const [head, branch, allowed, base = "main"] of [
    ["contributor/reslope", "topic", true], [repo, "dev", false], [repo, "promote/x", true],
    [repo, "hotfix/x", true], [repo, "topic", false], [repo, "hotfix/", false],
    ["", "dev", false], [repo, "topic", true, "dev"],
  ]) {
    const run = Bun.spawnSync(["bash", "-e", "-c", guard.run], {
      env: { GITHUB_BASE_REF: base, GITHUB_REPOSITORY: repo, HEAD_REPO: head, GITHUB_HEAD_REF: branch },
    });
    assert.equal(run.success, allowed, `${head}:${branch} into ${base}`);
    if (!allowed) assert.equal(run.stdout.toString().trim(),
      head && branch === "dev" ? "::error::Promote through a promote/* branch; merging from dev deletes dev" :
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
