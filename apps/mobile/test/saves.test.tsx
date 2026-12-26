import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, it } from "node:test";
import { Platform } from "react-native";
import { beginSave, dropSaves } from "../src/saves.ts";

const { files } = phone, system = Platform.OS, inside = () => [...files].filter(([name]) => name.startsWith("cache/"));
/** Each file has a folder of its own. */
const folder = /saves\/[\da-f-]{36}\//g;
const base64 = (text: string) => Buffer.from(text).toString("base64");
beforeEach(() => files.clear());
afterEach(() => { Platform.OS = system; phone.full = phone.stuck = false; });

it("gives an iPhone's sheet the whole file under its own name, says whether it was kept, and deletes it", async () => {
  Platform.OS = "ios";
  for (const [action, kept] of [["sharedAction", true], ["dismissedAction", false]] as const) {
    let seen: unknown;
    phone.sheet = async content => { seen = JSON.parse(JSON.stringify([content, ...files]).replaceAll(folder, "saves/1/")); return { action }; };
    const file = beginSave("My votes.csv");
    file.add(base64("one,"));
    file.add(base64("two"));
    assert.equal(await file.keep(), kept);
    assert.deepEqual([seen, files.size], [[{ url: "file:///cache/saves/1/My votes.csv" }, ["cache/saves/1/My votes.csv", "one,two"]], 0]);
  }
});

it("asks for a place on Android, and writes the file only there", async () => {
  Platform.OS = "android";
  const asked: unknown[] = [], place = "content://documents/7";
  phone.place = async (action, { type, extra }) => { asked.push([action, type, extra]); return asked.length === 1 ? { resultCode: -1, data: place } : { resultCode: 0, data: "content://documents/8" }; };
  for (const [name, kept] of [["My votes #2.csv", true], ["votes.epub", false]] as const) {
    const file = beginSave(name);
    file.add(base64("one"));
    assert.equal(await file.keep(), kept);
  }
  assert.deepEqual(asked, [["text/csv", "My votes #2.csv"], ["application/octet-stream", "votes.epub"]].map(([type, name]) => ["android.intent.action.CREATE_DOCUMENT", type, { "android.intent.extra.TITLE": name }]));
  assert.deepEqual([...files], [[place, "one"]]);
});

it("leaves no part of a file in the place on Android if it could not write all of it", async () => {
  Platform.OS = "android";
  phone.place = async () => { phone.full = true; return { resultCode: -1, data: "content://documents/7" }; };
  const file = beginSave("votes.csv");
  file.add(base64("one"));
  await assert.rejects(file.keep(), /No space left/);
  assert.equal(files.size, 0);
});

it("has the library that tells the place, patched and built from its source", async () => {
  const at = (path: string) => readFile(new URL(path, import.meta.url), "utf8"), name = "expo-intent-launcher";
  const { patchedDependencies } = JSON.parse(await at("../../../package.json")), { version } = JSON.parse(await at(`../../../node_modules/${name}/package.json`));
  assert.ok(patchedDependencies[`${name}@${version}`], "Look whether the new version needs the patch");
  assert.match(await at(`../../../node_modules/${name}/android/src/main/java/expo/modules/intentlauncher/IntentLauncherModule.kt`), /putString\(ATTR_DATA, it\.dataString\)/);
  assert.deepEqual(JSON.parse(await at("../package.json")).expo.autolinking.android.buildFromSource, [name]);
});

it("leaves nothing in the app after a failure, a file that was given up, or an end in the middle", async () => {
  Platform.OS = "ios";
  phone.sheet = async () => { throw new Error("No sheet"); };
  const failed = beginSave("a.txt");
  failed.add(base64("a"));
  await assert.rejects(failed.keep());
  assert.deepEqual(inside(), []);
  const dropped = beginSave("b.txt");
  dropped.add(base64("b"));
  dropped.drop();
  assert.deepEqual(inside(), []);
  beginSave("c.txt").add(base64("c"));
  beginSave("d.txt").add(base64("d"));
  assert.deepEqual(inside().map(([name, text]) => [name.replace(folder, "saves/1/"), text]), [["cache/saves/1/d.txt", "d"]]);
  dropSaves();
  assert.deepEqual(inside(), []);
});

for (const os of ["ios", "android"] as const) {
  it(`never adds to a file of the same name that could not be deleted (${os})`, async () => {
    Platform.OS = os;
    phone.stuck = true;
    const given: unknown[] = [], place = "content://documents/7";
    phone.sheet = async ({ url }) => { given.push(files.get(decodeURI(url).replace("file:///", ""))); return { action: "sharedAction" }; };
    phone.place = async () => ({ resultCode: -1, data: place });
    for (const text of ["Jan,10", "Feb,15"]) {
      const file = beginSave("votes.csv");
      file.add(base64(text));
      await file.keep();
      if (os === "android") given.push(files.get(place));
    }
    assert.deepEqual(given, ["Jan,10", "Feb,15"]);
    phone.stuck = false;
    dropSaves();
    assert.deepEqual(inside(), []);
  });
}
