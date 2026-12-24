import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { State, states } from "../src/samples/state.tsx";

let root: Root;
const open = async (state: string) => {
  window.history.replaceState(null, "", `?name=${state}`);
  await act(async () => root.render(<State />));
};
const id = () => document.querySelector("[data-testid^='sample-state:']")!.getAttribute("data-testid")!.split(":")[1];

beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens every state under its own name", async () => {
  for (const state of Object.keys(states)) {
    await open(state);
    assert.equal(id(), state);
  }
});

it("starts each state from scratch", async () => {
  await open("first-typing");
  assert.equal(document.querySelector("input")!.value, "team.example.test");
  await open("first-address");
  assert.equal(document.querySelector("input")!.value, "");
});

it("lists the states for a name it does not know", async () => {
  for (const unknown of ["first-nothing", "constructor"]) {
    await open(unknown);
    assert.equal(id(), "");
    assert.deepEqual([...document.querySelectorAll("a")].map(link => link.getAttribute("href")), Object.keys(states).map(state => `/state/${state}`));
  }
});
