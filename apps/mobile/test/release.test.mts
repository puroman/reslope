import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
// The first is in the screen that shows the states, the second only in the sample data.
const markers = ["sample-state:", "studio.example.test"];

it("leaves the sample states out of the release bundles", { timeout: 180_000 }, async () => {
  const samples = await Promise.all(["state.tsx", "data.ts"].map(name => readFile(join(app, "src/samples", name), "utf8")));
  for (const marker of markers) assert.ok(samples.join("").includes(marker), `${marker} is no longer in src/samples`);
  const output = await mkdtemp(join(tmpdir(), "reslope-release-"));
  try {
    await promisify(execFile)("bun", ["run", "bundle", "--output-dir", output], { cwd: app, env: { ...process.env, NODE_ENV: "production", CI: "1" } });
    for (const platform of ["ios", "android"]) {
      const folder = join(output, "_expo/static/js", platform);
      const bundles = await Promise.all((await readdir(folder)).map(name => readFile(join(folder, name))));
      // Proves that text can be found in the compiled bundle at all.
      assert.ok(bundles.some(bundle => bundle.includes("Open your library")), `${platform}: no app in the bundle`);
      for (const marker of markers) assert.ok(!bundles.some(bundle => bundle.includes(marker)), `${platform}: found ${marker}`);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
