import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

let root: Root;
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

it("lets only an artifact turn with the phone", async () => {
  const { default: Layout } = await import("../src/app/_layout.tsx");
  root = createRoot(document.body.appendChild(document.createElement("main")));
  await act(async () => { root.render(<Layout />); await new Promise(done => setTimeout(done, 50)); });
  const { all, ...screens } = orientations;
  assert.deepEqual([all, Object.entries(screens).filter(([, way]) => way !== undefined)], ["portrait_up", [["artifact/[slug]", "default"], ["launch/[key]", "default"]]]);
  // An iPhone turns no screen for which the app has not asked before it starts, and Android starts upright.
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.equal(expo.ios.supportsTablet, true);
  assert.equal(new Set(expo.ios.infoPlist["UISupportedInterfaceOrientations~ipad"]).size, 4);
  assert.deepEqual([expo.orientation, expo.ios.infoPlist.UISupportedInterfaceOrientations], ["portrait", ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"]]);
});
