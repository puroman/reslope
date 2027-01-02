import assert from "node:assert/strict";
import { scripts } from "../apps/desktop/package.json";

const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/check.yml").text());
const shards = workflow.jobs.electron.strategy.matrix.include;
const files = scripts["test:electron"].split(/\s+/).filter(arg => arg.endsWith(".test.mts"));
assert(files.length && new Set(files).size === files.length, "Expected distinct Electron test files");
const selected = new Map(files.map(file => [file, []]));
for (const { group, ignore, part = "1/1" } of shards) {
  const excluded = new Bun.Glob(ignore), kept = files.filter(file => !excluded.match(file));
  assert(kept.length, `Empty Electron shard: ${group}`);
  // Any other file would run completely on each computer.
  if (part !== "1/1") for (const file of kept) assert((await Bun.file("apps/desktop/" + file).text()).includes('import { it } from "./part.mts"'), `${file} cannot run in parts`);
  for (const file of kept) selected.get(file).push(part);
  console.log(group, kept.join(" "), part);
}
for (const [file, parts] of selected) {
  const count = Number(parts[0]?.split("/")[1]);
  assert.deepEqual(parts.toSorted(), Array.from({ length: count }, (_, i) => `${i + 1}/${count}`), `${file} must run exactly once`);
}
