import { basename } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

if (process.env.RESLOPE_MULTI_CLIENT_URL) {
  throw new Error("Unset RESLOPE_MULTI_CLIENT_URL. Runtime conformance uses disposable stacks at both mounts.");
}

const directory = "test/migration/multi-client/";
const files = [
  "artifact-runtime-access.test.mjs",
  "artifact-runtime-identity.test.mjs",
  "artifact-runtime-comments.test.mjs",
  "artifact-runtime-downloads.test.mjs",
  "artifact-runtime-self.test.mjs",
  "artifact-data-surfaces.test.mjs",
  "artifact-data-discovery.test.mjs",
  "artifact-data-reader.test.mjs",
  "artifact-data-writes.test.mjs",
];
if (!process.env.E2E_CHROME) {
  console.error("Browser conformance skipped. Set E2E_CHROME to run the cases.");
  process.exit(0);
}
const tests = run({ files: files.map(file => directory + file), concurrency: 1 });

const support = new Map();
tests.on("test:pass", ({ name, file, skip, todo }) => {
  const match = /^(.*) at (\/[^ ]*)$/.exec(name);
  if (!match || skip || todo) return;
  const [, title, mount] = match;
  const label = `[${title}](../${directory}${basename(file!)})`;
  const mounts = support.get(label) ?? [];
  mounts.push(`\`${mount}\``);
  support.set(label, mounts);
});
tests.on("test:fail", () => { process.exitCode = 1; });
tests.on("test:summary", ({ counts, file, success }) => {
  if (file) return;
  const { passed, skipped, cancelled, todo } = counts;
  const failed = counts.tests - passed - skipped - cancelled - todo;
  if (!success || skipped || cancelled || todo || !passed) process.exitCode = 1;
  console.log(`Browser cases: ${passed} passed, ${failed} failed, ${skipped} skipped, ${cancelled} cancelled, ${todo} todo.`);
  if (!support.size) return;
  console.log("\n| Passing browser case | Mounts |\n| --- | --- |");
  for (const [label, mounts] of support) console.log(`| ${label} | ${mounts.join(", ")} |`);
});
tests.compose(spec).pipe(process.stderr);
