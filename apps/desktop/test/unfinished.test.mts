import assert from "node:assert/strict";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { isUnfinished } from "../src/unfinished.ts";

/** Runs the script as a page does that listens in these ways. */
function pageWith(...listeners: ((event: Event) => void)[]) {
  const page = new EventTarget();
  for (const listener of listeners) page.addEventListener("beforeunload", listener);
  return async (script: string) => runInNewContext(script, { Event, dispatchEvent: (event: Event) => page.dispatchEvent(event) });
}

it("asks as a browser does before it leaves a page", async () => {
  assert.equal(await isUnfinished(pageWith()), false);
  assert.equal(await isUnfinished(pageWith(() => {})), false);
  assert.equal(await isUnfinished(pageWith(() => {}, event => event.preventDefault())), true);
});

it("is held up by no page", async () => {
  const from = Date.now();
  assert.equal(await isUnfinished(() => new Promise(() => {}), 50), false);
  assert.ok(Date.now() - from < 1000);
  assert.equal(await isUnfinished(() => Promise.reject(new Error("The page is gone"))), false);
  for (const answer of ["yes", 1, {}, null]) assert.equal(await isUnfinished(async () => answer), false);
});
