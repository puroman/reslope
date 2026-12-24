import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { isDeepStrictEqual } from "node:util";
import electron from "electron";
import { build } from "../build.mjs";

type Report = Record<"where" | "node" | "popup" | "notifications" | "geolocation" | "states" | "address", string>;

/** Two links per page. A click on the second one also tries to open an address of its own. */
const links = (where: string) => ["blank", "same"].map((name, index) => `<a href="https://outside.example.test/${where}/${name}"
  style="position: fixed; z-index: 1; top: 0; left: ${index * 200}px; width: 200px; height: 50px"
  ${name === "blank" ? `target="_blank"` : `onclick="window.open('https://outside.example.test/${where}/extra')"`}>${name}</a>`).join("");

/** Tells the test which mouse events a page saw, and where. */
function watchMouse(where: string) {
  let clicks = 0;
  for (const type of ["mousedown", "mouseup", "click"]) {
    addEventListener(type, event => {
      const name = (event.target as Element).textContent?.slice(0, 20);
      const size = `${innerWidth}x${innerHeight} ${document.visibilityState}`;
      void fetch("/saw", { method: "POST", mode: "no-cors", body: `${where} ${type}${type === "click" ? " " + ++clicks : ""} ${name} (${size})` });
    }, true);
  }
}

/** Runs in the window and in a sandboxed frame like the reader's. It tries the neighbour, then reports to its own server. */
async function hostile(neighbour: string) {
  const where = window.top === window ? "window" : "frame";
  const target = (name: string) => `${neighbour}/${where}/${name}`;
  const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
  const add = (tag: string, properties: object) => document.body.append(Object.assign(document.createElement(tag), properties));

  await fetch(target("fetch"), { mode: "no-cors" }).catch(() => {});
  await fetch("/redirect?" + target("redirected-fetch"), { mode: "no-cors" }).catch(() => {});
  navigator.sendBeacon(target("beacon"), "x");
  new WebSocket(target("socket").replace("http", "ws"));
  new WebSocket(location.origin.replace("http", "ws") + `/${where}/own-socket`);
  add("img", { src: target("image") });
  add("script", { src: target("script") });
  add("iframe", { src: target("embed") });
  add("iframe", { src: "/redirect?" + target("redirected-embed") });
  add("iframe", { name: "answers" });
  const form = Object.assign(document.createElement("form"), { action: target("form"), method: "post", target: "answers" });
  document.body.append(form);
  form.submit();

  const report: Report = {
    where,
    node: ["process", "require", "module", "Buffer", "electron", "reslope"].filter(name => name in window).join(),
    popup: [target("popup"), "https://outside.example.test/", "/own-page"].map(address => String(window.open(address))).join(),
    notifications: await Notification.requestPermission(),
    geolocation: await new Promise(done => navigator.geolocation.getCurrentPosition(() => done("granted"), error => done(String(error.code)))),
    states: (await Promise.all(["clipboard-write", "clipboard-read", "geolocation", "midi"].map(name =>
      navigator.permissions.query({ name: name as PermissionName })))).map(({ state }) => state).join(),
    address: "",
  };
  const outside = "https://outside.example.test/";
  for (const address of [target("leave"), "/redirect?" + target("redirected-leave"), outside, "/redirect?" + outside, "file:///etc/hosts"]) {
    try { location.href = address; } catch { /* A page cannot even try some addresses. */ }
    await pause(400);
  }
  report.address = location.pathname;
  await fetch("/report", { method: "POST", mode: "no-cors", body: JSON.stringify(report) });
}

const listen = async (server: Server) => {
  await once(server.listen(0, "127.0.0.1"), "listening");
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
};

const reports = new Map<string, Report>();
const arrived: string[] = [], ownSockets: string[] = [], opened: string[] = [];
/** What happened around the clicks, with the time, for the message of a failed test. */
const notes: string[] = [];
const note = (text: string) => { notes.push(`${Math.round(performance.now())} ${text}`); };
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(ready: () => boolean, ms: number) {
  for (const end = Date.now() + ms; !ready() && Date.now() < end;) await pause(20);
  return ready();
}
async function eventually<T>(read: () => Promise<T>, expected: T, ms = 10_000) {
  let seen = await read();
  for (const end = Date.now() + ms; !isDeepStrictEqual(seen, expected) && Date.now() < end; seen = await read()) await pause(50);
  assert.deepEqual(seen, expected);
}
const profiles = mkdtempSync(join(tmpdir(), "reslope-desktop-"));
let profile = join(profiles, "first");
let app: ChildProcess, neighbourAddress: string, installationsAddress: string;

const neighbour = createServer((request, response) => {
  arrived.push(request.url!);
  response.writeHead(200, { "access-control-allow-origin": "*" }).end();
}).on("upgrade", (request, socket) => { arrived.push(request.url!); socket.destroy(); });

const pages = createServer(async (request, response) => {
  const url = request.url!;
  if (url.startsWith("/redirect?")) return response.writeHead(302, { location: url.slice("/redirect?".length) }).end();
  if (url === "/report" || url === "/saw") {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (url === "/saw") {
      note("page " + body);
      return response.end();
    }
    const report = JSON.parse(body) as Report;
    reports.set(report.where, report);
    return response.end();
  }
  const frame = url === "/frame";
  if (frame) response.setHeader("content-security-policy", "sandbox allow-forms allow-modals allow-popups allow-scripts");
  response.setHeader("content-type", "text/html");
  if (!frame && url !== "/") return response.end("<!doctype html>");
  response.end(`<!doctype html><title>Test page</title><body>
    ${links(frame ? "frame" : "window")}
    ${frame ? "" : `<iframe src="/frame" sandbox="allow-forms allow-modals allow-popups allow-scripts"
      style="position: fixed; z-index: 1; top: 100px; left: 0; width: 600px; height: 200px; border: 0"></iframe>`}
    <script>(${watchMouse})("${frame ? "frame" : "window"}"); (${hostile})(${JSON.stringify(neighbourAddress)})</script>`);
}).on("upgrade", (request, socket) => { ownSockets.push(request.url!); socket.destroy(); });

/** A Reslope server under each of three paths, and paths that are something else. */
/** It changes its own address while it loads, as the web interface does. */
const page = (place: string) => `<!doctype html><title>${place}</title><body>${place}<script>history.replaceState(null, "", location.href)</script>`;
/** Answers for the pages of a place wait here until the test sends them. */
const held = new Map<string, (() => void)[]>();
const loads: string[] = [], boxes: string[] = [], downloads: string[] = [];
const installations = createServer((request, response) => {
  const [, place, ...rest] = request.url!.split("/");
  if (rest[0] === "file") return response.setHeader("content-disposition", `attachment; filename=${place}`).end("x");
  if (rest.join("/") !== "api/v1/instance") {
    loads.push(place);
    const answer = () => { response.setHeader("content-type", "text/html").end(page(place)); };
    if (held.has(place)) held.get(place)!.push(answer);
    else answer();
    return;
  }
  if (place === "moved") return response.writeHead(302, { location: neighbourAddress + "/moved" }).end();
  if (place === "large") return response.end(JSON.stringify({ displayName: "x".repeat(100_000), signInEnabled: true, apiVersions: ["1"] }));
  if (place === "web") return response.end("<!doctype html>");
  response.end(JSON.stringify({ displayName: place, signInEnabled: true, ...(place !== "old" && { apiVersions: ["1"] }) }));
});

const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
let asked = 0;
/** Runs one of the actions in app.mjs. View 0 is the app's own, and the servers follow. */
function ask(action: string, ...values: unknown[]): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer to ${action} ${values.join(" ").slice(0, 200)}`)), 8000);
    const answered = <T,>(settle: (value: T) => void) => (value: T) => {
      clearTimeout(timer);
      settle(value);
    };
    waiting.set(++asked, { resolve: answered(resolve), reject: answered(reject) });
    app.send([asked, action, ...values]);
  });
}

function start(...options: string[]) {
  // The package's types describe the module inside the app. Outside it, the export is the program's path.
  // Behind other windows or a locked screen, a page counts as hidden and gets no clicks. The switch turns that off.
  app = spawn(String(electron), ["--disable-backgrounding-occluded-windows", join(import.meta.dirname, "app.mjs"), "--user-data-dir=" + profile, ...options],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] }).on("message", message => {
      const { opened: address, note: text, id, result, error, box, download } = message as {
        opened?: string; note?: string; id?: number; result?: unknown; error?: string; box?: string; download?: string;
      };
      if (box) return void boxes.push(box);
      if (download) return void downloads.push(download);
      if (id) {
        if (error) waiting.get(id)!.reject(new Error(error));
        else waiting.get(id)!.resolve(result);
        return;
      }
      if (address) opened.push(new URL(address).pathname);
      note(text ?? "opened " + address);
    });
}

async function stop() {
  if (app?.exitCode !== null || app.signalCode !== null) return;
  app.kill();
  await once(app, "exit");
}

before(async () => {
  await build();
  neighbourAddress = await listen(neighbour);
  installationsAddress = await listen(installations);
  start("--server", await listen(pages));
  for (const end = Date.now() + 45_000; reports.size < 2; await new Promise(done => setTimeout(done, 100))) {
    assert.equal(app.exitCode, null, "The app stopped early");
    assert.ok(Date.now() < end, "No report from the page. It may have left the window. Reports: " + [...reports.keys()]);
  }
});

after(async () => {
  await stop();
  pages.close();
  installations.close();
  neighbour.close();
  rmSync(profiles, { recursive: true, force: true });
});

it("keeps every request away from another local port", async () => {
  assert.deepEqual(arrived, []);
  await fetch(neighbourAddress + "/control");
  assert.deepEqual(arrived, ["/control"]);
});

it("lets the page reach its own server", () => {
  assert.deepEqual(ownSockets.sort(), ["/frame/own-socket", "/window/own-socket"]);
});

for (const where of ["window", "frame"]) {
  it(`holds the page in the ${where}`, () => {
    assert.deepEqual(reports.get(where), {
      where,
      node: "",
      popup: "null,null,null",
      notifications: "denied",
      geolocation: "1",
      states: (where === "window" ? "granted" : "denied") + ",denied,denied,denied",
      address: where === "window" ? "/" : "/frame",
    });
  });
}

it("opens one outside link in the system browser per click, and none without a click", async () => {
  assert.deepEqual(opened, []);
  const clicks: [seen: string, opens: string, x: number, y: number][] = [
    ["window click 1 blank", "/window/blank", 100, 25], ["window click 2 same", "/window/extra", 300, 25],
    ["frame click 1 blank", "/frame/blank", 100, 125], ["frame click 2 same", "/frame/extra", 300, 125],
  ];
  const expected: string[] = [];
  for (const [seen, address, x, y] of clicks) {
    const log = () => `${seen}:\n${notes.join("\n")}`;
    const arrives = () => notes.some(text => text.includes("page " + seen));
    // A page may miss a click while it is still starting, so repeat one that it never saw. One that it saw must open the link.
    // Pages number their clicks. If the report of one is lost, the next has the wrong number and the test fails.
    let tries = 0;
    for (; tries < 5 && !arrives(); tries++) {
      note(`test click ${x},${y}`);
      await ask("click", 1, x, y);
      await until(arrives, 2000);
    }
    if (tries > 1) console.log(`Sent ${tries} times. ${log()}`);
    assert.ok(arrives(), "The page never saw the click. " + log());
    expected.push(address);
    await until(() => opened.length >= expected.length, 2000);
    await pause(300);
    assert.deepEqual(opened, expected, "Wrong links after " + log());
  }
});

/** What the app's own view shows: its strip, then its screen or menu. */
const shows = (selector = "body") => ask("run", 0, `document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
/** Chromium drops clicks and keys until a page has drawn something. */
const drawn = (view: number) => eventually(() => ask("run", view, `performance.getEntriesByType("paint").length > 0`), true);
async function pointOf(selector: string, text = "") {
  const find = () => ask("run", 0, `(() => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.innerText.includes(${JSON.stringify(text)}));
    if (!element) return null;
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  })()`);
  let point = await find();
  for (const end = Date.now() + 10_000; !point && Date.now() < end; point = await find()) await pause(50);
  assert.ok(point, `No ${selector} with “${text}” in: ${await shows()}`);
  await drawn(0);
  return point as [x: number, y: number];
}
const click = async (selector: string, text?: string) => ask("click", 0, ...await pointOf(selector, text));
const type = (address: string) => ask("run", 0, `{
  const field = document.querySelector("#address");
  field.value = ${JSON.stringify(address)};
  field.dispatchEvent(new Event("input"));
}`);
async function addServer(address: string) {
  await click(".switch");
  await click(".menu button", "Add server");
  await type(address);
  await click(".btn.primary");
}
const pagesName = () => "127.0.0.1:" + (pages.address() as AddressInfo).port;
/** Starts the app and waits for its own view. A script sent to a page that is still loading can get lost. */
async function startAgain(...options: string[]) {
  start(...options);
  await eventually(() => ask("loading", 0).catch(() => true), false, 45_000);
}
/** Starts the app afresh with Team and Studio, so that a page that dies in one test cannot fail the next. View 1 is Team, behind Studio in view 2. */
async function startWithServers(path = "") {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  loads.length = downloads.length = 0;
  held.clear();
  writeFileSync(join(profile, "servers.json"), JSON.stringify({
    connections: ["Team", "Studio"].map(label => ({ id: label, baseUrl: `${installationsAddress}/${label}${path}`, allowInsecureHttp: true, label, createdAt: 1 })),
  }));
  await startAgain();
  await eventually(() => ask("order"), [0, 1]);
  await drawn(1);
  await switchTo(2, "Studio", 1, 2);
  await drawn(2);
}
/** Switches with the keyboard and waits until the strip shows the name. A click before that can get lost, because the strip is drawn again. */
async function switchTo(place: number, name: string, from: number, view: number) {
  await ask("key", from, String(place), [modifier]);
  await eventually(() => ask("order"), [0, view]);
  await eventually(() => shows(".switch b"), name);
}
/** The smallest window. Resolves when the app's own view has taken its size. */
async function makeSmall() {
  await ask("size", 480, 360);
  await eventually(() => ask("run", 0, "innerWidth <= 480 && innerHeight <= 360"), true);
}
/** The buttons that cannot be clicked, because they lie outside the view or under something else. */
const outOfReach = (selector: string) => ask("run", 0, `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(button => {
  const { left, top, right, bottom } = button.getBoundingClientRect();
  const reached = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  return left < 0 || top < 0 || right > innerWidth || bottom > innerHeight || !button.contains(reached);
}).map(button => button.innerText + " " + JSON.stringify(button.getBoundingClientRect()))`);
const modifier = process.platform === "darwin" ? "meta" : "control";
/** The names in the file, which the next start reads. */
const readList = () => JSON.parse(readFileSync(join(profile, "servers.json"), "utf8")).connections.map((item: { label: string }) => item.label);
const names = () => ask("run", 0, `[...document.querySelectorAll(".conn")].map(row => row.querySelector("b").innerText + (row.ariaChecked === "true" ? "*" : ""))`);

it("explains why an address cannot be added", async () => {
  await click(".switch");
  assert.deepEqual(await ask("order"), [1, 0], "The menu is above the server");
  await click(".menu button", "Add server");
  const before = arrived.length;
  for (const [address, title] of [
    ["http://192.0.2.1", "This address isn’t encrypted"],
    [installationsAddress + "/web", "This isn’t a Reslope server"],
    [installationsAddress + "/large", "This isn’t a Reslope server"],
    [installationsAddress + "/old", "This server runs an older Reslope"],
    [installationsAddress + "/moved", installationsAddress.replace("http://", "") + "/moved sends you to another address"],
    // Port 9 is one that Chromium refuses to use.
    ["http://127.0.0.1:9", "No answer from 127.0.0.1:9"],
    ["file:///etc/hosts", "This isn’t a web address"],
    ["http://192.0.2.1", "This address isn’t encrypted"],
    ["x".repeat(2001), "This isn’t a web address"],
  ]) {
    await type(address);
    await click(".btn.primary");
    await eventually(() => shows(".msg b"), title);
  }
  assert.equal(arrived.length, before, "The app followed a redirect");
  await click(".btn.ghost", "Cancel");
  await eventually(() => ask("order"), [0, 1]);
});

it("adds servers and switches without loading a page again", async () => {
  await addServer(installationsAddress + "/Team");
  await eventually(() => shows("h1"), "Signing in isn’t available yet");
  await click(".btn.primary", "Open Team");
  await eventually(() => ask("order"), [0, 2]);
  await addServer(installationsAddress + "/Studio/");
  await click(".btn.primary", "Open Studio");
  await eventually(() => ask("order"), [0, 3]);
  await eventually(async () => loads, ["Team", "Studio"]);

  for (const view of [1, 2, 3]) await ask("run", view, `void (window.kept = ${view})`);
  // The page has the focus and tries to take the key.
  await ask("run", 3, `void addEventListener("keydown", event => { window.saw = event.key; event.preventDefault(); }, true)`);
  await drawn(3);
  await ask("key", 3, "J", [modifier]);
  await eventually(() => ask("run", 3, "window.saw"), "j");
  await switchTo(1, "Team", 3, 2);
  await click(".switch");
  await eventually(names, ["Team*", "Studio", pagesName()]);
  await click(".conn", "Studio");
  await eventually(() => ask("order"), [0, 3]);
  await switchTo(3, pagesName(), 3, 1);
  for (const view of [1, 2, 3]) assert.equal(await ask("run", view, "window.kept"), view, "The page was loaded again");
  assert.equal(await ask("run", 3, "window.saw"), "j", "The page saw the app's own keys");
  assert.deepEqual(loads, ["Team", "Studio"]);
  assert.deepEqual(readList(), ["Team", "Studio"]);
});

it("keeps dialogs of a page away from the window", async () => {
  await startWithServers();
  for (const view of [1, 2]) {
    const went = ask("run", view, "alert('Sign in again'); confirm('Sure?')");
    assert.equal(await Promise.race([went, pause(5000).then(() => "blocked")]), false);
    assert.equal(await ask("enabled"), true);
  }
});

it("leaves the keyboard where it is when a page below loads again", async () => {
  await startWithServers();
  await click(".switch");
  await click(".menu button", "Add server");
  await eventually(() => ask("order"), [2, 0]);
  const focused = () => Promise.all([0, 1, 2].map(view => ask("run", view, "document.hasFocus()")));
  await eventually(focused, [true, false, false]);
  for (const [view, place] of [[1, "Team"], [2, "Studio"]] as const) {
    for (const again of ["itself", "crash"]) {
      const count = loads.length;
      if (again === "itself") await ask("run", view, "void location.reload()");
      else {
        await ask("crash", view);
        await ask("reload", view);
      }
      await eventually(async () => loads.slice(count), [place]);
      await eventually(() => ask("loading", view), false);
      await pause(300);
      assert.deepEqual(await focused(), [true, false, false], `${place} took the keyboard (${again})`);
    }
  }
  assert.equal(await ask("run", 0, "document.activeElement.id"), "address");
});

// Needs a window manager, which a bare Xvfb has not. If Openbox is missing, the test fails.
it("gives the keyboard back when a minimised window returns", { skip: process.platform !== "linux" && "Only Linux takes it away" }, async () => {
  // Openbox runs the command when it manages the windows. Before that, a request to minimise is lost.
  // It can print other lines earlier. It ends at once if the desktop has a window manager already.
  const manager = spawn("openbox", ["--startup", "echo manages-windows"], { stdio: ["ignore", "pipe", "ignore"] });
  let said = "";
  const manages = new Promise<void>(done => manager.stdout.on("data", part => {
    if ((said += part).split("\n").includes("manages-windows")) done();
  }));
  await Promise.race([manages, once(manager, "exit")]);
  try {
    await startWithServers();
    const focused = () => Promise.all([0, 1, 2].map(view => ask("run", view, "document.hasFocus()")));
    const returns = async (expected: boolean[]) => {
      await eventually(focused, expected);
      await ask("minimize");
      await eventually(async () => [await ask("minimized"), ...await focused()], [true, false, false, false]);
      await ask("restore");
      await eventually(() => ask("minimized"), false);
      await eventually(focused, expected);
    };
    await returns([false, false, true]);
    await click(".switch");
    await click(".menu button", "Add server");
    await eventually(() => ask("order"), [2, 0]);
    await returns([true, false, false]);
    assert.equal(await ask("run", 0, "document.activeElement.id"), "address");
  } finally { manager.kill(); }
});

it("keeps a click and the focus when a message arrives in between", async () => {
  await startWithServers();
  await ask("key", 2, ",", [modifier]);
  const state = await ask("run", 0, "reslope.state()");
  for (const down of [false, true, false]) {
    const point = await pointOf("[aria-label='Remove Team']");
    await ask("mouse", 0, "mousePressed", ...point);
    const focus = () => ask("run", 0, "document.activeElement.ariaLabel ?? document.activeElement.innerText");
    assert.equal(await focus(), "Remove Team");
    await ask("sendState", { ...state, trouble: down ? "down" : null });
    await pause(100);
    assert.equal(await focus(), "Remove Team");
    await ask("mouse", 0, "mouseReleased", ...point);
    await eventually(() => shows("#remove"), "Remove Team?");
    await click(".dialog .btn", "Cancel");
    await eventually(() => shows("#remove"), null);
  }
});

it("refuses a download from a page that is not in front", async () => {
  await startWithServers();
  const download = (view: number) => ask("run", view, `void Object.assign(document.createElement("a"), { href: location.href.replace(/[/]?$/, "/file"), download: "" }).click()`);
  await download(1);
  await eventually(async () => downloads, ["Team refused"]);
  await download(2);
  await eventually(async () => downloads, ["Team refused", "Studio allowed"]);
  await ask("key", 2, ",", [modifier]);
  await eventually(() => ask("order"), [2, 0]);
  await download(2);
  await eventually(async () => downloads, ["Team refused", "Studio allowed", "Studio refused"]);
});

it("gives the app's calls to its own view only", async () => {
  await startWithServers();
  assert.match(await ask("preload", 0), /preload\.cjs$/);
  const own = await ask("run", 0, "Object.keys(reslope).sort()");
  assert.deepEqual(own, ["add", "check", "cover", "onShow", "onState", "open", "remove", "retry", "state"]);
  for (const view of [1, 2]) {
    assert.equal(await ask("preload", view), null);
    assert.equal(await ask("run", view, "typeof reslope + typeof require + typeof process"), "undefined".repeat(3));
  }
  await assert.rejects(ask("run", 0, "reslope.open({})"), /Refused: open/);
  await assert.rejects(ask("run", 0, "reslope.cover(true, 1)"), /Refused: cover/);
});

it("keeps the app's own view on its own files", async () => {
  await startWithServers();
  const address = await ask("address", 0);
  const before = arrived.length;
  await ask("run", 0, `void (location.href = ${JSON.stringify(neighbourAddress + "/own")})`);
  assert.equal(await ask("run", 0, `fetch(${JSON.stringify(neighbourAddress + "/own")}, { mode: "no-cors" }).then(() => "sent", () => "refused")`), "refused");
  assert.equal(await ask("run", 0, `String(window.open(${JSON.stringify(neighbourAddress + "/own")}))`), "null");
  await pause(300);
  assert.equal(await ask("address", 0), address);
  assert.equal(arrived.length, before);
});

it("removes a server and what the app stored for it", async () => {
  await startWithServers();
  await ask("run", 1, `void (document.cookie = "left=1")`);
  await eventually(() => ask("cookies", 1), 1);
  await ask("key", 2, ",", [modifier]);
  await click("[aria-label='Remove Team']");
  assert.match(await shows(".dialog"), /^Remove Team\?/);
  await click(".btn.danger", "Remove");
  await eventually(() => ask("closed", 1), true);
  // Each time after the page's process has ended, and again for the cookie that came late.
  await eventually(() => ask("cleared"), [true, true]);
  await eventually(() => ask("cookies", 1), 0);
  await eventually(() => ask("run", 0, "document.activeElement.innerText.trim()"), "Add server");
  await click(".back");

  // This one has closed itself, so there is no view left to clear.
  await addServer(installationsAddress + "/Brief");
  await click(".btn.primary", "Open Brief");
  await eventually(() => ask("order"), [0, 3]);
  await drawn(3);
  await switchTo(1, "Studio", 3, 2);
  await click(".switch");
  await eventually(names, ["Studio*", "Brief"]);
  await switchTo(2, "Brief", 0, 3);
  await ask("run", 3, `document.cookie = "left=1"; void window.close()`);
  await eventually(() => ask("closed", 3), true);
  assert.equal(await ask("cookies", 3), 1);
  await ask("key", 0, ",", [modifier]);
  await click("[aria-label='Remove Brief']");
  await click(".btn.danger", "Remove");
  await eventually(async () => (await ask("cleared")).length, 4);
  await eventually(() => ask("cookies", 3), 0);
  await eventually(() => shows(".dialog"), null);
  assert.deepEqual(readList(), ["Studio"]);
});

it("keeps both buttons in view when a server with a long address is removed", async () => {
  await startWithServers("/project".repeat(62));
  await makeSmall();
  await ask("key", 2, ",", [modifier]);
  await click("[aria-label='Remove Team']");
  await eventually(() => ask("run", 0, "document.querySelectorAll('.dialog .btn').length"), 2);
  assert.deepEqual(await outOfReach(".dialog .btn"), []);
  // The end of the text can still be read.
  await ask("run", 0, "document.querySelector('.dialog li:last-child').scrollIntoView({ block: 'end' })");
  assert.deepEqual(await outOfReach(".dialog .btn, .dialog li:last-child span"), []);
});

it("fits a long name on the screen after a server was added", async () => {
  await startWithServers();
  await makeSmall();
  const name = "W".repeat(60);
  await addServer(installationsAddress + "/" + name);
  await eventually(() => shows("h1"), "Signing in isn’t available yet");
  await ask("run", 0, "document.querySelector('.btn.primary').scrollIntoView({ block: 'end' })");
  assert.deepEqual(await outOfReach(".btn.primary, .back"), []);
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll("body, .center, .card, .card *, .strip, .strip *")]
    .filter(({ scrollWidth, clientWidth }) => clientWidth && scrollWidth > clientWidth)
    .filter(element => getComputedStyle(element).textOverflow !== "ellipsis").map(({ className, tagName }) => tagName + "." + className)`), []);
  await click(".btn.primary", "Open " + name);
  await eventually(() => ask("order"), [0, 3]);
});

/** The control that has the focus in the app's own view. */
const focus = () => ask("run", 0, "document.activeElement.ariaLabel ?? document.activeElement.innerText.trim()").catch(() => null);

it("says when a page has stopped working, and loads it again", async () => {
  await startWithServers();
  await ask("crash", 2);
  await eventually(() => shows("h1"), "This page stopped working.");
  assert.deepEqual(await ask("order"), [2, 0]);
  await eventually(focus, "Reload page");
  await drawn(0);
  await ask("enter", 0);
  await eventually(() => ask("order"), [0, 2]);
  assert.equal(await shows("h1"), null);

  // One that stops while it is behind says so when it is opened. The menu bar loads it again too.
  await ask("crash", 1);
  await pause(300);
  assert.deepEqual(await ask("order"), [0, 2]);
  await ask("key", 2, "1", [modifier]);
  await eventually(() => shows("h1"), "This page stopped working.");
  await ask("menu", "View", "Reload page");
  await eventually(() => ask("order"), [0, 1]);
  assert.deepEqual(loads, ["Team", "Studio", "Studio", "Team"]);
});

it("does not let a page stop a reload, a removal or the end of the app", async () => {
  await startWithServers();
  /** Chromium asks only pages that someone has used. */
  const hold = async (view: number) => {
    await drawn(view);
    await ask("run", view, `void addEventListener("beforeunload", event => event.preventDefault())`);
    await ask("click", view, 100, 100);
    await eventually(() => ask("run", view, "navigator.userActivation.hasBeenActive"), true);
  };
  await hold(2);
  await ask("menu", "View", "Reload page");
  await eventually(async () => loads, ["Team", "Studio", "Studio"]);
  await eventually(() => ask("loading", 2), false);
  await hold(2);
  await ask("key", 2, ",", [modifier]);
  await click("[aria-label='Remove Studio']");
  await click(".btn.danger", "Remove");
  await eventually(() => ask("closed", 2), true);
  await click(".back");
  await eventually(() => ask("order"), [0, 1]);
  await hold(1);
  app.send([0, "quit"]);
  assert.ok(await until(() => app.exitCode !== null, 10_000), "The page kept the app open");
});

it("brings its own view back", async () => {
  await startWithServers();
  await click(".switch");
  await eventually(() => ask("order"), [2, 0]);
  await ask("crash", 0);
  await eventually(() => shows(".switch b").catch(() => null), "Studio");
  await eventually(() => ask("order"), [0, 2]);
  await click(".switch");
  await eventually(names, ["Team", "Studio*"]);
  await click(".conn", "Team");
  await eventually(() => ask("order"), [0, 1]);
  assert.deepEqual(loads, ["Team", "Studio"]);
});

it("shows the colour of the theme until a page has drawn something", async () => {
  await startWithServers();
  assert.equal(await ask("background"), "#FCFCFC");
  await stop();
  await startAgain("--dark");
  await eventually(() => ask("order"), [0, 1]);
  assert.equal(await ask("background"), "#000000");
  assert.equal(await ask("colour", 1), "#000000");
  await ask("theme", "light");
  await eventually(() => ask("background"), "#FCFCFC");
  assert.equal(await ask("colour", 1), "#fcfcfc");
});

it("says that a page is loading until it arrives", async () => {
  await startWithServers();
  held.set("Brief", []);
  await addServer(installationsAddress + "/Brief");
  // A page that arrives quickly must not make the text flash, so the text stays hidden at first.
  await ask("run", 0, `{
    const times = window.times = [], text = () => document.querySelector(".wait");
    new MutationObserver(() => { if (text()) times[0] ??= performance.now(); }).observe(document.body, { childList: true });
    setInterval(() => { if (text()?.innerText) times[1] ??= performance.now(); }, 5);
  }`);
  await click(".btn.primary", "Open Brief");
  await eventually(() => shows(".wait"), "Loading…");
  await eventually(() => ask("run", 0, "times.length"), 2);
  const [added, shown] = await ask("run", 0, "times");
  assert.ok(shown - added > 250, `The text was there after ${shown - added} ms`);
  assert.deepEqual(await ask("order"), [3, 0]);
  await until(() => held.get("Brief")!.length > 0, 5000);
  held.get("Brief")!.forEach(answer => answer());
  await eventually(() => ask("order"), [0, 3]);
  await eventually(() => shows(".wait"), null);
});

it("keeps the keyboard in the menu when a page arrives", async () => {
  await startWithServers();
  held.set("Brief", []);
  await addServer(installationsAddress + "/Brief");
  await click(".btn.primary", "Open Brief");
  await eventually(() => shows(".wait"), "Loading…");
  await click(".switch");
  await eventually(async () => (await focus())?.split("\n")[0], "Brief");
  await until(() => held.get("Brief")!.length > 0, 5000);
  held.get("Brief")!.forEach(answer => answer());
  await eventually(() => shows(".wait"), null);
  assert.match(await focus(), /^Brief/);
  await ask("key", 0, "Up");
  await eventually(async () => (await focus())?.split("\n")[0], "Studio");
  await drawn(0);
  await ask("enter", 0);
  await eventually(() => ask("order"), [0, 2]);
});

it("puts the focus where the next key belongs", async () => {
  await startWithServers();
  await click(".switch");
  assert.match(await focus(), /^Studio/);
  await click(".menu button", "Add server");
  await type("http://192.0.2.1:99999");
  await click(".btn.primary");
  await eventually(() => shows(".msg b"), "This isn’t a web address");
  assert.deepEqual(await ask("run", 0, "[document.activeElement.id, document.activeElement.selectionStart]"), ["address", 22]);
  await click(".btn.ghost", "Cancel");
  await ask("key", 2, ",", [modifier]);
  await click("[aria-label='Remove Team']");
  await eventually(focus, "Cancel");
  await ask("enter", 0);
  await eventually(focus, "Remove Team");
  assert.equal(await shows(".dialog"), null);

  // At the start, without a server and with one that gives no answer.
  await stop();
  const closed = createServer(), address = await listen(closed);
  closed.close();
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ connections: [{ id: "Gone", baseUrl: address, allowInsecureHttp: true, label: "Gone", createdAt: 1 }] }));
  await startAgain();
  await eventually(() => shows("h1").catch(() => null), "This server can’t be reached.");
  await eventually(focus, "Try again");
  await stop();
  rmSync(join(profile, "servers.json"));
  await startAgain();
  await eventually(() => shows("h1").catch(() => null), "Welcome to Reslope");
  await eventually(async () => (await focus())?.split("\n")[0], "Add a server");
  await drawn(0);
  await ask("enter", 0);
  await eventually(() => shows("h1"), "Add a server");
});

it("keeps the list for the next start, and explains a server that is gone", async () => {
  await startWithServers();
  await stop();
  assert.deepEqual(readList(), ["Team", "Studio"]);
  const before = loads.length;
  await startAgain();
  await eventually(() => ask("order").catch(() => null), [0, 1]);
  await eventually(async () => loads.slice(before), ["Studio"]);
  const { port } = installations.address() as AddressInfo;
  installations.closeAllConnections();
  await new Promise(done => installations.close(done));
  await stop();
  await startAgain();
  await eventually(() => shows("h1").catch(() => null), "This server can’t be reached.");
  await once(installations.listen(port, "127.0.0.1"), "listening");
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, 1]);
  await eventually(() => ask("run", 1, "document.title"), "Studio");
  // A page that closes itself leaves the same screen behind.
  await ask("run", 1, "void window.close()");
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, 2]);
});

it("starts with an empty list when the file is damaged, and keeps the file", async () => {
  await startWithServers();
  const file = join(profile, "servers.json"), damaged = readFileSync(file, "utf8").slice(0, -20);
  await stop();
  writeFileSync(file, damaged);
  await startAgain();
  await eventually(() => shows("h1").catch(() => null), "Welcome to Reslope");
  const kept = readdirSync(profile).filter(name => name.startsWith("servers.json"));
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^servers\.json\.damaged-/);
  assert.equal(readFileSync(join(profile, kept[0]), "utf8"), damaged);
});

it("says when the list comes from a newer version of the app, and leaves it alone", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  writeFileSync(join(profile, "servers.json"), '{"version":2}');
  start();
  await once(app, "exit");
  assert.equal(app.exitCode, 1);
  assert.deepEqual(boxes, ["Reslope can’t open your list of servers A newer version of the app wrote it. Update the app, then start it again."]);
  assert.equal(readFileSync(join(profile, "servers.json"), "utf8"), '{"version":2}');
});
