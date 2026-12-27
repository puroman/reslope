import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import Start from "../src/app/index.tsx";
import New from "../src/app/new-artifact.tsx";
import { DataProvider, type Data } from "../src/data.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { Refused } from "../src/screens/from-other-apps.tsx";
import { dropShares, listenForShares } from "../src/shares.ts";

let root: Root, world: Partial<Data>;
const system = Platform.OS, text = () => document.body.textContent!, kept = () => [...phone.files.keys()].filter(name => name.startsWith("cache/shares/")).length;
const settle = () => act(() => new Promise(done => setTimeout(done)));
/** Another app hands these over, and the person comes to Reslope. */
async function hand(...names: string[]) {
  let waiting = names.map(name => ({ value: `file:///group/${name}`, mimeType: "" }));
  for (const name of names) phone.files.set(`group/${name}`, "%PDF");
  phone.native.ExpoSharing = { getSharedPayloads: () => waiting, clearSharedPayloads() { waiting = []; } };
  listenForShares()();
  await settle();
}
const draw = (page = <><Start /><Refused /></>) => act(async () => root.render(<DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, ...world }}>{page}</DataProvider>));
const press = (name: string) => act(async () => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name)!.click());

beforeEach(() => {
  Platform.OS = "ios";
  phone.went.length = 0;
  world = {};
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => { root.unmount(); dropShares(); });
  document.body.replaceChildren();
  Platform.OS = system;
  phone.native = {};
  phone.files.clear();
});

it("opens the page for a file over the library, and waits for the first sign-in", async () => {
  world = { accounts: { libraries: [], current: undefined } };
  await draw();
  await hand("Lunch.pdf");
  assert.deepEqual([phone.went.splice(0), kept()], [["redirect /welcome"], 1]);
  world = {};
  await draw();
  assert.deepEqual(phone.went, ["dismissAll", "navigate /new-artifact"]);
  await draw();
  assert.equal(phone.went.length, 2);
  await hand("Dinner.pdf");
  assert.equal(phone.went.length, 4);
});

it("says why there is no file, and opens nothing", async () => {
  await draw();
  for (const [names, words] of [[["photo.png"], /can’t publish this kind of file/], [["a.pdf", "b.pdf"], /one file at a time/]] as const) {
    await hand(...names);
    assert.match(text(), words);
    await press("OK");
    assert.doesNotMatch(text(), words);
  }
  assert.deepEqual([phone.went, kept()], [[], 0]);
});

it("goes on to the artifact, and leaves nothing of the file on the phone", async () => {
  world = { publish: async () => ({ kind: "published", slug: "lunch", missing: [] }) };
  await hand("Lunch.pdf");
  await draw(<New />);
  await press("Publish");
  assert.deepEqual(phone.went, [`replace ${JSON.stringify({ pathname: "/artifact/[slug]", params: { slug: "lunch", title: "Lunch", library: team.id, published: "1", kind: "document" } })}`]);
  assert.equal(kept(), 1);
  await draw(<></>);
  assert.equal(kept(), 0);
});

it("goes back to the other app on Android, also with the system's own way back, and to the library on an iPhone", async () => {
  await hand("Lunch.pdf");
  await draw(<New />);
  await press("Cancel");
  assert.deepEqual(phone.went.splice(0), ["dismissTo /"]);
  Platform.OS = "android";
  await act(async () => { assert.equal(wayBack.at(-1)!(), true); });
  assert.deepEqual(phone.went, ["dismissTo /", "exit"]);
});

it("shows a later file in place of the one before, as it came", async () => {
  await hand("Lunch.pdf");
  await draw(<New />);
  await hand("Dinner.pdf");
  assert.deepEqual([document.querySelector("input")!.value, kept()], ["Dinner", 1]);
});
