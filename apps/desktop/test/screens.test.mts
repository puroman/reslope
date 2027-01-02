import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { BRAND_MARK } from "@reslope/client";
import { validArguments, type Calls } from "../src/app/calls";
import type { Reason } from "../src/local/reasons";

const here = { id: "h", name: "This Mac", address: "Local library", title: "This Mac", shared: false, current: true, saved: true, here: true };
const acme = { id: "a", name: "Acme", address: "acme.example.org", account: "maya@example.org", title: "Acme", shared: false, current: true, saved: true, signedIn: true };
const base = { number: 0, servers: [acme], trouble: null, sidebar: "open", theme: "light", signingIn: null, damaged: false, mac: true };
// @ts-expect-error The types of Bun are not here
const built = await Bun.build({ entrypoints: [fileURLToPath(new URL("../src/app/page.ts", import.meta.url))], format: "iife", define: { ICONS: "noDrawings" } });
const script = await built.outputs[0].text();

/** The app's own page without a window, in a state that is made up. */
async function draw(state: object, more: Record<string, unknown> = {}) {
  const { window } = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost/" });
  // jsdom draws nothing.
  window.Element.prototype.checkVisibility = () => true;
  const heard: Record<string, (value: object) => void> = {};
  const calls: Record<string, unknown> = { state: async () => state, library: async () => ({ folder: "/library" }), ...more };
  window.reslope = new Proxy({}, { get: (_, name: string) => name.startsWith("on") ? (listener: () => void) => { heard[name] = listener; } : async (...values: unknown[]) => {
    // As the preload script and the main process do.
    if (!validArguments(name as keyof Calls, values)) throw new Error("Refused: " + name);
    return (calls[name] as ((...values: unknown[]) => unknown) | undefined)?.(...values);
  } });
  window.noDrawings = new Proxy({}, { get: () => [] });
  window.eval(script);
  await new Promise(done => setTimeout(done, 50));
  const all = (selector: string): HTMLElement[] => [...window.document.querySelectorAll(selector)];
  return { window, heard, all, text: (selector: string) => all(selector)[0]?.textContent };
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

it("names the library when it starts, and says what the first step is doing", async () => {
  const at = (more: object) => draw({ ...base, servers: [here], trouble: "here", here: { is: "starting", first: false, step: "folder", restart: 0, ...more } });
  const words = async (more: object) => { const page = await at(more); return [page.text("h1"), page.text(".steps li")]; };
  assert.deepEqual(await words({}), ["Starting your library", "Looking for the data folder"]);
  assert.deepEqual(await words({ step: "library", restart: 1 }), ["Restarting your library", "Data folder found"]);
  assert.deepEqual(await words({ first: true }), ["Setting up your library", "Creating the data folder"]);
  assert.deepEqual(await words({ first: true, step: "database" }), ["Setting up your library", "Data folder created"]);
  assert.equal((await draw({ ...base, servers: [here], trouble: "expired", here: { is: "running", since: 0 } })).text("h1"), "Sign in to your library again");
});

it("says how the command is, and lets the person change only the app's own", async () => {
  const look = async (command: object | null) => {
    const turned: unknown[] = [], note = (name: string) => async (...values: unknown[]) => { turned.push([name, ...values]); };
    const page = await draw(base, { commandLine: async () => command, turnCommandLine: note("turn"), shareCommandLine: note("share") });
    page.heard.onShow("servers" as unknown as object);
    await new Promise(done => setTimeout(done, 50));
    for (const button of page.all("[data-id=command] button")) button.click();
    return [page.text("[data-id=command] small"), turned];
  };
  assert.deepEqual(await look(null), [undefined, []]);
  assert.deepEqual(await look({ is: "off" }), ["Agents and you can run reslope in a terminal.", [["turn", true]]]);
  assert.deepEqual(await look({ is: "on", path: "/a/reslope", found: true }), ["New terminals find it at /a/reslope.", [["turn", false]]]);
  assert.deepEqual(await look({ is: "on", path: "/a/reslope", found: true, fixed: true }), ["New terminals find it at /a/reslope.", []]);
  assert.deepEqual((await look({ is: "on", path: "/a/reslope", found: false }))[1], [["share"], ["turn", false]]);
  assert.deepEqual(await look({ is: "other", path: "/b/reslope", version: "0.5.0" }), ["You have version 0.5.0 at /b/reslope already. The app leaves it as it is.", []]);
});

it("tells a session that has expired from a sign-out in Settings too", async () => {
  const page = await draw({ ...base, servers: [{ ...acme, signedIn: false, expired: true }, { ...acme, id: "b", current: false, signedIn: false }] });
  page.heard.onShow("servers" as unknown as object);
  assert.deepEqual(page.all("[data-id] small").map(({ textContent }) => textContent), ["Session expired", "Signed out"]);
});

it("goes to the next account from the round mark, and with Shift to the one before", async () => {
  const opened: string[] = [], open = async (id: string) => { opened.push(id); };
  const library = { ...here, current: false }, sam = { ...acme, id: "b", account: "sam@example.org", title: "Acme · sam@example.org", current: false };
  const page = await draw({ ...base, servers: [library, { ...acme, shared: true }, { ...sam, shared: true }] }, { open }), [mark] = page.all("#account");
  assert.deepEqual([mark.querySelectorAll("path").length, mark.title], [BRAND_MARK.length, "Next account: Acme · sam@example.org\nWith Shift: This Mac"]);
  mark.click();
  mark.dispatchEvent(new page.window.MouseEvent("click", { shiftKey: true, bubbles: true }));
  assert.deepEqual(opened, ["b", "h"]);
  // Nobody can press it when there is no other one, and before the first server it is not there.
  const alone = (await draw(base)).all("#account")[0] as HTMLButtonElement;
  assert.deepEqual([alone.disabled, alone.title], [true, ""]);
  assert.equal((await draw({ ...base, servers: [] })).all("#account").length, 0);
});

it("goes to the agents in Settings with the keyboard, also when it does not know them yet", async () => {
  let answer = (_facts: object) => {};
  const page = await draw({ ...base, servers: [here], here: { is: "running", since: 0 } }, { library: () => new Promise<object>(done => { answer = done; }) });
  const shown: (string | undefined | null)[] = [];
  page.window.Element.prototype.scrollIntoView = function (this: HTMLElement) { shown.push(this.querySelector("h2")?.textContent); };
  const settle = () => new Promise(done => setTimeout(done, 20));
  page.heard.onShow("agents" as unknown as object);
  assert.equal(page.text("h1"), "Settings");
  answer({ folder: "/library", agents: [] });
  await settle();
  assert.deepEqual([page.window.document.activeElement.textContent, shown], ["Claude Code", ["Connect an agent"]]);
  // The person can have gone on before the answer.
  const later = await draw({ ...base, servers: [here], here: { is: "running", since: 0 } }, { library: () => new Promise<object>(done => { answer = done; }) });
  later.heard.onShow("agents" as unknown as object);
  later.heard.onShow("add" as unknown as object);
  answer({ folder: "/library", agents: [] });
  await settle();
  assert.equal(later.window.document.activeElement.tagName, "INPUT");
});

it("does not bring a closed window about Get and Send back with a state from before", async () => {
  const move = { title: "Plan", versions: 1, server: "Acme", at: "link", link: { state: "same", there: true } }, covers: boolean[] = [];
  let state: object = { ...base, servers: [here], move }, closed = () => {};
  const page = await draw(state, { state: async () => state, move: () => new Promise<void>(done => { closed = done; }), cover: async (on: boolean) => { covers.push(on); } });
  page.all(".dialog button").find(button => button.ariaLabel === "Close")!.click();
  page.heard.onState({ ...base, number: 1, servers: [here], move });
  assert.deepEqual([page.all(".dialog").length, covers], [0, [true, false]]);
  // The next one opens, also when it was asked for in between.
  page.heard.onState({ ...base, number: 2, servers: [here], move: { ...move, title: "Other" } });
  state = { ...base, number: 3, servers: [here], move: { ...move, title: "Other" } };
  closed();
  await new Promise(done => setTimeout(done, 20));
  assert.match(page.text(".dialog h2")!, /Other/);
  // Also when the app gives no answer after the close.
  state = Promise.reject(new Error("No answer"));
  page.all(".dialog button").find(button => button.ariaLabel === "Close")!.click();
  closed();
  await new Promise(done => setTimeout(done, 20));
  page.heard.onState({ ...base, number: 4, servers: [here], move });
  assert.match(page.text(".dialog h2")!, /Plan|Acme/);
});

it("has the keyboard on the button that gets an artifact, also after a wait", async () => {
  const get = { title: "Plan", server: "Acme", at: "get", move: "first-get", press: { move: "first-get" } }, focused = (page: Awaited<ReturnType<typeof draw>>) => page.window.document.activeElement.textContent;
  assert.equal(focused(await draw({ ...base, move: get })), "Get to This Mac");
  const page = await draw({ ...base, move: { ...get, at: "loading" } });
  assert.equal(focused(page), "Get “Plan” to This Mac");
  page.heard.onState({ ...base, number: 1, move: get });
  assert.equal(focused(page), "Get to This Mac");
});

it("says why a Send without a server asks for one, and only then", async () => {
  const page = await draw({ ...base, servers: [here], here: { is: "running", since: 0 } });
  page.heard.onShow("add-to-send" as unknown as object);
  assert.equal(page.text("main p"), "To send an artifact, add a server first. Enter the address you use for Reslope in the browser.");
  assert.equal(page.window.document.activeElement.id, "address");
  page.heard.onShow("add" as unknown as object);
  assert.equal(page.text("main p"), "Enter the address you use for Reslope in the browser.");
});

it("says how a first Send that stopped goes on", async () => {
  const page = await draw({ ...base, servers: [here, acme], move: { title: "Plan", versions: 3, server: "Acme", at: "link", link: { there: true }, press: { move: "send" } } });
  assert.equal(page.text(".dialog .body p"), "The first transfer stopped early. Select Send to resume.");
});

it("says what is lost without a copy before the button that goes on without it", async () => {
  const page = await draw({ ...base, servers: [here], trouble: "here", here: { is: "stopped", at: Date.now(), reason: "no-copy", restarts: 0 } });
  const [, , , notice, buttons] = page.all(".card > *");
  assert.match(notice.textContent!, /Without a copy, you cannot go back/);
  assert.match(buttons.textContent!, /Open without a copy/);
});

it("names the account that is chosen when two of them are on one server", async () => {
  const places = [["a", "Studio"], ["b", "Studio"], ["c", "North"]].map(([id, server]) => ({ id, server, account: id + "@example.org", signedIn: true }));
  const page = await draw({ ...base, servers: [here, acme], move: { title: "Plan", versions: 1, at: "choose", places, press: { move: "new" } } });
  const foot = () => page.all(".dialog footer > *").map(({ textContent }) => textContent);
  assert.deepEqual(foot(), ["a@example.org", "Cancel", "Send to Studio"]);
  for (const [place, words] of [[1, ["b@example.org", "Cancel", "Send to Studio"]], [2, ["Cancel", "Send to North"]]] as const) {
    page.all(".dialog input")[place].click();
    assert.deepEqual(foot(), words);
  }
});

/** The strip over an open artifact. `presses` has each call for the reader: what, on or off, and for which page. */
async function drawReader(calls: Record<string, unknown> = {}) {
  const presses: unknown[] = [], page = await draw(base, { readerAct: async (act: string, on: boolean, _x: number, at: number) => { presses.push([act, on, at]); }, ...calls });
  let number = 0;
  const shows = (at: number, open: string | null) => page.heard.onState({ ...base, number: ++number,
    reader: { at, silent: false, said: { comments: { open: 1, unread: 0, ready: true }, share: true, word: null, open, tab: null, home: 0 } } });
  shows(1, null);
  const event = (type: string, more: object = {}) => new page.window.MouseEvent(type, { bubbles: true, detail: 1, ...more });
  return { ...page, presses, shows, event, find: (selector: string) => page.all(selector)[0], open: () => page.all(".group [aria-expanded=true]").map(({ id }) => id) };
}

it("says on each button of the reader whether it is open", async () => {
  const { shows, open } = await drawReader();
  for (const id of ["comments", "share", "more"]) {
    shows(1, id);
    assert.deepEqual(open(), [id]);
  }
});

it("sends a press to the page that it began on", async () => {
  const { shows, event, find, presses } = await drawReader();
  find("#more").dispatchEvent(event("pointerdown"));
  shows(2, null);
  find("#more").dispatchEvent(event("click"));
  // From the keyboard there is only the click.
  find("#more").dispatchEvent(event("click", { detail: 0 }));
  assert.deepEqual(presses, [["more", true, 1], ["more", true, 2]]);
});

it("gives the keyboard back to the button that was open last", async () => {
  const { heard, window } = await drawReader();
  for (const id of ["share", "comments", "more"]) {
    heard.onShow({ reader: id });
    assert.equal(window.document.activeElement.id, id);
  }
});

it("gives the keyboard to a button that was off under a question, and to the page when no button has it any more", async () => {
  const covers: boolean[] = [], { shows, heard, window } = await drawReader({ cover: async (on: boolean) => { covers.push(on); } }), now = () => window.document.activeElement.id;
  const later = () => new Promise(done => setTimeout(done, 80));
  window.document.hasFocus = () => true;
  shows(1, "dialog");
  heard.onShow({ reader: "more" });
  shows(1, null);
  await later();
  assert.deepEqual([now(), covers], ["more", []]);
  shows(1, "comments");
  await later();
  assert.deepEqual(covers, []);
  // Once, although more news comes before the page has taken it.
  shows(1, "dialog");
  shows(1, "dialog");
  shows(2, "dialog");
  await later();
  assert.deepEqual(covers, [false]);
});

it("leaves the keyboard in the strip when news comes just while a person goes there", async () => {
  const covers: boolean[] = [], { shows, heard, window } = await drawReader({ cover: async (on: boolean) => { covers.push(on); } });
  window.document.hasFocus = () => true;
  // The view has the keyboard already, and hears only after the news which button gets it.
  shows(1, "comments");
  heard.onShow("next-part" as unknown as object);
  await new Promise(done => setTimeout(done, 80));
  assert.deepEqual([window.document.activeElement.id, covers], ["sidebar", []]);
});

it("has the server and the button of the sidebar in one place each", async () => {
  const other = { ...acme, id: "b", title: "Acme · sam@example.org", current: false }, signs = async (more: object, servers: object[] = [acme, other]) => {
    const page = await draw({ ...base, servers, ...more });
    return [page.all(".switch, #account").length, page.all("#sidebar .marks > *").map(({ className }) => className), page.all("#sidebar")[0].title.split("\n").slice(1)];
  };
  assert.deepEqual(await signs({ rail: "open" }), [2, [], []]);
  assert.deepEqual(await signs({ rail: "closed", sidebar: "closed" }), [0, [], []]);
  // A closed sidebar says that something waits in it, also from the server on the screen.
  const unread = { kind: "unread", count: 2 };
  assert.deepEqual(await signs({ rail: "closed" }, [{ ...acme, unread }, other]), [0, ["dot"], ["Acme: 2 unread mentions and replies"]]);
  assert.deepEqual(await signs({ rail: "closed", updates: { is: "ready", version: "1", next: "2", on: true } }), [0, ["dot"], ["There is version 2"]]);
  assert.deepEqual(await signs({ rail: "closed" }, [{ ...acme, unread }, { ...other, signedIn: false }]).then(([, marks]) => [marks].flat().length), 1);
  assert.equal((await drawReader()).all(".switch, #account").length, 0);
});

it("lets Tab go on from the strip when the app says what is wrong with the page", async () => {
  const tab = async (more: object) => {
    const page = await draw({ ...base, ...more }), key = new page.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    page.all(".strip button:enabled").at(-1)!.focus();
    page.window.document.activeElement.dispatchEvent(key);
    return key.defaultPrevented;
  };
  assert.deepEqual([await tab({}), await tab({ trouble: "down" })], [true, false]);
});

it("closes Versions when the list of servers opens, also from the keyboard", async () => {
  const list = [{ ...acme, shared: true }, { ...acme, id: "b", account: "sam@example.org", current: false, shared: true }];
  const { heard, presses, all } = await drawReader();
  heard.onState({ ...base, servers: list, number: 9, reader: { at: 1, silent: false, said: { comments: { open: 1, unread: 0, ready: true }, share: true, word: null, open: "more", tab: null, home: 0 } } });
  heard.onShow("switch-account" as unknown as object);
  await new Promise(done => setTimeout(done, 20));
  assert.deepEqual([all(".menu").length, presses], [1, [["more", false, 1]]]);
});

it("asks before a page is left with something unfinished, and says what the person chose", async () => {
  const left: [string, boolean][] = [], { heard, text, all } = await drawReader({ leave: async (what: string, goes: boolean) => { left.push([what, goes]); } });
  heard.onShow({ what: "leave", from: ["a"] });
  assert.equal(text("#leaves"), "Leave this page?");
  all(".dialog .btn")[0].click();
  assert.deepEqual([text("#leaves"), left], [undefined, [["leave", false]]]);
  heard.onShow({ what: "leave", from: ["a"] });
  all(".dialog .btn")[1].click();
  assert.deepEqual([text("#leaves"), left], [undefined, [["leave", false], ["leave", true]]]);
});
