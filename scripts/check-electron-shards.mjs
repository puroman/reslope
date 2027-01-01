import assert from "node:assert/strict";
import { scripts } from "../apps/desktop/package.json";

const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/design.yml").text());
const shards = workflow.jobs.electron.strategy.matrix.include;
const files = scripts["test:electron"].split(/\s+/).filter(arg => arg.endsWith(".test.mts"));
assert(files.length && new Set(files).size === files.length, "Expected distinct Electron test files");
const selected = shards.flatMap(({ group, ignore }) => {
  const excluded = new Bun.Glob(ignore);
  const kept = files.filter(file => !excluded.match(file));
  assert(kept.length, `Empty Electron shard: ${group}`);
  console.log(group, kept.join(" "));
  return kept;
});
assert.deepEqual(selected.sort(), files.sort(), "Each Electron file must run exactly once");
