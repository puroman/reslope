import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

// The library is safe for an untrusted page only with its patch. Bun installs another version without a word about it.
const app = dirname(dirname(fileURLToPath(import.meta.url))), repository = join(app, "../..");
const name = "react-native-webview";
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const library = dirname(createRequire(join(app, "package.json")).resolve(`${name}/package.json`));
const { version } = await json(join(library, "package.json"));
const patches = (await json(join(repository, "package.json"))).patchedDependencies as Record<string, string>;

it("patches exactly the installed version, which is Expo's", async () => {
  assert.deepEqual(Object.keys(patches).filter(key => key.startsWith(`${name}@`)), [`${name}@${version}`],
    "Look at every line of the patch again for a new version, then run the hostile page on both systems");
  assert.equal((await json(join(app, "package.json"))).dependencies[name], version);
  assert.equal((await json(createRequire(join(app, "package.json")).resolve("expo/bundledNativeModules.json")))[name], version);
});

it("has every line of the patch in the installed library", async () => {
  const patch = await readFile(join(repository, patches[`${name}@${version}`]!), "utf8");
  const files = patch.split(/^diff --git .*$/m).slice(1);
  assert.ok(files.length > 5);
  for (const file of files) {
    const path = file.match(/^\+\+\+ b\/(.+)$/m)![1]!, installed = await readFile(join(library, path), "utf8");
    // Each hunk as it has to look afterwards: with what was added and without what was taken out.
    for (const hunk of file.split(/^@@ .*$/m).slice(1)) {
      const after = hunk.split("\n").slice(1).filter(line => /^[ +]/.test(line)).map(line => line.slice(1)).join("\n");
      assert.ok(installed.includes(after), `${path} is not patched:\n${after}`);
    }
  }
});

it("is used in one part only", async () => {
  const source = join(app, "src"), users = [];
  for (const file of await readdir(source, { recursive: true })) {
    if (/\.tsx?$/.test(file) && (await readFile(join(source, file), "utf8")).includes(name)) users.push(file);
  }
  // The second one is not in a release, and shows that the patch holds without the part.
  assert.deepEqual(users.sort(), ["parts/artifact-view.tsx", "samples/hostile.tsx"]);
});
