import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allowsHttp, setAllowsHttp, setAppearance, setControlsPlace, setOfflineLimit, setLayout } from "../src/settings.ts";

let started = 0;
/** The setting as the app reads it when it starts. */
const start = async () => (await import(`../src/settings.ts?start=${++started}`)) as typeof import("../src/settings.ts");
const atStart = async () => (await start()).allowsHttp();

afterEach(() => {
  phone.full = false;
  setAllowsHttp(false);
  setLayout("large");
  setAppearance("system");
  theme.asked = theme.behind = undefined;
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
  setLayout("small");
  setLayout("table", "fld");
  assert.deepEqual(JSON.parse(phone.files.get("documents/settings.json")!), { allowsHttp: true, layout: "small", layouts: { fld: "table" }, appearance: "system", controlsPlace: { side: "right", height: 0 }, offlineLimit: 1024 ** 3 });
  (await start()).setAllowsHttp(false);
  assert.deepEqual(JSON.parse(phone.files.get("documents/settings.json")!), { allowsHttp: false, layout: "small", layouts: { fld: "table" }, appearance: "system", controlsPlace: { side: "right", height: 0 }, offlineLimit: 1024 ** 3 });
});

it("keeps where the button of an artifact stands, and takes only a place that is on the page", async () => {
  const kept = () => JSON.parse(phone.files.get("documents/settings.json")!).controlsPlace;
  setControlsPlace({ side: "left", height: 0.25 });
  assert.deepEqual(kept(), { side: "left", height: 0.25 });
  for (const [place, as] of [
    [{ side: "left", height: 0.25 }, { side: "left", height: 0.25 }], [{ side: "middle", height: 0.5 }, { side: "right", height: 0.5 }],
    [{ side: "left", height: 1.5 }, { side: "left", height: 0 }], [{ side: "left", height: "0.5" }, { side: "left", height: 0 }], [null, { side: "right", height: 0 }],
  ]) {
    phone.files.set("documents/settings.json", JSON.stringify({ controlsPlace: place }));
    // Another change writes the place too, as it was read.
    (await start()).setLayout("large");
    assert.deepEqual(kept(), as);
  }
});

it("has the person's appearance at once and from the first picture after a restart", async () => {
  for (const appearance of ["dark", "light"] as const) {
    setAppearance(appearance);
    assert.deepEqual(theme, { asked: appearance, behind: appearance, dark: false });
    Object.assign(theme, { asked: undefined, behind: undefined });
    await start();
    assert.deepEqual(theme, { asked: appearance, behind: appearance, dark: false });
  }
  setAppearance("system");
  assert.equal(theme.asked, "system");
});

it("tells Android itself too, with each choice and each start, so that a turn cannot bring the phone's light or dark back", async () => {
  const told: string[] = [];
  phone.native.NightMode = { set: (appearance: string) => { told.push(appearance); } };
  try {
    for (const appearance of ["dark", "light", "system"] as const) {
      setAppearance(appearance);
      await start();
    }
    // Android keeps it, also where the file is lost.
    phone.files.clear();
    await start();
    assert.deepEqual(told, ["dark", "dark", "light", "light", "system", "system", "system"]);
  } finally { delete phone.native.NightMode; }
});

it("leaves light and dark to the phone unless the file names one of them", async () => {
  for (const text of ["", "null", "{}", "{\"appearance\":\"system\"}", "{\"appearance\":\"Dark\"}", "{\"appearance\":true}", "{\"appearance\":[\"dark\"]}"]) {
    phone.files.set("documents/settings.json", text);
    await start();
    assert.equal(theme.asked, undefined, text);
  }
});

it("keeps how much the copies may take, and takes only one of its own sizes for it", async () => {
  setOfflineLimit(5 * 1024 ** 3);
  assert.equal((await start()).offlineLimit(), 5 * 1024 ** 3);
  for (const wrong of ["1", 1, null, 10 ** 15]) {
    phone.files.set("documents/settings.json", JSON.stringify({ offlineLimit: wrong }));
    assert.equal((await start()).offlineLimit(), 1024 ** 3);
  }
  setOfflineLimit(1024 ** 3);
});
