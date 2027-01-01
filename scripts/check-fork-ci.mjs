import assert from "node:assert/strict";

for (const path of new Bun.Glob(".github/workflows/*.{yml,yaml}").scanSync()) {
  const workflow = Bun.YAML.parse(await Bun.file(path).text());
  const { on, jobs } = workflow;
  const events = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on);
  assert(!events.includes("pull_request_target"), `${path}: avoid pull_request_target`);
  // Include reusable workflows, which can run in a pull request's context.
  if (!events.includes("pull_request") && !events.includes("workflow_call")) continue;

  for (const [name, scope] of [["workflow", workflow], ...Object.entries(jobs ?? {})]) {
    assert(scope.secrets !== "inherit", `${path} (${name}): PRs cannot inherit secrets`);
    const { permissions } = scope;
    const grants = typeof permissions === "string" ? [permissions] : Object.values(permissions ?? {});
    assert(!grants.some(value => value === "write" || value === "write-all"),
      `${path} (${name}): PR permissions must be read-only`);
  }
  const content = JSON.stringify(workflow)
    .replace(/\bsecrets\s*(?:\.\s*GITHUB_TOKEN\b|\[\s*'GITHUB_TOKEN'\s*\])/gi, "");
  assert(!/\bsecrets\s*[.\[]|\$\{\{[^}]*\bsecrets\b/i.test(content), `${path}: PRs cannot depend on secrets`);
}

// There are no optional jobs. A skip must never silently remove a required check.
const { jobs } = Bun.YAML.parse(await Bun.file(".github/workflows/check.yml").text());
const gate = jobs["ci-pass"];
// Only metadata edits opt out of the entire suite, under a different check name.
assert.equal(gate.name, "${{ github.event.action == 'edited' && !github.event.changes.base && 'metadata-only' || 'ci-pass' }}");
assert.equal(gate.if, "always() && (github.event.action != 'edited' || github.event.changes.base != null)");
const required = Object.keys(jobs).filter(name => name !== "ci-pass");
assert.deepEqual(gate.needs.toSorted(), required.toSorted());
const summary = gate.steps.find(step => step.name === "Summarize required jobs");
assert(!summary.if && !summary["continue-on-error"], "ci-pass must enforce the summary");
assert.equal(summary.env.NEEDS, "${{ toJSON(needs) }}");
const needs = Object.fromEntries(required.map(name => [name, { result: "success" }]));
for (const name of required) {
  for (const result of ["skipped", "failure", "cancelled", "success"]) {
    needs[name].result = result;
    const run = Bun.spawnSync(["bash", "-e", "-c", summary.run], {
      env: { PATH: process.env.PATH, NEEDS: JSON.stringify(needs), GITHUB_STEP_SUMMARY: "/dev/null" },
    });
    assert.equal(run.success, result === "success", `ci-pass mishandled ${name} ${result}: ${run.stderr}`);
  }
}
