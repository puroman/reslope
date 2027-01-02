/**
 * From the root after build:archive, with the same PostgreSQL and display as test:electron:
 *   bun apps/desktop/test/tour.mts /tmp/pictures
 * Use an empty output directory. On Linux run under xvfb. Each sheet has three sizes
 * across and light 100%, light 200%, dark 100%, dark 200% down.
 *
 * Start, sign in twice and switch through the real app. Then replay renderer states
 * through test/app.mjs so that even a transient screen stays up for the full matrix.
 * The app's own view has no Zoom command. Its 200% rows use Electron's zoomFactor.
 * Mac-only rows on Linux exercise the renderer, not the operating system.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { build } from "../build.mjs";
import { openProgram, type App } from "../parts/open-app.mts";
import { quietElectron } from "../parts/quiet-electron.mts";
import { createAccess } from "../src/agents/access";
import { names } from "../src/agents/names";
import type { Account, LibraryFacts, Offer, Show, State } from "../src/app/calls";
import type { MoveView, Problem } from "../src/links/moves";
import { reasons } from "../src/local/reasons";
import { scripts } from "../src/sidebar";
import type { SigningIn } from "../src/sign-in/flow";
import { strip } from "../src/stage";
import { smallest } from "../src/window-place";
import { startReslope } from "./reslope.mts";

const only = process.argv.slice(3);
const out = resolve(process.argv[2] || "desktop-tour"), sheets = join(out, "sheets");
mkdirSync(out, { recursive: true });
assert.equal(readdirSync(out).length, 0, "Choose an empty directory for the pictures");
mkdirSync(sheets);
function room() {
  const { bavail, bsize } = statfsSync(out);
  assert(bavail * bsize >= 10 * 1024 ** 3, "Less than 10 GiB free");
}
const sizes = [[1280, 800], [900, 600], [smallest.width, smallest.height]];
const mac = process.platform === "darwin", at = Date.UTC(2025, 2, 18, 14, 15);
const name = "Studio", address = "studio.example.test", account = "alex@team.example.test";
const long = "International Research and Development Operations Europe";
const email = "alexandra.montgomery@international-research.example.test";
const studio: Account = { id: "a", name, address, account, title: name, shared: false, signedIn: true, saved: true, current: true };
const pair = [account, "sam@team.example.test"].map((account, i) => ({
  ...studio, shared: true, account, title: name + " · " + account, id: String(i), current: !i,
}));
const eight: Account[] = Array.from({ length: 8 }, (_, i) => {
  const address = i < 2 ? "studio.example.test" : "research.example.test/teams/operations-" + i;
  const name = i < 2 ? "Studio" : long;
  const account = i ? email.replace("test", "test" + i) : email;
  return { ...studio, id: String(i), current: !i, name, address, account, shared: i < 2,
    title: name + " · " + (i < 2 ? account : address), signedIn: i !== 1 && i !== 6, expired: i === 1,
    unread: i === 2 ? { count: 30, more: true } : i === 3 ? { count: 1, more: false } : undefined };
});
const local = (apple = mac): Account => {
  const name = apple ? "This Mac" : "This computer";
  return { id: "this-computer", name, title: name, address: "Local library", current: true, shared: false, saved: true, here: true };
};
const folder = mac ? "~/Library/Application Support/Reslope/library" : "~/.config/Reslope/library";
const access = createAccess({ library: folder.replace("~", mac ? "/Users/alex" : "/home/alex"), name: mac ? "reslope-this-mac" : "reslope-this-computer",
  command: ["/usr/bin/env", "DO_NOT_TRACK=1", "/opt/Reslope/bin/bun", "--no-env-file", "--config=/dev/null", "--tsconfig-override=/dev/null", "/opt/Reslope/server/app/local/agent-bridge.mjs"],
  say() {}, async ask() { throw new Error("The tour only formats commands"); } });
const facts: LibraryFacts = { folder, used: 780e6, free: 35e9, agents: [], login: mac ? "off" : undefined };
const running: Partial<State> = { servers: [local()], here: { is: "running", since: at } };
const live: Partial<State> = { servers: [studio], sidebar: "open" };
const blank: State = { number: 0, servers: [], theme: "system", sidebar: null, trouble: null, signingIn: null, damaged: false, mac };
type Check = { problem: string; address: string; release?: string; status?: number } | "hold";
interface Stop {
  id: string;
  state?: Partial<State>;
  screen?: Show;
  facts?: LibraryFacts;
  check?: Check;
  offer?: Offer;
  click?: string;
  scroll?: string;
  expect?: string;
  input?: string;
  reduced?: boolean;
  keys?: string[];
}
const stops: Stop[] = [];
function add(id: string, state: Partial<State>, options: Omit<Stop, "id" | "state"> = {}) {
  assert(!stops.some(stop => stop.id === id), id);
  if (!only.length || only.some(prefix => id.startsWith(prefix))) stops.push({ id, state, ...options });
}
add("welcome", { servers: [{ ...local(), current: false }], here: { is: "off" } });
add("welcome-remote", {});
add("welcome-damaged", { damaged: true });
add("welcome-local-damaged", { damaged: true, servers: [{ ...local(), current: false }], here: { is: "off" } });
add("add-address", {}, { screen: "add" });
add("add-to-send", { servers: [local()], here: { is: "running", since: at } }, { screen: "add-to-send" });
add("add-blur", {}, { screen: "add", keys: ["Tab"] });
add("add-empty", {}, { screen: "add", keys: ["Enter"] });
add("add-http-edit", {}, { screen: "add", input: "http://studio.example.test", expect: "#allow",
  keys: ["Shift+Tab", "ControlOrMeta+a", ..."team.example.test"] });
add("add-http-allowed", {}, { screen: "add", input: "http://studio.example.test", expect: "#allow", keys: ["Space"] });
for (const [id, input, check] of [
  ["wrong", "not an address"], ["http", "http://studio.example.test"],
  ["checking", address, "hold"], ["unreachable", address, { problem: "unreachable", address }],
  ["old", address, { problem: "old", address, release: "0.2.4" }], ["new", address, { problem: "new", address }],
  ["moved", address, { problem: "moved", address }], ["other", address, { problem: "other", address }],
  ["error", address, { problem: "unreachable", address, status: 503 }],
  ["unsaved", address, { problem: "unsaved", address }],
] as const) add("add-" + id, {}, { screen: "add", input, check, expect: check === "hold" ? ".spin" : ".msg" });

const session: SigningIn = { name, address, step: "waiting", isNew: true };
for (const step of ["starting", "waiting", "finishing", "done", "declined", "expired", "timed-out", "wrong-account", "already-signed-in",
  "offline", "busy", "too-old", "too-new", "unsaved", "storage", "off"] as const) {
  const signingIn = { ...session, step, account, expected: step === "wrong-account" ? email : undefined,
    there: step === "already-signed-in" ? { id: "a", ended: false } : undefined, release: step === "too-old" ? "0.2.4" : "0.4.0" };
  add("sign-" + step, { signingIn, servers: step === "done" ? [studio] : [] }, { screen: "sign-in" });
}
for (const [id, extra] of Object.entries({
  another: { another: true }, returning: { expected: email }, duplicate: { step: "already-signed-in", account, there: { id: "a", ended: true } },
  error: { step: "offline", status: 503 }, long: { name: long, step: "done", account: email },
} as const)) add("sign-" + id, { ...live, signingIn: { ...session, isNew: false, ...extra } }, { screen: "sign-in" });
for (const copy of ["ok", "expired"])
  add("sign-copy-" + copy, { signingIn: session }, { screen: "sign-in", click: ".acts .ghost", expect: ".toast" });
add("sign-prompt", live, { screen: "sign-in" });
add("sign-reduced", { signingIn: session }, { screen: "sign-in", reduced: true });
for (const trouble of ["loading", "down", "ended", "signed-out", "expired", "busy", "too-old", "too-new", "storage"] as const)
  add("server-" + trouble, { servers: [{ ...studio, signedIn: trouble !== "signed-out" && trouble !== "expired" }], trouble });
add("server-error", { servers: [studio], trouble: "down", status: 503 });
add("server-busy-retry", { servers: [studio], trouble: "busy", busyUntil: 1 });
add("server-loading-reduced", { servers: [studio], trouble: "loading" }, { reduced: true });
add("strip", { servers: eight, sidebar: "open", updates: { version: "0.4.0", is: "found", next: "0.4.1", on: true } });
add("strip-reader", { servers: pair, color: "#2456c8", reader: { at: 1, silent: false, said: { comments: { open: 3, unread: 1, ready: true }, share: true, word: "draft", open: null, tab: null, home: 0 } } }, { expect: "#share" });
add("strip-local", { servers: [local(), { ...studio, current: false }], here: { is: "running", since: at }, sidebar: "closed" }, { expect: ".switch" });
// The sidebar of the library under the app's first two rows, and without it the button in the page's own bar.
for (const rail of ["open", "closed"] as const) {
  const there = { servers: pair, sidebar: rail, rail };
  add("sidebar-" + rail, there, { expect: "#sidebar" });
  add("sidebar-" + rail + "-news", { ...there, servers: eight, updates: { version: "0.4.0", is: "found", next: "0.4.1", on: true } }, { expect: "#sidebar" });
  add("sidebar-" + rail + "-local", { ...there, ...running }, { expect: "#sidebar" });
  add("sidebar-" + rail + "-loading", { ...there, trouble: "loading" });
}
add("sidebar-open-menu", { servers: eight, sidebar: "open", rail: "open" }, { click: ".switch", expect: ".menu" });
for (const servers of [[studio], pair, eight]) {
  add("switch-" + servers.length, { servers, sidebar: "open" }, { click: ".switch", expect: ".menu" });
  add("settings-" + servers.length, { servers }, { screen: "servers" });
}
add("settings-empty", {}, { screen: "servers" });
add("settings-guest", { servers: [{ ...studio, signedIn: undefined, account: undefined, saved: false }] }, { screen: "servers" });
for (const [id, click] of [["remove", ".row .icon"], ["sign-out", ".row .ghost:not(.icon)"]])
  add("confirm-" + id, { servers: eight }, { screen: "servers", click, expect: ".dialog" });
add("confirm-reload", live, { screen: { what: "reload", from: ["0"] }, expect: "#leaves" });
add("confirm-quit", { servers: eight }, { screen: { what: "quit", from: ["0", "1", "2"] }, expect: "#leaves" });
add("confirm-only", { servers: [studio] }, { screen: "servers", click: ".row .icon", expect: ".dialog" });
for (const [id, accounts] of [["unknown", []], ["choose", ["0", "1"]]] as const) {
  add("link-" + id, { servers: eight }, { offer: { server: "https://" + address, address: "https://" + address + "/s/plan", accounts: [...accounts] }, expect: id === "unknown" ? "#address" : "#opens" });
}

function library(id: string, here: State["here"], info = facts) {
  const state = { servers: [local(), { ...studio, current: false }], here };
  add("library-" + id, { ...state, trouble: "here" }, { facts: info });
  add("settings-" + id, state, { screen: "servers", facts: info });
}
for (const step of ["folder", "database", "library"] as const) {
  for (const first of [true, false]) library((first ? "setup-" : "start-") + step, { is: "starting", step, restart: 0, first }, first ? {} : facts);
}
library("copy", { is: "starting", first: false, step: "copy", restart: 0 });
library("restart", { is: "starting", first: false, step: "library", restart: 2 });
for (const slow of ["start", "stop"] as const) library("slow-" + slow, { is: "starting", first: false, step: "library", restart: 0, slow });
for (const reason of Object.keys(reasons) as (keyof typeof reasons)[]) {
  library(reason, { is: "stopped", at, reason, restarts: reason === "failed" ? 3 : 0, before: reason === "put-back" ? "0.3.12" : undefined },
    { ...facts, free: reason === "disk-full" ? 0 : reason === "no-room" ? 48e6 : facts.free });
}
library("restore", { is: "stopped", at, reason: "failed", before: "0.3.12", restarts: 3 });
for (const trouble of ["expired", "down", "ended"] as const) add("library-" + trouble, { ...running, trouble });
add("settings-login-disabled", { mac: true, servers: [{ ...local(true), current: false }], here: { is: "off" } },
  { screen: "servers", facts: { login: "off" }, scroll: "[data-id=login]" });
add("settings-fresh", { ...running, here: { is: "off" } }, { screen: "servers", facts: {} });
add("settings-off", { ...running, here: { is: "off" } }, { screen: "servers", facts });
add("settings-running", running, { screen: "servers", facts });
for (const login of ["off", "approval", "on", "refused"] as const) add("login-" + login, { ...running, mac: true, servers: [local(true)] },
  { screen: "servers", facts: { ...facts, folder: "~/Library/Application Support/Reslope/library", login: login === "refused" ? "off" : login },
    click: login === "refused" ? ".sw" : undefined, scroll: "[data-id=login]" });
for (const agent of names) {
  const click = ".seg button:nth-child(" + (names.indexOf(agent) + 1) + ")";
  const agents = names.map(agent => ({ agent, text: access.textFor(agent), since: at, used: agent === "claude" ? at + 10000 : undefined }));
  add("agent-" + agent, running, { screen: "servers", facts, click, scroll: ".seg" });
  add("agent-connected-" + agent, running, { screen: "servers", facts: { ...facts, agents }, click, scroll: ".code" });
}
add("agent-wait", running, { screen: "servers", facts: { ...facts, agents: names.map(agent => ({ agent, text: access.textFor(agent), since: at })) },
  click: "[data-id=agent-claude] button", expect: ".row .spin", scroll: "[data-id=agent-claude]" });
add("agent-connect-failed", running, { screen: "servers", facts, click: ".seg + .acts button", expect: ".toast", scroll: ".seg" });
add("agent-disconnect-failed", running, { screen: "servers", facts: { ...facts, agents: [{ agent: "claude", text: access.textFor("claude") }] },
  click: "[data-id=agent-claude] button", expect: ".toast", scroll: ".seg" });
for (const is of ["unknown", "looking", "newest", "silent", "loading", "failed", "ready", "found"] as const) {
  const apple = mac || ["loading", "failed", "ready"].includes(is);
  add("updates-" + is, { mac: apple, here: { is: "off" }, servers: [{ ...local(apple), current: false }], updates: { on: is !== "unknown", version: "0.4.0", is, next: "0.4.1", at } },
    { screen: "servers", scroll: "[data-id=version]" });
}

add("switch-local", { servers: [{ ...local(), current: false }, ...pair], here: { is: "off" } },
  { click: ".switch", expect: ".menu" });
add("switch-stopped", { servers: [{ ...local(), current: false }, studio], here: { is: "stopped", at, reason: "in-use", restarts: 0 } },
  { click: ".switch", expect: ".menu" });
add("settings-mac-downloads", { mac: true, updates: { is: "found", version: "0.4.0", next: "0.4.1", on: true } },
  { screen: "servers", scroll: "[data-id=version]" });
const artifact = { title: "Autumn plan", versions: 4, server: name, account, place: "a" };
const places = [studio, ...eight.slice(1, 3)].map(({ id, name: server, account, signedIn }) => ({ id, server, account: account!, signedIn: !!signedIn }));
function move(id: string, view: Partial<MoveView> & Pick<MoveView, "at">, reduced = false) {
  const remote = view.onServer ?? view.move === "first-get";
  add("move-" + id, { ...running, servers: [{ ...local(), current: !remote }, { ...studio, current: remote }],
    move: { ...artifact, ...view, onServer: remote } }, { expect: "#moves", reduced });
}
move("loading", { at: "loading", title: "", server: "" });
move("choose", { at: "choose", places, press: { move: "new" } });
add("move-radio-key", { ...running, move: { ...artifact, at: "choose", places, press: { move: "new" } } },
  { expect: "#moves", keys: ["Tab", "ArrowDown"] });
move("none", { at: "choose", places: [] });
move("signed-out", { at: "choose", places: [places[1]], press: { move: "new" } });
move("equal", { at: "choose", places: [address, "studio.example.org"].map((host, id) => ({ ...places[0], id: String(id), server: name + " · " + host })), press: { move: "new" } });
move("links-equal", { at: "links", server: "", links: pair.map(({ account }) => ({ server: name, account, state: "same" })) });
move("links", { at: "links", server: "", more: true, links: [{ server: name, state: "same" }, { server: long, state: "both-changed" }] });
move("first-get", { at: "get", move: "first-get", press: { move: "first-get" } });
move("first-stopped", { at: "get", move: "first-get", ending: { is: "stopped", n: 0, total: 1, first: true } });
const changed = { here: { at }, there: { at: at + 3600000, by: "Sam" } };
const conflict = { state: "both-changed", there: true, notSent: 2, maySend: true, checkedAt: at } as const;
const choice = { move: "take", state: conflict.state, seen: "v3" } as const;
for (const state of ["same", "not-sent", "newer-there", "gone-there", "both-changed", "unknown-here"] as const) {
  move(state, { at: "link", ...changed, link: { ...conflict, state }, press: { ...choice, state }, more: true });
}
move("long", { at: "link", title: "Quarterly planning and international operations review for the next financial year", server: long,
  ...changed, link: conflict, press: choice });
move("read-only", { at: "link", ...changed, link: { ...conflict, maySend: false }, press: choice });
move("comparing", { at: "link", link: conflict, comparing: true });
move("partial", { at: "link", link: { there: false } });
move("not-there", { at: "link", link: { there: false, state: "not-sent" } });
move("stopped", { at: "link", link: { ...conflict, state: "not-sent" }, move: "send", ending: { is: "stopped", first: true, n: 2, total: 4 } });
move("taken", { at: "link", link: { there: true, state: "same" }, move: "take", ending: { is: "taken", title: "Autumn plan (my copy)" } });
move("got", { at: "link", link: { there: true, state: "same" }, move: "get", ending: { is: "got" } });
for (const is of ["moved-on", "changed-here", "newer-here", "back"] as const)
  move(is, { at: "link", ...changed, link: conflict, press: choice, ending: { is } });
for (const why of ["offline", "busy", "signed-out"] as const) {
  move("away-" + why, { at: "problem", title: "", move: "first-get", ending: { is: "away", why } });
  move("unchecked-" + why, { at: "link", ...changed, link: { ...conflict, notChecked: why } });
}
const refused = { is: "refused", first: false, nothing: true, reason: "The upload is larger than the server allows." } as const;
const large = { is: "too-large", name: "Autumn plan.docx", size: 32e6, limit: 25e6 } as const;
for (const action of ["new", "first-get", "get", "send", "keep", "take"] as const) {
  const send = action === "new" || action === "send" || action === "keep";
  const press = action === "keep" || action === "take" ? choice : { move: action };
  const problem = (suffix: string, ending: Problem) => move(action + "-" + suffix, { at: "problem", move: action, press, ending });
  move("running-" + action, { at: "run", move: action, n: send ? 2 : 1, total: send ? 4 : action === "take" ? 2 : 1 });
  problem("refused", { ...refused, first: action === "new" });
  problem("failed", { is: "failed" });
  if (action !== "get" && action !== "send" && action !== "keep") problem("large", large);
  if (send) {
    problem("skip", { ...refused, first: action === "new", nothing: false, version: 2, skip: { id: "v2" } });
    problem("newest", { ...refused, first: action === "new", version: 4, nothing: false, skip: "newest" });
  }
}
move("take-second", { at: "run", move: "take", n: 2, total: 2 });
move("reduced", { at: "run", move: "get" }, true);
move("large-skip", { at: "problem", move: "new", ending: { ...large, skip: { id: "v1" } } });
move("unconfirmed", { at: "problem", move: "new", ending: { ...refused, first: true, nothing: false } });
for (const is of ["other-account", "other-gets", "linked-elsewhere", "gone", "unsure", "file", "library"] as const)
  move(is, { at: "problem", title: "", move: "first-get", ending: is === "other-account" || is === "other-gets" ? { is, account: email } : { is } });
move("quota", { at: "problem", move: "send", ending: { ...refused, reason: "Insufficient space", version: 3 } });
move("skip-again", { at: "problem", move: "new", ending: { ...large, version: 2, skip: { id: "v2" } } });
move("large-newest", { at: "problem", move: "new", ending: { ...large, skip: "newest" } });
move("take-unsure", { at: "problem", move: "take", press: choice, ending: { is: "unsure" } });
move("get-unsure", { at: "problem", move: "get", ending: { is: "unsure" } });
move("missing-account", { at: "problem", title: "", move: "first-get", ending: { is: "other-account" } });

/** Extra fixtures for answers not in State. Only the first view (the shell) receives
 * them. No page gets a new bridge method. The ordinary run uses the real handlers. */
function launcher(profile: string) {
  const file = join(profile, "tour.mjs");
  writeFileSync(file, `
    import { app, BaseWindow, BrowserWindow } from "electron";
    app.once("web-contents-created", (_, view) => {
      const main = BaseWindow.getAllWindows()[0];
      let fixtures = {}, returned, release;
      view.once("did-finish-load", () => view.insertCSS("input { caret-color: transparent !important; }"));
      const handle = view.ipc.handle.bind(view.ipc);
      view.ipc.handle = (name, answer) => handle(name, (...args) => {
        if (name === "copyAddress" && fixtures.copy) return fixtures.copy === "ok";
        if (name === "library" && fixtures.facts) return fixtures.facts;
        if (fixtures.wait && name === "disconnectAgent") return new Promise(done => { release = done; });
        if (fixtures.failAgent && (name === "connectAgent" || name === "disconnectAgent")) throw new Error("Library offline");
        if (name === "check" && fixtures.check) return fixtures.check === "hold" ? new Promise(() => {}) : fixtures.check;
        return answer(...args);
      });
      // The states are not those of the app behind them, so the tour says where the two views are. The app's own one always has the whole window.
      const move = new Map();
      function place(where) {
        const { width, height } = main.getContentBounds();
        for (const child of main.contentView.children) {
          if (!move.has(child)) {
            move.set(child, child.setBounds.bind(child));
            child.setBounds = () => {};
          }
          const y = where === "below" && child.webContents !== view ? ${strip} : 0;
          move.get(child)({ x: 0, y, width, height: height - y });
        }
      }
      const send = view.send.bind(view);
      view.send = (channel, value, ...rest) => {
        if (channel === "show" && value?.tour) {
          if (value.returned) {
            returned = new BrowserWindow({ show: true, focusable: false, frame: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
            return void returned.loadFile(${JSON.stringify(join(import.meta.dirname, "../dist/app/returned.html"))});
          }
          if (value.zoom) {
            main.setSize(value.width, value.height);
            for (const child of main.contentView.children) child.webContents.setZoomFactor(value.zoom);
            place("below");
            returned.setContentSize(value.width, value.height);
            returned.webContents.setZoomFactor(value.zoom);
          }
          if (value.page) return place(value.page);
          if (value.own) return view.setZoomFactor(value.own);
          if (value.offer) return send("link", value.offer);
          release?.();
          release = undefined;
          fixtures = value;
          return;
        }
        return send(channel, value, ...rest);
      };
    });
    await import(${JSON.stringify(join(import.meta.dirname, "app.mjs"))});
  `);
  return file;
}

async function until(check: () => Promise<unknown>, what: string) {
  for (const end = performance.now() + 30000; !await check(); await pause(15)) assert(performance.now() < end, what);
}
async function accounts(app: App, page: Page, server: Awaited<ReturnType<typeof startReslope>>) {
  const opened: string[] = [];
  app.on("message", (m: { opened?: string }) => { if (m.opened) opened.push(m.opened); });
  const front = async () => (await app.ask<number[]>("order")).at(-1);
  const modifier = mac ? "meta" : "control";
  const ready = async (view: number) => await front() === view && await app.ask("run", view, "!!document.querySelector('.app-shell')").catch(() => false);
  for (const [i, who] of (["owner", "collaborator"] as const).entries()) {
    if (!i) {
      await app.ask("menu", "File", "Add server…");
      await page.locator("#address").fill(server.address);
      await page.keyboard.press("Enter");
    } else {
      await app.ask("key", 1, ",", [modifier]);
      await page.locator("button[aria-label^='Add account on']").click();
    }
    await until(async () => opened.length > i, "The browser did not open");
    const callback = await server.browser(who).approve(opened[i]);
    assert.equal((await fetch(callback)).status, 200);
    await page.getByRole("button", { name: "Open Reslope", exact: true }).click();
    await until(() => ready(i + 1), "The feed did not open for " + who);
  }
  const switches = [];
  for (const view of [1, 2, 1, 2, 1]) {
    const start = performance.now();
    await app.ask("key", 3 - view, String(view), [modifier]);
    await until(() => ready(view), "The other account never came forward");
    await app.ask("run", view, "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
    switches.push(Math.round(performance.now() - start));
  }
  await app.ask("key", 1, "F6");
  await page.locator(".switch:focus").waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".menu").waitFor();
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await page.keyboard.press("F6");
  return switches;
}

const frame = (page: Page) => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
/** Identity comes from Chromium's accessibility tree, not the label we expect.
 * Report visibility separately from :focus-visible (a ring can be under a dialog). */
async function keyboard(page: Page) {
  const session = await page.context().newCDPSession(page);
  async function focus() {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const node = nodes.findLast(n => n.properties?.some(p => p.name === "focused" && p.value.value));
    const geometry = await page.evaluate(() => {
      const el = document.activeElement!;
      const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
      const visible = el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      const ring = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      return { tag: el.tagName, visible, ring, visibleFocus: visible && ring, focusVisible: el.matches(":focus-visible") };
    });
    return { id: node?.backendDOMNodeId, name: node?.name?.value, role: node?.role?.value, ...geometry };
  }
  try {
    const initial = await focus(), tabs = [], arrows = [];
    if (await page.locator(".menu").count()) {
      const count = await page.locator(".menu button").count();
      for (let i = 0; i < count; i++) {
        await page.keyboard.press("ArrowDown");
        arrows.push(await focus());
      }
    }
    const seen = new Set<number | undefined>();
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      const next = await focus();
      if (seen.has(next.id)) break;
      tabs.push(next);
      seen.add(next.id);
    }
    await page.keyboard.press("Shift+Tab");
    return { initial, arrows, tabs, backwards: await focus() };
  } finally { await session.detach(); }
}

async function show(app: App, page: Page, stop: Stop, theme: "light" | "dark", zoom: number) {
  const { state, screen, offer, check, facts, input, click, scroll, reduced } = stop;
  await page.emulateMedia({ colorScheme: theme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await app.ask("show", null);
  // A question about Get and Send that has just closed: until the app has confirmed it, no state brings one back.
  await app.ask("run", 0, "reslope.state().then(() => reslope.state()).then(() => reslope.state()).then(() => true)");
  await app.ask("show", { tour: true, check, wait: stop.id === "agent-wait", copy: stop.id.split("sign-copy-")[1], facts: facts ?? {}, failAgent: stop.id.startsWith("agent-") && stop.id.endsWith("-failed") });
  // Keep background unread checks from replacing a fixture. The same number is
  // accepted again, and the profile is discarded after the tour.
  // Over the library the app's own view keeps its size, and draws its rows as large as the page is.
  await app.ask("show", { tour: true, own: state?.rail ? 1 : zoom });
  await app.ask("sendState", { ...blank, busyUntil: Date.now() + 90000, ...state, ...state?.rail && { zoom }, theme }, 1_000_000);
  if (screen) await app.ask("show", screen);
  if (offer) await app.ask("show", { tour: true, offer });
  await app.ask("focus", 0);
  if (input) {
    await page.locator("#address").fill(input);
    await page.keyboard.press("Enter");
  }
  if (screen === "servers" && facts?.folder) await page.locator("[data-id=folder]").waitFor({ state: "attached" });
  if (click) await page.locator(click).first().evaluate((el: HTMLElement) => el.click());
  const expect = stop.expect ?? (screen === "servers" ? ".page" : state?.trouble === "loading" ? ".wait" : stop.id === "strip" ? "#news" : "main h1");
  await page.locator(expect).first().waitFor({ state: "attached" });
  for (const key of stop.keys ?? []) await page.keyboard.press(key);
  if (stop.id === "login-refused") await page.getByText(/has not allowed/).waitFor();
  if (scroll) await page.locator(scroll).first().evaluate(el => el.scrollIntoView({ block: "center" }));
  if (state?.trouble === "loading") await pause(350);
  await frame(page);
}

async function watch(page: Page) {
  await page.evaluate(() => {
    const shifts: object[] = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) shifts.push(entry.toJSON());
    }).observe({ type: "layout-shift", buffered: true });
    Object.assign(window, { takeShifts: () => shifts.splice(0) });
  });
}
async function layout(page: Page) {
  return page.evaluate(() => {
    const { takeShifts } = window as Window & { takeShifts?: () => object[] };
    const overflow = [...document.querySelectorAll<HTMLElement>("main, .scroll, .dialog, .body, .row, .menu, .btn, .seg, .field, .switch > *, .main > *")]
      .filter(el => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
      .map(el => ({ element: el.className || el.tagName, excess: el.scrollWidth - el.clientWidth, text: el.innerText.slice(0, 70) }));
    const boxes = [...document.querySelectorAll<HTMLElement>(".center, .card, .scroll, .clip, .dialog, .body, .menu, .dialog footer")].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { element: el.className, x, y, width, height, scrollHeight: el.scrollHeight, top: el.scrollTop };
    });
    return { width: innerWidth, height: innerHeight, scale: devicePixelRatio, shifts: takeShifts?.(), overflow, boxes,
      animations: document.getAnimations().map(animation => animation.id || animation.constructor.name) };
  });
}

const variants = (["light", "dark"] as const).flatMap(theme => [1, 2].flatMap(zoom => sizes.map(([width, height]) =>
  ({ theme, zoom, width, height, label: theme + "-" + width + "x" + height + "-" + zoom * 100 }))));
const file = (id: string, label: string) => join(out, id + "-" + label + ".png");
const report: Record<string, unknown> = {};
const save = () => writeFileSync(join(out, "measurements.json"), JSON.stringify(report, null, 2));

/** The whole compositor surface. A CSS-pixel clip cuts off the bottom and right at 200%. */
async function camera(page: Page, transparent = false) {
  const session = await page.context().newCDPSession(page);
  if (transparent) await session.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  return async () => Buffer.from((await session.send("Page.captureScreenshot", { optimizeForSpeed: true })).data, "base64");
}

/** How the library stands behind the app's own view: below the strip, or at the top of the window with its sidebar open or closed. */
type Behind = "below" | "open" | "closed";
async function behindIt(app: App, feed: Page, way: Behind, zoom: number) {
  await app.ask("run", 1, scripts.stand(way === "below" ? way : "top", zoom));
  const sidebar = way === "closed" ? way : "open", is = () => feed.evaluate(() => document.documentElement.dataset.sidebar);
  // A narrow window closes it by itself.
  await frame(feed);
  if (await is() !== sidebar) await feed.evaluate(() => void dispatchEvent(new Event("reslope:toggle-sidebar")));
  await until(async () => await is() === sidebar, "The sidebar of the library is not " + sidebar);
  await feed.evaluate(() => Promise.allSettled(document.getAnimations().filter(({ effect }) => effect?.getTiming().iterations !== Infinity).map(({ finished }) => finished)).then(() => true));
  await frame(feed);
}

async function pictures(app: App, page: Page, server: Awaited<ReturnType<typeof startReslope>>) {
  // Exercise the real Add check. A 429 here takes a different path from
  // a 429 while opening a session or moving a version.
  server.answerInstead((path, response) => {
    if (path !== "/api/busy/api/v1/instance") return false;
    response.writeHead(429, { "retry-after": "90" }).end("{}");
    return true;
  });
  add("add-busy", {}, { screen: "add", input: server.address + "/api/busy", expect: ".msg" });
  const context = page.context();
  // Both accounts have the same URL. Only the first view is in front.
  await app.ask("run", 1, "void (window.tourFeed = true)");
  let feed: Page | undefined;
  for (const candidate of context.browser()!.contexts().flatMap(c => c.pages())) {
    if (candidate.url().startsWith(server.address) && await candidate.evaluate(() => "tourFeed" in window)) feed = candidate;
  }
  assert(feed, "No signed-in page for the background");
  await app.ask("show", { tour: true, returned: true });
  const returned = () => context.browser()!.contexts().flatMap(c => c.pages()).find(p => p.url().endsWith("/returned.html"));
  await until(async () => returned(), "The browser return page did not load");
  const callback = returned()!;
  assert(stops.length, "No states match " + only);
  const shellShot = await camera(page, true), feedShot = await camera(feed), returnShot = await camera(callback);
  let number = 0;
  for (const { theme, zoom, width, height, label } of variants) {
    room();
    await app.ask("theme", theme);
    await app.ask("show", { tour: true, zoom, width, height });
    console.log("Capturing", label);
    await callback.emulateMedia({ colorScheme: theme });
    await frame(callback);
    writeFileSync(file("returned", label), await returnShot());
    report["returned-" + label] = { ...await layout(callback), keys: { tabs: [], reason: "Static return page with no controls" } };
    await feed.emulateMedia({ colorScheme: theme });
    await frame(feed);
    const behind = {} as Record<Behind, Buffer>;
    for (const way of ["below", "open", "closed"] as const) {
      if (!stops.some(({ state }) => (state?.rail ?? "below") === way)) continue;
      await app.ask("show", { tour: true, page: way === "below" ? way : "top" });
      await behindIt(app, feed, way, zoom);
      behind[way] = await feedShot();
    }
    await frame(page);
    await layout(page);
    for (const stop of stops) {
      if (++number % 25 === 0) room();
      const key = stop.id + "-" + label;
      console.log(number, key);
      await show(app, page, stop, theme, zoom).catch(async error => { console.error(await page.locator("body").innerText()); throw error; });
      const measures = await layout(page);
      const shell = await shellShot();
      const { width: w, height: h } = await sharp(shell).metadata();
      assert(w >= width - 2 && h >= height - 80, "Unexpected viewport " + w + "x" + h + " for " + key);
      // Electron stacks two WebContentsViews. A screenshot of the top view
      // alone has transparent holes wherever a person sees the page.
      const background = theme === "dark" ? "#000" : "#fcfcfc";
      const base = sharp({ create: { width: w, height: h, channels: 4, background } });
      const way = stop.state?.rail ?? "below", size = await sharp(behind[way]).metadata();
      assert(size.width === w && (way === "below" ? size.height < h : size.height === h), "The two views do not fit for " + key);
      const below = [{ input: behind[way], left: 0, top: h - size.height }];
      const trace = theme === "light" && (width === 1280 && zoom === 1 || width === smallest.width && zoom === 2);
      const [, keys] = await Promise.all([
        base.composite([...below, { input: shell, top: 0, left: 0 }]).png().toFile(file(stop.id, label)),
        trace ? keyboard(page) : undefined,
      ]);
      report[key] = { ...measures, keys };
      if (keys) await layout(page);
    }
    save();
  }
}

async function sheet(id: string) {
  const tiles: Parameters<ReturnType<typeof sharp>["composite"]>[0] = [];
  for (const [i, { label }] of variants.entries()) {
    const input = await sharp(file(id, label)).resize(416, 288, { fit: "contain", background: "#777" }).png().toBuffer();
    const left = i % 3 * 424 + 4, top = Math.floor(i / 3) * 320 + 4;
    const caption = Buffer.from(`<svg width="416" height="24"><text x="4" y="17" font-family="sans-serif" font-size="14" fill="white">${id} · ${label}%</text></svg>`);
    tiles.push({ input, left, top: top + 24 }, { input: caption, left, top });
  }
  await sharp({ create: { width: 1272, height: 1280, channels: 3, background: "#333" } }).composite(tiles).png().toFile(join(sheets, id + ".png"));
}

async function tour(server: Awaited<ReturnType<typeof startReslope>>, profile: string) {
  const program = quietElectron(), entry = launcher(profile);
  const socket = createServer();
  await once(socket.listen(0, "127.0.0.1"), "listening");
  const bound = socket.address();
  assert(bound && typeof bound !== "string");
  const port = bound.port;
  await new Promise<void>(done => socket.close(() => done()));
  const start = performance.now();
  const app = openProgram(program, profile, [entry, "--remote-debugging-port=" + port, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"]);
  try {
    await until(async () => {
      assert(app.exitCode === null && !app.signalCode, "Electron exited before showing the welcome screen");
      return await app.ask("ready").catch(() => false) && await app.ask("run", 0, "!!document.querySelector('.pick:enabled')");
    }, "No usable welcome screen");
    report.startToUsableMs = Math.round(performance.now() - start);
    const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
    try {
      const page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith("file:"));
      assert(page, "No desktop view");
      page.setDefaultTimeout(5000);
      page.on("pageerror", error => console.error(error));
      await watch(page);
      report.startLayout = await layout(page);
      report.switchAccountMs = await accounts(app, page, server);
      report.signInAndSwitchLayout = await layout(page);
      report.menus = await app.ask("menus");
      await pictures(app, page, server);
      assert.deepEqual(app.faults, []);
    } finally { await browser.close().catch(() => {}); }
  } finally {
    save();
    if (app.exitCode === null && !app.signalCode) app.send([0, "quit"]);
    const timer = setTimeout(() => app.kill("SIGKILL"), 10000);
    try { await app.gone; } finally { clearTimeout(timer); }
  }
}
room();
await build();
execFileSync(process.execPath, ["run", "build"], { cwd: join(import.meta.dirname, "../../api"), stdio: "inherit" });
const server = await startReslope();
try {
  const profile = realpathSync(mkdtempSync("/tmp/reslope-tour-"));
  try { await tour(server, profile); } finally { rmSync(profile, { recursive: true, force: true }); }
} finally { await server.stop(); }
const ids = ["returned", ...stops.map(stop => stop.id)];
for (let i = 0; i < ids.length; i += 3) {
  room();
  await Promise.all(ids.slice(i, i + 3).map(sheet));
}
const sections = ids.map(id => {
  const links = variants.map(({ label }) => `<a href="${id}-${label}.png">${label}%</a>`);
  return `<section id="${id}"><h2><a href="#${id}">${id}</a></h2><nav>${links.join(" ")}</nav>
    <a href="sheets/${id}.png"><img loading="lazy" width="1272" height="1280" alt="${id}" src="sheets/${id}.png"></a></section>`;
});
writeFileSync(join(out, "index.html"), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Reslope desktop tour</title>
<style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:16px/1.6 system-ui;margin:auto;padding:1rem;max-width:1272px}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1rem}img{width:100%;height:auto;margin-top:1rem}section{margin-bottom:3rem}</style>
<h1>Reslope desktop tour</h1><p>${ids.length} screens and states · <a href="measurements.json">Timings, layout and keyboard</a></p>
<nav>${ids.map(id => `<a href="#${id}">${id}</a>`).join(" ")}</nav>${sections.join("\n")}</html>`);
console.log((stops.length + 1) * variants.length, "pictures in", out);
