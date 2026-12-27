import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import type { Reason } from "../src/local/reasons";

const here = { id: "h", name: "This Mac", address: "Local library", title: "This Mac", shared: false, current: true, saved: true, here: true };
const acme = { id: "a", name: "Acme", address: "acme.example.org", account: "maya@example.org", title: "Acme", shared: false, current: true, saved: true, signedIn: true };
const base = { number: 0, servers: [acme], trouble: null, sidebar: "open", theme: "light", signingIn: null, damaged: false, mac: true };
// @ts-expect-error The types of Bun are not here
const built = await Bun.build({ entrypoints: [fileURLToPath(new URL("../src/app/page.ts", import.meta.url))], format: "iife", define: { ICONS: "noDrawings" } });
const script = await built.outputs[0].text();

/** The app's own page without a window, in a state that is made up. */
async function draw(state: object) {
  const { window } = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost/" });
  const heard: Record<string, (value: object) => void> = {};
  const calls: Record<string, unknown> = { state: async () => state, library: async () => ({ folder: "/library" }) };
  window.reslope = new Proxy({}, { get: (_, name: string) => name.startsWith("on") ? (listener: () => void) => { heard[name] = listener; } : calls[name] ?? (async () => {}) });
  window.noDrawings = new Proxy({}, { get: () => [] });
  window.eval(script);
  await new Promise(done => setTimeout(done, 50));
  const all = (selector: string): HTMLElement[] => [...window.document.querySelectorAll(selector)];
  return { heard, all, text: (selector: string) => all(selector)[0]?.textContent };
}

it("says once what happened to the library", async () => {
  const rest = "Your library is still in the data folder.";
  const words: Partial<Record<Reason, [string, string]>> = {
    failed: ["Your library could not start", "The last of 3 restarts failed at TIME. The log says more."],
    "disk-full": ["Your library stopped", "The disk is full. The last of 3 restarts failed at TIME."],
    "in-use": ["Your library could not start", "Another copy of the app has this library open."],
    newer: ["Your library could not start", "A newer version of the app has used this library. Update the app to open it."],
    parts: ["Your library could not start", "A part of the app is missing or damaged. Install the app again."],
  };
  for (const [reason, [title, text]] of Object.entries(words)) {
    const page = await draw({ ...base, servers: [here], trouble: "here", here: { is: "stopped", at: Date.now(), reason, restarts: 3 } });
    assert.deepEqual([page.text("h1"), page.text("main p")?.replace(/\d\d:\d\d( [AP]M)?/, "TIME")], [title, `${text} ${rest}`]);
  }
});

it("closes the window about a link that did not open with a button that says so", async () => {
  const page = await draw(base);
  page.heard.onLink({ address: "https://acme.example.org/s/plan", server: "https://acme.example.org", accounts: ["a"], unfinished: true });
  assert.equal(page.text(".dialog h2"), "The artifact was not opened");
  const [close] = page.all(".dialog footer button");
  assert.equal(close?.textContent, "Close");
  close.click();
  assert.equal(page.text(".dialog"), undefined);
});
