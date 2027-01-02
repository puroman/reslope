import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Rounded seconds for the longest files in Check 53157581445. New files share the remaining slots.
const slow = new Map([
  ["test/discussion-placement.browser.test.ts", 86],
  ["test/discussion-composer.browser.test.ts", 75],
  ["test/upload-screen.browser.test.ts", 68],
  ["test/discussion-reading.browser.test.ts", 63],
  ["test/desktop-links.test.ts", 58],
  ["test/phone-artifact-page.browser.test.ts", 56],
]);

function list(filters = []) {
  const output = execFileSync(process.execPath, ["--bun", "vitest", "list", "--filesOnly", ...filters], { encoding: "utf8" });
  return output.trim().split(/\r?\n/).filter(Boolean).sort();
}

const [count, index] = process.argv.slice(2).map(Number);
// RELATED_TO=origin/main leaves the tests that the change since then can reach.
const related = process.env.RELATED_TO ? ["--changed", process.env.RELATED_TO] : [];
const files = list(related);
const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
for (const [file, seconds] of slow) {
  if (!files.includes(file)) continue;
  const next = shards.reduce((a, b) => a.seconds <= b.seconds ? a : b);
  next.files.push(file);
  next.seconds += seconds;
}
files.filter(file => !slow.has(file)).forEach((file, i) => shards[i % count].files.push(file));

// Ask Vitest what each set of filters actually selects. Its filters can match more than one path.
const selected = shards.flatMap(shard => {
  assert(related.length || shard.files.length > 0);
  return shard.files.length ? list(shard.files) : [];
});
assert.deepEqual(selected.sort(), files, "Each discovered test file must run exactly once");
console.log(`Verified ${files.length} files across shards of ${shards.map(s => s.files.length).join(", ")}`);
if (index !== undefined && shards[index].files.length) execFileSync(process.execPath, ["run", "test", ...shards[index].files], { stdio: "inherit" });
