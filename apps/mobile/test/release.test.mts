import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bundle, licenses, listOf } from "../scripts/licenses.mjs";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
// The first is the id of every state, the second only in the sample data.
const markers = ["sample-state:", "studio.example.test"];

it("leaves the sample states out of the release bundles, and lists the license of everything in them", { timeout: 180_000 }, async () => {
  const samples = await Promise.all(["marker.ts", "data.ts"].map(name => readFile(join(app, "src/samples", name), "utf8")));
  for (const marker of markers) assert.ok(samples.join("").includes(marker), `${marker} is no longer in src/samples`);
  const output = await mkdtemp(join(tmpdir(), "reslope-release-"));
  try {
    await promisify(execFile)("bun", bundle(output), { cwd: app, env: { ...process.env, NODE_ENV: "production", CI: "1" } });
    for (const platform of ["ios", "android"]) {
      const folder = join(output, "_expo/static/js", platform);
      const bundles = await Promise.all((await readdir(folder)).filter(name => !name.endsWith(".map")).map(name => readFile(join(folder, name))));
      // Proves that text can be found in the compiled bundle at all.
      assert.ok(bundles.some(bundle => bundle.includes("Open your library")), `${platform}: no app in the bundle`);
      for (const marker of markers) assert.ok(!bundles.some(bundle => bundle.includes(marker)), `${platform}: found ${marker}`);
      // Only the list of this system is in its app.
      assert.equal(bundles.some(bundle => bundle.includes("Material Components for Android")), platform === "android");
    }
    for (const [platform, { parts, texts }] of Object.entries(licenses(output))) {
      const kept = JSON.parse(await readFile(listOf(platform), "utf8")), names = (list: { name: string }[]) => list.map(({ name }) => name);
      const run = `${platform}: run \`bun run licenses\` in apps/mobile`;
      assert.deepEqual(names(kept.parts), names(parts), run);
      assert.deepEqual(kept, { parts, texts }, run);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
