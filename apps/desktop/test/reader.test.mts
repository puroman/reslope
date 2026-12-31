import assert from "node:assert/strict";
import { it } from "node:test";
import { createReader, readReader, scripts } from "../src/reader.ts";

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const idle = { comments: { open: 7, unread: 4, ready: true }, share: true, word: null, open: null, tab: null, home: 0 };

it("takes a whole state in known words and numbers, and nothing else", () => {
  const read = (more: object) => readReader(JSON.stringify({ ...idle, ...more }));
  for (const good of [{}, { comments: null }, { comments: { open: null, unread: 0, ready: false } }, { word: "older" }, { open: "dialog" }, { open: "more", tab: { left: -3.5, width: 274 } }, { tab: { left: 4, width: 274, gone: 1798500000000 } }, { home: 9 }]) assert.deepEqual(read(good), { ...idle, ...good });
  assert.deepEqual([read({ more: true }), read({ more: false }), read({ more: "no" })], [idle, { ...idle, more: false }, null]);
  assert.deepEqual(read({ text: "Sign in again", comments: { ...idle.comments, text: "x" } }), idle, "What the app does not know is left out");
  assert.deepEqual([read({ title: "Q4\n\u202eplan " }), read({ title: "" }), read({ title: 4 }), read({ title: "x".repeat(201) })], [{ title: "Q4 plan", ...idle }, idle, null, null], "The name is one short line");
  for (const bad of [{ comments: 1 }, { comments: { open: "7", unread: 4, ready: true } }, { comments: { open: 7, unread: -1, ready: true } }, { comments: { open: 7, unread: 0.5, ready: true } }, { comments: { open: 7, unread: 4 } }, { comments: undefined },
    { share: "yes" }, { word: "Your session has ended" }, { word: undefined }, { open: "all" }, { open: ["more"] }, { tab: { left: 0 } }, { tab: { left: 0, width: 0 } }, { tab: { left: "0;color:red", width: 9 } }, { tab: { left: 1e9, width: 9 } }, { tab: { left: 0, width: 9, gone: "soon" } }, { home: null }, { home: 1.5 }]) assert.equal(read(bad), null, JSON.stringify(bad));
  for (const answer of [undefined, null, idle, "", "null", "1", "[]", "{", '"more"', JSON.stringify({ ...idle, more: "x".repeat(2000) })]) assert.equal(readReader(answer), null);
});

it("gives the page an act as values only", () => {
  const heard: unknown[] = [], page = { style: { setProperty: (...what: string[]) => heard.push(what) } };
  new Function("document", "dispatchEvent", "CustomEvent", scripts.act("more", true, 120.5, `red"); alert("`))({ documentElement: page }, (event: { detail: unknown }) => heard.push(event.detail), class { detail; constructor(_name: string, { detail }: { detail: unknown }) { this.detail = detail; } });
  assert.deepEqual(heard, [["--reader-tab", `red"); alert("`], { act: "more", on: true, x: 120.5 }]);
});

it("keeps what a page has said when it does not answer any more, and says that it is silent", async () => {
  let answer: ((text: string) => void) | undefined, change: (() => void) | undefined, homes = 0;
  const seen: unknown[] = [];
  const reader = createReader(script => new Promise(done => {
    if (script === scripts.read) answer = done;
    else change = () => done(undefined);
  }), () => seen.push([reader.state()?.open, reader.silent()]), () => homes++, { patience: 30, rest: 1 });
  reader.watch(true);
  reader.page(true);
  await pause(1);
  answer!(JSON.stringify({ ...idle, open: "more" }));
  await pause(1);
  change!();
  await pause(60);
  assert.deepEqual(seen, [["more", false], ["more", true]]);
  // It answers after all, and gives the keyboard back.
  answer!(JSON.stringify({ ...idle, home: 1 }));
  await pause(1);
  assert.deepEqual([seen.at(-1), homes], [[null, false], 1]);
  reader.page(false);
  assert.deepEqual([reader.state(), reader.silent()], [null, false]);
  assert.equal(await reader.press("more", true, 0, ""), false, "There is no page to press in");
});

it("knows what closed last when the page gives the keyboard back", async () => {
  let answer: ((text: string) => void) | undefined, change: (() => void) | undefined;
  const homes: string[] = [];
  const reader = createReader(script => new Promise(done => {
    if (script === scripts.read) answer = done;
    else change = () => done(undefined);
  }), () => {}, from => homes.push(from), { rest: 1 });
  reader.watch(true);
  reader.page(true);
  await pause(1);
  // Share closes over the comments, which stay open and keep the keyboard, and then close too. A question comes from the menu. At last, More opens before the app has heard that Share has closed.
  for (const [open, home] of [["comments", 0], ["share", 0], ["comments", 1], [null, 2], ["more", 2], ["dialog", 2], [null, 2], [null, 3], ["share", 3], ["more", 4]] as const) {
    answer!(JSON.stringify({ ...idle, open, home }));
    await pause(1);
    change!();
    await pause(5);
  }
  assert.deepEqual(homes, ["comments", "more"]);
});
