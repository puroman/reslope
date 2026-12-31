import assert from "node:assert/strict";
import { it } from "node:test";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { inspectPin, watchEdits, position } from "../src/pin-handoff";
import { keepsPlace } from "@reslope/contracts/page-place";

it("hands a scrolled pin to the live page without sending field contents", () => {
  const { window: page } = new JSDOM('<input type="range"><input type="color"><input value="private"><textarea>draft</textarea>', { runScripts: "outside-only" });
  page.scrollY = 712;
  const result = page.eval(inspectPin);
  assert.deepEqual(position(result), [0, 712]);
  assert.deepEqual(position(JSON.stringify(result)), [0, 712]);
  page.document.querySelector("textarea").value = "changed";
  assert.equal(position(page.eval(inspectPin)), undefined);
  page.document.querySelector("textarea").value = "draft";
  assert.deepEqual(position(page.eval(inspectPin)), [0, 712]);
  page.close();
});

it("keeps edits in rich text and checked controls", () => {
  const { window: page } = new JSDOM('<input type="checkbox"><div contenteditable>old</div>', { runScripts: "outside-only" });
  page.eval(watchEdits);
  const check = page.document.querySelector("input");
  check.checked = true;
  assert.equal(position(page.eval(inspectPin)), undefined);
  check.checked = false;
  const editor = page.document.querySelector("div");
  editor.dispatchEvent(new page.Event("beforeinput", { bubbles: true }));
  editor.textContent = "new";
  assert.equal(position(page.eval(inspectPin)), undefined);
  page.close();
});

it("accepts a scroll from the enclosing reader and ignores unrelated senders", () => {
  const { window: page } = new JSDOM("", { runScripts: "outside-only" });
  const calls: number[] = [];
  page.scrollTo = (options: { top: number }) => calls.push(options.top);
  page.ResizeObserver = class { observe() {} };
  page.eval(keepsPlace);
  for (const source of [null, page]) page.dispatchEvent(new page.MessageEvent("message", { source, data: { reslopePin: [0, 712] } }));
  assert.deepEqual(calls, [712]);
  page.close();
});
