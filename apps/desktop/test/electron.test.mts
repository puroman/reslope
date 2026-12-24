import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import electron from "electron";
// @ts-expect-error The build script is plain JavaScript.
import { build } from "../build.mjs";

type Report = Record<"where" | "node" | "popup" | "notifications" | "geolocation" | "states" | "address", string>;

/** Two links per page. A click on the second one also tries to open an address of its own. */
const links = (where: string) => ["blank", "same"].map((name, index) => `<a href="https://outside.example.test/${where}/${name}"
  style="position: fixed; z-index: 1; top: 0; left: ${index * 200}px; width: 200px; height: 50px"
  ${name === "blank" ? `target="_blank"` : `onclick="window.open('https://outside.example.test/${where}/extra')"`}>${name}</a>`).join("");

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
    node: ["process", "require", "module", "Buffer", "electron"].filter(name => name in window).join(),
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
const profile = mkdtempSync(join(tmpdir(), "reslope-desktop-"));
let app: ChildProcess, neighbourAddress: string;

const neighbour = createServer((request, response) => {
  arrived.push(request.url!);
  response.writeHead(200, { "access-control-allow-origin": "*" }).end();
}).on("upgrade", (request, socket) => { arrived.push(request.url!); socket.destroy(); });

const pages = createServer(async (request, response) => {
  const url = request.url!;
  if (url.startsWith("/redirect?")) return response.writeHead(302, { location: url.slice("/redirect?".length) }).end();
  if (url === "/report") {
    let body = "";
    for await (const chunk of request) body += chunk;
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
    <script>(${hostile})(${JSON.stringify(neighbourAddress)})</script>`);
}).on("upgrade", (request, socket) => { ownSockets.push(request.url!); socket.destroy(); });

before(async () => {
  await build();
  neighbourAddress = await listen(neighbour);
  const server = await listen(pages);
  // The package's types describe the module inside the app. Outside it, the export is the program's path.
  app = spawn(String(electron), [join(import.meta.dirname, "app.mjs"), "--server", server, "--user-data-dir=" + profile],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] }).on("message", address => opened.push(String(address)));
  for (const end = Date.now() + 45_000; reports.size < 2; await new Promise(done => setTimeout(done, 100))) {
    assert.equal(app.exitCode, null, "The app stopped early");
    assert.ok(Date.now() < end, "No report from the page. It may have left the window. Reports: " + [...reports.keys()]);
  }
});

after(async () => {
  if (app?.exitCode === null && app.signalCode === null) {
    app.kill();
    await once(app, "exit");
  }
  pages.close();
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
  for (const [x, y] of [[100, 25], [300, 25], [100, 125], [300, 125]]) {
    app.send([x, y]);
    await new Promise(done => setTimeout(done, 700));
  }
  assert.deepEqual(opened.map(address => new URL(address).pathname), ["/window/blank", "/window/extra", "/frame/blank", "/frame/extra"]);
});
