import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { createCleanUp, removeLeftFolders, removeWork } from "../src/clean-up.ts";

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
  assert.deepEqual([next.left(), next.get("one"), next.get("three")], [list.left(), "sign-out", undefined]);
  await Promise.all([next.done("one", "sign-out"), next.done("two", "remove")]);
  assert.deepEqual([next.left(), existsSync(path)], [[], false]);
});

it("does not take the end of one thing for the end of another that covers it", async () => {
  for (const [less, more] of [["undo", "sign-out"], ["sign-out", "remove"], ["undo", "remove"]] as const) {
    const list = await createCleanUp(path);
    for (const ending of [less, more, less]) await list.add("one", ending);
    await list.done("one", less);
    assert.deepEqual((await createCleanUp(path)).left(), [["one", more]]);
    await list.done("one", "undo", more);
    assert.deepEqual(list.left(), []);
  }
});

it("starts with a damaged file, and works without one that it can write", async () => {
  for (const damaged of ["", "{", "null", "{}", "7", "[7]", '[["one","sign-', '[["one","other"]]']) {
    await writeFile(path, damaged);
    assert.deepEqual((await createCleanUp(path)).left(), [], damaged);
  }
  assert.equal(existsSync(path), false);
  await mkdir(join(path, "in the way"), { recursive: true });
  const list = await createCleanUp(path);
  await list.add("one", "sign-out");
  assert.equal(list.get("one"), "sign-out");
  await list.done("one", "sign-out");
  assert.equal(list.get("one"), undefined);
});

it("deletes the folders of servers that have left the list, and no others", async () => {
  await removeLeftFolders(folder, ["one"]);
  for (const name of ["connection-one", "connection-abc-2", "connection-gone", "this-computer", "versions"]) await mkdir(join(folder, "Partitions", name, "Local Storage"), { recursive: true });
  await removeLeftFolders(folder, ["one", "ABC-2"]);
  assert.deepEqual((await readdir(join(folder, "Partitions"))).sort(), ["connection-abc-2", "connection-one", "this-computer", "versions"]);
});

it("deletes what the pages of a signed-out person have stored, and nothing of the others", async () => {
  await removeWork(folder, ["one"]);
  for (const name of ["connection-abc-2", "connection-two"]) for (const part of ["Local Storage", "Session Storage", "Network"]) await mkdir(join(folder, "Partitions", name, part, "leveldb"), { recursive: true });
  await removeWork(folder, ["ABC-2"]);
  assert.deepEqual(await readdir(join(folder, "Partitions", "connection-abc-2")), ["Network"]);
  assert.equal((await readdir(join(folder, "Partitions", "connection-two"))).length, 3);
});

it("keeps an unrecognized list intact beside later changes", async () => {
  for (const text of ["{", '{"version":2}', '[["one","remove"],["two","future"]]']) {
    await writeFile(path, text);
    const list = await createCleanUp(path);
    assert.deepEqual(list.left(), []);
    await list.add("new", "undo");
    assert.deepEqual((await createCleanUp(path)).left(), [["new", "undo"]]);
    await list.done("new", "undo");
    const backups = await readdir(folder);
    assert.equal(backups.length, 1);
    assert.equal(await readFile(join(folder, backups[0]), "utf8"), text);
    await rm(join(folder, backups[0]));
  }
});
