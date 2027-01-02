import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Rounded seconds for the longest files in Check 53342449648. Any other file counts as one.
const slow = new Map([
  ["test/discussion-composer.browser.test.ts", 81],
  ["test/discussion-placement.browser.test.ts", 76],
  ["test/upload-screen.browser.test.ts", 64],
  ["test/discussion-reading.browser.test.ts", 60],
  ["test/phone-artifact-page.browser.test.ts", 55],
  ["test/desktop-links.test.ts", 48],
  ["test/preview-frame.browser.test.ts", 44],
  ["test/discussion-screen.browser.test.ts", 39],
  ["test/discussion-panel.browser.test.ts", 34],
  ["test/sharing-dialog.browser.test.ts", 27],
  ["test/thumbnail-data.browser.test.ts", 23],
  ["test/site-version-watcher.browser.test.ts", 20],
  ["test/phone-page-comments.browser.test.ts", 20],
  ["test/desktop-moves.test.ts", 18],
  ["test/token-powers.test.ts", 17],
  ["test/reader-panels.browser.test.ts", 17],
  ["test/publish-client-recovery.test.ts", 16],
  ["test/remote-mcp.test.ts", 15],
  ["test/deploy-scripts.test.ts", 15],
  ["test/discussion-activity.browser.test.ts", 15],
  ["test/site-parity.test.ts", 13],
  ["test/upload-cut-anywhere.test.ts", 13],
  ["test/progressive-preview.browser.test.ts", 11],
  ["test/comment-details.browser.test.ts", 10],
  ["test/comment-preview.browser.test.ts", 9],
  ["test/private-like-unknown.test.ts", 9],
  ["test/expected-account.test.ts", 9],
]);
// A runner has four cores, and each test process has a data folder of its own.
const AT_ONCE = 2;

function list(filters = []) {
  const output = execFileSync(process.execPath, ["--bun", "vitest", "list", "--filesOnly", ...filters], { encoding: "utf8" });
  return output.trim().split(/\r?\n/).filter(Boolean).sort();
}

const [count, index] = process.argv.slice(2).map(Number);
// RELATED_TO=origin/main leaves the tests that the change since then can reach.
const related = process.env.RELATED_TO ? ["--changed", process.env.RELATED_TO] : [];
const files = list(related);
const shards = Array.from({ length: count * AT_ONCE }, () => ({ seconds: 0, files: [] }));
const seconds = file => slow.get(file) ?? 1;
for (const file of files.toSorted((a, b) => seconds(b) - seconds(a))) {
  const next = shards.reduce((a, b) => a.seconds <= b.seconds ? a : b);
  next.files.push(file);
  next.seconds += seconds(file);
}

// Ask Vitest what each set of filters actually selects. Its filters can match more than one path.
const selected = shards.flatMap(shard => {
  assert(related.length || shard.files.length > 0);
  return shard.files.length ? list(shard.files) : [];
});
assert.deepEqual(selected.sort(), files, "Each discovered test file must run exactly once");
console.log(`Verified ${files.length} files across shards of ${shards.map(s => s.files.length).join(", ")}`);
if (index !== undefined) {
  const runs = shards.slice(index * AT_ONCE, (index + 1) * AT_ONCE).filter(shard => shard.files.length);
  const codes = await Promise.all(runs.map(shard => Bun.spawn([process.execPath, "run", "test", ...shard.files], { stdio: ["ignore", "inherit", "inherit"] }).exited));
  process.exitCode = codes.find(code => code !== 0) ?? 0;
}
