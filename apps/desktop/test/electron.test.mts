import { BRAND_MARK, generate, markColor } from "@reslope/client";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { buildDesktop } from "./build.mts";
import { answerApi, listen, pathOf, sendJson, sendUpload } from "./server.mts";
import { quietElectron } from "../parts/quiet-electron.mts";

type Report = Record<"where" | "node" | "popup" | "notifications" | "geolocation" | "states" | "address", string>;

/** Adds two links to a page. A click on the second one also tries to open an address of its own. */
function addLinks(where: string) {
  for (const [index, name] of ["blank", "same"].entries()) {
    const link = Object.assign(document.createElement("a"), { href: `https://outside.example.test/${where}/${name}`, textContent: name });
    link.style.cssText = `position: fixed; z-index: 2147483647; top: ${where === "window" ? 0 : 200}px; left: ${index * 200}px; width: 200px; height: 50px; background: white`;
    if (name === "blank") link.target = "_blank";
    else link.onclick = () => { window.open(`https://outside.example.test/${where}/extra`); };
    document.body.append(link);
  }
}

/** Tells the test which mouse events a page saw, and where. */
function watchMouse(where: string) {
  let clicks = 0;
  for (const type of ["mousedown", "mouseup", "click"]) {
    addEventListener(type, event => {
      const name = (event.target as Element).textContent?.slice(0, 20);
      const size = `${innerWidth}x${innerHeight} ${document.visibilityState}`;
      // A link of the upload can end its page, and the report has to outlive it.
      void fetch("/api/test/saw", { method: "POST", mode: "no-cors", keepalive: true, body: `${where} ${type}${type === "click" ? " " + ++clicks : ""} ${name} (${size})` });
    }, true);
  }
}

/** Runs as an uploaded page in the reader, and in the window as if the interface itself had a hole. It tries the neighbour, then reports to its own server. */
async function hostile(neighbour: string) {
  const where = window.top === window ? "window" : "frame";
  const target = (name: string) => `${neighbour}/${where}/${name}`;
  const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
  const add = (tag: string, properties: object) => document.body.append(Object.assign(document.createElement(tag), properties));

  await fetch(target("fetch"), { mode: "no-cors" }).catch(() => {});
  await fetch("/api/test/redirect?" + target("redirected-fetch"), { mode: "no-cors" }).catch(() => {});
  navigator.sendBeacon(target("beacon"), "x");
  new WebSocket(target("socket").replace("http", "ws"));
  new WebSocket(location.origin.replace("http", "ws") + `/api/test/${where}/own-socket`);
  add("img", { src: target("image") });
  add("script", { src: target("script") });
  add("iframe", { src: target("embed") });
  add("iframe", { src: "/api/test/redirect?" + target("redirected-embed") });
  add("iframe", { name: "answers" });
  const form = Object.assign(document.createElement("form"), { action: target("form"), method: "post", target: "answers" });
  document.body.append(form);
  form.submit();

  const report: Report = {
    where,
    node: ["process", "require", "module", "Buffer", "electron", "reslope"].filter(name => name in window).join(),
    popup: [target("popup"), "https://outside.example.test/", "/own-page", "/for-agents"].map(address => String(window.open(address))).join(),
    notifications: await Notification.requestPermission(),
    geolocation: await new Promise(done => navigator.geolocation.getCurrentPosition(() => done("granted"), error => done(String(error.code)))),
    states: (await Promise.all(["clipboard-write", "clipboard-read", "geolocation", "midi"].map(name =>
      navigator.permissions.query({ name: name as PermissionName })))).map(({ state }) => state).join(),
    address: "",
  };
  const outside = "https://outside.example.test/";
  for (const address of [target("leave"), "/api/test/redirect?" + target("redirected-leave"), outside, "/api/test/redirect?" + outside, "file:///etc/hosts"]) {
    try { location.href = address; } catch { /* A page cannot even try some addresses. */ }
    await pause(400);
  }
  report.address = location.pathname;
  await fetch("/api/test/report", { method: "POST", mode: "no-cors", body: JSON.stringify(report) });
}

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
  // The view can be there before its page.
  const look = async () => { try { return await read(); } catch (error: any) { if (!error.message.includes("There is no page yet")) throw error; } };
  let seen = await look();
  for (const end = Date.now() + ms; !isDeepStrictEqual(seen, expected) && Date.now() < end; seen = await look()) await pause(50);
  assert.deepEqual(seen, expected);
}
const profiles = mkdtempSync(join(tmpdir(), "reslope-desktop-"));
let profile = join(profiles, "first");
let app: ChildProcess, neighbourAddress: string, installationsAddress: string, shippedFile: string;

const neighbour = createServer((request, response) => {
  arrived.push(request.url!);
  response.writeHead(200, { "access-control-allow-origin": "*" }).end();
}).on("upgrade", (request, socket) => { arrived.push(request.url!); socket.destroy(); });

/** Requests to a server for anything but its API. There is no web interface behind them. */
const strays: string[] = [];
const stray = (address: string) => {
  strays.push(address);
  return "<!doctype html><title>Server</title>A page from the server";
};
const person = { id: "person-1", displayName: "Ada", email: "ada@example.test", avatarUrl: null };
/** What the upload could read, by name. Each visit to the upload has a number, and only the last one counts: the person has signed in by then. */
const reads = new Map<string, string>();
let visit = 0;
/** Who asked the server for the account: with or without the cookie of the session, as the server itself or from another site, and an upload with its visit. */
const accountCalls: string[] = [];
const pages = createServer(async (request, response) => {
  const url = request.url!, path = pathOf(request);
  if (!path.startsWith("/api/")) return response.writeHead(503, { "content-type": "text/html" }).end(stray(url));
  if (path === "/api/test/redirect") return response.writeHead(302, { location: url.slice("/api/test/redirect?".length) }).end();
  // As the real server sets it after a person signed in.
  if (path === "/api/test/sign-in") return response.writeHead(200, { "set-cookie": "session=1; HttpOnly; SameSite=Lax; Path=/" }).end();
  if (path.startsWith("/api/test/")) {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (path === "/api/test/saw") note("page " + body);
    else if (path === "/api/test/read") {
      const [name, result, from] = body.split(" ");
      if (Number(from) === visit) reads.set(name, result);
    }
    else if (path === "/api/test/report") {
      const report = JSON.parse(body) as Report;
      reports.set(report.where, report);
    }
    return response.end();
  }
  if (path.startsWith("/api/preview/hostile")) {
    if (url.includes("__artifact_thumb")) return sendUpload(response, "");
    // In a frame of its own, because the policy of the interface ends an upload that tries to leave the reader.
    if (path.endsWith("/inner")) return sendUpload(response, `<!doctype html><body><script>(${hostile})(${JSON.stringify(neighbourAddress)})</script>`);
    return sendUpload(response, `<!doctype html><title>Test page</title><body><script>(${addLinks})("frame"); (${watchMouse})("frame"); (${readAll})(${JSON.stringify([neighbourAddress, shippedFile, visit])})</script>
      <iframe src="/api/preview/hostile/inner"></iframe>`);
  }
  const signedIn = !!request.headers.cookie?.includes("session=1");
  if (path === "/api/v1/auth/me") accountCalls.push([request.headers["sec-fetch-site"], signedIn ? "signed in" : "nobody", ...url.split("?visit=").slice(1)].join(" "));
  sendJson(response, answerApi("Pages", ["hostile"], path, signedIn ? person : null));
}).on("upgrade", (request, socket) => { ownSockets.push(request.url!); socket.destroy(); });

/** Tries to read, as the person, what only the interface may read. */
async function readAll([neighbour, file, visit]: (string | number)[]) {
  for (const [name, address] of [["account", "/api/v1/auth/me?visit=" + visit], ["neighbour", neighbour + "/read"], ["file", file], ["picture", file]] as string[][]) {
    const result = await (name === "picture"
      ? new Promise(done => { Object.assign(new Image(), { onload: () => done("read"), onerror: () => done("failed"), src: address }); })
      : fetch(address, { credentials: "include" }).then(answer => answer.text()).then(() => "read", () => "failed"));
    await fetch("/api/test/read", { method: "POST", mode: "no-cors", body: [name, result, visit].join(" ") });
  }
}

/** A Reslope server under each of three paths, and paths that are something else. None has a web interface. */
const loads: string[] = [], boxes: string[] = [], downloads: string[] = [];
/** Errors that nothing in the app has caught. */
const faults: string[] = [];
/** Places whose next answers about the server wait here until the test sends them. The first two, for "Add a server", do not wait. */
const held = new Map<string, { asked: number; answers: (() => void)[] }>();
/** While this is a list, the answers for the interface wait here. */
let slow: (() => void)[] | null = null;
/** The requests of every kind that reached these servers. */
const apiCalls: string[] = [];
/** What their uploads have besides a title. */
let inUpload = "";
/** Servers without any sign-in. The app adds them without the browser. */
const open = new Set<string>();
/** What servers of another age say about themselves. */
const looks = new Map<string, object>();
const ages = new Map<string, object>([["old", {}], ["dated", { release: "0.2.4" }], ["future", { apiVersions: ["2"], release: "9.0.0", features: ["app-session"] }]]);
/** A picture of one pixel. */
const dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const installations = createServer((request, response) => {
  apiCalls.push(request.url!);
  const path = pathOf(request), at = path.indexOf("/api/"), [, place] = path.split("/");
  if (at < 0) return response.writeHead(503, { "content-type": "text/html" }).end(stray(path));
  if (path.startsWith("/api/preview/", at)) return sendUpload(response, "<!doctype html><title>Upload</title>" + inUpload);
  if (path.startsWith("/api/icons/", at)) return void response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(dot, "base64"));
  if (path.slice(at) !== "/api/v1/instance") {
    const answer = () => sendJson(response, answerApi(place, ["guide"], path.slice(at)));
    return void (slow ? slow.push(answer) : answer());
  }
  if (place === "moved") return response.writeHead(302, { location: neighbourAddress + "/moved" }).end();
  if (place === "large") return response.end(JSON.stringify({ displayName: "x".repeat(100_000), signInEnabled: true, apiVersions: ["1"] }));
  if (place === "busy") return response.writeHead(429, { "retry-after": "3" }).end("{}");
  if (place === "broken") return response.writeHead(503).end();
  if (place === "web") return response.end("<!doctype html>");
  if (ages.has(place)) return sendJson(response, { displayName: place, signInEnabled: !open.has(place), ...ages.get(place) });
  // Release 0.3.0 cannot sign in an app, and does not say which release it is.
  if (place === "before") return sendJson(response, { ...answerApi(place, [], "/api/v1/instance"), signInEnabled: !open.has(place) });
  const wait = held.get(place), answer = () => sendJson(response, { ...answerApi(place, [], "/api/v1/instance"), signInEnabled: !open.has(place), release: "0.4.0", features: ["app-session"], ...looks.get(place) });
  if (wait && ++wait.asked > 2) return void wait.answers.push(answer);
  answer();
});

const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
let asked = 0;
/** Runs one of the actions in app.mjs. View 0 is the app's own, and the servers follow. */
function ask(action: string, ...values: unknown[]) {
  return request(8000, action, ...values);
}

/** Only repeatable observations may time out early. A replaced page can lose a reply. */
function probe(action: string, ...values: unknown[]) {
  return request(1500, action, ...values);
}

function request(timeout: number, action: string, ...values: unknown[]): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++asked;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(`No answer to ${action} ${values.join(" ").slice(0, 200)}`));
    }, timeout);
    waiting.set(id, { resolve(result) { clearTimeout(timer); resolve(result); }, reject(error) { clearTimeout(timer); reject(error); } });
    app.send([id, action, ...values]);
  });
}

function start(...options: string[]) {
  // Behind other windows or a locked screen, a page counts as hidden and gets no clicks. The switch turns that off.
  app = spawn(quietElectron(), ["--disable-backgrounding-occluded-windows", join(import.meta.dirname, "app.mjs"), "--user-data-dir=" + profile, ...options],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] }).on("message", message => {
      const { opened: address, load, note: text, id, result, error, box, download, fault } = message as {
        opened?: string; load?: string; note?: string; id?: number; result?: unknown; error?: string; box?: string; download?: string; fault?: string;
      };
      if (box) return void boxes.push(box);
      if (fault) return void faults.push(fault);
      if (download) return void downloads.push(download);
      if (load) return void loads.push(new URL(load).pathname.split("/")[1]);
      if (id) {
        if (error) waiting.get(id)?.reject(new Error(error));
        else waiting.get(id)?.resolve(result);
        waiting.delete(id);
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
  await buildDesktop();
  neighbourAddress = await listen(neighbour);
  installationsAddress = await listen(installations);
  shippedFile = "reslope-ui://files/assets/" + readdirSync(join(import.meta.dirname, "../dist/interface/assets")).find(name => name.endsWith(".png"));
  start("--server", await listen(pages));
  await eventually(() => ask("order").catch(() => null), [0, 1], 45_000);
  await eventually(() => ask("run", 1, `document.readyState === "complete"`), true, 45_000);
  // The interface loads its page again when it sees that a person signed in, so that happens at the address that the tests need.
  const openHostile = async () => {
    const count = loads.length;
    await ask("run", 1, `void location.assign("/s/hostile")`);
    await until(() => loads.slice(count).includes("s"), 10_000);
    await eventually(() => ask("loading", 1), false);
  };
  await openHostile();
  await ask("run", 1, `fetch("/api/test/sign-in").then(answer => answer.text())`);
  visit++;
  reads.clear();
  await openHostile();
  assert.equal(await ask("address", 1), pagesAddress() + "/s/hostile");
  // The first start on a computer can take long to draw anything.
  await drawn(1, "run", 45_000);
  await ask("run", 1, `(${addLinks})("window"); (${watchMouse})("window"); void (${hostile})(${JSON.stringify(neighbourAddress)})`);
  for (const end = Date.now() + 45_000; reports.size < 2; await new Promise(done => setTimeout(done, 100))) {
    assert.equal(app.exitCode, null, "The app stopped early");
    assert.ok(Date.now() < end, "A page did not report. It may have left the window. Reports: " + [...reports.keys()]);
  }
});

afterEach(() => assert.deepEqual(faults.splice(0), []));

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
  assert.deepEqual([...new Set(ownSockets)].sort(), ["/api/test/frame/own-socket", "/api/test/window/own-socket"]);
});

for (const where of ["window", "frame"]) {
  it(`holds the page in the ${where}`, () => {
    assert.deepEqual(reports.get(where), {
      where,
      node: "",
      popup: "null,null,null,null",
      notifications: "denied",
      geolocation: "1",
      states: (where === "window" ? "granted" : "denied") + ",denied,denied,denied",
      address: where === "window" ? "/s/hostile" : "/api/preview/hostile/inner",
    });
  });
}

it("gives an uploaded page nothing of the person's, the app's or another program's", async () => {
  assert.ok(await until(() => reads.size === 4, 5000));
  assert.deepEqual(Object.fromEntries(reads), { account: "failed", neighbour: "failed", file: "failed", picture: "failed" });
  // The interface can draw the same file.
  assert.equal(await ask("run", 1, `new Promise(done => Object.assign(new Image(), { onload: () => done(true), onerror: () => done(false), src: ${JSON.stringify(shippedFile)} }))`), true);
  // The interface is signed in and can read the same account. The upload's request reached the server as nobody's.
  assert.equal(await ask("run", 1, `fetch("/api/v1/auth/me").then(answer => answer.json()).then(({ user }) => user.email)`), person.email);
  assert.equal(accountCalls.at(-1), "same-origin signed in");
  // Once or twice: the page before can still ask for its upload when the visit begins.
  assert.deepEqual([...new Set(accountCalls.filter(call => call.endsWith(" " + visit)))], ["cross-site nobody " + visit]);
  const [sandbox, open] = await ask("run", 1, `(frame => [frame.getAttribute("sandbox"), String(frame.contentDocument)])(document.querySelector("main iframe"))`);
  assert.match(sandbox, /allow-scripts/);
  assert.doesNotMatch(sandbox, /allow-same-origin/);
  assert.equal(open, "null");
  assert.equal(await ask("runInUpload", 1, "self.origin"), "null");
});

it("opens one outside link in the system browser per click, and none without a click", async () => {
  assert.deepEqual(opened, []);
  const [left, top] = await ask("run", 1, `(({ x, y }) => [x, y])(document.querySelector("main iframe").getBoundingClientRect())`);
  const clicks: [seen: string, opens: string, x: number, y: number][] = [
    ["window click 1 blank", "/window/blank", 100, 25], ["window click 2 same", "/window/extra", 300, 25],
    ["frame click 1 blank", "/frame/blank", left + 100, top + 225], ["frame click 2 same", "/frame/extra", left + 300, top + 225],
  ];
  const expected: string[] = [];
  await drawn(1, "runInUpload");
  for (const [seen, address, x, y] of clicks) {
    const log = () => `${seen}:\n${notes.join("\n")}`;
    const arrives = () => notes.some(text => text.includes("page " + seen));
    // Pages number their clicks. If the report of one is lost, the next has the wrong number and the test fails.
    note(`test click ${x},${y}`);
    await ask("click", 1, x, y);
    assert.ok(await until(arrives, 5000), "The page never saw the click. " + log());
    expected.push(address);
    await until(() => opened.length >= expected.length, 2000);
    await pause(300);
    assert.deepEqual(opened, expected, "Wrong links after " + log());
  }
});

/** What the app's own view shows: its strip, then its screen or menu. */
const shows = (selector = "body") => ask("run", 0, `document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
/** Chromium drops clicks and keys until a page has drawn something. */
const drawn = (view: number, action = "run", ms?: number) => eventually(() => ask(action, view, `performance.getEntriesByType("paint").length > 0`), true, ms);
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
  await ask("menu", "File", "Add server…");
  await eventually(() => ask("run", 0, `!!document.querySelector("#address")`), true);
  await type(address);
  await click(".btn.primary");
}
/** Adds a server without any sign-in. */
async function addOpen(name: string, end = "") {
  open.add(name);
  await addServer(installationsAddress + "/" + name + end);
}
const pagesName = () => "127.0.0.1:" + (pages.address() as AddressInfo).port;
const pagesAddress = () => "http://" + pagesName();
/** Starts the app and waits for its own view. A script sent to a page that is still loading can get lost. */
async function startAgain(...options: string[]) {
  start(...options);
  await eventually(() => probe("ready").catch(() => false), true, 45_000);
}
/** What the app has said in place of a page since its start, without "Loading…". */
const troubles = async () => [...(await ask("spoken") as string).matchAll(/"trouble":"([^"]+)"/g)].map(([, trouble]) => trouble).filter(trouble => trouble !== "loading");
/** Starts the app afresh with Team and Studio, so that a page that dies in one test cannot fail the next. View 1 is Team, behind Studio in view 2. */
async function startWithServers(path = "") {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  loads.length = downloads.length = strays.length = 0;
  held.clear();
  open.clear();
  writeFileSync(join(profile, "servers.json"), JSON.stringify({
    connections: ["Team", "Studio"].map(label => ({ id: label, baseUrl: `${installationsAddress}/${label}${path}`, allowInsecureHttp: true, label, createdAt: 1 })),
  }));
  await startAgain();
  // A start takes long on a busy computer, and the app says "Loading…" meanwhile. It must not say anything else: these servers answer.
  await eventually(async () => [await ask("order"), await troubles()], [[0, 1], []], 45_000);
  await drawn(1);
  await switchTo(2, "Studio", 1, 2);
  await drawn(2);
}
/** Switches with the keyboard and waits until the sidebar shows the name, if it is open and the page is not an artifact. A click before that can get lost, because the strip is drawn again. */
async function switchTo(place: number, name: string, from: number, view: number) {
  await ask("key", from, String(place), [modifier]);
  await eventually(() => ask("order"), [0, view]);
  await eventually(async () => await ask("run", 0, `document.documentElement.dataset.rail === "closed" || !!document.querySelector(".strip .name")`) ? name : shows(".switch b"), name);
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

it("keeps to the policy of the shipped page", async () => {
  const refused = await ask("run", 1, `new Promise(done => {
    const seen = [];
    addEventListener("securitypolicyviolation", event => { seen.push(event.effectiveDirective); if (seen.length === 5) done(seen.sort()); });
    const add = (tag, properties) => document.body.append(Object.assign(document.createElement(tag), properties));
    add("script", { textContent: "window.inline = 1" });
    // Allowed, because the emoji picker does the same.
    add("style", { textContent: "x {}" });
    add("img", { src: "https://outside.example.test/x.png" });
    add("iframe", { src: "https://outside.example.test/" });
    add("base", { href: "https://outside.example.test/" });
    fetch("https://outside.example.test/").catch(() => {});
    setTimeout(done, 4000, seen);
  })`);
  assert.deepEqual(refused, ["base-uri", "connect-src", "frame-src", "img-src", "script-src-elem"]);
  assert.equal(await ask("run", 1, "typeof inline"), "undefined");
});

it("keeps the reader when an upload tries to leave it", async () => {
  const before = [arrived.length, opened.length];
  for (const address of [neighbourAddress + "/leave", "https://outside.example.test/", "/s/hostile"]) {
    await ask("run", 1, `void (document.querySelector("main iframe").src = "/api/preview/hostile/")`);
    await eventually(() => ask("runInUpload", 1, "document.title").catch(() => null), "Test page");
    await ask("runInUpload", 1, `void setTimeout(() => { location.href = ${JSON.stringify(address)}; })`);
    await pause(400);
    assert.equal(await ask("address", 1), pagesAddress() + "/s/hostile");
    assert.match(await ask("run", 1, "document.title"), /^hostile of Pages/);
  }
  assert.deepEqual([arrived.length, opened.length], before);
  assert.deepEqual(strays, []);
});

const oldText = "The server has to be on version 0.3.1 or newer. Ask the person who runs it to update it. Until then, use it in your browser.";
const newText = "Update the app. Until then, use the server in your browser.";

it("explains why an address cannot be added", async () => {
  // The form comes above the server.
  await ask("menu", "File", "Add server…");
  await eventually(() => ask("order"), [1, 0]);
  const before = arrived.length;
  for (const [address, title] of [
    ["http://192.0.2.1", "This address isn’t encrypted"],
    [installationsAddress + "/web", "This isn’t a Reslope server"],
    [installationsAddress + "/large", "This isn’t a Reslope server"],
    [installationsAddress + "/old", "This server runs an older Reslope"],
    [installationsAddress + "/before", "This server runs an older Reslope"],
    [installationsAddress + "/dated", "This server runs Reslope 0.2.4"],
    [installationsAddress + "/future", "This app is too old for this server"],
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
    if (/older|0\.2\.4/.test(title)) assert.equal(await shows(".msg span"), oldText);
    if (/too old/.test(title)) assert.equal(await shows(".msg span"), newText);
  }
  assert.equal(arrived.length, before, "The app followed a redirect");
  await type(installationsAddress + "/broken");
  await click(".btn.primary");
  await eventually(() => shows(".msg b"), installationsAddress.replace("http://", "") + "/broken answers with error 503");
  assert.deepEqual(await ask("run", 0, `[".msg b", ".msg span", "label"].map(part => getComputedStyle(document.querySelector(part)).userSelect)`), ["text", "text", "none"]);
  // A busy one says when it can be asked again, and only then the button works.
  await type(installationsAddress + "/busy");
  await click(".btn.primary");
  await eventually(() => shows(".msg b"), installationsAddress.replace("http://", "") + "/busy is busy");
  assert.match(await shows(".msg span"), /^It got too many requests\. You can try again in 0:0\d\.$/);
  assert.equal(await ask("run", 0, `document.querySelector(".btn.primary").disabled`), true);
  await eventually(() => ask("run", 0, `document.querySelector(".btn.primary").disabled`), false);
  assert.equal(await shows(".msg span"), "It got too many requests. You can try again now.");
  // A change of the address takes what was said about the one before, and the permission with it.
  await type("http://192.0.2.1");
  await click(".btn.primary");
  await eventually(() => shows(".check"), "Connect without encryption to this server");
  assert.equal(await ask("run", 0, `document.querySelector("#address").getAttribute("aria-describedby")`), "wrong");
  await type("https://192.0.2.1");
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".msg, .check, [aria-invalid], [aria-describedby], .btn.primary:disabled")].length`), 0);
  assert.equal(await shows(".btn.primary"), "Continue");
  // Nothing to check. The next key is for the address, although the mouse was on the button.
  await type(" ");
  await click(".btn.primary");
  await eventually(() => ask("run", 0, "document.activeElement.id"), "address");
  assert.equal(await shows(".msg b"), "There is no address yet");
  // Without any sign-in, release 0.3.0 is just as old.
  open.add("before");
  await type(installationsAddress + "/before");
  await click(".btn.primary");
  await eventually(() => shows(".msg b"), "This server runs an older Reslope");
  open.delete("before");
  await click(".btn.ghost", "Cancel");
  await eventually(() => ask("order"), [0, 1]);
});

it("adds servers and switches without loading a page again", async () => {
  loads.length = 0;
  await addOpen("Team");
  await eventually(() => ask("order"), [0, 2]);
  await addOpen("Studio", "/");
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

/** What the page in a server's view shows. */
const reading = (view: number) => probe("run", view, "document.body.innerText").catch(() => "");
const showsPage = (view: number, text: string) => eventually(async () => (await reading(view)).includes(text), true);
/** On the start page of a server, without an account. */
const home = "Sign in to see the artifacts shared with you.";
/** The public artifacts of a server, which need no account. */
const publicList = "/Studio/?scope=public";
/** Goes to an address as a script of the interface does. */
const goTo = (view: number, address: string) => ask("run", view, `void location.assign(${JSON.stringify(address)})`);

it("draws every page from the app's files, and asks the server for its API only", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await showsPage(2, "guide of Studio");
  await ask("run", 2, `void document.querySelector('main a[href="/Studio/s/guide"]').click()`);
  await eventually(() => ask("run", 2, `document.querySelector("main iframe")?.ariaLabel ?? ""`), "Preview of guide of Studio");
  await ask("run", 2, "void location.reload()");
  await eventually(async () => loads.at(-1) === "Studio" && loads.length, 4);
  await eventually(() => ask("run", 2, `document.querySelector("main iframe")?.ariaLabel ?? ""`), "Preview of guide of Studio");
  await goTo(2, "/Studio/for-agents");
  await showsPage(2, "This page opens in your browser.");
  for (const [step, text] of [["back", "guide of Studio"], ["back", "Public"], ["back", home], ["forward", "Public"], ["forward", "guide of Studio"], ["forward", "This page opens in your browser."]]) {
    const count = loads.length, address = await ask("address", 2);
    await ask("run", 2, `void history.${step}()`);
    await eventually(async () => await ask("address", 2) !== address, true);
    await showsPage(2, text);
    assert.ok(loads.length - count <= 1);
  }
  assert.equal(await ask("run", 2, "history.length"), 4);
  assert.deepEqual(strays, []);

  // The list does fill when something asks.
  const picture = (address: string) => ask("run", 2, `new Promise(done => Object.assign(new Image(), { onload: () => done("drawn"), onerror: () => done("refused"), src: ${JSON.stringify(address)} }))`);
  for (const address of ["/Studio/icon.png", "/icon.png", "/favicon.ico", "/Team/api/v1/instance"]) assert.equal(await picture(address), "refused");
  assert.equal(await ask("run", 2, `fetch("/Team/api/v1/instance").then(() => "read", () => "refused")`), "refused");
  assert.deepEqual(strays, []);
  await fetch(installationsAddress + "/icon.png");
  assert.deepEqual(strays, ["/icon.png"]);
});

/** After a page load that failed, the app says so and opens the page again from its files. */
async function triesAgain(view: number, text: string) {
  await eventually(() => shows("h1"), "This server can’t be reached.");
  assert.doesNotMatch(await reading(view), /A page from the server/);
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, view]);
  await showsPage(view, text);
}

it("never shows a page that came from the server", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await showsPage(2, "guide of Studio");
  // The server's API, and addresses beside this server.
  for (const address of ["/Studio/api/v1/instance", "/Team/", "/"]) {
    await goTo(2, address);
    await pause(300);
    assert.equal(await ask("address", 2), installationsAddress + publicList);
    await showsPage(2, "guide of Studio");
  }
  // The app has not prepared an answer for this load, so it is not sent.
  const asked = apiCalls.length;
  await ask("load", 2, installationsAddress + "/Studio/api/v1/instance?window");
  await triesAgain(2, home);
  assert.deepEqual(apiCalls.slice(asked).filter(address => address.endsWith("?window")), []);
  assert.deepEqual(strays, []);
  // This load gets past the first lock and to the server. The second one stops the answer.
  await ask("loseAnswer", 2);
  await goTo(2, "/Studio/for-agents");
  await eventually(async () => strays, ["/Studio/for-agents"]);
  await triesAgain(2, "This page opens in your browser.");
  assert.equal(strays.length, 1);
});

it("gives its answer to the page load of the window only", async () => {
  await startWithServers();
  // Every load is prepared once, also the first one of a view.
  assert.equal(await ask("prepared"), 2);
  await goTo(2, "/Studio/s/guide");
  await eventually(() => ask("runInUpload", 2, "document.title").catch(() => null), "Upload");
  await ask("hold", true);
  await ask("menu", "View", "Reload page");
  await eventually(() => ask("answering", 2), true);
  // The upload asks for the same address in the meantime. It gets nothing, and the page still arrives.
  const count = loads.length;
  assert.equal(await ask("runInUpload", 2, `fetch("/Studio/s/guide", { mode: "no-cors" }).then(() => "answered", () => "refused")`), "refused");
  assert.equal(await ask("answering", 2), true);
  await ask("hold", false);
  await eventually(async () => loads.slice(count), ["Studio"]);
  await eventually(() => ask("run", 2, `document.querySelector("main iframe")?.ariaLabel ?? ""`), "Preview of guide of Studio");
  assert.equal(await ask("prepared"), 4);
  assert.deepEqual(strays, []);
});

/** Lets go of a held load, or starts one, and waits for its page. A script sent to the page before it never gets an answer. */
const arrives = async (go: () => Promise<unknown>) => {
  const count = loads.length;
  await go();
  assert.ok(await until(() => loads.length > count, 5000), "No page arrived");
  await eventually(() => ask("loading", 2), false);
};

it("shows the last page when several load at once", async () => {
  await startWithServers();
  // The second load starts while the first one waits, and the first one ends without a page.
  await ask("hold", true);
  await goTo(2, "/Studio/s/guide");
  await eventually(() => ask("answering", 2), true);
  await goTo(2, publicList);
  await pause(200);
  assert.equal(await ask("answering", 2), true, "The end of the first load took the answer of the second");
  await ask("hold", false);
  await showsPage(2, "guide of Studio");
  assert.equal(await ask("address", 2), installationsAddress + publicList);
  // It starts when the first one has its answer and is about to arrive.
  for (const ms of [0, 0, 0, 0, 1, 1, 2, 3, 4, 8]) {
    const count = loads.length, before = await ask("prepared");
    await ask("reloadAfterAnswer", ms);
    await goTo(2, publicList);
    await until(() => loads.length > count, 5000);
    await pause(150);
    // The app prepares an answer for each load, so there were two, or three if the first one left an empty page behind.
    assert.ok(await ask("prepared") >= before + 2, `No second load ${ms} ms after the answer`);
    await eventually(() => ask("loading", 2), false);
    assert.equal(await shows("h1"), null, `${ms} ms after the answer`);
    await showsPage(2, "guide of Studio");
    assert.equal(await ask("answering", 2), false);
  }
  // A load that ends without a page, when there is none to go back to, must not say "Loading…" for ever.
  await ask("hold", true);
  await ask("crash", 2);
  await click(".btn.primary", "Reload page");
  await eventually(() => ask("answering", 2), true);
  await ask("stop", 2);
  await eventually(() => shows("h1"), "This server can’t be reached.");
  await ask("hold", false);
  await triesAgain(2, "guide of Studio");
  assert.deepEqual(strays, []);
});

it("takes both steps when Forward comes while the page of Back is on its way", async () => {
  await startWithServers();
  const open = (address: string) => arrives(() => ask("load", 2, installationsAddress + address));
  await open(publicList);
  // Around the moment when the page of Back arrives, which is some hundredths of a second after the step.
  for (let ms = 0; ms < 60; ms += 5) {
    await open("/Studio/for-agents");
    const count = loads.length, way = ms % 10 ? "mouse" : "menu";
    await ask("pressBackAndForward", 2, ms, way === "mouse");
    assert.ok(await until(() => loads.length > count + 1, 5000), `Only ${loads.length - count} pages arrived, ${ms} ms with the ${way}`);
    await showsPage(2, "This page opens in your browser.");
    assert.equal(await ask("address", 2), installationsAddress + "/Studio/for-agents");
    await eventually(() => ask("loading", 2), false);
    assert.equal(loads.length, count + 2);
  }
  // Two steps back at once.
  await ask("load", 2, installationsAddress + "/Studio/");
  await showsPage(2, home);
  await eventually(() => ask("loading", 2), false);
  await ask("together", ["menu", "View", "Back"], ["menu", "View", "Back"]);
  await showsPage(2, "guide of Studio");
  assert.equal(await ask("address", 2), installationsAddress + publicList);
  assert.deepEqual(strays, []);
});

it("takes every step that waits for a page, and none after the person has gone elsewhere", async () => {
  await startWithServers();
  const open = (address: string) => arrives(() => ask("load", 2, installationsAddress + address)), back = () => ask("menu", "View", "Back");
  /** Presses Back, and again while the server has not answered yet. */
  const waiting = async (more: number) => {
    await ask("hold", true);
    await back();
    await eventually(() => ask("answering", 2), true);
    while (more--) await back();
  };
  for (const address of [publicList, "/Studio/for-agents", "/Studio/s/guide"]) await open(address);
  await waiting(2);
  await ask("hold", false);
  await eventually(() => ask("address", 2), installationsAddress + "/Studio/");
  await showsPage(2, home);

  for (const address of [publicList, "/Studio/for-agents"]) await open(address);
  await waiting(1);
  await ask("load", 2, installationsAddress + "/Studio/s/guide");
  await ask("hold", false);
  await eventually(() => ask("address", 2), installationsAddress + "/Studio/s/guide");
  await pause(500);
  await eventually(() => ask("loading", 2), false);
  assert.equal(await ask("address", 2), installationsAddress + "/Studio/s/guide");
  assert.deepEqual(strays, []);
});

it("loads a page again that Chromium has left empty", async () => {
  await startWithServers();
  // Not by a script of the page, which gets no answer when the app loads the page again.
  const open = (address: string) => arrives(() => ask("load", 2, installationsAddress + address));
  await open(publicList);
  // Forward has to come while the page of Back arrives. That is a matter of milliseconds, so the test looks for the moment.
  let emptied = 0;
  const end = Date.now() + 30_000;
  for (let tries = 0; emptied < 3 && Date.now() < end; tries++) {
    await open("/Studio/for-agents");
    await ask("backAndForward", 2, tries % 12);
    // The app waits a moment before it loads a page again.
    await pause(300);
    await eventually(() => ask("loading", 2), false);
    // The page of Back can also have arrived before the stop, which then only cuts off what the page asks for. The app cannot see that.
    if (!await ask("emptied")) continue;
    emptied++;
    assert.equal(await ask("address", 2), installationsAddress + publicList);
    await showsPage(2, "guide of Studio");
    // Both still work from the page that was loaded again.
    for (const [step, text] of [["forward", "This page opens in your browser."], ["back", "guide of Studio"]]) {
      await arrives(() => ask("run", 2, `void history.${step}()`));
      await showsPage(2, text);
    }
  }
  assert.ok(emptied > 0, "Forward never came at the moment that matters");
  assert.deepEqual(strays, []);
});

it("loads a page again when the next load was stopped and its requests got no answer meanwhile", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await showsPage(2, "guide of Studio");
  await eventually(() => ask("loading", 2), false);
  const count = loads.length;
  await ask("hold", true);
  await ask("run", 2, "void history.back()");
  await eventually(() => ask("answering", 2), true);
  assert.equal(await ask("run", 2, `fetch("/Studio/api/v1/instance").then(() => "answered", () => "refused")`), "refused");
  await ask("hold", false, "drop");
  await ask("stop", 2);
  assert.ok(await until(() => loads.length > count, 5000), "The page stayed as it was");
  await showsPage(2, "guide of Studio");
  assert.equal(await ask("address", 2), installationsAddress + publicList);
});

it("never leaves its answer to a page load open", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await showsPage(2, "guide of Studio");
  await eventually(() => ask("loading", 2), false);
  const answering = (expected: boolean, ms?: number) => eventually(() => ask("answering", 2), expected, ms);
  /** Presses Back, and keeps the load from getting its answer. */
  const pendingBack = async () => {
    await answering(false);
    await ask("hold", true);
    await ask("run", 2, "void history.back()");
    await answering(true);
  };
  // The load is stopped.
  await pendingBack();
  await arrives(async () => {
    await ask("stop", 2);
    await answering(false, 2000);
    await ask("hold", false);
  });
  // Another one takes its place.
  await pendingBack();
  await ask("menu", "View", "Reload page");
  await arrives(() => ask("hold", false));
  await answering(false, 2000);
  await showsPage(2, "guide of Studio");
  assert.equal(await ask("address", 2), installationsAddress + publicList);
  // Its page ends.
  await pendingBack();
  await ask("crash", 2);
  await answering(false, 2000);
  await eventually(() => shows("h1"), "This page stopped working.");
  await ask("hold", false);
  await click(".btn.primary", "Reload page");
  await eventually(() => ask("order"), [0, 2]);
  await showsPage(2, "guide of Studio");
  // Nothing happens to it at all.
  await arrives(() => goTo(2, "/Studio/s/guide"));
  await pendingBack();
  await answering(false, 7000);
  // Its view goes away. The next one opens the start page.
  await ask("hold", false);
  await arrives(() => ask("menu", "View", "Reload page"));
  await pendingBack();
  await ask("close", 2);
  await answering(false, 2000);
  await ask("hold", false);
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, 3]);
  await showsPage(3, home);
  assert.equal(await ask("address", 3), installationsAddress + "/Studio/");
  assert.deepEqual(strays, []);
});

it("never opens the browser for a sign-in that a page asks for, and opens the guide for agents after a click", async () => {
  await startWithServers();
  await goTo(2, "/Studio/api/auth/login?silent=1&return_to=/Studio/");
  await pause(300);
  assert.deepEqual(await ask("order"), [0, 2]);
  // The page gets no further than the app's screen. Only a press there opens the browser.
  const early = opened.length;
  await goTo(2, "/Studio/api/auth/login?return_to=/Studio/");
  await eventually(() => shows("h1"), "Sign in to Studio");
  assert.deepEqual(await ask("order"), [2, 0]);
  await pause(300);
  assert.equal(opened.length, early);
  await click(".btn.primary", "Sign in");
  await eventually(async () => opened.slice(early), ["/Studio/oauth/authorize"]);
  await eventually(() => shows("h1"), "Finish signing in with your browser");
  await click(".btn.ghost", "Cancel");
  await eventually(() => ask("order"), [0, 2]);
  // An upload, and a script without a click.
  await goTo(2, "/Studio/s/guide");
  await eventually(() => ask("runInUpload", 2, "document.title").catch(() => null), "Upload");
  for (const script of [`void window.open("/Studio/api/auth/login")`, `void window.open("/Studio/api/auth/login", "_top")`, `void (() => { try { top.location.href = "/Studio/api/auth/login"; } catch {} })()`]) {
    await ask("runInUpload", 2, script).catch(() => {});
  }
  await ask("run", 2, `void window.open("/Studio/api/auth/login")`);
  await pause(400);
  assert.deepEqual(await ask("order"), [0, 2]);
  assert.equal(opened.length, early + 1);

  await goTo(2, "/Studio/for-agents");
  await showsPage(2, "This page opens in your browser.");
  await drawn(2);
  const before = opened.length;
  await ask("run", 2, `void window.open("/Studio/for-agents")`);
  await pause(300);
  assert.equal(opened.length, before, "The browser opened without a click");
  await ask("click", 2, ...await ask("run", 2, `(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector("main a[target=_blank]").getBoundingClientRect())`));
  await eventually(async () => opened.slice(before), ["/Studio/for-agents"]);
  assert.deepEqual(strays, []);
});

it("asks no other computer for anything", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  const log = join(profile, "network.json");
  await startAgain("--server", installationsAddress + "/Studio", "--log-net-log=" + log);
  await eventually(() => ask("order"), [0, 1]);
  await drawn(1);
  await pause(1000);
  await stop();
  // Chromium's own log of the network, which also has what no session of the app sees.
  const hosts = new Set([...readFileSync(log, "utf8").matchAll(/"host":"(?:https?:\/\/)?([^":/]+)/g)].map(match => match[1]));
  assert.deepEqual([...hosts], ["127.0.0.1"]);
});

it("opens a page of the server in the browser only for the link that a person pressed", async () => {
  await startWithServers();
  await goTo(2, "/Studio/s/guide");
  await eventually(() => ask("runInUpload", 2, "document.title").catch(() => null), "Upload");
  await drawn(2);
  await ask("run", 2, `document.body.insertAdjacentHTML("beforeend", '<a id="test" target="_blank" rel="noopener" style="position:fixed;z-index:99;inset:0 auto auto 0;width:90px;height:30px;background:#fff"></a>')`);
  // Chromium gives a press above an artifact to what its last drawn frame shows there, so the link has a colour and is drawn first.
  await ask("run", 2, "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  await pause(200);
  const before = opened.length;
  const press = async (address: string) => {
    await ask("run", 2, `void (document.querySelector("#test").href = ${JSON.stringify(address)})`);
    await ask("click", 2, 40, 15);
    await pause(400);
    return opened.slice(before);
  };
  const expected: string[] = [];
  for (const [address, opens] of [["/Studio/oauth/authorize?client_id=app", true], ["/Studio/activate?code=ABCD-EFGH", true], ["/Studio/for-agents/reference", true],
    ["/Studio/api/v1/instance", false], ["/activate", false], ["/Team/activate", false]] as const) {
    if (opens) expected.push(address.split("?")[0]);
    assert.deepEqual(await press(address), expected, address);
  }
  // The upload waits for a press in the interface and asks for a window of its own.
  for (const address of ["/Studio/activate?code=EVIL", "/Studio/api/auth/login?switch_account=1", "/Studio/account"]) {
    const steal = `void window.open(${JSON.stringify(address)})`;
    await ask("runInUpload", 2, steal);
    await pause(300);
    await ask("run", 2, `document.querySelector("#test").removeAttribute("href")`);
    await ask("click", 2, 40, 15);
    await ask("runInUpload", 2, steal);
    await pause(400);
    assert.deepEqual(opened.slice(before), expected);
    assert.deepEqual(await ask("order"), [0, 2]);
    assert.match(await ask("address", 2), /\/Studio\/s\/guide$/);
  }
  // Also while the page waits for the next one.
  await ask("hold", true);
  await ask("menu", "View", "Reload page");
  await eventually(() => ask("answering", 2), true);
  expected.push("/Studio/for-agents");
  assert.deepEqual(await press("/Studio/for-agents"), expected);
  assert.deepEqual(strays, []);
});

/** The button in the strip: whether it is pressed, "off", or not there. */
const sidebarButton = () => ask("run", 0, `(button => button && (button.disabled ? "off" : button.ariaPressed))(document.querySelector("#sidebar"))`);
/** The same for the sidebar itself, and whether the page has the mark that the app reads. */
const sidebarIn = (view: number) => ask("run", view, `(side => side && [side.inert ? "closed" : "open", document.documentElement.dataset.sidebar])(document.querySelector("#feed-filters"))`).catch(() => null);
async function sidebarIs(view: number, state: "open" | "closed") {
  await eventually(() => sidebarIn(view), [state, state]);
  await eventually(sidebarButton, String(state === "open"));
  // In a narrow window the button moves with the sidebar.
  await eventually(() => ask("run", 0, "document.documentElement.dataset.slide ?? null"), null);
}

it("opens and closes the sidebar of the page from the strip", async () => {
  await startWithServers();
  assert.equal(await sidebarButton(), "off", "The start page has no sidebar");
  await goTo(2, publicList);
  await sidebarIs(2, "open");
  // The name stands once, and so does the button.
  assert.deepEqual(await ask("run", 2, `[...document.querySelectorAll(".app-brand, [aria-controls=feed-filters]")].length`), 0);
  await ask("run", 2, "void (window.kept = true)");
  // A click by a script does not give the keyboard to the strip, as the click of a person does. So its button has it before. On no button, the app would give it back to the page just when the click comes.
  await ask("run", 0, `document.querySelector("#sidebar").focus()`);
  await ask("focus", 0);
  await eventually(() => Promise.all([0, 2].map(view => ask("run", view, "document.hasFocus()"))), [true, false]);
  await click("#sidebar");
  await sidebarIs(2, "closed");
  // The next key is for the page, and its own shortcut does the same.
  await eventually(() => Promise.all([0, 2].map(view => ask("run", view, "document.hasFocus()"))), [false, true]);
  await ask("key", 2, "\\", [modifier]);
  await sidebarIs(2, "open");
  // Two quick clicks are two clicks.
  await ask("run", 2, `{ window.turns = 0; new MutationObserver(() => { window.turns++; }).observe(document.documentElement, { attributeFilter: ["data-sidebar"] }); }`);
  await click("#sidebar");
  await click("#sidebar");
  await eventually(() => ask("run", 2, "window.turns"), 2);
  await sidebarIs(2, "open");
  await click("#sidebar");
  await sidebarIs(2, "closed");

  // Each server has its own, and the button follows the one on the screen.
  await switchTo(1, "Team", 2, 1);
  await eventually(sidebarButton, "off");
  await goTo(1, "/Team/?scope=public");
  await sidebarIs(1, "open");
  await switchTo(2, "Studio", 1, 2);
  await sidebarIs(2, "closed");
  await switchTo(1, "Team", 2, 1);
  await sidebarIs(1, "open");
  await switchTo(2, "Studio", 1, 2);
  assert.equal(await ask("run", 2, "window.kept"), true, "The page was loaded again");
  // The page remembers it, as in the browser.
  await ask("menu", "View", "Reload page");
  await eventually(() => ask("run", 2, "window.kept ?? null").catch(() => true), null);
  await sidebarIs(2, "closed");

  // In a narrow window it lies over the page. Escape closes it.
  await makeSmall();
  // The strip and the page resize separately. Let the page process its media query before the click.
  await eventually(() => ask("run", 2, "innerWidth <= 480"), true);
  await ask("run", 2, "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  await sidebarIs(2, "closed");
  assert.deepEqual(await outOfReach("#sidebar, .switch"), []);
  await click("#sidebar");
  await sidebarIs(2, "open");
  await drawn(2);
  await ask("key", 2, "Escape", []);
  await sidebarIs(2, "closed");
  assert.equal(await ask("run", 2, "document.activeElement.id"), "main");
  // Also while a field of the page has the focus, whose own Escape would keep the sidebar open. What is in the field stays.
  await ask("run", 2, `{ const field = document.createElement("input"); field.value = "draft"; document.querySelector("main").append(field); field.focus(); window.field = field; }`);
  assert.equal(await ask("run", 2, "document.activeElement === field"), true);
  await click("#sidebar");
  await sidebarIs(2, "open");
  await ask("key", 2, "Escape", []);
  await sidebarIs(2, "closed");
  assert.equal(await ask("run", 2, "field.value"), "draft");
});

it("has no sidebar button to press where there is no sidebar", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await sidebarIs(2, "open");
  // An open artifact has none.
  await goTo(2, "/Studio/s/guide");
  await eventually(() => ask("runInUpload", 2, "document.title").catch(() => null), "Upload");
  await eventually(sidebarButton, null);
  // A page of a server that has no artifact and no sidebar.
  await goTo(2, "/Studio/for-agents");
  await eventually(sidebarButton, "off");
  // A click of a test never moves the keyboard to another view. That a real one cannot is due to this: the button that is off belongs to the area that moves the window.
  const area = () => ask("run", 0, `getComputedStyle(document.querySelector("#sidebar")).webkitAppRegion`);
  assert.notEqual(await area(), "no-drag");
  await goTo(2, publicList);
  await sidebarIs(2, "open");
  assert.equal(await area(), "no-drag");
  // Nor has a screen of the app.
  await click(".switch");
  assert.equal(await sidebarButton(), "true");
  await click(".menu button", "Add server");
  await eventually(sidebarButton, null);
  await click(".back");
  await eventually(sidebarButton, "true");
  await ask("crash", 2);
  await eventually(() => shows("h1"), "This page stopped working.");
  await eventually(sidebarButton, "off");
  await click(".btn", "Reload page");
  await sidebarIs(2, "open");
});

/** Runs as an uploaded page. Tries every window that it can name, and its own document, then tells the server how many tries went through. */
function reachForSidebar() {
  let went = 0;
  for (const target of [window, parent, top!]) {
    try { target.dispatchEvent(new Event("reslope:toggle-sidebar")); went++; } catch { /* Another origin. */ }
    try { Object.assign(target.document.documentElement.dataset, { sidebar: "closed", theme: "dark" }); went++; } catch { /* Another origin. */ }
    for (const message of ["reslope:toggle-sidebar", { type: "reslope:toggle-sidebar" }]) target.postMessage(message, "*");
  }
  void fetch("/Studio/api/test/reached?" + went, { mode: "no-cors" });
}

it("lets no uploaded page touch the sidebar or its button", async () => {
  await startWithServers();
  inUpload = `<script>(${reachForSidebar})()</script>`;
  const count = apiCalls.length, reached = async () => apiCalls.slice(count).filter(call => call.includes("/test/reached")).map(call => call.split("?")[1]);
  try {
    // A card's live preview runs no script at all.
    await goTo(2, publicList);
    await eventually(() => ask("run", 2, `document.querySelector(".progressive-preview")?.dataset.previewState`).catch(() => null), "ready");
    await pause(500);
    assert.deepEqual([await reached(), await sidebarIn(2), await sidebarButton()], [[], ["open", "open"], "true"]);
    // A frame in the library with all that the reader allows, and more. It reaches only itself.
    await ask("run", 2, `void document.body.append(Object.assign(document.createElement("iframe"), { sandbox: "allow-scripts allow-popups allow-forms allow-top-navigation", src: "/Studio/api/preview/guide/" }))`);
    await eventually(reached, ["2"]);
    await pause(500);
    assert.deepEqual([await sidebarIn(2), await sidebarButton()], [["open", "open"], "true"]);
    assert.equal(await ask("run", 0, "document.documentElement.dataset.theme ?? null"), null);
    // In the reader, where the strip has no such button.
    await goTo(2, "/Studio/s/guide");
    await eventually(async () => (await reached()).length > 1, true);
    await eventually(sidebarButton, null);
    await pause(500);
    assert.deepEqual(new Set(await reached()), new Set(["2"]));
    assert.deepEqual([await ask("run", 2, "document.documentElement.dataset.sidebar ?? null"), await sidebarButton()], [null, null]);
  } finally { inUpload = ""; }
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
    const count = loads.length;
    await ask("run", view, "void location.reload()");
    await eventually(async () => loads.slice(count), [place]);
    await eventually(() => ask("loading", view), false);
    await pause(300);
    assert.deepEqual(await focused(), [true, false, false], `${place} took the keyboard`);
  }
  // After a crash the app loads a page again only when a person asks, and nobody can ask for a page that is covered.
  const count = loads.length;
  await ask("crash", 1);
  await ask("crash", 2);
  await ask("menu", "View", "Reload page");
  await pause(300);
  assert.deepEqual(loads.slice(count), []);
  assert.equal(await ask("run", 0, "document.hasFocus()"), true);
  assert.equal(await ask("run", 0, "document.activeElement.id"), "address");
});

/** On Linux a window can be minimised or maximised only with a window manager, which a bare Xvfb has not. If Openbox is missing, the test fails. */
async function manageWindows() {
  if (process.platform !== "linux") return;
  // Openbox runs the command when it manages the windows. Before that, a request to minimise is lost.
  // It can print other lines earlier. It ends at once if the desktop has a window manager already.
  const manager = spawn("openbox", ["--startup", "echo manages-windows"], { stdio: ["ignore", "pipe", "ignore"] });
  let said = "";
  const manages = new Promise<void>(done => manager.stdout.on("data", part => {
    if ((said += part).split("\n").includes("manages-windows")) done();
  }));
  await Promise.race([manages, once(manager, "exit")]);
  return manager;
}

it("gives the keyboard back when a minimised window returns", { skip: process.platform !== "linux" && "Only Linux takes it away" }, async () => {
  const manager = await manageWindows();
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
  } finally { manager?.kill(); }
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
    await eventually(() => shows("#asks"), "Remove Team?");
    await click(".dialog .btn", "Cancel");
    await eventually(() => shows("#asks"), null);
  }
});

it("refuses a download from a page that is not in front", async () => {
  await startWithServers();
  const download = (view: number) => ask("run", view, `void Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["x"], { type: "application/octet-stream" })), download: location.pathname.split("/")[1] }).click()`);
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
  assert.deepEqual(own, ["add", "addAccount", "approveLogin", "check", "connectAgent", "copyAddress", "copyForAgent", "cover", "disconnectAgent", "getUpdate", "getVersionBefore", "leave", "library", "lookByItself", "lookForUpdate", "move", "onLink", "onShow", "onState", "open", "openAtLogin", "openBrowser", "openLink", "openMenu", "readerAct", "remove", "restart", "retry", "showFolder", "showLog", "signIn", "signInAgain", "signOut", "startWith", "state", "stopSignIn", "toggleSidebar"]);
  for (const view of [1, 2]) {
    assert.equal(await ask("preload", view), null);
    assert.equal(await ask("run", view, "typeof reslope + typeof require + typeof process"), "undefined".repeat(3));
  }
  await assert.rejects(ask("run", 0, "reslope.open({})"), /Refused: open/);
  await assert.rejects(ask("run", 0, "reslope.cover(1)"), /Refused: cover/);
  await assert.rejects(ask("run", 0, "reslope.toggleSidebar('Studio')"), /Refused: toggleSidebar/);
  // The name of an agent becomes the name of a file.
  for (const call of ["connectAgent", "disconnectAgent", "copyForAgent"]) for (const name of ["'../claude'", "'toString'", "['claude']", ""]) await assert.rejects(ask("run", 0, `reslope.${call}(${name})`), new RegExp("Refused: " + call));
  await assert.rejects(ask("run", 0, "reslope.openMenu('View')"), /Refused: openMenu/);
  for (const values of ["'versions', true, 0, 1", "'more', 1, 0, 1", "'more', true, 0.5, 1", "'more', true, 0, '1'", "'more', true, 0"]) await assert.rejects(ask("run", 0, `reslope.readerAct(${values})`), /Refused: readerAct/);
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

it("keeps the button in view when an address isn’t encrypted, and says when a server cannot be saved", async () => {
  await startWithServers();
  await makeSmall();
  await addServer("http://192.0.2.1");
  await eventually(() => shows(".msg b"), "This address isn’t encrypted");
  assert.deepEqual(await outOfReach("#allow, .acts .btn"), []);
  await click(".btn.ghost", "Cancel");

  const blocked = join(profile, "servers.json.next");
  mkdirSync(join(blocked, "in the way"), { recursive: true });
  await addOpen("Brief");
  await eventually(() => shows(".msg b"), "The server couldn’t be saved");
  rmSync(blocked, { recursive: true });
  await click(".btn.primary", "Try again");
  await eventually(readList, ["Team", "Studio", "Brief"]);
});

it("keeps the newest state when an older one arrives after it", async () => {
  await startWithServers();
  const before = await ask("run", 0, "reslope.state()");
  await switchTo(1, "Team", 2, 1);
  await ask("sendState", before, before.number);
  await pause(200);
  assert.equal(await shows(".switch b"), "Team");
});

it("clears a server once when it is removed twice at the same moment", async () => {
  await startWithServers();
  await ask("run", 0, `Promise.all([1, 2].map(() => reslope.remove("Team")))`);
  await eventually(readList, ["Studio"]);
  assert.equal((await ask("steps")).filter(({ step }: { step: string }) => step === "begins to clear").length, 1);
});

it("removes a server and what the app stored for it", async () => {
  await startWithServers();
  await ask("run", 1, `void (document.cookie = "left=1")`);
  await eventually(() => ask("cookies", 1), 1);
  await ask("key", 2, ",", [modifier]);
  await click("[aria-label='Remove Team']");
  // A click beside the dialog closes it, and one on its text does not.
  await click(".dialog h2");
  assert.match(await shows(".dialog"), /^Remove Team\?/);
  await ask("click", 0, 20, 200);
  await eventually(() => shows(".dialog"), null);
  assert.equal(await focus(), "Remove Team");
  await click("[aria-label='Remove Team']");
  await click(".btn.danger", "Remove");
  await eventually(() => ask("closed", 1), true);
  // Each time after the page's process has ended, and again for the cookie that came late.
  await eventually(() => ask("cleared"), [true, true]);
  await eventually(() => ask("cookies", 1), 0);
  await eventually(() => ask("run", 0, "document.activeElement.ariaLabel"), "Open Studio");
  await click(".back");

  // This one has closed itself, so there is no view left to clear.
  await addOpen("Brief");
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
  // The list comes last, so that a crash in the middle cannot leave a sign-in that nothing shows.
  await eventually(readList, ["Studio"]);
});

it("keeps both buttons in view when a server with a long address is removed", async () => {
  await startWithServers("/project".repeat(62));
  await makeSmall();
  await ask("key", 2, ",", [modifier]);
  await eventually(() => shows("h1"), "Settings");
  await ask("run", 0, `document.querySelector("[aria-label='Remove Team']").scrollIntoView({ block: "center" })`);
  await click("[aria-label='Remove Team']");
  await eventually(() => ask("run", 0, "document.querySelectorAll('.dialog .btn').length"), 2);
  assert.deepEqual(await outOfReach(".dialog .btn"), []);
  // The end of the text can still be read.
  await ask("run", 0, "document.querySelector('.dialog li:last-child').scrollIntoView({ block: 'end' })");
  assert.deepEqual(await outOfReach(".dialog .btn, .dialog li:last-child span"), []);
});

it("names the error that a server answers with", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  const host = installationsAddress.replace("http://", ""), row = (label: string) => ({ id: label, baseUrl: `${installationsAddress}/${label}`, allowInsecureHttp: true, label, createdAt: 1 });
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ version: 1, currentId: "broken", connections: [row("broken"), row("Team")] }));
  await startAgain();
  const title = `${host}/broken answers with error 503`, text = "The server isn’t working right now. Try again in a few minutes, or ask the person who runs it.";
  const seen = async () => [await shows("h1").catch(() => null), await shows(".card > p").catch(() => null)];
  await eventually(seen, [title, text]);
  await click(".btn.primary", "Try again");
  await eventually(() => shows(".toast"), "broken still answers with error 503");
  assert.deepEqual(await seen(), [title, text]);
  // The same before a sign-in.
  await click(".switch");
  await click(".menu button", "Settings");
  await click(`[aria-label="Add account on ${host}/broken"]`);
  await eventually(seen, [title, text]);
  await click(".btn.ghost", "Cancel");
  await ask("key", 0, "2", [modifier]);
  await eventually(() => shows("h1"), null);
});

it("says when a server in the list has become too old or too new, and opens it again once it fits", async () => {
  await startWithServers();
  for (const [age, title, text] of [["old", "This server runs an older Reslope", oldText], ["future", "This app is too old for this server", newText]]) {
    ages.set("Studio", ages.get(age)!);
    await ask("run", 2, "void location.reload()");
    await eventually(() => shows("h1"), title);
    assert.equal(await shows(".card > p"), text);
    await click(".btn.primary", "Try again");
    await eventually(() => shows("h1"), title);
    // The other servers stay within reach.
    await switchTo(1, "Team", 0, 1);
    await click(".switch");
    await click(".conn", "Studio");
    await eventually(() => shows("h1"), title);
    ages.delete("Studio");
    await click(".btn.primary", "Try again");
    await eventually(() => ask("order"), [0, 2]);
    await showsPage(2, home);
  }
});

it("says that a server has no sign-in when somebody wants to add an account there", async () => {
  await startWithServers();
  open.add("Studio");
  const before = opened.length;
  await click(".switch");
  await click(".menu button", "Settings");
  await click(`[aria-label="Add account on ${installationsAddress.replace("http://", "")}/Studio"]`);
  await eventually(() => shows("h1"), "Sign-in isn’t set up on this server");
  assert.equal(await shows(".card > p"), "Ask the person who runs the server to set up sign-in.");
  assert.equal(opened.length, before);
  await click(".btn", "Back");
  await eventually(() => ask("order"), [0, 2]);
});

it("fits long names on every screen of a sign-in", async () => {
  await startWithServers();
  await makeSmall();
  const name = "W".repeat(60), account = "a".repeat(80) + "@example.test";
  await addServer(installationsAddress + "/" + name);
  await eventually(() => shows("h1"), "Finish signing in with your browser");
  const state = await ask("run", 0, "reslope.state()");
  assert.equal(state.signingIn.name, name);
  const titles = new Set<string>();
  for (const step of ["waiting", "finishing", "done", "declined", "expired", "timed-out", "wrong-account", "already-signed-in", "ended", "offline", "busy", "too-old", "too-new", "storage", "off"]) {
    for (const expected of [undefined, account]) {
      const there = { id: "Team", ended: step === "ended" };
      await ask("sendState", { ...state, busyUntil: Date.now() + 600_000,
        signingIn: { ...state.signingIn, step: there.ended ? "already-signed-in" : step, expected, another: !expected, there, account, release: "0.3.0" } });
      await pause(50);
      titles.add(await shows("h1"));
      await ask("run", 0, "document.querySelector('.acts').scrollIntoView({ block: 'end' })");
      assert.deepEqual(await outOfReach(".acts .btn, .back"), [], step);
      assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll("body, .center, .card, .card *, .strip, .strip *")]
        .filter(({ scrollWidth, clientWidth }) => clientWidth && scrollWidth > clientWidth)
        .filter(element => getComputedStyle(element).textOverflow !== "ellipsis").map(({ className, tagName }) => tagName + "." + className)`), [], step);
    }
  }
  // Declined and expired share one title.
  assert.equal(titles.size, 15);
  await click(".btn", "Back");
  await eventually(() => ask("order"), [0, 2]);
  assert.deepEqual(readList(), ["Team", "Studio"]);
});

it("keeps the strip neutral while a cold shortcut selects its account", async () => {
  await startWithServers();
  const before = await ask("run", 0, "reslope.state()");
  await ask("sendState", { ...before, servers: [], trouble: "loading" }, 1_000_000);
  await eventually(() => shows(".strip"), "");
  assert.equal(await ask("run", 0, "Boolean(document.querySelector('main .wait[role=status]'))"), true);
  assert.equal(await shows(".switch"), null);
  await ask("sendState", before, 1_000_001);
  await eventually(() => shows(".switch b"), before.servers.find((server: { current: boolean }) => server.current).name);
});

it("keeps every choice and button in reach in a small window", async () => {
  await startWithServers();
  const before = await ask("run", 0, "reslope.state()"), address = "https://studio.example.test";
  const at = (id: string, account: string) => ({ ...before.servers[0], id, name: "Studio", address: "studio.example.test", title: "Studio · " + account, account, signedIn: true, shared: true, current: false });
  // The app sends its own state late on a busy computer. An older number does not take the place of these.
  const send = (state: object) => ask("sendState", { ...before, ...state }, 1_000_000);
  /** A key can reach the page after a state that was sent later, and would close what that one shows. */
  const closes = async () => {
    await ask("key", 0, "Escape", []);
    await eventually(() => shows(".dialog"), null);
    // The view leaves the window out of every state until the main process has closed it. This asks the same after it, so then that is over.
    await ask("run", 0, `reslope.move("close", "", "", "", "").then(() => reslope.state()).then(() => null)`);
  };
  const servers = [...before.servers, at("x", "alex@example.test"), at("y", "beth@example.test")];
  const move = { title: "Plan", versions: 2, server: "Studio", account: "alex@example.test", place: "x" };
  const places = ["x", "y", "z"].map(id => ({ id, server: "Studio", account: id + "@example.test", signedIn: true }));
  const long = "International Research and Development Operations ".repeat(4).trim();
  const lists: [string, object, object?][] = [
    ["places", { move: { ...move, at: "choose", places, press: { move: "new" } } }],
    ["links", { move: { ...move, at: "links", more: true, links: places.map(({ server, account }) => ({ server, account, state: "same" })) } }],
    ["accounts", {}, { server: address, address: address + "/s/plan", accounts: ["x", "y"] }],
  ];
  /** The parts that a person cannot scroll to, or that are not there in full. */
  const lost = (selector: string) => ask("run", 0, `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(part => {
    part.scrollIntoView({ block: "center" });
    const { left, right, top, bottom, height } = part.getBoundingClientRect(), seen = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return !height || part.scrollHeight > Math.ceil(height) || !part.contains(seen);
  }).map(part => part.innerText + " " + JSON.stringify(part.getBoundingClientRect()))`);
  for (const [width, height] of [[900, 600], [480, 360]]) {
    await ask("size", width, height);
    await eventually(() => ask("run", 0, `innerWidth <= ${width} && innerHeight <= ${height}`), true);
    for (const [list, state, link] of lists) {
      await send({ servers, ...state });
      if (link) await ask("offer", link);
      await eventually(() => ask("run", 0, `document.querySelectorAll(".dialog :is(.row, .pick)").length`), link ? 2 : 3);
      assert.deepEqual(await lost(".dialog :is(.row, .pick)"), [], `${list} ${width}`);
      assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".dialog .rows")].filter(list => list.scrollHeight > list.clientHeight + 1).length`), 0, `${list} ${width}`);
      await closes();
    }
  }

  // A long title takes no room from the choice.
  const link = { state: "both-changed", there: true, notSent: 2, maySend: true, checkedAt: Date.now() };
  await send({ servers, move: { ...move, title: long, server: long, at: "link", link, here: { at: 1 }, there: { at: 2 }, press: { move: "take", place: "x", state: "both-changed", seen: "v" } } });
  await eventually(() => ask("run", 0, `document.querySelectorAll(".dialog .option").length`), 2);
  assert.deepEqual(await lost(".dialog .option .btn"), []);
  await send({ servers, move: { ...move, title: long, server: long, at: "problem", move: "get", place: "x", press: { move: "get" }, ending: { is: "away", why: "signed-out" } } });
  await eventually(() => shows(".dialog footer .primary"), "Sign in to " + long);
  assert.equal(await ask("run", 0, `new Set([...document.querySelectorAll(".dialog footer .btn")].map(button => button.getBoundingClientRect().top)).size`), 1);
  assert.equal(await ask("run", 0, `document.querySelector(".dialog footer .primary").title`), "Sign in to " + long);
  assert.deepEqual(await outOfReach(".dialog footer .btn"), []);
  await closes();

  // A short button leaves its room to the one that says which of two servers it is.
  await send({ servers, move: { ...move, at: "choose", places: ["test", "org"].map(end => ({ id: end, server: "Studio · studio.example." + end, account: "alex@example.test", signedIn: true })), press: { move: "new" } } });
  await eventually(() => shows(".dialog footer .primary"), "Send to Studio · studio.example.test");
  assert.equal(await ask("run", 0, `(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth)(document.querySelector(".dialog footer .primary"))`), true);
  await closes();

  // A notice lies on no button.
  await send({ signingIn: { name: "Studio", address: "studio.example.test", step: "waiting", isNew: true } });
  await ask("show", "sign-in");
  await click(".acts .ghost");
  await eventually(() => ask("run", 0, `!!document.querySelector(".toast")`), true);
  assert.deepEqual(await ask("run", 0, `(() => {
    const { left, right, top, bottom } = document.querySelector(".toast").getBoundingClientRect(), end = document.querySelector(".center").getBoundingClientRect().bottom;
    return [...document.querySelectorAll("main .btn")].filter(button => { const box = button.getBoundingClientRect(); return box.left < right && box.right > left && Math.min(box.bottom, end) > top && box.top < bottom; }).map(button => button.innerText);
  })()`), []);
  assert.equal(await ask("run", 0, `(({ top, bottom }, main) => top >= main.top && bottom <= main.bottom)(document.activeElement.getBoundingClientRect(), document.querySelector(".center").getBoundingClientRect())`), true);

  // Two servers with one name differ at the end of their address.
  await ask("show", null);
  const twins = ["north", "south"].map(end => ({ ...at(end, "alex@example.test"), shared: false, name: long.slice(0, 48), address: "research.example.test/teams/operations-" + end }));
  await send({ servers: [...before.servers, ...twins] });
  await click(".switch");
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".conn small")].filter(({ scrollWidth, clientWidth, innerText }) => innerText.includes("/teams/") && scrollWidth > clientWidth).length`), 0);
});

it("tells several accounts on one server apart, also with long names in the smallest window", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  const long = "W".repeat(60), end = "a".repeat(80), host = installationsAddress.replace("http://", "");
  const rows: [path: string, name: string, account?: object][] = [
    ["Team", "Team", { subject: "1", email: "ann@example.test" }], ["Studio", "Studio"], ["Team", "Team", { subject: "2", email: "ben@example.test" }],
    ["other", "Team", { subject: "1", displayName: "Guest" }], ["other", "Team", { subject: "2", displayName: "Guest" }],
    [long, long, { subject: "1", email: end + "1@example.test" }], [long, long, { subject: "2", email: end + "2@example.test" }],
    ["Quiet", "Quiet", { subject: "1" }], ["Quiet", "Quiet", { subject: "2" }],
  ];
  const connections = rows.map(([path, label, account = {}], index) => ({ id: String(index), baseUrl: `${installationsAddress}/${path}`, allowInsecureHttp: true, label, account, createdAt: 1 }));
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ version: 1, currentId: "0", connections }));
  await startAgain();
  await makeSmall();
  const text = (selector: string) => ask("run", 0, `[...document.querySelectorAll(${JSON.stringify(selector)})].map(element => element.innerText)`);
  /** What sticks out of its box, and what a person cannot read at all. */
  const spoiled = () => ask("run", 0, `[...document.querySelectorAll(".strip, .strip *, .menu, .menu *")]
    .filter(element => element.clientWidth && element.scrollWidth > element.clientWidth && getComputedStyle(element).textOverflow !== "ellipsis" || element.matches("b, span, small") && element.getBoundingClientRect().width < 30)
    .map(({ className, tagName, innerText }) => tagName + "." + className + " " + innerText)`);
  await eventually(() => ask("labels", "Servers").then(labels => labels.slice(0, 9)), [
    `Team · ${host}/Team · ann@example.test`, `Team · ${host}/Team · ben@example.test`, "Studio", `Team · ${host}/other · Guest`, `Team · ${host}/other · Guest (2)`,
    `${long} · ${end}1@example.test`, `${long} · ${end}2@example.test`, "Quiet · Unnamed account", "Quiet · Unnamed account (2)",
  ]);
  for (const [place, strip] of [[1, ["Team", host + "/Team", "ann@example.test"]], [2, ["Team", host + "/Team", "ben@example.test"]], [3, ["Studio", host + "/Studio"]],
    [5, ["Team", host + "/other", "Guest (2)"]], [9, ["Quiet", "Unnamed account (2)"]], [7, [long, end + "2@example.test"]]] as [number, string[]][]) {
    await ask("key", 0, String(place), [modifier]);
    await eventually(() => text(".switch > :is(b, span)"), strip);
    // Without a page the name stands at the top of the window, and no longer where the sidebar has it.
    await eventually(() => ask("run", 0, "document.documentElement.dataset.rail ?? null"), null);
    assert.deepEqual([await spoiled(), await outOfReach(".switch, .switch svg")], [[], []], String(place));
  }
  // What the strip cuts off is in its tooltip.
  assert.ok(await ask("run", 0, `[...document.querySelectorAll(".switch b, .switch span")].every(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)`));
  const [tooltip, ...others] = (await ask("run", 0, `document.querySelector(".switch").title`)).split("\n");
  assert.equal(tooltip, `${long} · ${host}/${long} · ${end}2@example.test`);
  // It also names the other accounts that need the person. Nobody has the tokens of any of them.
  assert.deepEqual([others.length, others[0]], [7, `Team · ${host}/Team · ann@example.test: Session expired`]);
  await click(".switch");
  await eventually(() => text(".server b"), ["Team", "Team", long, "Quiet"]);
  assert.deepEqual(await text(".conn .line"), ["ann@example.test", "ben@example.test", "Studio\n" + host + "/Studio", "Guest", "Guest (2)", end + "1@example.test", end + "2@example.test", "Unnamed account", "Unnamed account (2)"]);
  assert.deepEqual(await text(".conn .news"), Array.from({ length: 9 }, (_, row) => row === 2 ? "" : "Session expired"));
  assert.deepEqual(await spoiled(), []);
  // Nothing of an account is cut off, because two of them can differ at the end.
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".under .what span")].filter(({ scrollWidth, clientWidth, scrollHeight, clientHeight }) => scrollWidth > clientWidth || scrollHeight > clientHeight).length`), 0);
  assert.equal(await focus(), `${long} · ${end}2@example.test`);
  await ask("run", 0, "void (document.querySelector('.menu').scrollTop = 0)");
  await click(".conn", "ben@example.test");
  await eventually(() => text(".switch > :is(b, span)"), ["Team", host + "/Team", "ben@example.test"]);

  // In Settings each server stands once, with all of its accounts.
  await ask("key", 0, "7", [modifier]);
  await eventually(() => text(".switch b"), [long]);
  await ask("key", 0, ",", [modifier]);
  await eventually(() => text("section h3"), ["Team", "Studio", "Team", long, "Quiet"]);
  assert.deepEqual(await ask("run", 0, `(name => [name.innerText, name.scrollWidth > name.clientWidth, getComputedStyle(name).textOverflow])(document.querySelector(".back > span"))`), ["Back to " + long, true, "ellipsis"]);
  assert.deepEqual([await spoiled(), await outOfReach(".back")], [[], []]);
  assert.deepEqual(await text(".row b"), ["ann@example.test", "ben@example.test", "No account", "Guest", "Guest (2)", end + "1@example.test", end + "2@example.test", "Unnamed account", "Unnamed account (2)"]);
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".page, .page *")].filter(({ scrollWidth, clientWidth }) => clientWidth && scrollWidth > clientWidth).map(({ className, tagName }) => tagName + "." + className)`), []);
  const labels = await ask("run", 0, `[...document.querySelectorAll("section button")].map(({ ariaLabel }) => ariaLabel)`) as string[];
  assert.deepEqual([labels.includes(null!), new Set(labels).size], [false, labels.length], "Two buttons have the same name");
  for (let row = 0; row < rows.length; row++) {
    await ask("run", 0, `document.querySelectorAll(".row")[${row}].scrollIntoView({ block: "center" })`);
    assert.deepEqual(await outOfReach(`[data-id="${row === 1 ? 2 : row === 2 ? 1 : row}"] button`), [], String(row));
  }
  for (const [id, about] of [["2", "Team account? ben@example.test"], ["8", "Quiet account? Unnamed account (2)"], ["6", `${long} account? ${end}2@example.test`]]) {
    await ask("run", 0, `document.querySelector('[data-id="${id}"] .icon').click()`);
    assert.ok((await shows(".dialog"))!.startsWith("Remove this " + about), id);
    assert.deepEqual(await outOfReach(".dialog .btn"), []);
    await click(".dialog .btn", "Cancel");
    assert.equal(await ask("run", 0, `document.activeElement.closest(".row").dataset.id`), id);
  }
  // After a removal the page stays where it is, and the focus goes to the next row.
  const place = () => ask("run", 0, `[document.querySelector(".scroll").scrollTop, document.activeElement.closest(".row")?.dataset.id]`);
  await ask("run", 0, `document.querySelector('[data-id="3"]').scrollIntoView({ block: "center" })`);
  const [top] = await place();
  assert.ok(top > 100, String(top));
  await ask("run", 0, `document.querySelector('[data-id="3"] .icon').click()`);
  assert.equal(await ask("run", 0, `document.querySelector(".scroll").scrollTop`), top);
  await click(".btn.danger", "Remove");
  await eventually(() => text("[data-id='3']"), []);
  assert.deepEqual(await place(), [top, "4"]);
});

it("shows in the smallest window which of two servers with one name is open", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  const label = "Reslope of the whole company", account = { subject: "1", email: "maya.lindqvist-andersson@design.example.test" };
  const connections = ["Team", "other"].map((path, index) => ({ id: String(index), baseUrl: `${installationsAddress}/${path}`, allowInsecureHttp: true, label, account, createdAt: 1 }));
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ version: 1, currentId: "0", connections }));
  await startAgain();
  await makeSmall();
  const host = installationsAddress.replace("http://", "");
  for (const [place, path] of [["1", "Team"], ["2", "other"]]) {
    await ask("key", 0, place, [modifier]);
    await eventually(() => ask("run", 0, `[...document.querySelectorAll(".switch > :is(b, span)")].map(part => [part.innerText, part.scrollWidth > part.clientWidth])`), [[label, true], [`${host}/${path}`, false], [account.email, true]]);
    assert.deepEqual(await outOfReach(".switch, .switch svg"), []);
  }
  // With no room for all of the address, the end that differs stays.
  // In one go: a message from the main process in between would draw the strip anew, without that width.
  assert.deepEqual(await ask("run", 0, `(name => {
    name.style.maxWidth = "190px";
    const address = name.querySelector(":scope > .twin");
    return [address.scrollWidth > address.clientWidth, getComputedStyle(address).direction];
  })(document.querySelector(".switch"))`), [true, "rtl"]);
});

it("cuts a name in the strip only when there is no room, and shares the room then", async () => {
  await startWithServers();
  const before = await ask("run", 0, "reslope.state()"), short = "Acme", long = "Northwind Research and Design Library", mail = "ann@example.test", longMail = "maya.lindqvist-andersson@design.example.test";
  const parts = async (name: string, account: string) => {
    await ask("sendState", { ...before, trouble: null, servers: [{ ...before.servers[0], name, account, current: true }] }, 1_000_000 + numbers++);
    await eventually(() => ask("run", 0, `document.querySelector(".switch b").textContent`), name);
    return ask("run", 0, `[...document.querySelectorAll(".switch > :is(b, span)")].map(part => [part.scrollWidth > part.clientWidth, part.getBoundingClientRect().width])`) as Promise<[boolean, number][]>;
  };
  let numbers = 0;
  for (const [name, account] of [[long, mail], [long, longMail], [short, longMail], [long + " of the North", "a@b.test"]]) assert.deepEqual((await parts(name, account)).map(([cut]) => cut), [false, false], name + account);
  await ask("run", 0, `{ const sheet = new CSSStyleSheet(); sheet.replaceSync(".switch { max-width: 300px; }"); void document.adoptedStyleSheets.push(sheet); }`);
  assert.deepEqual((await parts(short, longMail)).map(([cut]) => cut), [false, true]);
  assert.deepEqual((await parts(long, "a@b.test")).map(([cut]) => cut), [true, false]);
  const both = await parts(long, longMail);
  assert.deepEqual(both.map(([cut]) => cut), [true, true]);
  assert.ok(Math.abs(both[0][1] - both[1][1]) < 1, JSON.stringify(both));
});

it("lets a page load the icons of its own server only, also when that has a path", async () => {
  await startWithServers();
  const load = (path: string) => ask("run", 2, `new Promise(done => { const icon = new Image(); icon.onload = () => done(icon.naturalWidth); icon.onerror = () => done("nothing"); icon.src = ${JSON.stringify(path)}; })`);
  const asked = apiCalls.length;
  assert.deepEqual([await load("/Studio/api/icons/guide?v=ver-1"), await load("/Team/api/icons/guide?v=ver-1"), await load("/api/icons/guide?v=ver-1")], [1, "nothing", "nothing"]);
  assert.deepEqual(apiCalls.slice(asked).filter(address => address.includes("/api/icons/")), ["/Studio/api/icons/guide?v=ver-1"]);
});

it("goes to the next account and back with the keys and with the round mark", async () => {
  await startWithServers();
  const at = async (view: number, name: string) => {
    await eventually(() => ask("order"), [0, view]);
    await eventually(() => shows(".switch b"), name);
  };
  // A page on the screen cannot keep these keys.
  await ask("key", 2, "Tab", ["control"]);
  await at(1, "Team");
  await ask("key", 1, "Tab", ["control", "shift"]);
  await at(2, "Studio");
  await click("#account");
  await at(1, "Team");
  await ask("menu", "Servers", "Previous account");
  await at(2, "Studio");
  // Also while the list is open, which then closes.
  await click(".switch");
  await ask("key", 0, "Tab", ["control"]);
  await at(1, "Team");
  assert.equal(await shows(".menu"), null);
  await makeSmall();
  assert.deepEqual(await outOfReach("#sidebar, #account, .switch, .switch svg"), []);
});

it("opens a server once when it is chosen twice at the same moment", async () => {
  await startWithServers();
  await stop();
  await startAgain();
  await eventually(() => ask("order").catch(() => null), [0, 1]);
  // The app reads its list for both in turn, step by step, so neither has opened the page when the other one looks for it.
  await ask("together", ["menu", "Servers", "Team"], ["menu", "Servers", "Team"]);
  await eventually(() => shows(".switch b"), "Team");
  await drawn(2);
  await eventually(() => ask("order"), [0, 2]);
});

it("removes the server on the screen when another one looks the same", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  const servers = ["one", "two"], host = installationsAddress.replace("http://", "");
  // Nobody has the tokens of these two, so both ask for a sign-in, with the same words.
  writeFileSync(join(profile, "servers.json"), JSON.stringify({ version: 1, currentId: "one", connections: servers.map(id =>
    ({ id, baseUrl: `${installationsAddress}/${id}`, allowInsecureHttp: true, label: "Team", account: { subject: "1", email: "ann@example.test" }, createdAt: 1 })) }));
  await startAgain();
  const card = () => ask("run", 0, "document.querySelector('main')?.innerText");
  const texts = new Set<string>();
  for (const place of [1, 2, 1, 2, 1]) {
    await ask("key", 0, String(place), [modifier]);
    await eventually(() => shows(".switch span"), `${host}/${servers[place - 1]}`);
    await eventually(() => shows("h1"), "Sign in to Team again");
    texts.add(await card());
    await click(".btn", "Remove");
    await eventually(() => shows(".dialog .lead + .lead"), `${host}/${servers[place - 1]}`);
    await click(".dialog .btn", "Cancel");
    await eventually(() => shows(".dialog"), null);
    assert.equal(await focus(), "Remove");
  }
  assert.equal(texts.size, 1);
  await click(".btn", "Remove");
  await click(".btn.danger", "Remove");
  await eventually(() => JSON.parse(readFileSync(join(profile, "servers.json"), "utf8")).connections.map(({ id }: { id: string }) => id), ["two"]);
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
  await click(".btn.danger", "Reload");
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

it("asks before a reload only when the page holds something unfinished", async () => {
  await startWithServers();
  await drawn(2);
  /** Each question that the app has shown, also one that is gone at once. */
  await ask("run", 0, `{ window.asked = []; new MutationObserver(() => { const title = document.querySelector("#leaves")?.textContent; if (title) asked.push(title); }).observe(document.body, { childList: true }); }`);
  const reload = () => ask("menu", "View", "Reload page"), asked = () => ask("run", 0, "asked.length > 0"), kept = () => ask("run", 2, "!!window.kept");
  await ask("run", 2, "void (window.kept = true)");
  await reload();
  await eventually(kept, false);
  assert.equal(await asked(), false, "It asks although nothing is unfinished");

  await drawn(2);
  await ask("run", 2, `void (window.kept = true, addEventListener("beforeunload", event => event.preventDefault()))`);
  // Cancel has the keyboard. Escape is the same, and so is a second press of the keys: the item is off.
  for (const cancel of [() => click(".dialog .btn", "Cancel"), () => ask("key", 0, "Escape", [])]) {
    await reload();
    await eventually(() => shows("#leaves"), "Reload this page?");
    assert.equal(await focus(), "Cancel");
    await reload();
    await cancel();
    await eventually(() => ask("order"), [0, 2]);
    await pause(300);
    assert.equal(await kept(), true);
  }
  await reload();
  await click(".btn.danger", "Reload");
  await eventually(kept, false);

  // A page that hangs does not answer, so the app does not wait for it.
  await drawn(2);
  await ask("run", 2, `void (addEventListener("beforeunload", event => event.preventDefault()), setTimeout(() => { for (const end = Date.now() + 4000; Date.now() < end;); }, 50))`);
  await pause(200);
  const count = loads.length;
  await reload();
  await eventually(async () => loads.length, count + 1);
  assert.equal(await shows("#leaves"), null);
});

it("asks before it quits only when a page holds something unfinished, and never keeps a person in", async () => {
  const quit = () => app.send([0, "quitItem"]), ended = async (why: string) => {
    assert.ok(await until(() => app.exitCode !== null, 10_000), why);
    assert.equal(app.exitCode, 0);
  };
  const hold = (view: number) => ask("run", view, `void addEventListener("beforeunload", event => event.preventDefault())`);
  const asks = () => eventually(() => shows("#leaves"), "Quit Reslope?");

  await startWithServers();
  await hold(1);
  await drawn(2);
  // A page behind another one counts too, and Settings stays where it was.
  await ask("key", 2, ",", [modifier]);
  await eventually(() => shows("h1"), "Settings");
  quit();
  await asks();
  assert.match(await shows(".dialog ul"), /^Team · /);
  assert.equal(await focus(), "Cancel");
  // The keys repeat.
  quit();
  await pause(300);
  await click(".dialog .btn", "Cancel");
  await eventually(() => shows("#leaves"), null);
  assert.equal(await shows("h1"), "Settings");
  // It asks again after that, and one more press later quits.
  await pause(1100);
  quit();
  await asks();
  await pause(1100);
  quit();
  await ended("The second press does not quit");

  await startWithServers();
  await hold(2);
  if (process.platform === "darwin") {
    await ask("shut");
    quit();
  } else app.send([0, "shut"]);
  await asks();
  // Nobody waits for its answer, because the page can be gone before the click has ended.
  app.send([0, "click", 0, ...await pointOf(".btn.danger", "Quit")]);
  await ended("The button does not quit");

  // The system asks nobody, and a page that hangs holds nothing up.
  await startWithServers();
  await hold(2);
  app.send([0, "quit"]);
  await ended("A quit of the system waits");
  await startWithServers();
  await hold(2);
  await ask("run", 2, "void setTimeout(() => { for (const end = Date.now() + 8000; Date.now() < end;); }, 50)");
  await pause(200);
  const from = Date.now();
  quit();
  await ended("A page that hangs keeps the app open");
  assert.ok(Date.now() - from < 6000);

  await startWithServers();
  quit();
  await ended("It does not quit, although nothing is unfinished");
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
  // The window is the ground of the sidebar.
  assert.equal(await ask("background"), "#F7F7F7");
  await stop();
  await startAgain("--dark");
  await eventually(() => ask("order"), [0, 1]);
  assert.equal(await ask("background"), "#0A0A0B");
  assert.equal(await ask("colour", 1), "#000000");
  await ask("theme", "light");
  await eventually(() => ask("background"), "#F7F7F7");
  assert.equal(await ask("colour", 1), "#fcfcfc");
  // The library with its sidebar is clear, so that the ground shows.
  await goTo(1, publicList);
  await eventually(() => ask("colour", 1), "#00000000");
});

it("says that a page is loading until it arrives", async () => {
  await startWithServers();
  // The text of the load before this one goes first.
  await eventually(() => shows(".wait"), null);
  held.set("Brief", { asked: 0, answers: [] });
  // A page that arrives quickly must not make the text flash, so the text stays hidden at first.
  await ask("run", 0, `{
    const times = window.times = [], text = () => document.querySelector(".wait");
    new MutationObserver(() => { if (text()) times[0] ??= performance.now(); }).observe(document.body, { childList: true });
    setInterval(() => { if (text()?.innerText) times[1] ??= performance.now(); }, 5);
  }`);
  await addOpen("Brief");
  await eventually(() => shows(".wait"), "Loading…");
  await eventually(() => ask("run", 0, "times.length"), 2);
  const [added, shown] = await ask("run", 0, "times");
  assert.ok(shown - added > 250, `The text was there after ${shown - added} ms`);
  assert.deepEqual(await ask("order"), [3, 0]);
  await until(() => held.get("Brief")!.answers.length > 0, 5000);
  for (const answer of held.get("Brief")!.answers) answer();
  held.delete("Brief");
  await eventually(() => ask("order"), [0, 3]);
  await eventually(() => shows(".wait"), null);
});

it("says that a page is loading until the interface has drawn something", async () => {
  await startWithServers();
  const seen = () => ask("run", 2, "document.body.innerText.trim()");
  /** How bright the middle of a shape and what is behind it are, from 0 to 1 as WCAG counts it. A canvas turns every way to write a colour into numbers. */
  const brightness = (): Promise<[shape: number, behind: number]> => ask("run", 2, `(() => {
    const paint = document.createElement("canvas").getContext("2d"), shape = document.querySelector("[role=status] .ds-skeleton");
    return [getComputedStyle(shape).backgroundImage.match(/[a-z]+\\([^()]+\\)/g)[1], getComputedStyle(document.body).backgroundColor].map(colour => {
      paint.fillStyle = colour;
      paint.fillRect(0, 0, 1, 1);
      const [red, green, blue] = [...paint.getImageData(0, 0, 1, 1).data].map(value => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    });
  })()`);
  for (const theme of ["dark", "light"]) {
    // A page takes the theme when it loads.
    await ask("theme", theme);
    slow = [];
    // The page that is open goes away at once. The next one arrives from the app's files, and the server takes its time.
    await arrives(() => ask("menu", "View", "Reload page"));
    await eventually(() => ask("order"), [0, 2]);
    await eventually(seen, "Loading…");
    const [shape, behind] = await brightness();
    assert.equal(shape > behind, theme === "dark");
    const contrast = (Math.max(shape, behind) + 0.05) / (Math.min(shape, behind) + 0.05);
    assert.ok(contrast >= 1.1, `The shapes can hardly be seen in the ${theme} theme: ${contrast}`);
    await until(() => slow!.length > 0, 5000);
    const answers = slow;
    slow = null;
    for (const answer of answers) answer();
    await showsPage(2, home);
    assert.doesNotMatch(await seen(), /Loading…/);
  }
});

it("draws the same placeholder before a page arrives and until the interface has drawn something", async () => {
  await startWithServers();
  held.set("Brief", { asked: 0, answers: [] });
  await addOpen("Brief");
  await eventually(() => shows(".wait"), "Loading…");
  /** Each shape, measured from the lower edge of the window, because a page begins below the strip. Nobody may see a word. */
  const shapes = async (view: number) => {
    const places = [];
    for (const [width, height] of [[1000, 700], [480, 360]]) {
      await ask("size", width, height);
      await eventually(() => ask("run", view, "innerWidth"), width);
      places.push(await ask("run", view, `(() => {
        const waits = document.querySelector("[role=status]"), word = waits.querySelector("span").getBoundingClientRect();
        return [word.width * word.height, ...[...waits.querySelectorAll("i, .ds-skeleton")].map(shape => {
          const { left, top, width, height } = shape.getBoundingClientRect(), style = getComputedStyle(shape);
          return [left, innerHeight - top, width, height, style.borderRadius, style.visibility, style.backgroundImage.match(/[a-z]+\\([^()]+\\)/g).join()].join(" ");
        })];
      })()`));
    }
    return places;
  };
  const before = await shapes(0);
  assert.deepEqual(before.map(({ length }) => length), [7, 7]);
  slow = [];
  await until(() => held.get("Brief")!.answers.length > 0, 5000);
  for (const answer of held.get("Brief")!.answers) answer();
  held.delete("Brief");
  await eventually(() => ask("order"), [0, 3]);
  await eventually(() => ask("run", 3, "document.body.innerText.trim()"), "Loading…");
  assert.deepEqual(await shapes(3), before);
  const answers = slow;
  slow = null;
  for (const answer of answers) answer();
  await eventually(async () => (await reading(3)).includes("Loading…"), false);
});

it("keeps the keyboard in the menu when a page arrives", async () => {
  await startWithServers();
  held.set("Brief", { asked: 0, answers: [] });
  await addOpen("Brief");
  await eventually(() => shows(".wait"), "Loading…");
  await click(".switch");
  await eventually(async () => (await focus())?.split("\n")[0], "Brief");
  await until(() => held.get("Brief")!.answers.length > 0, 5000);
  for (const answer of held.get("Brief")!.answers) answer();
  held.delete("Brief");
  await eventually(() => shows(".wait"), null);
  assert.match(await focus(), /^Brief/);
  await ask("key", 0, "Up");
  await eventually(async () => (await focus())?.split("\n")[0], "Studio");
  await drawn(0);
  await ask("enter", 0);
  await eventually(() => ask("order"), [0, 2]);
});

it("opens the window where and as large as it was", async () => {
  const manager = await manageWindows();
  try {
    await startWithServers();
    const { area } = await ask("place"), bounds = { x: area.x + 40, y: area.y + 50, width: 620, height: 480 };
    await ask("size", bounds.width, bounds.height);
    await ask("move", bounds.x, bounds.y);
    await eventually(async () => (await ask("place")).now, bounds);
    await stop();
    await startAgain();
    // On Linux a new window can say for some milliseconds that it is where its frame begins.
    await eventually(async () => (await ask("place")).now, bounds);
    // Maximised, twice. What it goes back to stays.
    await ask("maximize", true);
    await eventually(async () => (await ask("place")).maximized, true);
    for (const round of [1, 2, 3]) {
      await stop();
      assert.deepEqual(JSON.parse(readFileSync(join(profile, "window.json"), "utf8")), { bounds, maximized: true, theme: "system", rail: "open" }, String(round));
      await startAgain();
      // The window manager says that it is maximised before the window has the size.
      await eventually(async () => (({ maximized, now }) => ({ round, maximized, larger: now.width > bounds.width }))(await ask("place")), { round, maximized: true, larger: true });
    }
    await ask("maximize", false);
    await eventually(async () => (await ask("place")).now, bounds);
    // On a screen that is gone.
    await stop();
    assert.deepEqual(JSON.parse(readFileSync(join(profile, "window.json"), "utf8")), { bounds, maximized: false, theme: "system", rail: "open" });
    writeFileSync(join(profile, "window.json"), JSON.stringify({ bounds: { x: 90_000, y: -90_000, width: 100, height: 700 }, maximized: false, theme: "system" }));
    await startAgain();
    const { now, area: free } = await ask("place");
    assert.equal(now.width, 480);
    assert.ok(now.x >= free.x && now.y >= free.y && now.x + now.width <= free.x + free.width && now.y + now.height <= free.y + free.height, JSON.stringify([now, free]));
  } finally { manager?.kill(); }
});

it("has the items of the prototype in the menu bar, and goes back and forward on the pages of one server", { skip: process.platform === "win32" }, async () => {
  await startWithServers();
  const mac = process.platform === "darwin", key = (name: string, other: string) => mac ? "Cmd+" + name : "Alt+" + other;
  const menus = () => ask("menus") as Promise<Record<string, string[]>>, view = async () => (await menus()).View ?? (await menus()).view;
  const beside = ["Next account Ctrl+Tab", "Previous account Ctrl+Shift+Tab"];
  const first = await menus(), named = (name: string) => first[name] ?? first[name.toLowerCase()];
  assert.deepEqual(named("filemenu").slice(0, 3), mac ? ["Add server…", "Close window CmdOrCtrl+W"] : ["Add server…", "Settings… CmdOrCtrl+,", "Close window CmdOrCtrl+W"]);
  assert.deepEqual(first.Servers, ["Team CmdOrCtrl+1", "Studio ticked CmdOrCtrl+2", ...beside]);
  assert.deepEqual(named("help"), ["Documentation"]);
  // Zoom does nothing on Linux, and Close is in File.
  if (!mac) assert.deepEqual(named("windowmenu").map(item => item.split(" ")[0]), ["Minimize"]);
  const count = opened.length;
  await ask("menu", "Help", "Documentation");
  await eventually(async () => opened.slice(count), ["/puroman/reslope/blob/main/apps/desktop/README.md"]);

  const ways = async () => (await view()).slice(1, 4);
  const back = "Back ", forward = "Forward ", keys = [key("[", "Left"), key("]", "Right")];
  assert.deepEqual(await ways(), [back + "off " + keys[0], forward + "off " + keys[1], "Open in browser"]);
  // Chromium passes over pages that nobody has touched.
  await ask("click", 2, 5, 400);
  await goTo(2, publicList);
  await sidebarIs(2, "open");
  await eventually(ways, [back + keys[0], forward + "off " + keys[1], "Open in browser"]);
  await ask("menu", "View", "Open in browser");
  await eventually(async () => opened.slice(count + 1), ["/Studio/"]);
  await ask("menu", "View", "Back");
  await showsPage(2, home);
  await eventually(ways, [back + "off " + keys[0], forward + keys[1], "Open in browser"]);
  await ask("menu", "View", "Back");
  await ask("menu", "View", "Forward");
  await sidebarIs(2, "open");
  // Each server has its own way back.
  await switchTo(1, "Team", 2, 1);
  await eventually(ways, [back + "off " + keys[0], forward + "off " + keys[1], "Open in browser"]);
  assert.deepEqual((await menus()).Servers, ["Team ticked CmdOrCtrl+1", "Studio CmdOrCtrl+2", ...beside]);
  await switchTo(2, "Studio", 1, 2);
  await eventually(ways, [back + keys[0], forward + "off " + keys[1], "Open in browser"]);

  // With Settings above it, nothing happens to the page.
  const size = () => ask("zoom", 2), sizes = async () => (await view()).slice(4, 7).map(item => item.includes(" off"));
  await ask("menu", "View", "Zoom in");
  await eventually(size, 0.5);
  await ask("key", 2, ",", [modifier]);
  await eventually(() => shows("h1"), "Settings");
  await eventually(ways, [back + "off " + keys[0], forward + "off " + keys[1], "Open in browser off"]);
  assert.deepEqual(await sizes(), [true, true, true]);
  assert.equal((await view())[0], "Reload page off CmdOrCtrl+R");
  await ask("run", 2, "void (window.old = true)");
  for (const item of ["Reload page", "Zoom in", "Zoom out", "Actual size", "Back", "Open in browser"]) await ask("menu", "View", item);
  await pause(300);
  assert.deepEqual([await size(), await ask("address", 2), opened.length], [0.5, installationsAddress + publicList, count + 2]);
  assert.equal(await ask("run", 2, "window.old"), true);
  await click(".back");
  await eventually(sizes, [false, false, false]);
  assert.equal((await view())[0], "Reload page CmdOrCtrl+R");
  await ask("menu", "View", "Actual size");
  await eventually(size, 0);
  // A link inside the interface changes the address without loading a page.
  const loaded = loads.length, at = () => ask("address", 2), guide = installationsAddress + "/Studio/s/guide";
  await ask("click", 2, ...await ask("run", 2, `(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector("a[href='/Studio/s/guide']").getBoundingClientRect())`));
  await eventually(at, guide);
  await eventually(ways, [back + keys[0], forward + "off " + keys[1], "Open in browser"]);
  await ask("menu", "View", "Back");
  await eventually(at, installationsAddress + publicList);
  await eventually(ways, [back + keys[0], forward + keys[1], "Open in browser"]);
  await ask("menu", "View", "Forward");
  await eventually(at, guide);
  await eventually(ways, [back + keys[0], forward + "off " + keys[1], "Open in browser"]);
  assert.equal(loads.length, loaded);
  // The page for an approval has a button of its own, and a code in its address.
  await goTo(2, "/Studio/activate?code=ABCD-EFGH");
  await showsPage(2, "This page opens in your browser.");
  await eventually(async () => (await ways())[2], "Open in browser off");
  await ask("menu", "View", "Open in browser");
  await pause(300);
  assert.equal(opened.length, count + 2);
});

it("quits without an error while its own page still loads", async () => {
  await stop();
  start("--quit-at-once");
  assert.deepEqual(await once(app, "exit"), [0, null]);
});

it("quits when the window is closed, except on macOS", { skip: process.platform === "darwin" }, async () => {
  await startWithServers();
  const ended = once(app, "exit");
  await ask("shut").catch(() => {});
  await ended;
  assert.equal(app.exitCode, 0);
});

it("goes from the page to the strip and back with F6", async () => {
  await startWithServers();
  const focused = () => Promise.all([0, 2].map(view => ask("run", view, "document.hasFocus()")));
  const on = () => ask("run", 0, `[document.activeElement.className, document.activeElement.matches(":focus-visible")]`);
  // The page cannot take the key for itself.
  await ask("run", 2, `void addEventListener("keydown", event => { window.saw = event.key; event.preventDefault(); }, true)`);
  await eventually(focused, [false, true]);
  await ask("key", 2, "F6", []);
  await eventually(focused, [true, false]);
  await eventually(on, ["switch", true]);
  assert.equal(await ask("run", 2, "window.saw ?? null"), null);
  await ask("key", 0, "F6", []);
  await eventually(focused, [false, true]);
  await ask("key", 2, "F6", ["shift"]);
  await eventually(on, ["switch", true]);
  await ask("enter", 0);
  await eventually(names, ["Team", "Studio*"]);
  // An open menu keeps the keyboard.
  await ask("key", 0, "F6", []);
  await pause(200);
  assert.match(await focus(), /^Studio/);
  await ask("key", 0, "Escape", []);
  await eventually(focused, [false, true]);
  // On a screen of the app, between the strip and what is below it.
  await ask("key", 2, ",", [modifier]);
  await eventually(focus, "Add server");
  await ask("key", 0, "F6", []);
  await eventually(on, ["back", true]);
  await ask("key", 0, "F6", []);
  await eventually(focus, "Add server");
  // The ring also shows after a click with the mouse.
  await click(".back");
  await eventually(focused, [false, true]);
  await ask("key", 2, "F6", []);
  await eventually(on, ["switch", true]);
  await click(".switch");
  await click(".menu button", "Settings");
  await eventually(() => shows("h1"), "Settings");
  await ask("key", 0, "F6", []);
  await eventually(on, ["back", true]);
  await ask("key", 0, "F6", []);
  await eventually(on, ["btn", true]);
});

it("shows its strip and screens in the theme that the person has chosen in the interface", async () => {
  await startWithServers();
  /** As the switch in the interface's Settings does, in another tab. */
  const choose = (view: number, theme: string) => ask("run", view, `{ localStorage.setItem("reslope:theme", "${theme}"); void dispatchEvent(new StorageEvent("storage", { key: "reslope:theme" })); }`);
  const look = async () => [await ask("run", 0, `getComputedStyle(document.documentElement).colorScheme + " " + getComputedStyle(document.querySelector(".strip")).backgroundColor`), await ask("background")];
  const light = ["light oklch(0.975 0.001 286)", "#F7F7F7"], dark = ["dark oklch(0.145 0.003 286)", "#0A0A0B"];
  await eventually(look, light);
  await choose(2, "dark");
  await eventually(look, dark);
  assert.equal(await ask("colour", 2), "#000000");
  await click(".switch");
  await click(".menu button", "Settings");
  await eventually(() => shows("h1"), "Settings");
  assert.deepEqual(await look(), dark);
  await click(".back");
  // The other server has its own.
  await switchTo(1, "Team", 2, 1);
  await eventually(look, light);
  await switchTo(2, "Studio", 1, 2);
  await eventually(look, dark);
  // Also without the page, and from the start.
  await ask("crash", 2);
  await eventually(() => shows("h1"), "This page stopped working.");
  assert.deepEqual(await look(), dark);
  await stop();
  held.set("Studio", { asked: 9, answers: [] });
  await startAgain();
  await eventually(() => shows(".switch b").catch(() => null), "Studio");
  // The rows of the sidebar are there before their page, on the ground of the window.
  assert.deepEqual(await look(), ["dark rgba(0, 0, 0, 0)", "#0A0A0B"]);
  for (const answer of held.get("Studio")!.answers) answer();
  held.clear();
  await showsPage(1, home);
  // A choice that is the same as the system changes nothing on the page, and holds when the system changes.
  await choose(1, "system");
  await eventually(look, light);
  await choose(1, "light");
  await ask("theme", "dark");
  await eventually(() => ask("run", 0, "document.documentElement.dataset.theme ?? null"), "light");
  await eventually(look, light);
  await choose(1, "system");
  await eventually(look, dark);
});

it("writes its strip as the interface does, and shows short addresses in full in the menu", async () => {
  await startWithServers();
  await click(".switch");
  const font = () => ask("run", 0, `document.fonts.ready.then(() => [...document.fonts].map(({ family, status }) => family + " " + status))`);
  // macOS has the font of the system.
  await eventually(font, ["InterVariable " + (process.platform === "darwin" ? "unloaded" : "loaded")]);
  assert.deepEqual(await ask("run", 0, `[...document.querySelectorAll(".conn small")].map(address => [address.innerText, address.scrollWidth > address.clientWidth])`),
    ["Team", "Studio"].map(name => [installationsAddress.replace("http://", "") + "/" + name, false]));
  await makeSmall();
  assert.deepEqual(await outOfReach(".menu button"), []);
});

it("lets the system move the window by the empty part of the strip and of the page's bar, and by no button there", async () => {
  await startWithServers();
  await goTo(2, publicList);
  await sidebarIs(2, "open");
  const moves = (view: number, selector: string) => ask("run", view, `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(part => part.checkVisibility()).map(part => getComputedStyle(part).webkitAppRegion)`);
  const only = async (view: number, selector: string, region: string) => assert.deepEqual([...new Set(await moves(view, selector))], [region], selector);
  await only(0, ".strip", "drag");
  await only(0, ".strip button:enabled", "no-drag");
  await click("#sidebar");
  await sidebarIs(2, "closed");
  await only(0, ".strip", "drag");
  await only(2, ".app-head", "drag");
  await only(2, ".app-head :is(a, button, input)", "no-drag");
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
  // Two tries in vain. The screen stays, and says each time that the app tries and that it did not help.
  await ask("run", 0, `{
    const seen = window.seen = [];
    new MutationObserver(() => {
      const now = ["h1", "main .primary", ".toast"].map(part => document.querySelector(part)?.innerText ?? "").join("|");
      if (now !== seen.at(-1)) seen.push(now);
    }).observe(document.body, { childList: true, subtree: true });
  }`);
  const gone = "This server can’t be reached.", vain = "Studio still can’t be reached", seen = () => ask("run", 0, "seen");
  await click(".btn.primary", "Try again");
  await eventually(seen, [`${gone}|Checking…|`, `${gone}|Try again|${vain}`]);
  assert.equal(await focus(), "Try again");
  await click(".btn.primary", "Try again");
  await eventually(async () => (await seen()).slice(2), [`${gone}|Checking…|`, `${gone}|Try again|${vain}`]);
  await eventually(() => shows(".toast"), null);
  await once(installations.listen(port, "127.0.0.1"), "listening");
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, 1]);
  await eventually(() => ask("run", 1, `document.title.includes("Studio")`), true);
  // A page that closes itself leaves the same screen behind.
  await ask("run", 1, "void window.close()");
  await click(".btn.primary", "Try again");
  await eventually(() => ask("order"), [0, 2]);
});

it("shows a server again by itself soon after it is back", async () => {
  await startWithServers();
  await stop();
  const { port } = installations.address() as AddressInfo;
  installations.closeAllConnections();
  await new Promise(done => installations.close(done));
  try {
    await startAgain();
    await eventually(() => shows("h1").catch(() => null), "This server can’t be reached.");
    // Trying says nothing while it does not help.
    await ask("run", 0, `{ window.changes = 0; new MutationObserver(() => { window.changes++; }).observe(document.body, { childList: true, subtree: true, characterData: true }); }`);
    await pause(12_000);
    assert.equal(await ask("run", 0, "changes"), 0);
    await click(".switch");
  } finally { await once(installations.listen(port, "127.0.0.1"), "listening"); }
  // Not under an open menu, whose keyboard would go to the page.
  await pause(12_000);
  assert.deepEqual([(await ask("order")).at(-1), await ask("run", 0, `document.hasFocus() && !!document.activeElement.closest(".menu")`)], [0, true]);
  await ask("key", 0, "Escape", []);
  await eventually(async () => (await ask("order")).at(-1), 1, 20_000);
  await eventually(() => ask("run", 1, `document.title.includes("Studio")`), true);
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
  assert.equal(await shows(".msg"), "Your list of servers was damaged, so the app set it aside and started a new one. Add your servers again.");
  await stop();
  await startAgain();
  await eventually(() => shows("h1").catch(() => null), "Welcome to Reslope");
  assert.equal(await shows(".msg"), null);
});

it("says when the list comes from a newer version of the app, and leaves it alone", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  writeFileSync(join(profile, "servers.json"), '{"version":2}');
  start();
  await once(app, "exit");
  assert.equal(app.exitCode, 1);
  assert.deepEqual(boxes.splice(0), ["Reslope can’t open your list of servers A newer version of the app wrote it. Update the app, then start it again."]);
  assert.equal(readFileSync(join(profile, "servers.json"), "utf8"), '{"version":2}');
});

it("says when it cannot open the address after --server", async () => {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  for (const address of ["/etc/passwd", "http://team.example.test"]) {
    start("--server=" + address);
    await once(app, "exit");
    assert.equal(app.exitCode, 1);
    assert.deepEqual(boxes.splice(0), ["Reslope can’t open this server The address after --server has to start with https://, for example https://team.example.test."]);
  }
});

it("keeps the names of servers with and without a look on one line", async () => {
  looks.set("Team", { color: "#123a56", theme: "warm", mark: "M2 4h20L12 22Z" });
  // How far the middle of each mark is from the middle of what it belongs to.
  const off = (rows: string, beside: string) => ask("run", 0, `[...document.querySelectorAll("${rows}")].filter(row => row.querySelector(".who")).map(row => {
    const [mark, words] = [".who", "${beside}"].map(part => row.querySelector(part).getBoundingClientRect());
    return Math.abs(mark.top + mark.height / 2 - words.top - words.height / 2) <= 1;
  })`);
  try {
    await startWithServers();
    await click(".switch");
    await eventually(() => off(".conn", "b"), [true, true]);
    assert.deepEqual(await ask("run", 0, '[...document.querySelectorAll(".conn .who")].map(tile => [...tile.querySelectorAll("path")].map(path => path.getAttribute("d")))'), [["M2 4h20L12 22Z"], (BRAND_MARK as readonly { path: string }[]).map(({ path }) => path)]);
    assert.equal(await ask("run", 0, 'new Set([...document.querySelectorAll(".conn b")].map(name => name.getBoundingClientRect().left)).size'), 1);
    await click(".menu button", "Settings");
    await eventually(() => off(".sec", "div"), [true, true]);
    assert.equal(await ask("run", 0, 'new Set([...document.querySelectorAll(".sec h3")].map(name => name.getBoundingClientRect().left)).size'), 1);
  } finally { looks.clear(); }
});

it("switches the server look in the strip, window and bundled page, also after a restart offline", async () => {
  const navy = { color: "#123a56", theme: "warm", mark: "M2 4h20L12 22Z" } as const;
  const rose = { color: "#e45775", theme: "cool", mark: "M12 1L23 12L12 23L1 12Z" } as const;
  const palette = (look: Partial<typeof navy | typeof rose> = {}) => generate({ accent: look.color, theme: look.theme });
  const values = (view: number) => ask("run", view, `["--brand", "--muted"].map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace(" .", " 0."))`);
  const expected = (look = palette(), dark = false) => ["brand", "muted"].map(name => look.colors.split("--" + name + ": ")[dark ? 2 : 1].split(";")[0]);
  const check = async (view: number, look: typeof navy | typeof rose) => {
    const generated = palette(look);
    assert.deepEqual(generated.contrastFailures, []);
    await eventually(() => values(0), expected(generated));
    await eventually(() => values(view), expected(generated));
    await eventually(() => ask("background"), JSON.parse(generated.files["window-colors.json"]).light.ground.toUpperCase());
    assert.equal(await ask("run", 0, 'document.querySelector("#account path").getAttribute("d")'), look.mark);
  };
  looks.set("Team", navy);
  looks.set("Studio", rose);
  try {
    await startWithServers();
    await check(2, rose);
    await switchTo(1, "Team", 2, 1);
    await check(1, navy);
    for (const mode of ["dark", "light"]) {
      await ask("run", 1, `{ localStorage.setItem("reslope:theme", "${mode}"); void dispatchEvent(new StorageEvent("storage", { key: "reslope:theme" })); }`);
      for (const view of [0, 1]) await eventually(() => values(view), expected(palette(navy), mode === "dark"));
      await eventually(() => ask("background"), JSON.parse(palette(navy).files["window-colors.json"])[mode].ground.toUpperCase());
    }
    await click(".switch");
    await eventually(() => ask("run", 0, '[...document.querySelectorAll(".conn .who")].map(tile => [tile.querySelector("path").getAttribute("d"), tile.style.getPropertyValue("--server-accent")])'),
      [navy, rose].map(look => [look.mark, markColor(look.color)]));
    await click(".menu button", "Settings");
    await eventually(() => values(0), expected());
    await click(".back");
    await switchTo(2, "Studio", 1, 2);
    await check(2, rose);
    await stop();
    const { port } = installations.address() as AddressInfo;
    await new Promise<void>(done => installations.close(() => done()));
    try {
      await startAgain();
      await eventually(() => values(0), expected(palette(rose)));
    } finally { await once(installations.listen(port, "127.0.0.1"), "listening"); }
    looks.clear();
    looks.set("Team", { color: "red", theme: "constructor", mark: "<svg>", css: ":root{--brand:red}" });
    await startWithServers();
    for (const view of [0, 1, 2]) assert.deepEqual(await values(view), expected());
  } finally { looks.clear(); }
});
