import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { redirectSystemPath } from "../src/app/+native-intent.ts";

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
