import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DataProvider } from "../src/data.ts";
import { sampleData } from "../src/samples/data.ts";
import { Settings } from "../src/screens/settings.tsx";
import { restart, useAppUpdate } from "../src/updates.ts";
import { press } from "./press.ts";

const made = new Date(2026, 11, 31, 7, 35);
let root: Root;
function Page() {
  return (
    <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, appUpdate: useAppUpdate(), restart }}>
      <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />
    </DataProvider>
  );
}
async function draw(says: Partial<typeof updates>) {
  Object.assign(updates, says);
  await act(async () => root.render(<Page />));
  return document.body.textContent;
}
beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  Object.assign(updates, { currentlyRunning: { isEmbeddedLaunch: true, createdAt: new Date(0) }, isUpdatePending: false, restarts: 0 });
});

it("names the release and the build, and no update while the app runs what it was installed with", async () => {
  const text = await draw({});
  assert.ok(text.includes("Reslope 1.2.3 (16)"), text);
  assert.ok(!text.includes("Update"), text);
});

it("adds when the running update was made", async () => {
  const text = await draw({ currentlyRunning: { isEmbeddedLaunch: false, createdAt: made } });
  assert.ok(text.includes("Reslope 1.2.3 (16) · Update 31 Dec, 07:35"), text);
  assert.ok(!text.includes("Update ready"), text);
});

it("offers a restart once an update waits, and stays as it is if the phone refuses", async () => {
  assert.ok((await draw({ isUpdatePending: true })).includes("Update ready"));
  assert.equal(updates.restarts, 0);
  await press(() => [...document.querySelectorAll('[role="button"], button')].find(each => each.textContent?.includes("Update ready")));
  assert.equal(updates.restarts, 1);
  assert.ok(document.body.textContent.includes("Update ready"));
});
