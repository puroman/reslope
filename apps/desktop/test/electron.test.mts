import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
async function eventually<T>(read: () => Promise<T>, expected: T) {
  let seen = await read();
  for (const end = Date.now() + 10_000; !isDeepStrictEqual(seen, expected) && Date.now() < end; seen = await read()) await pause(50);
  assert.deepEqual(seen, expected);
}
const profile = mkdtempSync(join(tmpdir(), "reslope-desktop-"));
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
const loads: string[] = [];
const installations = createServer((request, response) => {
  const [, place, ...rest] = request.url!.split("/");
  if (rest.join("/") !== "api/v1/instance") {
    loads.push(place);
    return response.setHeader("content-type", "text/html").end(`<!doctype html><title>${place}</title><body>${place}`);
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
    waiting.set(++asked, { resolve, reject });
    app.send([asked, action, ...values]);
  });
}

function start(...options: string[]) {
  // The package's types describe the module inside the app. Outside it, the export is the program's path.
  // Behind other windows or a locked screen, a page counts as hidden and gets no clicks. The switch turns that off.
  app = spawn(String(electron), ["--disable-backgrounding-occluded-windows", join(import.meta.dirname, "app.mjs"), "--user-data-dir=" + profile, ...options],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] }).on("message", message => {
      const { opened: address, note: text, id, result, error } = message as { opened?: string; note?: string; id?: number; result?: unknown; error?: string };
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
  rmSync(profile, { recursive: true, force: true });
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
async function click(selector: string, text = "") {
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
  await ask("click", 0, ...point);
}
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
const modifier = process.platform === "darwin" ? "meta" : "control";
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
  await ask("key", 3, "1", [modifier]);
  await eventually(() => ask("order"), [0, 2]);
  await click(".switch");
  await eventually(names, ["Team*", "Studio", pagesName()]);
  await click(".conn", "Studio");
  await eventually(() => ask("order"), [0, 3]);
  await ask("key", 3, "3", [modifier]);
  await eventually(() => ask("order"), [0, 1]);
  for (const view of [1, 2, 3]) assert.equal(await ask("run", view, "window.kept"), view, "The page was loaded again");
  assert.equal(await ask("run", 3, "window.saw"), "j", "The page saw the app's own keys");
  assert.deepEqual(loads, ["Team", "Studio"]);
});

it("gives the app's calls to its own view only", async () => {
  assert.match(await ask("preload", 0), /preload\.cjs$/);
  const own = await ask("run", 0, "Object.keys(reslope).sort()");
  assert.deepEqual(own, ["add", "check", "cover", "onShow", "onState", "open", "remove", "retry", "state"]);
  for (const view of [1, 2, 3]) {
    assert.equal(await ask("preload", view), null);
    assert.equal(await ask("run", view, "typeof reslope + typeof require + typeof process"), "undefined".repeat(3));
  }
  await assert.rejects(ask("run", 0, "reslope.open({})"), /Refused: open/);
  await assert.rejects(ask("run", 0, "reslope.cover(true, 1)"), /Refused: cover/);
});

it("keeps the app's own view on its own files", async () => {
  const address = await ask("address", 0);
  const before = arrived.length;
  await ask("run", 0, `void (location.href = ${JSON.stringify(neighbourAddress + "/own")})`);
  assert.equal(await ask("run", 0, `fetch(${JSON.stringify(neighbourAddress + "/own")}, { mode: "no-cors" }).then(() => "sent", () => "refused")`), "refused");
  assert.equal(await ask("run", 0, `String(window.open(${JSON.stringify(neighbourAddress + "/own")}))`), "null");
  await pause(300);
  assert.equal(await ask("address", 0), address);
  assert.equal(arrived.length, before);
});

it("removes a server", async () => {
  await ask("key", 1, ",", [modifier]);
  await click("[aria-label='Remove Team']");
  assert.match(await shows(".dialog"), /^Remove Team\?/);
  await click(".btn.danger", "Remove");
  await eventually(() => ask("closed", 2), true);
  await click(".back");
  await click(".switch");
  await eventually(names, ["Studio", pagesName() + "*"]);
  await ask("key", 0, "1", [modifier]);
  await eventually(() => ask("order"), [0, 3]);
});

it("keeps the list for the next start, and explains a server that is gone", async () => {
  await stop();
  assert.deepEqual(JSON.parse(readFileSync(join(profile, "servers.json"), "utf8")).connections.map((item: { label: string }) => item.label), ["Studio"]);
  start();
  await eventually(() => ask("order").catch(() => null), [0, 1]);
  await eventually(async () => loads, ["Team", "Studio", "Studio"]);
  const { port } = installations.address() as AddressInfo;
  installations.closeAllConnections();
  await new Promise(done => installations.close(done));
  await stop();
  start();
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
