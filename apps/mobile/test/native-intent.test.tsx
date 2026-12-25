import assert from "node:assert/strict";
import { it } from "node:test";
import { redirectSystemPath } from "../src/app/+native-intent.ts";

it("never opens the end of a sign-in as a screen", () => {
  for (const path of ["dev.reslope.app:/signed-in?code=1&state=2", "dev.reslope.app:///signed-in?code=1", "dev.reslope.app://signed-in", "dev.reslope.app:/signed-in/", "dev.reslope.app:/signed-in#x"]) {
    // The screen that waits for it stays. If the app was closed, it starts from the beginning.
    assert.equal(redirectSystemPath({ path, initial: false }), null, path);
    assert.equal(redirectSystemPath({ path, initial: true }), "/", path);
  }
});

it("leaves every other address alone", () => {
  for (const path of ["dev.reslope.app:/state/first-typing", "dev.reslope.app:/", "/", "dev.reslope.app:/signed-in-again", "dev.reslope.app:/state/signed-in"]) {
    assert.equal(redirectSystemPath({ path, initial: true }), path);
  }
});
