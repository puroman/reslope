import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { createCleanUp } from "../src/clean-up.ts";

let folder = "", path = "";
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "reslope-clean-up-"));
  path = join(folder, "clean-up.json");
});
afterEach(() => rm(folder, { recursive: true }));

it("keeps what still has to end for the next start, and no file when nothing is left", async () => {
  const list = await createCleanUp(path);
  assert.deepEqual([list.left(), existsSync(path)], [[], false]);
  await list.add("one", "sign-out");
  await list.add("two", "remove");
  assert.equal(await readFile(path, "utf8"), '[["one","sign-out"],["two","remove"]]');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const next = await createCleanUp(path);
  assert.deepEqual([next.left(), next.has("one"), next.has("three")], [list.left(), true, false]);
  await Promise.all([next.done("one", "sign-out"), next.done("two", "remove")]);
  assert.deepEqual([next.left(), existsSync(path)], [[], false]);
});

it("does not take the end of a sign-out for the end of a removal", async () => {
  const list = await createCleanUp(path);
  await list.add("one", "sign-out");
  await list.add("one", "remove");
  await list.add("one", "sign-out");
  await list.done("one", "sign-out");
  assert.deepEqual((await createCleanUp(path)).left(), [["one", "remove"]]);
});

it("starts with a damaged file, and works without one that it can write", async () => {
  for (const damaged of ["", "{", "null", "{}", "7", "[7]", '[["one","sign-', '[["one","other"]]']) {
    await writeFile(path, damaged);
    assert.deepEqual((await createCleanUp(path)).left(), [], damaged);
  }
  await rm(path);
  await mkdir(join(path, "in the way"), { recursive: true });
  const list = await createCleanUp(path);
  await list.add("one", "sign-out");
  assert.equal(list.has("one"), true);
  await list.done("one", "sign-out");
  assert.equal(list.has("one"), false);
});
