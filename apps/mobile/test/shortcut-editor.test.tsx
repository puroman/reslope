import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dimensions, Platform } from "react-native";
import { ShortcutEditor } from "../src/parts/shortcut-editor.tsx";

type Save = ComponentProps<typeof ShortcutEditor>["save"];
const title = "Private dashboard";
let root: Root, closed: number, sent: Parameters<Save>[0][];
const draw = (result: Save = async () => "registered") => act(async () => root.render(
  <ShortcutEditor title={title} onClose={() => { closed++; }} save={input => { sent.push(input); return result(input); }} />));
const tap = (label: string) => act(async () => document.querySelector<HTMLElement>(label === "switch" ? "[role=switch]" : `[aria-label="${label}"]`)!.click());
const type = (value: string) => act(async () => {
  const field = document.querySelector("input")!;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
});

beforeEach(() => {
  Platform.OS = "ios";
  closed = 0;
  sent = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("keeps private names out of the default preview and resets both choices on opt-out", async () => {
  await draw();
  assert.ok(!document.body.innerHTML.includes(title));
  assert.match(readable(), /Reslope/);
  await tap("switch");
  assert.equal(document.querySelector("input")!.value, title);
  await tap("Blue graph");
  assert.equal(document.querySelector("[role=radio][aria-checked=true]")?.getAttribute("aria-label"), "Blue graph");
  await tap("switch");
  assert.ok(!document.body.innerHTML.includes(title));
  assert.equal(document.querySelector("input"), null);
  await tap("Prepare shortcut");
  assert.deepEqual(sent, [{ title: "Reslope", icon: "reslope", personalized: false }]);
  assert.match(readable(), /Open Artifact.*Add to Home Screen/);
  await tap("Done");
  assert.equal(closed, 1);
});

it("keeps an edited label through an iPad resize and allows cancellation without saving", async t => {
  const screen = Dimensions.get("window"), { width, fontScale } = screen;
  t.after(() => Object.assign(screen, { width, fontScale }));
  screen.width = 1024;
  screen.fontScale = 1;
  await draw();
  await tap("switch");
  await type("Reading 📚");
  const layout = () => document.querySelector('[aria-label="Reading 📚, Reslope ring"]')!.parentElement!.dataset.class!;
  assert.match(layout(), /flex-row/);
  screen.fontScale = 3;
  await draw();
  assert.doesNotMatch(layout(), /flex-row/);
  screen.width = 320;
  screen.fontScale = 1;
  await draw();
  assert.doesNotMatch(layout(), /flex-row/);
  assert.match(readable(), /Reading 📚/);
  await tap("Cancel");
  assert.deepEqual([closed, sent], [1, []]);
});

it("blocks blank names, hides raw errors and retries the same Android request", async () => {
  Platform.OS = "android";
  const results = ["error", "unsupported", "requested"] as const;
  await draw(async () => {
    const result = results[sent.length - 1]!;
    if (result === "error") throw new Error("secret server detail");
    return result;
  });
  await tap("switch");
  await tap("Green check");
  await type("  ");
  await tap("Request shortcut");
  assert.equal(sent.length, 0);
  await type("  تمرين  ");
  await tap("Request shortcut");
  assert.doesNotMatch(readable(), /secret server detail/);
  await tap("Try again");
  assert.match(readable(), /unavailable.*browser.*More.*Create shortcut.*bookmark/i);
  assert.doesNotMatch(readable(), /shortcut requested|added to home screen/i);
  await tap("Try again");
  assert.deepEqual(sent, Array(3).fill({ title: "تمرين", icon: "green", personalized: true }));
  assert.match(readable(), /launcher/);
  assert.doesNotMatch(readable(), /added|registered|Open Artifact/i);
});

it("waits for registration once and identifies the right private entry in Shortcuts", async () => {
  const pending = Promise.withResolvers<{ registered: string }>();
  await draw(() => pending.promise);
  await tap("Prepare shortcut");
  await tap("Prepare shortcut");
  await tap("Cancel");
  assert.equal(sent.length, 1);
  assert.equal(closed, 0);
  assert.doesNotMatch(readable(), /Open Artifact/);
  await act(async () => pending.resolve({ registered: "Reslope · 71A0" }));
  assert.match(readable(), /Open Artifact.*Reslope · 71A0.*Add to Home Screen/);
  assert.ok(!document.body.innerHTML.includes(title));
});
