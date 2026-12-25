import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allowsHttp, setAllowsHttp, setTwoColumns } from "../src/settings.ts";

let started = 0;
/** The setting as the app reads it when it starts. */
const start = async () => (await import(`../src/settings.ts?start=${++started}`)) as typeof import("../src/settings.ts");
const atStart = async () => (await start()).allowsHttp();

afterEach(() => {
  phone.full = false;
  setAllowsHttp(false);
  setTwoColumns(false);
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

it("does not bring an earlier yes back if the phone has no space for the no", async () => {
  setAllowsHttp(true);
  phone.full = true;
  setAllowsHttp(false);
  assert.equal(allowsHttp(), false);
  assert.equal(await atStart(), false);
});

it("holds a yes that the phone has no space for until the app is closed", async () => {
  phone.full = true;
  setAllowsHttp(true);
  assert.equal(allowsHttp(), true);
  assert.equal(await atStart(), false);
});

it("keeps the layout beside it, and neither one loses the other", async () => {
  setAllowsHttp(true);
  setTwoColumns(true);
  assert.deepEqual(JSON.parse(phone.files.get("documents/settings.json")!), { allowsHttp: true, twoColumns: true });
  (await start()).setAllowsHttp(false);
  assert.deepEqual(JSON.parse(phone.files.get("documents/settings.json")!), { allowsHttp: false, twoColumns: true });
});
