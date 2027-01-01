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

// Exercise the actual summary script, including the two intentional skip conditions.
const { jobs } = Bun.YAML.parse(await Bun.file(".github/workflows/design.yml").text());
const gate = jobs["ci-pass"];
assert.equal(gate.if, "always()");
const required = Object.keys(jobs).filter(name => name !== "ci-pass");
assert.deepEqual(gate.needs.toSorted(), required.toSorted());
const summary = gate.steps.find(step => step.name === "Summarize required jobs");
assert(!summary.if && !summary["continue-on-error"], "ci-pass must enforce the summary");
assert.equal(summary.env.NEEDS, "${{ toJSON(needs) }}");
const design = ["rules", "components", "panels", "website"];
assert.equal(summary.env.VERIFY, "${{ " + jobs["verify-gallery"].if + " }}");
for (const ui of ["true", "false"]) for (const verify of ["true", "false"]) {
  const needs = Object.fromEntries(required.map(name => {
    const skip = design.includes(name) && ui === "false" || name === "verify-gallery" && verify === "false";
    return [name, { result: skip ? "skipped" : "success" }];
  }));
  const passes = (outputs = { ui }) => Bun.spawnSync(["bash", "-e", "-c", summary.run], {
    env: { PATH: process.env.PATH, VERIFY: verify, NEEDS: JSON.stringify({ ...needs, changes: { ...needs.changes, outputs } }), GITHUB_STEP_SUMMARY: "/dev/null" },
  }).success;
  assert(!passes({ ui: "" }), "changes must emit a decision");
  for (const name of required) {
    const expected = needs[name].result;
    for (const result of ["skipped", "failure", "cancelled", "success"]) {
      needs[name].result = result;
      assert.equal(passes(), result === expected, `ci-pass mishandled ${name} ${result} (ui=${ui}, verify=${verify})`);
    }
    needs[name].result = expected;
  }
}
