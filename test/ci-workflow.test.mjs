import assert from "node:assert/strict";
import { test } from "node:test";

const load = async name => Bun.YAML.parse(await Bun.file(`.github/workflows/${name}.yml`).text());
const check = await load("check");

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
