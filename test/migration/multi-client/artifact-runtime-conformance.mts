import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

if (process.env.RESLOPE_MULTI_CLIENT_URL) {
  throw new Error("Unset RESLOPE_MULTI_CLIENT_URL. Runtime conformance uses disposable stacks at both mounts.");
}

const directory = "test/migration/multi-client/";
const files = [
  "artifact-runtime-access.test.mts",
  "artifact-runtime-identity.test.mts",
  "artifact-runtime-comments.test.mts",
  "artifact-runtime-downloads.test.mts",
  "artifact-runtime-self.test.mts",
  "artifact-data-surfaces.test.mts",
  "artifact-data-discovery.test.mts",
  "artifact-data-reader.test.mts",
  "artifact-data-writes.test.mts",
];
if (!process.env.E2E_CHROME) {
  console.error("Browser conformance skipped. Set E2E_CHROME to run the cases.");
  process.exit(0);
}
const temp = mkdtempSync(join(tmpdir(), "runtime-conformance-"));
try {
  const report = join(temp, "report.xml");
  const { status } = spawnSync(process.execPath, ["test", "--timeout", "120000", "--reporter=junit", `--reporter-outfile=${report}`,
    ...files.map(file => `./${directory}${file}`)], { stdio: ["ignore", "inherit", "inherit"] });
  const xml = readFileSync(report, "utf8");
  // A passing case has no child element, so its tag closes itself.
  const passed = [...xml.matchAll(/<testcase name="([^"]*)"[^>]* file="([^"]*)"[^>]*\/>/g)];
  const count = (attribute: string) => Number(xml.match(new RegExp(`<testsuites [^>]*\\b${attribute}="(\\d+)"`))?.[1]);
  const skipped = count("skipped");
  if (status !== 0 || skipped || !passed.length) process.exitCode = 1;
  console.log(`Browser cases: ${passed.length} passed, ${count("failures")} failed, ${skipped} skipped.`);
  const support = new Map<string, string[]>();
  for (const [, name, file] of passed) {
    const [, title, mount] = /^(.*) at (\/[^ ]*)$/.exec(name) ?? [];
    if (!mount) continue;
    const label = `[${title}](../${directory}${basename(file)})`;
    support.set(label, [...support.get(label) ?? [], `\`${mount}\``]);
  }
  if (support.size) console.log("\n| Passing browser case | Mounts |\n| --- | --- |");
  for (const [label, mounts] of support) console.log(`| ${label} | ${mounts.join(", ")} |`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
