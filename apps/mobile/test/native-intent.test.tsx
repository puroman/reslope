import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { redirectSystemPath } from "../src/app/+native-intent.ts";

it("routes only a local shortcut key and checks a repeated launch anew", () => {
  const key = "a01c".repeat(8), path = "dev.reslope.app:/launch/" + key;
  const first = redirectSystemPath({ path, initial: true });
  const second = redirectSystemPath({ path, initial: false });
  for (const route of [first, second]) assert.match(route!, new RegExp("^/launch/" + key + "\\?turn=[0-9]+$"));
  assert.notEqual(first, second);
  for (const wrong of [path + "?next=a", path + "#x", path.slice(0, -1), path + "/", path.replace(":/", "://"),
    path.replace(key, key.toUpperCase()), "https://test.invalid/launch/" + key, "/launch/" + key, path.replace("/launch/", "/signed-in/../launch/")]) opensNothing(wrong);
});

const sample = "dev.reslope.app:/state/first-typing";
beforeEach(() => { (globalThis as any).__DEV__ = true; });
afterEach(() => { delete (globalThis as any).__DEV__; });

/** The screen that is open stays, and an app that was closed starts from the beginning. */
function opensNothing(path: string) {
  assert.equal(redirectSystemPath({ path, initial: false }), null, path);
  assert.equal(redirectSystemPath({ path, initial: true }), "/", path);
}

it("opens no screen for an address from outside, such as the end of a sign-in", () => {
  for (const path of ["dev.reslope.app:/signed-in?code=1&state=2", "dev.reslope.app:///signed-in?code=1", "DEV.RESLOPE.APP:/signed-in?code=1", "dev.reslope.app:/x", "dev.reslope.app://expo-sharing", "dev.reslope.app:/", "/",
    "dev.reslope.app:/signed-in?next=dev.reslope.app:/state/first-typing", "https://team.example.test/state/first-typing"]) opensNothing(path);
});

it("opens a sample state only in a development build", () => {
  for (const initial of [true, false]) assert.equal(redirectSystemPath({ path: sample, initial }), sample);
  (globalThis as any).__DEV__ = false;
  opensNothing(sample);
});
