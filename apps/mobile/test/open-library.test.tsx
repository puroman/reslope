import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OpenLibrary } from "../src/screens/open-library.tsx";

let root: Root;
let opened: string[];
const input = () => document.querySelector("input")!;
const button = () => document.querySelector<HTMLElement>('[role="button"]')!;
const press = () => act(async () => button().click());
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input().dispatchEvent(new window.Event("input", { bubbles: true }));
});

beforeEach(async () => {
  opened = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
  await act(async () => root.render(<OpenLibrary onContinue={address => opened.push(address)} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("asks for the server's address", () => {
  assert.equal(document.querySelector("h1, h2, [role=heading]")?.textContent, "Open your library");
  assert.match(document.body.textContent!, /Enter the address you use for Reslope in the browser\./);
  assert.equal(input().getAttribute("aria-label"), "Server address");
  assert.equal(button().textContent, "Continue");
});

it("keeps Continue disabled until there is an address", async () => {
  for (const empty of ["", "   "]) {
    await type(empty);
    assert.equal(button().getAttribute("aria-disabled"), "true");
    await press();
  }
  assert.deepEqual(opened, []);
  await type(" team.example.test ");
  assert.equal(button().getAttribute("aria-disabled"), null);
  await press();
  assert.deepEqual(opened, ["team.example.test"]);
});
