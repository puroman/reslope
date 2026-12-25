import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allowsHttp, setAllowsHttp } from "../src/settings.ts";

let started = 0;
/** The setting as the app reads it when it starts. */
const atStart = async () => ((await import(`../src/settings.ts?start=${++started}`)) as typeof import("../src/settings.ts")).allowsHttp();

afterEach(() => {
  phone.full = false;
  setAllowsHttp(false);
  phone.files.clear();
});

it("does not allow unencrypted servers until the person does", async () => {
  assert.equal(allowsHttp(), false);
  assert.equal(await atStart(), false);
});

it("is still there after a restart, on and off", async () => {
  for (const on of [true, false]) {
    setAllowsHttp(on);
    assert.equal(allowsHttp(), on);
    assert.equal(await atStart(), on);
  }
});

it("takes only a clear yes for one", async () => {
  for (const [text, on] of [["{\"allowsHttp\":true}", true], ["{\"allowsHttp\":\"true\"}", false], ["null", false], ["{\"allows", false], ["", false]] as const) {
    phone.files.set("documents/settings.json", text);
    assert.equal(await atStart(), on, text);
  }
});

it("follows the person at once, also if the phone cannot keep it", () => {
  setAllowsHttp(true);
  phone.full = true;
  setAllowsHttp(false);
  assert.equal(allowsHttp(), false);
});
