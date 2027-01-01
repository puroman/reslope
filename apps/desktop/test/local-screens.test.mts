/** The library on this computer in the switcher, in the menu bar and on its screens. Its programs only pretend, so that each state stays for as long as a test looks at it. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { buildDesktop } from "./build.mts";
import { openApp, type App } from "../parts/open-app.mts";
import { pretend, release } from "./local-programs.mts";
import { answerApi, listen, pathOf, sendJson } from "./server.mts";

const name = process.platform === "darwin" ? "This Mac" : "This computer";
const team = createServer((request, response) => sendJson(response, answerApi("Team", ["guide"], pathOf(request))));
let profile = "", parts = "", address = "", app: App;
const set = (file: string, text = "") => writeFileSync(join(parts, file), text), unset = (file: string) => rmSync(join(parts, file));

before(async () => {
  await buildDesktop();
  address = await listen(team);
});
after(() => { team.closeAllConnections(); team.close(); });
beforeEach(() => {
  profile = realpathSync(mkdtempSync("/tmp/reslope-"));
  parts = join(profile, "parts");
  pretend(parts);
});
afterEach(async () => {
  app?.kill("SIGKILL");
  await app?.gone;
  rmSync(profile, { recursive: true, force: true });
  assert.deepEqual(app?.faults ?? [], []);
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
  await until(() => app.ask("run", 0, `!!document.querySelector(".switch")`).catch(() => false), "There is no switcher");
  await app.ask("run", 0, `document.querySelector(".switch").click()`);
  const found = await app.ask<string[]>("run", 0, `[...document.querySelectorAll(".conn")].map(row => row.innerText.replace(/\\s+/g, " "))`);
  await app.ask("run", 0, `document.querySelector(".switch").click()`);
  return found;
}
const inFront = async () => (await app.ask<number[]>("order").catch(() => [])).at(-1);
async function quit() {
  app.kill();
  const [code, signal] = await app.gone;
  assert.equal(code, 0, `The app ended with ${code ?? signal}\n${log()}`);
}
const key = process.platform === "darwin" ? "⌘" : "Ctrl+";

it("answers each question of a test, also while the first page loads", async () => {
  app = openApp(profile, parts);
  app.setMaxListeners(0);
  let open = 0, page = false;
  // Without a wait for an answer, so that there are always some on their way.
  for (const end = Date.now() + 10_000; !page; await pause(2)) {
    assert.ok(Date.now() < end, "The page is not there");
    open++;
    app.ask<string>("run", 0, "new Promise(done => setTimeout(done, 1000, location.protocol))").then(at => { page ||= at === "file:"; }, () => {}).finally(() => { open--; });
  }
  await until(() => !open, "A question has no answer");
});

it("ends with a test that ends without it", async () => {
  const script = `const app = (await import("${join(import.meta.dirname, "../parts/open-app.mts")}")).openApp("${profile}", "${parts}");
    while (!await app.ask("run", 0, "document.body.innerText").catch(() => "")) await Bun.sleep(50);
    app.ask("run", 0, "new Promise(done => setTimeout(done, 1000))");
    await Bun.sleep(100);
    await Bun.write("${join(profile, "pid")}", String(app.pid));
    process.kill(process.pid, "SIGKILL");`;
  spawnSync(process.execPath, ["-e", script], { stdio: "ignore", timeout: 20_000 });
  const pid = Number(readFileSync(join(profile, "pid"), "utf8"));
  try { await until(() => { try { return !process.kill(pid, 0); } catch { return true; } }, "The app is still there"); } finally { try { process.kill(pid, "SIGKILL"); } catch {} }
});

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
  await says("Starting your library");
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
  // It has no page yet, and still nothing is sent to its address when its server is gone.
  const asked = await app.ask<number>("unreadAsked");
  set("hold-end");
  process.kill(server(), "SIGKILL");
  const other = await another(JSON.parse(readFileSync(join(profile, "library/address.json"), "utf8")).port);
  await lines();
  await until(async () => await app.ask<number>("unreadAsked") > asked, "The app has not asked what is unread");
  await pause(300);
  other.end();
  assert.deepEqual(other.asked, []);
  unset("hold-end");
  await app.ask("menu", "Servers", name);
  await until(async () => await inFront() === 2, "The library is not there");
  await quit();
});

/** The library's server, which the app started itself. */
const server = () => Number(execFileSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").map(line => line.trim().split(/\s+/)).find(([, parent, ...command]) => parent === String(app.pid) && command.join(" ").includes("local-server.mts"))![0]);
async function openLibrary() {
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("run", 1, "window.left = 'as it was'");
}
/** The same page is on the screen, with what was on it. */
async function isBack() {
  await until(async () => await inFront() === 1, "The page is not back");
  assert.equal(await app.ask("run", 1, "window.left"), "as it was");
}
/** Another program at a port, which counts the requests that reach it. */
async function another(port: number) {
  const asked: string[] = [], other = createServer((request, response) => { asked.push(`${request.url} ${request.headers.cookie ?? ""}`); response.writeHead(500).end(); });
  // At once when the port is free, because the first moments are the ones that matter.
  other.setMaxListeners(0);
  for (const end = Date.now() + 10_000; !await new Promise(done => other.once("error", () => done(false)).listen(port, "127.0.0.1", () => done(true)));) assert.ok(Date.now() < end, "The port is not free");
  return { asked, end: () => { other.closeAllConnections(); other.close(); } };
}
const asks = `fetch("/api/v1/notifications?unread=1").catch(() => {}); fetch("/api/v1/explore").catch(() => {}); new Image().src = "/api/preview/x";`;
/** What has the keyboard in the app's own view. */
const focused = () => app.ask<string>("run", 0, "document.activeElement.innerText");

it("says why the library stopped and when, and starts it again with its page as it was", async () => {
  await openLibrary();
  // The app's own page has no use for the address.
  assert.deepEqual(await app.ask("run", 0, "reslope.state().then(({ here }) => Object.keys(here))"), ["is", "since"]);
  set("hold-server");
  process.kill(server(), "SIGKILL");
  await says("Restarting your library");
  await says("This is restart 1 of 3.");
  assert.equal(await inFront(), 0);
  // The page finds out that nothing answers.
  await app.ask("run", 1, `void (location.href = "/api/auth/login")`);
  await pause(500);
  unset("hold-server");
  await isBack();

  set("fail-server", "Error: ENOSPC: no space left on device");
  process.kill(server(), "SIGKILL");
  // A screen reader hears each step from one element that stays.
  const region = `document.querySelector("[role=status]")`;
  await until(async () => await app.ask("run", 0, `${region}.textContent`) === "Opening the library", "The step is not said");
  await app.ask("run", 0, `void (window.region = ${region})`);
  await says("Your library stopped", 25_000);
  assert.match(await app.ask("run", 0, `window.region.isConnected && document.querySelectorAll("[role=status]").length === 1 && window.region.textContent`), /^Your library stopped\. The disk is full\./);
  await says(/The disk is full\. The last of 3 restarts failed at \d\d:\d\d( [AP]M)?\. Your library is still in the data folder\./);
  assert.match(await text(), /Free some space before you restart/);
  assert.equal(await focused(), "Restart");
  assert.match((await lines())[0], /Local library Stopped at \d\d:\d\d/);
  await press("Show log");
  await until(() => app.shown.length, "The log is not shown");
  assert.deepEqual(app.shown, [join(profile, "this-computer.log")]);
  unset("fail-server");
  await app.ask("run", 0, `document.querySelector("[data-first]").focus()`);
  await app.ask("enter", 0);
  await isBack();

  // Another try would end the same way, so there is none.
  set("fail-keeper", "A newer version of Reslope has used this library");
  process.kill(server(), "SIGKILL");
  await says("Your library could not start");
  await says(/Update the app to open it\. Your library is still in the data folder\./);
  assert.equal(await focused(), "Restart");
  // It would end the same way before the update.
  assert.equal(await app.ask("run", 0, `document.activeElement.className`), "btn");
});

it("asks before a new version opens the library without a copy, and offers the copy when that version fails", async () => {
  const copy = () => existsSync(join(profile, "library/database-18.before-update")), opened: string[] = [];
  await openLibrary();
  await quit();
  release(parts, "2.0.0");
  set("fail-initdb", "No space left on device");
  app = openApp(profile, parts);
  await says("Your library is not open yet");
  assert.match(await text(), /makes a copy of the database\. There is too little space for it\./);
  // How much is left comes a moment after the rest.
  await says(/This disk has .+ left\. Without a copy, you cannot go back/);
  // Every button is in reach in the smallest window, without scrolling.
  await app.ask("size", 480, 360);
  await until(() => app.ask("run", 0, "innerWidth <= 480 && innerHeight <= 360"), "The window does not get small");
  assert.deepEqual(await app.ask("run", 0, `[...document.querySelectorAll(".acts .btn")].filter(button => {
    const { left, right, top, bottom } = button.getBoundingClientRect();
    return bottom > innerHeight || !button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  }).map(button => button.innerText)`), []);
  await app.ask("size", 900, 600);
  assert.equal(await focused(), "Try again");
  set("fail-initdb", "No");
  await press("Try again");
  await says("This time it could not.");
  assert.doesNotMatch(await text(), /This disk has/);
  await press("Open without a copy");
  await until(async () => await inFront() === 1, "The page is not there");
  assert.equal(copy(), false);
  await quit();

  unset("fail-initdb");
  release(parts, "3.0.0");
  set("fail-server", "It is broken");
  app = openApp(profile, parts);
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await says("You can go back to before the update", 25_000);
  assert.ok(copy());
  await press("Put the copy back");
  await says("Your library is as before the update");
  await says("To open it, install version 2.0.0 of the app again.");
  assert.equal(copy(), false);
  assert.equal(await focused(), "Get that version");
  await press("Get that version");
  await until(() => opened.length, "The browser does not open");
  assert.deepEqual(opened, ["https://github.com/puroman/reslope/releases/tag/v2.0.0"]);
  unset("fail-server");
  await press("Try this version again");
  await until(async () => await inFront() === 1, "The page is not there");
  assert.equal(copy(), false);
  await quit();

  // Nobody knows any more which version it was, so the browser shows all of them.
  release(parts, "4.0.0");
  writeFileSync(join(profile, "library/opened-by.json"), "{");
  set("fail-server", "A newer version of Reslope has used this library");
  app = openApp(profile, parts);
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await says("You can go back to before the update");
  await press("Put the copy back");
  await says("To open it, install the version from before the update again.");
  await press("Get that version");
  await until(() => opened.length > 1, "The browser does not open");
  assert.equal(opened[1], "https://github.com/puroman/reslope/releases");
  await quit();

  unset("fail-server");
  symlinkSync(profile, join(profile, "library/database-18/pg_wal"));
  app = openApp(profile, parts);
  await says("Your library is not open yet");
  await says("because a folder of the database is a link to another place.");
  await press("Open without a copy");
  await until(async () => await inFront() === 1, "The page is not there");
  assert.equal(copy(), false);
});

it("opens the library at another address when a program has taken its port", async () => {
  await openLibrary();
  const before = new URL(await app.ask("address", 1));
  await until(() => app.ask("unreadAsked"), "The app has not asked what is unread");
  set("hold-end");
  process.kill(server(), "SIGKILL");
  const other = await another(Number(before.port));
  try {
    // From here the page asks all the time. Earlier, a request could be on its way before the system has told the app that the server is gone.
    await app.ask("run", 1, `void setInterval(() => { ${asks} }, 5)`);
    // The library still counts as running, because its database takes its time. The app asks what is unread when the menu opens, and that does not leave it.
    const early = await app.ask<number>("unreadAsked");
    await lines();
    await until(async () => await app.ask<number>("unreadAsked") > early, "The app has not asked what is unread");
    await pause(500);
    assert.match((await lines())[0], /unread/);
    assert.deepEqual(other.asked, []);
    unset("hold-end");
    await says("Restarting your library");
    // The app does not ask what is unread now, as it otherwise does when the menu opens.
    const asked = await app.ask("unreadAsked"), menu = `document.querySelector(".switch").click()`;
    await app.ask("run", 0, menu);
    await pause(500);
    assert.equal(await app.ask("unreadAsked"), asked);
    await app.ask("run", 0, menu);
    // It first waits for the port for a while.
    await until(async () => await inFront() === 2, "The library is not back", 20_000);
    const now = new URL(await app.ask("address", 2));
    // The page for the old address is gone.
    assert.deepEqual(await app.ask("order"), [0, 2]);
    assert.deepEqual([now.hostname, now.port === before.port], [before.hostname, false]);
    assert.equal(await app.ask("run", 2, `fetch("/api/v1/auth/me").then(answer => answer.json()).then(({ user }) => user.id)`), "local");
    assert.equal((log().match(/Restart \d/g) ?? []).length, 1);
    assert.deepEqual([...new Set(other.asked)], []);
  } finally { other.end(); }
});

it("sends nothing to the library's address while a quit still waits for the database", async () => {
  await openLibrary();
  const { port } = new URL(await app.ask("address", 1));
  set("hold-end");
  app.kill();
  const other = await another(Number(port));
  try {
    // Its server ends in this time, and its database goes on. The timers of a page without a window are slow, so the test asks.
    for (let count = 0; count < 30; count++, await pause(50)) await app.ask("run", 1, `{ ${asks} }`);
    assert.equal(await Promise.race([app.gone, "waits"]), "waits");
    unset("hold-end");
    assert.deepEqual(await app.gone, [0, null]);
    assert.deepEqual(other.asked, []);
  } finally { other.end(); }
});

it("does not send a request that waited until the library had ended", async () => {
  await openLibrary();
  const { port } = new URL(await app.ask("address", 1));
  set("hold-end");
  set("hold-who");
  // Without the cookie the app asks anew who is signed in. The answer comes when another program has the address.
  await app.ask("loseCookies", 1);
  await app.ask("run", 1, `void fetch("/api/v1/feed?controls=cards").catch(() => {})`);
  await until(() => existsSync(join(parts, "asked-who")), "The app has not asked who is signed in");
  app.kill();
  const other = await another(Number(port));
  try {
    await pause(800);
    unset("hold-end");
    assert.deepEqual(await app.gone, [0, null]);
    assert.deepEqual(other.asked, []);
  } finally { other.end(); }
});

it("keeps the page when its session is lost or the library answers with errors, and signs in again with a start", async () => {
  await openLibrary();
  const asksWho = () => app.ask("run", 1, `void fetch("/api/v1/auth/me").catch(() => {})`);
  // An error does not say that nobody is signed in.
  set("error-500");
  await app.ask("loseCookies", 1);
  await asksWho();
  await pause(500);
  await isBack();
  unset("error-500");
  await asksWho();
  await says("Sign in to your library again");
  assert.equal(await focused(), "Sign in");
  await press("Sign in");
  await isBack();
  assert.equal((log().match(/Running at/g) ?? []).length, 2);
  assert.equal(await app.ask("run", 1, `fetch("/api/v1/auth/me").then(answer => answer.json()).then(({ user }) => user.id)`), "local");

  await app.ask("crash", 1);
  await says("This page stopped working.");
  assert.match(await text(), /Your library isn’t affected\./);
  set("error-500");
  await press("Reload page");
  await says("The library doesn’t answer.");
  assert.doesNotMatch(await text(), /server/i);
  unset("error-500");
  await press("Try again");
  await until(async () => await inFront() === 1, "The page is not back");
});

it("cuts a long name in the strip, and no short one", async () => {
  const strip = () => app.ask<{ name: string; cut: boolean; fits: boolean }>("run", 0, `(() => {
    const button = document.querySelector(".switch"), name = button.querySelector("b");
    return { name: name.innerText, cut: name.scrollWidth > name.clientWidth, fits: button.getBoundingClientRect().right <= innerWidth && button.lastElementChild.getBoundingClientRect().right <= innerWidth };
  })()`);
  const small = async () => {
    await app.ask("size", 480, 600);
    await until(async () => (await app.ask<{ now: { width: number } }>("place")).now.width === 480, "The window is not small");
    // The server can be in front before the strip has drawn anything. The name is on the sidebar, which is closed at first in a window this small.
    await until(async () => await app.ask("run", 0, `!!document.querySelector("#sidebar[aria-pressed=false]") || !!document.querySelector(".switch") && !document.documentElement.dataset.rail`), "The page has not taken the size");
    await app.ask("run", 0, `document.querySelector("#sidebar[aria-pressed=false]")?.click()`);
    await until(async () => await app.ask("run", 0, `!!document.querySelector(".switch")?.checkVisibility()`), "There is no name");
  };
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await small();
  assert.deepEqual(await strip(), { name: "No server yet", cut: false, fits: true });
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await small();
  assert.deepEqual(await strip(), { name, cut: false, fits: true });
  await quit();

  const long = "a-very-long-name-of-a-server.".repeat(5) + "localhost:1", other = "of-another-team." + long;
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ connections: [{ id: "long", baseUrl: address, allowInsecureHttp: true, label: other, createdAt: 1 }, { id: "alone", baseUrl: "https://" + long, label: long, createdAt: 2 }] }));
  rmSync(join(profile, "window.json"));
  app = openApp(profile, parts);
  await until(async () => await inFront() === 1, "The server is not there");
  // The server can be there before the app's own page.
  await until(() => app.ask("ready").catch(() => false), "The app's own page is not there");
  await small();
  // Beside its address it gets half of the space, and alone all of it.
  assert.deepEqual(await strip(), { name: other, cut: true, fits: true });
  await app.ask("menu", "Servers", (await app.ask<string[]>("labels", "Servers"))[2]);
  await until(async () => await app.ask("run", 0, `document.querySelectorAll(".switch span").length`) === 0, "It is not the name alone");
  assert.deepEqual(await strip(), { name: long, cut: true, fits: true });
});

/** Whether macOS has the window on a screen, asked of the system itself. */
const onScreen = () => execFileSync("osascript", ["-l", "JavaScript", "-e", `ObjC.import("CoreGraphics");
  ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0))).some(window => window.kCGWindowOwnerPID === ${app.pid} && window.kCGWindowLayer === 0 && window.kCGWindowIsOnscreen)`], { encoding: "utf8" }).trim() === "true";
const shown = () => until(onScreen, "The window is not there"), gone = () => until(() => !onScreen(), "The window is still there");
const place = () => JSON.parse(readFileSync(join(profile, "window.json"), "utf8"));
const onMac = { skip: process.platform !== "darwin" };

it("goes on without its window on macOS, and shows it again as it was", onMac, async () => {
  app = openApp(profile, parts, "--server=" + address);
  await until(async () => await inFront() === 1, "The server is not there");
  await shown();
  const offers = async () => (await app.ask<Record<string, string[]>>("menus")).View.filter(item => /^(Reload page|Zoom in)/.test(item));
  const on = await offers(), focused = () => app.ask<boolean>("run", 1, "document.hasFocus()");
  assert.ok(!on.join().includes(" off"), String(on));
  await until(focused, "The page has no keyboard");
  await app.ask("run", 1, "window.left = 'as it was'");
  await app.ask("shut");
  await gone();
  assert.equal(place().maximized, false);
  assert.equal(app.exitCode, null);
  // The menu bar is still there. What is about the page has nothing to show.
  assert.deepEqual(await offers(), ["Reload page off CmdOrCtrl+R", "Zoom in off CmdOrCtrl+Plus"]);
  await app.ask("activate");
  await shown();
  await until(focused, "The page has no keyboard");
  assert.equal(await app.ask("run", 1, "window.left"), "as it was");
  assert.deepEqual(await offers(), on);

  // With Settings open.
  await app.ask("key", 1, ",", ["meta"]);
  await says("Settings");
  await app.ask("shut");
  await gone();
  await app.ask("activate");
  await shown();
  assert.equal(await inFront(), 0);
  assert.match(await text(), /Settings/);
  await app.ask("run", 0, `document.querySelector(".back").click()`);
  await until(async () => await inFront() === 1, "The server is not back");

  // What a person chooses in the menu bar needs the window.
  await app.ask("shut");
  await gone();
  await app.ask("menu", "File", "Add server…");
  await shown();
  await says("Add a server");
  await app.ask("shut");
  await gone();
  await app.ask("menu", "Servers", address.slice(7));
  await shown();
  await until(async () => await inFront() === 1, "The server is not back");

  // A download asks in front of the window where to save it.
  await app.ask("shut");
  await gone();
  await app.ask("run", 1, `void Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["x"], { type: "application/octet-stream" })), download: "x" }).click()`);
  await shown();
  assert.deepEqual(await offers(), on);

  // Opening the app a second time shows the window of the first.
  await app.ask("shut");
  await gone();
  const second = openApp(profile, parts);
  await second.gone;
  await shown();

  // It leaves the full screen first, and stays when the person opens it again meanwhile.
  const steps = async () => (await app.ask<{ step: string }[]>("steps")).filter(({ step }) => step === "full screen false").length;
  await app.ask("pretendFullScreen");
  await app.ask("shut");
  assert.equal(await steps(), 0);
  await gone();
  assert.equal(await steps(), 1);
  await app.ask("activate");
  await shown();
  await app.ask("pretendFullScreen");
  await app.ask("together", ["shut"], ["activate"]);
  await until(async () => await steps() === 2, "It is still in full screen");
  await pause(300);
  assert.equal(onScreen(), true);
  assert.equal(await app.ask("run", 1, "window.left"), "as it was");
  await quit();
});

it("starts and runs the library without the window on macOS, and stops it when the system asks the app to quit", onMac, async () => {
  set("hold-server");
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await press(name);
  await until(async () => (await steps())[2]?.startsWith("now"), "It is not at the library");
  await app.ask("shut");
  await gone();
  await app.ask("activate");
  await shown();
  assert.deepEqual(await steps(), ["ok: Data folder created", "ok: Creating the database", "now: Opening the library"]);
  await app.ask("shut");
  await gone();
  unset("hold-server");
  await until(async () => await inFront() === 1, "The page is not there");
  assert.equal(onScreen(), false);
  await app.ask("activate");
  await shown();
  await app.ask("shut");
  await gone();
  assert.doesNotMatch(log(), /Stopped after/);
  // What the Dock and a shutdown send too.
  execFileSync("osascript", ["-l", "JavaScript", "-e", `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.pid}).terminate`]);
  assert.deepEqual(await app.gone, [0, null]);
  assert.match(log(), /Stopped after \d+ ms\n$/);
  assert.equal(place().here, true);
});

/** The rows about the library in Settings, without the buttons. */
const rows = () => app.ask<string[]>("run", 0, `[...document.querySelectorAll(".row .main")].map(row => row.innerText.replaceAll("\\n", " | "))`);
const toggle = `document.querySelector("[role=switch]")`, labelled = (label: string) => `[...document.querySelectorAll("button")].find(button => (button.ariaLabel ?? button.innerText) === ${JSON.stringify(label)})`;
/** The person comes back to Settings from another app, and then the app looks at the library again. */
const comesBack = () => app.ask("run", 0, `dispatchEvent(new Event("focus"))`);

it("keeps the keyboard in Settings at the button of the same server when the numbers change", async () => {
  const other = address.replace("127.0.0.1", "localhost");
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ connections: [address, other].map((baseUrl, id) => ({ id: String(id), baseUrl, allowInsecureHttp: true, label: "Team", createdAt: id + 1 })) }));
  mkdirSync(join(profile, "library/database-18"), { recursive: true });
  app = openApp(profile, parts);
  await says("Team");
  await app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await says(/ free on this disk/);
  for (const button of [`Add account on ${other.slice(7)}`, `Remove Team · ${other.slice(7)}`, process.platform === "darwin" ? "Show in Finder" : "Show in folder"]) {
    const before = (await rows())[1];
    await app.ask("run", 0, `${labelled(button)}.focus()`);
    await comesBack();
    await until(async () => (await rows())[1] !== before, "The numbers are the same");
    assert.equal(await app.ask("run", 0, "document.activeElement.ariaLabel ?? document.activeElement.innerText"), button);
  }
  // The scrollbar has a place of its own, so nothing moves when it goes.
  assert.ok(await app.ask("run", 0, `(() => {
    const list = document.querySelector(".scroll"), left = () => list.firstElementChild.getBoundingClientRect().left, before = left();
    list.style.overflowY = "hidden";
    const same = left() === before;
    list.style.overflowY = "scroll";
    const still = left() === before;
    list.style.overflowY = "";
    return same && still;
  })()`), "The page moves with the scrollbar");
  // It does not go to that button when the person has moved on in the list.
  await app.ask("size", 480, 420);
  await until(() => app.ask("run", 0, `document.querySelector(".scroll").scrollHeight > document.querySelector(".scroll").clientHeight + 100`), "All fits");
  await app.ask("run", 0, `${labelled(`Remove Team · ${other.slice(7)}`)}.focus(); document.querySelector(".scroll").scrollTop = 0`);
  const before = (await rows())[1];
  await comesBack();
  await until(async () => (await rows())[1] !== before, "The numbers are the same");
  assert.equal(await app.ask("run", 0, `document.querySelector(".scroll").scrollTop`), 0);
});

it("connects an agent in Settings and not in the browser, and goes back to the library", async () => {
  await openLibrary();
  const page = await app.ask("address", 1), link = `document.querySelector("#to-agents")`;
  // The page of this library has no sidebar. parts/agents.test.mts has the real one.
  await app.ask("run", 1, `document.body.insertAdjacentHTML("beforeend", '<a id="to-agents" href="/for-agents">To the agents</a>')`);
  for (const press of [`${link}.click()`, `${link}.href = "/for-agents/reference"; ${link}.target = "_blank"; ${link}.click()`]) {
    await app.ask("run", 1, press);
    await until(async () => await inFront() === 0 && await focused() === "Claude Code", "The keyboard is not at the agents");
    assert.ok(await app.ask("run", 0, `(() => { const part = document.querySelector(".seg").getBoundingClientRect(); return part.top > 0 && part.bottom <= innerHeight; })()`));
    await app.ask("run", 0, `document.querySelector(".back").click()`);
    await isBack();
    assert.equal(await app.ask("address", 1), page);
  }
  assert.deepEqual(app.opened, []);
});

it("says why a Send leads to a new server when there is none", async () => {
  await openLibrary();
  await app.ask("run", 1, `void location.assign("/api/desktop/move?artifact=first")`);
  await says("To send an artifact, add a server first.");
});

it("tells in Settings how the library is, where its data is and how much space it has", async () => {
  app = openApp(profile, parts);
  await says("Welcome to Reslope");
  await app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await says("No library yet");
  assert.equal((await rows())[0], "No library yet | Open it to set it up.");
  assert.equal(existsSync(join(profile, "library")), false);
  await press("Open");
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("run", 1, "window.left = 'as it was'");
  mkdirSync(join(profile, "library/files"), { recursive: true });
  writeFileSync(join(profile, "library/files/large"), Buffer.alloc(3_000_000, 1));
  await app.ask("key", 1, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await says("The library is running");
  await says(/ used, /);
  const [first, folder] = await rows();
  assert.match(first, /^The library is running \| Since \d\d:\d\d( [AP]M)?$/);
  assert.match(folder, /\/library \| 3 MB used, [\d.]+ [GM]B free on this disk$/);
  // It is no server, so there is nothing to sign out of or to remove.
  assert.doesNotMatch(await text(), /Remove|Sign out/);
  await press(process.platform === "darwin" ? "Show in Finder" : "Show in folder");
  await press("Show log");
  await until(() => app.shown.length === 2, "Nothing is shown");
  assert.deepEqual(app.shown, [join(profile, "library"), join(profile, "this-computer.log")]);

  set("hold-server");
  await press("Restart");
  await says("The library is starting…");
  assert.match(await text(), /Settings/);
  assert.equal(await app.ask("run", 0, `${labelled("Restart")}.disabled`), true);
  unset("hold-server");
  await says("The library is running");
  await app.ask("run", 0, `document.querySelector(".back").click()`);
  await isBack();

  set("fail-server", "Error: ENOSPC: no space left on device");
  process.kill(server(), "SIGKILL");
  await says("Your library stopped", 25_000);
  await says(/This disk has [\d.]+ [GM]B left\. Nothing can be saved/);
  assert.equal(await focused(), "Restart");
  await press("Show data folder");
  await until(() => app.shown.length === 3, "The folder is not shown");
  await app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await says("The library stopped at");
  assert.match((await rows())[0], /^The library stopped at \d\d:\d\d( [AP]M)? \| The disk is full\.$/);
});

it("says when a start takes long, and stops it for another one only when the person asks", async () => {
  set("hold-keeper");
  app = openApp(profile, parts, "--soon-slow");
  await says("Welcome to Reslope");
  await press(name);
  await says("Setting up your library");
  await says("This takes longer than usual. The log says what it is doing.");
  // F6 finds a button also where none is the first one to press.
  await app.ask("key", 0, "F6", []);
  await until(() => app.ask("run", 0, `document.activeElement.matches(".switch")`), "The strip does not have the keyboard");
  await app.ask("key", 0, "F6", []);
  await until(async () => await focused() === "Show log", "F6 leaves the keyboard on the strip");
  await press("Show log");
  await until(() => app.shown.length, "The log is not shown");
  assert.deepEqual(app.shown, [join(profile, "this-computer.log")]);
  await app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  const row = () => app.ask<string>("run", 0, `document.querySelector("[data-id=this-computer]").innerText`), restart = `[...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Restart")`;
  await until(async () => (await row()).includes("The library is starting…"), "Settings does not say it");
  assert.match(await row(), /This takes longer than usual\. The log says what it is doing\./);
  assert.equal(await app.ask("run", 0, `${restart}.disabled`), false);
  await app.ask("run", 0, `document.querySelector(".back").click()`);

  // The keeper that hangs does not end when the app asks it to.
  await until(() => app.ask("run", 0, `!!${restart}`), "There is no Restart");
  await press("Restart");
  await until(() => app.ask("run", 0, `!${restart}`), "It offers a second press");
  await says("The library is still stopping");
  await says("After that, it starts again.");
  // The steps are about the start that comes after it.
  assert.deepEqual(await steps(), []);
  assert.equal(await app.ask("run", 0, `!${restart}`), true);
  unset("hold-keeper");
  await until(async () => await inFront() === 1, "The page is not there", 20_000);
  assert.doesNotMatch(log(), /Restart \d/);
  await quit();
});

it("opens at login on macOS only when a library is there, and asks for the approval", onMac, async () => {
  app = openApp(profile, parts, "--wants-approval");
  await says("Welcome to Reslope");
  await app.ask("key", 0, ",", ["meta"]);
  await says("No library yet");
  assert.equal(await app.ask("run", 0, `${toggle}.disabled`), true);
  // Not even a call from the page can turn it on now.
  await app.ask("run", 0, "reslope.openAtLogin(true)");
  await press("Open");
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("key", 1, ",", ["meta"]);
  await until(() => app.ask("run", 0, `${toggle} && !${toggle}.disabled`), "It cannot be turned on");
  assert.equal(await app.ask("run", 0, `${toggle}.ariaChecked`), "false");
  await app.ask("run", 0, `${toggle}.click()`);
  await says("macOS asks for your approval first.");
  // The button goes away with the approval, and the keyboard stays in Settings.
  await app.ask("run", 0, `[...document.querySelectorAll("button")].find(button => button.innerText === "Open System Settings").focus()`);
  await app.ask("enter", 0);
  await app.ask("approve");
  await until(async () => !(await text()).includes("approval"), "It still asks");
  assert.equal(await app.ask("run", 0, "document.activeElement.ariaLabel ?? document.activeElement.tagName"), "Open Reslope when you log in");
  assert.equal(await app.ask("run", 0, `${toggle}.ariaChecked`), "true");
  await app.ask("run", 0, `${toggle}.click()`);
  await until(async () => await app.ask("run", 0, `${toggle}.ariaChecked`) === "false", "It is still on");

  // Who deletes the library can still turn it off, and then not on again.
  await app.ask("run", 0, `${toggle}.click()`);
  await app.ask("approve");
  await until(async () => await app.ask("run", 0, `${toggle}.ariaChecked`) === "true", "It is not on again");
  // Who takes it out of the login items has not been refused anything, and neither has a person who waits for the answer to a click.
  await app.ask("removeLogin");
  await comesBack();
  await until(async () => await app.ask("run", 0, `${toggle}.ariaChecked`) === "false", "It is still on");
  assert.doesNotMatch(await text(), /not allowed/);
  await app.ask("run", 0, `window.said = ""; new MutationObserver(() => { said += document.body.innerText; }).observe(document.body, { childList: true, subtree: true });
    dispatchEvent(new Event("focus")); ${toggle}.click()`);
  await says("macOS asks for your approval first.");
  assert.doesNotMatch(await app.ask("run", 0, "said"), /not allowed/);
  await app.ask("approve");
  await until(async () => !(await text()).includes("approval"), "It still asks");
  rmSync(join(profile, "library"), { recursive: true });
  await comesBack();
  await until(async () => (await rows()).length === 2, "The folder is still there");
  assert.deepEqual(await app.ask("run", 0, `[${toggle}.ariaChecked, ${toggle}.disabled]`), ["true", false]);
  await app.ask("run", 0, `${toggle}.click()`);
  await until(async () => await app.ask("run", 0, `${toggle}.disabled`), "It can be turned on");
  assert.equal(await app.ask("run", 0, `${toggle}.ariaChecked`), "false");
});

it("says so when macOS does not allow the opening at login", onMac, async () => {
  mkdirSync(join(profile, "library/database-18"), { recursive: true });
  app = openApp(profile, parts, "--refuses-login");
  await says("Welcome to Reslope");
  await app.ask("key", 0, ",", ["meta"]);
  await until(() => app.ask("run", 0, `${toggle} && !${toggle}.disabled`), "It cannot be turned on");
  assert.doesNotMatch(await text(), /not allowed/);
  await app.ask("run", 0, `${toggle}.click()`);
  await says("macOS has not allowed this.");
  assert.equal(await app.ask("run", 0, `${toggle}.ariaChecked`), "false");
});

it("starts at login without a window on macOS, and shows it when the library does not start", onMac, async () => {
  // Without a library it is a start like any other.
  app = openApp(profile, parts, "--at-login");
  await says("Welcome to Reslope");
  await shown();
  assert.equal(log(), "");
  await press(name);
  await until(async () => await inFront() === 1, "The page is not there");
  await quit();

  // The library starts also when a server was on the screen last, and that one shows with the window.
  writeFileSync(join(profile, "window.json"), JSON.stringify({ ...place(), here: undefined, maximized: true }));
  app = openApp(profile, parts, "--at-login", "--server=" + address);
  await until(() => (log().match(/Running at/g) ?? []).length === 2, "The library does not run");
  await until(async () => await inFront() === 1, "The server is not there");
  await pause(500);
  assert.equal(onScreen(), false);
  // A quit before anybody has seen the window keeps its size.
  await quit();
  assert.equal(place().maximized, true);
  app = openApp(profile, parts, "--at-login", "--server=" + address);
  await until(async () => await inFront() === 1, "The server is not there");
  assert.equal(onScreen(), false);
  await app.ask("activate");
  await shown();
  assert.equal(await app.ask("address", 1), address + "/");
  assert.equal((await app.ask<{ maximized: boolean }>("place")).maximized, true);
  await quit();

  set("fail-keeper", "A newer version of Reslope has used this library");
  app = openApp(profile, parts, "--at-login", "--server=" + address);
  await shown();
  await says("Your library could not start");
  assert.equal(await inFront(), 0);
  assert.deepEqual((await app.ask<{ step: string }[]>("steps")).filter(({ step }) => ["to the front", "takes the keyboard"].includes(step)), []);
  await quit();

  // A screen that was left open does not hide the reason.
  unset("fail-keeper");
  app = openApp(profile, parts);
  await until(async () => await inFront() === 1, "The page is not there");
  await app.ask("menu", "File", "Add server…");
  await says("Add a server");
  await app.ask("shut");
  await gone();
  set("fail-server", "Error: ENOSPC: no space left on device");
  process.kill(server(), "SIGKILL");
  await until(onScreen, "The window is not there", 25_000);
  await says("Your library stopped");
});

/** A list of versions that sends the app on to another address, as GitHub does. */
async function withVersions(work: (address: string, asked: string[], say: (version: string | null) => void) => Promise<void>) {
  const asked: string[] = [];
  let version: string | null = null;
  const github = createServer(({ url, headers }, response) => {
    if (url === "/latest") return void response.writeHead(302, { location: "/list" }).end();
    asked.push(`${headers["user-agent"]} ${headers["accept-language"]} ${headers.cookie ?? "without cookies"}`);
    if (version) sendJson(response, { currentRelease: version, releases: [] });
    else response.writeHead(404).end();
  });
  try { await work(await listen(github) + "/latest", asked, next => { version = next; }); } finally {
    github.closeAllConnections();
    github.close();
  }
}
const openSettings = () => app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
const looks = `document.querySelector("[data-id=look] .sw")`;

it("looks for a newer version until the person turns that off, and installs it after the library has stopped", () => withVersions(async (list, asked, say) => {
  const page = "https://github.com/puroman/reslope/releases/tag/v99.0.0", installs: number[] = [], opened: string[] = [], open = (...more: string[]) => {
    app = openApp(profile, parts, "--versions=" + list, ...more);
    app.on("message", (message: { installs?: number; opened?: string }) => {
      if (message.installs !== undefined) installs.push(message.installs);
      if (message.opened) opened.push(message.opened);
    });
  };
  open();
  await says("Welcome to Reslope");
  await openSettings();
  await says("Look for updates");
  // On, before the person has touched it.
  assert.equal(await app.ask("run", 0, `${looks}.ariaChecked`), "true");
  await says(/Could not look for a newer version at \d/);
  assert.equal(asked.length, 1);
  await app.ask("run", 0, `${looks}.click()`);
  await until(() => app.ask("run", 0, `${looks}.ariaChecked === "false"`), "It is still on");
  await app.ask("run", 0, `[...document.querySelectorAll("button")].find(button => button.innerText === "Look now").focus()`);
  await app.ask("enter", 0);
  await until(() => asked.length === 2, "It does not look");
  await says(/Could not look for a newer version at \d/);
  assert.equal(await focused(), "Look now");
  say("0.0.1");
  await press("Look now");
  await says(/No newer version at \d/);
  // Never a cookie, and nothing about the computer.
  assert.deepEqual(asked, Array(3).fill("Reslope en without cookies"));

  say("99.0.0");
  await app.ask("run", 0, `${looks}.click()`);
  await until(() => app.ask("run", 0, `${looks}.ariaChecked === "true"`), "It is not on");
  if (process.platform === "darwin") {
    await says("Downloading version 99.0.0. After the download, it is installed when you quit the app.");
    await app.ask("updater", "error", "It is signed by somebody else");
    await says("Version 99.0.0 could not be downloaded.");
    await press("Get version 99.0.0");
    await until(() => opened.length, "The browser does not open");
    assert.deepEqual(opened.splice(0), [page]);
    await press("Look now");
    await says("Downloading version 99.0.0.");
    await app.ask("updater", "update-downloaded");
    await says("Version 99.0.0 is ready. It is installed when you quit the app.");
    // The library runs, and the new version must not find its database in use.
    await press("Back");
    await press("This Mac");
    await until(async () => await inFront() === 1, "The page is not there");
    await press("Update");
    assert.equal(await focused(), "Restart to update");
    // The app quits when the key goes down, and its page can be gone before the key is up again.
    app.ask("enter", 0).catch(() => {});
    assert.deepEqual(await app.gone, [0, null]);
    assert.deepEqual(installs, [0]);
    assert.match(log(), /Stopped[^\n]*\n*$/);
    // The system can also ask the app to quit, and then the library stops as well.
    open();
    await until(async () => await inFront().catch(() => 0) === 1, "The page is not there");
    // The library's page can be there before the app's own, which then misses the key.
    await until(() => app.ask("ready").catch(() => false), "The app does not start");
    await openSettings();
    await says("Downloading version 99.0.0.");
    await app.ask("updater", "update-downloaded");
    await says("Version 99.0.0 is ready.");
  }
  await quit();
  if (process.platform === "darwin") assert.match(log(), /Stopped[^\n]*\n*$/);
  // Here the person has to install it. The app still looks by itself.
  open("--from-downloads");
  await until(() => app.ask("run", 0, `!!document.querySelector("#news")`).catch(() => false), "It does not say that there is a new version");
  await press("Update");
  await says("There is version 99.0.0.");
  assert.equal(await app.ask("run", 0, `${looks}.ariaChecked`), "true");
  await press("Get version 99.0.0");
  await until(() => opened.length, "The browser does not open");
  assert.deepEqual(opened, [page]);
  await app.ask("run", 0, `${looks}.click()`);
  await until(() => app.ask("run", 0, `${looks}.ariaChecked === "false"`), "It is still on");
  await quit();
  const before = asked.length;
  open();
  await until(() => app.ask("ready").catch(() => false), "The app does not start");
  await openSettings();
  await says("Look for updates");
  await pause(500);
  assert.equal(asked.length, before);
}));
