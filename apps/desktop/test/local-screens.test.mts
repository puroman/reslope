/** The library on this computer in the switcher, in the menu bar and on its screens. Its programs only pretend, so that each state stays for as long as a test looks at it. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { build } from "../build.mjs";
import { openApp, type App } from "../parts/open-app.mts";
import { pretend } from "./local-programs.mts";
import { answerApi, listen, pathOf, sendJson } from "./server.mts";

const name = process.platform === "darwin" ? "This Mac" : "This computer";
const team = createServer((request, response) => sendJson(response, answerApi("Team", ["guide"], pathOf(request))));
let profile = "", parts = "", address = "", app: App;
const set = (file: string, text = "") => writeFileSync(join(parts, file), text), unset = (file: string) => rmSync(join(parts, file));

before(async () => {
  await build();
  address = await listen(team);
});
after(() => { team.closeAllConnections(); team.close(); });
beforeEach(() => {
  profile = realpathSync(mkdtempSync("/tmp/reslope-"));
  parts = join(profile, "parts");
  pretend(parts);
});
afterEach(async () => {
  app.kill("SIGKILL");
  await app.gone;
  rmSync(profile, { recursive: true, force: true });
  assert.deepEqual(app.faults, []);
});

/** Empty until the window has a view. */
const text = () => app.ask<string>("run", 0, "document.body.innerText").catch(() => "");
const log = () => existsSync(join(profile, "this-computer.log")) ? readFileSync(join(profile, "this-computer.log"), "utf8") : "";
async function until(ready: () => unknown, what: string, ms = 10_000) {
  for (const end = Date.now() + ms; !await ready(); await pause(50)) if (Date.now() > end) assert.fail(`${what}\n${await text()}\n${log()}`);
}
const says = (words: string | RegExp, ms?: number) => until(async () => typeof words === "string" ? (await text()).includes(words) : words.test(await text()), "It does not say " + words, ms);
const press = (label: string) => app.ask("run", 0, `[...document.querySelectorAll("button")].find(button => (button.innerText || button.ariaLabel).includes(${JSON.stringify(label)})).click()`);
/** Each step with its look. */
const steps = () => app.ask<string[]>("run", 0, `[...document.querySelectorAll(".steps li")].map(step => (step.className || "now") + ": " + step.textContent)`);
/** The lines of the switcher, which is open only for this moment. */
async function lines() {
  await app.ask("run", 0, `document.querySelector(".switch").click()`);
  const found = await app.ask<string[]>("run", 0, `[...document.querySelectorAll(".conn")].map(row => row.innerText.replace(/\\s+/g, " "))`);
  await app.ask("run", 0, `document.querySelector(".switch").click()`);
  return found;
}
const inFront = async () => (await app.ask<number[]>("order").catch(() => [])).at(-1);
async function quit() {
  app.kill();
  assert.deepEqual(await app.gone, [0, null]);
}
const key = process.platform === "darwin" ? "⌘" : "Ctrl+";

it("starts nothing before a person chooses the library, shows its first start, and then its page", async () => {
  set("hold-initdb");
  set("hold-server");
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  assert.deepEqual(await lines(), [`${name} Local library Not running ${key}1`]);
  assert.equal(log(), "");
  assert.equal(existsSync(join(profile, "library")), false);
  await press(name);
  await says("Setting up your library");
  await until(async () => (await steps())[1].startsWith("now"), "It is not at the database");
  assert.deepEqual(await steps(), ["ok: Data folder created", "now: Creating the database", "todo: Opening the library"]);
  assert.deepEqual(await lines(), [`${name} Local library Starting ${key}1`]);
  unset("hold-initdb");
  await until(async () => (await steps())[2].startsWith("now"), "It is not at the library");
  assert.deepEqual(await steps(), ["ok: Data folder created", "ok: Creating the database", "now: Opening the library"]);
  assert.equal(await inFront(), 0);
  unset("hold-server");
  await until(async () => await inFront() === 1, "The page is not there");
  assert.match(await app.ask("address", 1), /^http:\/\/[0-9a-f]{8}\.reslope\.localhost:\d+\/$/);
  assert.equal(await app.ask("preload", 1), null);
  assert.deepEqual(await app.ask("run", 1, `["process", "require", "reslope"].filter(name => name in window)`), []);
  const menus = await app.ask<Record<string, string[]>>("menus");
  assert.deepEqual(menus.Servers, [`${name} ticked CmdOrCtrl+1`]);
  assert.ok(menus.View.includes("Open in browser off"));
  // It is no server, so Settings has nothing to sign out of or to remove.
  await app.ask("menu", "File", "Add server…");
  await says("Back to the library");
  await app.ask("run", 0, `document.querySelector(".back").click()`);
  await until(async () => await inFront() === 1, "The page is not back");
  await quit();
  assert.match(log(), /Stopped after \d+ ms\n$/);
});

it("starts the library with the app only if it was on the screen, and treats it like a server beside others", async () => {
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await quit();

  // By itself, because it was on the screen.
  set("hold-keeper");
  app = openApp(profile, parts);
  await says(`Starting ${name}`);
  await until(async () => (await steps())[1].startsWith("now"), "It is not at the database");
  assert.deepEqual(await steps(), ["ok: Data folder found", "now: Starting the database", "todo: Opening the library"]);
  assert.doesNotMatch(await text(), /Your servers/);
  unset("hold-keeper");
  await until(async () => await inFront() === 1, "The page is not there");
  await quit();

  // Another server is on the screen now.
  const before = log();
  app = openApp(profile, parts, "--server=" + address);
  await until(async () => await inFront() === 1, "The server is not there");
  const about = address.slice(7);
  assert.deepEqual(await lines(), [`${name} Local library Not running ${key}1`, `${about} ${key}2`]);
  assert.equal(log(), before);
  set("hold-server");
  await app.ask("key", 1, "1", [process.platform === "darwin" ? "meta" : "control"]);
  await says("Your servers are ready to use meanwhile.");
  await app.ask("menu", "Servers", about);
  await until(async () => await inFront() === 1, "The server is not back");
  unset("hold-server");
  // It goes on behind the server, and says what is unread.
  await until(async () => (await lines())[0] === `${name} Local library 2 unread mentions and replies ${key}1`, "Nothing is unread");
  assert.equal(await app.ask("run", 0, `document.querySelectorAll(".marks .dot").length`), 1);
  await app.ask("menu", "Servers", name);
  await until(async () => await inFront() === 2, "The library is not there");
  await quit();
});

it("says why the library stopped and when, and starts it again with its page as it was", async () => {
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("run", 1, "window.left = 'as it was'");
  const server = () => Number(execFileSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").map(line => line.trim().split(/\s+/)).find(([, parent, ...command]) => parent === String(app.pid) && command.join(" ").includes("local-server.mts"))![0]);
  set("hold-server");
  process.kill(server(), "SIGKILL");
  await says(`Starting ${name} again`);
  await says("This is restart 1 of 3.");
  assert.equal(await inFront(), 0);
  unset("hold-server");
  await until(async () => await inFront() === 1, "The page is not back");
  assert.equal(await app.ask("run", 1, "window.left"), "as it was");

  set("fail-server", "Error: ENOSPC: no space left on device");
  process.kill(server(), "SIGKILL");
  await says(`${name} stopped`, 25_000);
  const said = await text();
  assert.match(said, /The disk is full\. The library stopped at \d\d:\d\d( [AP]M)?, and 3 restarts failed\. Your library is still in the data folder\./);
  assert.match(said, /Free some space before you restart/);
  assert.match((await lines())[0], /Local library Stopped at \d\d:\d\d/);
  await press("Show log");
  await until(() => app.shown.length, "The log is not shown");
  assert.deepEqual(app.shown, [join(profile, "this-computer.log")]);
  unset("fail-server");
  await press("Restart");
  await until(async () => await inFront() === 1, "The page is not back");
  assert.equal(await app.ask("run", 1, "window.left"), "as it was");

  // Another try would end the same way, so there is none.
  set("fail-keeper", "A newer version of Reslope has used this library");
  process.kill(server(), "SIGKILL");
  await says(`${name} stopped`);
  assert.match(await text(), /Update the app to open it\. The library stopped at [^,]+\. Your library is still in the data folder\./);
});

it("starts the library again when its page has lost its session", async () => {
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("loseCookies", 1);
  await app.ask("run", 1, `location.href = "/api/auth/login"`).catch(() => {});
  await until(async () => await inFront() === 2, "There is no new page");
  assert.equal((log().match(/Running at/g) ?? []).length, 2);
});
