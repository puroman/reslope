// Signs in to a real Reslope server. The test plays the person and the system browser.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { buildWithApi } from "./build.mts";
import { startReslope } from "./reslope.mts";
import { listen } from "./server.mts";
import { quietElectron } from "../parts/quiet-electron.mts";

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function eventually<T>(read: () => Promise<T> | T, expected: T, ms = 15_000) {
  let seen = await read();
  for (const end = Date.now() + ms; !isDeepStrictEqual(seen, expected) && Date.now() < end; seen = await read()) await pause(50);
  assert.deepEqual(seen, expected);
}

const profiles = mkdtempSync(join(tmpdir(), "reslope-sign-in-"));
let server: Awaited<ReturnType<typeof startReslope>>, app: ChildProcess, profile = join(profiles, "first");
/** What the app gave to the system browser and to the clipboard, and what nothing caught. */
const opened: string[] = [], copied: string[] = [], faults: string[] = [];
/** Everything that the app printed, and what its pages and its main process said to each other. */
let printed = "", spoken = "";
const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
let asked = 0;

/** Runs one of the actions in app.mjs. View 0 is the app's own. */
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
function launch(...options: string[]) {
  const child = spawn(quietElectron(), ["--disable-backgrounding-occluded-windows", "--password-store=basic", "--use-mock-keychain", join(import.meta.dirname, "app.mjs"), "--user-data-dir=" + profile, ...options],
    { stdio: ["ignore", "pipe", "pipe", "ipc"] });
  for (const stream of [child.stdout, child.stderr]) stream!.on("data", part => { printed += part; });
  return child;
}
async function start(...options: string[]) {
  app = launch(...options).on("message", message => {
    const { id, result, error, opened: address, copied: text, fault } = message as { id?: number; result?: unknown; error?: string; opened?: string; copied?: string; fault?: string };
    if (address) opened.push(address);
    if (text) copied.push(text);
    if (fault) faults.push(fault);
    if (id) error ? waiting.get(id)?.reject(new Error(error)) : waiting.get(id)?.resolve(result);
    if (id) waiting.delete(id);
  });
  await eventually(() => probe("ready").catch(() => false), true, 45_000);
}
async function stop() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  spoken += await ask("spoken");
  app.send([0, "quit"]);
  await once(app, "exit");
}
/** Ends the app as a crash does. */
async function kill() {
  const exit = once(app, "exit");
  app.kill("SIGKILL");
  await exit;
}
async function startFresh(...options: string[]) {
  await stop();
  profile = mkdtempSync(join(profiles, "next-"));
  opened.length = copied.length = 0;
  await start(...options);
}

const shows = (selector = "main") => ask("run", 0, `document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`).catch(() => null);
/** Presses a button of the app's own view, as a script. The other Electron test covers the mouse and the keyboard. */
async function press(text: string) {
  const find = `[...document.querySelectorAll("button:not(:disabled)")].findLast(button => (button.ariaLabel ?? button.innerText).trim() === ${JSON.stringify(text)})`;
  await eventually(() => ask("run", 0, `!!(${find})`), true);
  await ask("run", 0, `void ${find}.click()`);
}
const reading = (view: number) => probe("run", view, "document.body.innerText").catch(() => "");
const showsPage = (view: number, text: string) => eventually(async () => (await reading(view)).includes(text), true);
/** Who the interface is signed in as. */
const personIn = (view: number) => ask("run", view, `fetch("/api/v1/auth/me").then(answer => answer.json()).then(({ user }) => user?.email ?? null)`);
const host = () => new URL(server.address).host;
const listed = () => JSON.parse(readFileSync(join(profile, "servers.json"), "utf8")).connections as { id: string; label: string; account: { email?: string } }[];

async function enterAddress(address = server.address) {
  await ask("menu", "File", "Add server…");
  await eventually(() => shows("h1"), "Add a server");
  await ask("run", 0, `void (document.querySelector("#address").value = ${JSON.stringify(address)})`);
  await press("Continue");
}
/** Waits until the app has opened the browser once more than `count` times. */
async function browserOpens(count = 0, title = "Finish signing in with your browser") {
  await eventually(() => opened.length, count + 1).catch(async () => {
    const calls = ofApp("/api/v1/instance").map(({ at, status }) => `${Date.now() - at}ms ago: ${status ?? "no response headers"}`);
    throw Error(`The browser did not open. The app shows: ${await shows()}. Instance requests: ${calls.join(", ") || "none"}`);
  });
  await eventually(() => shows("h1"), title);
  return opened.at(-1)!;
}
const redirectOf = (address: string) => {
  const url = new URL(address), query = url.searchParams.get("return_to");
  return (query ? new URL(query, url) : url).searchParams.get("redirect_uri")!;
};
const listens = (address: string) => fetch(redirectOf(address)).then(answer => answer.status, () => null);
/** Adds the server and signs in to it. Returns the browser that the person used. */
async function signIn(account: Parameters<typeof server.browser>[0] = "owner") {
  const before = opened.length, person = server.browser(account);
  await enterAddress();
  const answer = await fetch(await person.approve(await browserOpens(before)));
  assert.equal(answer.status, 200);
  await eventually(() => shows("h1"), "Signed in to Reslope");
  return person;
}
async function filesOf(folder: string): Promise<string[]> {
  return existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)) : [];
}
/** The tokens and the session cookies that the server gave out so far. */
function secretsOf() {
  const tokens = server.calls.filter(({ path, status }) => path === "/oauth/token" && status === 200).flatMap(({ body }) => {
    const { access_token, refresh_token } = JSON.parse(body);
    return [access_token, refresh_token] as string[];
  });
  const cookies = server.calls.filter(({ path }) => path === "/api/v1/auth/app-session").flatMap(call => call.cookies.map(line => line.split(";")[0].split("=")[1]));
  return { tokens, cookies: cookies.filter(Boolean) };
}
/** Waits until the app asks the server for nothing more. A check of the session that still goes on would also answer the next one. */
async function quiet() {
  for (let count = -1; count !== server.calls.length; await pause(500)) count = server.calls.length;
}
const ofApp = (path: string) => server.calls.filter(call => call.path === path && !call.headers["user-agent"]?.startsWith("Bun"));
/** No check of the session goes on. One that has begun with the cookie would still find a session after the cookie is gone. */
async function checked() {
  await quiet();
  await eventually(() => ofApp("/api/v1/auth/me").at(-1)?.status, 200);
}

before(async () => {
  await buildWithApi();
  server = await startReslope();
});
afterEach(() => assert.deepEqual(faults.splice(0), []));
after(async () => {
  await stop();
  await server?.stop();
  rmSync(profiles, { recursive: true, force: true });
});

let signedIn = false;

it("signs in through the browser, shows the library, and is still signed in after a restart", async () => {
  await startFresh();
  await ask("plantCookie", server.address);
  await signIn();
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../package.json"), "utf8"));
  assert.equal(await shows(":focus"), "Open Reslope");
  assert.equal(await shows(".row"), `O owner@team.example.test ${host()} · Reslope ${version}`);
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  assert.equal(await personIn(1), "owner@team.example.test");
  assert.deepEqual(listed().map(({ label, account }) => [label, account.email]), [["Reslope", "owner@team.example.test"]]);
  assert.equal(await listens(opened[0]), null, "It still listens after the sign-in");
  const sessions = ofApp("/api/v1/auth/app-session").length;
  assert.equal(sessions, 1);

  await stop();
  await start();
  await showsPage(1, "Owned 13");
  assert.equal(await personIn(1), "owner@team.example.test");
  assert.equal(opened.length, 1);
  assert.equal(ofApp("/api/v1/auth/app-session").length, sessions, "The session of the first start still counts");
  assert.deepEqual(server.strays, []);
  signedIn = true;
});

/** Only these tests reuse the profile and server calls of the first sign-in. */
function withSession(name: string, check: () => Promise<void>) {
  it(name, async t => {
    if (!signedIn) return t.skip("The initial sign-in did not finish");
    await check();
  });
}

withSession("sends no Origin and no cookie with the sign-in, and keeps the session cookie with the page", async () => {
  for (const path of ["/oauth/token", "/api/v1/auth/app-session"]) {
    const sent = ofApp(path);
    assert.ok(sent.length > 0, path);
    for (const { headers, status } of sent) assert.deepEqual([headers.origin, headers.cookie, status], [undefined, undefined, 200], path);
  }
  assert.deepEqual(ofApp("/oauth/token").flatMap(call => call.cookies), []);
  assert.equal(ofApp("/api/v1/auth/app-session")[0].cookies.length, 1);
  assert.deepEqual(await ask("jar", 1).then(jar => jar.map((line: string) => line.replace(/^\S+/, "session"))), ["session http-only kept"]);
});

withSession("opens a new session when the old one is lost, without the browser and without loading the page again", async () => {
  // The page gets the keyboard a moment after it shows, and then asks by itself who is signed in. If the session went away between the app's check
  // and that question, the answer would be nobody, and the interface would rightly load the page again.
  await eventually(() => ask("hasKeyboard", 1), true);
  await checked();
  await ask("run", 1, "void (window.doing = true)");
  const write = `fetch("/api/v1/uploads", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(answer => answer.status)`;
  const me = `fetch("/api/v1/auth/me").then(answer => answer.json()).then(({ user }) => !!user)`;
  for (const lose of ["loseCookies", "spoilCookies"]) for (const [request, answer] of [[write, 201], [readFeed, 200], [me, true]]) {
    await ask(lose, 1, server.address);
    assert.equal(await ask("run", 1, request), answer, `${lose} ${request}`);
  }
  assert.equal(await ask("run", 1, "window.doing"), true);

  // A page that shows nobody and asks for the login has nothing to lose.
  await ask("loseCookies", 1);
  await ask("run", 1, `void location.assign("/api/auth/login?return_to=/")`);
  await eventually(() => probe("run", 1, "!window.doing").catch(() => null), true);
  await eventually(() => personIn(1).catch(() => null), "owner@team.example.test");
  await showsPage(1, "Owned 13");
  assert.equal(await shows("h1"), null);
  assert.equal(opened.length, 1);
});

withSession("waits for a slow server while a new session opens, also longer than the web app does in a browser", async () => {
  try {
    await checked();
    // The page itself waits 5 s in a browser.
    server.delay("/api/v1/auth/app-session", 5500);
    await ask("loseCookies", 1, server.address);
    await ask("run", 1, "void location.reload()");
    await pause(1000);
    await showsPage(1, "Owned 13");
    // Who is signed in, which each return to the window asks again, waits 10 s.
    await checked();
    server.delay("/api/v1/auth/app-session", 10_500);
    await ask("loseCookies", 1, server.address);
    const asked = ofApp("/api/v1/auth/app-session").length;
    await ask("run", 1, `void window.dispatchEvent(new Event("focus"))`);
    await eventually(() => ofApp("/api/v1/auth/app-session").length, asked + 1);
    for (const end = Date.now() + 11_500; Date.now() < end; await pause(250)) assert.doesNotMatch(await reading(1), /Check account again/);
  } finally { server.delay(null); }
});

const readFeed = `fetch("/api/v1/feed").then(answer => answer.status)`;
/** The server ends the app's session right after the app has made sure of it. The cookie stays. */
async function endSession() {
  assert.equal(await ask("run", 1, readFeed), 200);
  const cookie = ofApp("/api/v1/auth/app-session").at(-1)!.cookies[0].split(";")[0];
  assert.equal((await fetch(server.address + "/api/v1/auth/logout", { method: "POST", headers: { cookie, origin: server.address } })).status, 200);
}
/** Chooses a file in the interface, which then asks before it uploads. */
async function chooseFile() {
  await ask("run", 1, `{
    const input = document.querySelector("input[type=file]"), chosen = new DataTransfer();
    chosen.items.add(new File(["<h1>Kept</h1>"], "kept.html", { type: "text/html" }));
    input.files = chosen.files;
    void input.dispatchEvent(new Event("change", { bubbles: true }));
  }`);
  await showsPage(1, "Upload this file?");
}

withSession("keeps the page and its open dialog when a request in the background finds the session ended", async () => {
  await chooseFile();
  await endSession();
  const sessions = ofApp("/api/v1/auth/app-session").length;
  assert.equal(await ask("run", 1, readFeed), 401);
  await eventually(() => ofApp("/api/v1/auth/app-session").length, sessions + 1);
  assert.equal(await ask("run", 1, readFeed), 200);
  await pause(500);
  assert.match(await reading(1), /Upload this file\?[^]*kept\.html/);
  assert.equal(await shows("h1"), null);
});

withSession("keeps the page when the person comes back to the window just after the session ended", async () => {
  await quiet();
  await endSession();
  await ask("run", 1, `void (window.kept = window.dispatchEvent(new Event("focus")))`);
  await quiet();
  assert.equal(await ask("run", 1, "window.kept"), true);
  assert.match(await reading(1), /Upload this file\?[^]*kept\.html/);
});

withSession("keeps the library when its own question for news finds the session ended", async () => {
  // The question waits while the dialog is open, so it is closed for this.
  await ask("run", 1, `void [...document.querySelectorAll("[role=dialog] button")].find(button => button.innerText === "Cancel").click()`);
  await eventually(async () => (await reading(1)).includes("Upload this file?"), false);
  let refused = 0;
  server.answerInstead((path, response) => {
    if (path !== "/api/v1/feed" || refused) return false;
    refused++;
    response.writeHead(401, { "content-type": "application/json" }).end(`{ "error": "Sign in.", "code": "unauthorized" }`);
    return true;
  });
  try {
    await ask("run", 1, `{ window.list = document.querySelector("#feed-results"); void dispatchEvent(new Event("reslope:library-changed")); }`);
    await eventually(() => refused, 1);
    await quiet();
  } finally { server.answerInstead(null); }
  assert.equal(await ask("run", 1, "window.list.isConnected"), true);
  await chooseFile();
});

withSession("says that an upload failed when the session ended just before it, and takes the next one", async () => {
  // The library asks for news as soon as the dialog closes. The app would then find the ended session first, and the upload would succeed.
  await ask("run", 1, `{ window.menu = document.createElement("div"); window.menu.role = "menu"; document.body.append(window.menu); }`);
  await endSession();
  const before = server.calls.length;
  await ask("run", 1, `void [...document.querySelectorAll("[role=dialog] button")].find(button => button.innerText === "Upload").click()`);
  await showsPage(1, "The session of this account has ended.");
  await pause(500);
  assert.match(await reading(1), /The session of this account has ended\./);
  const writes = () => server.calls.slice(before).filter(({ method, path }) => method !== "GET" && !path.startsWith("/api/v1/auth/") && !path.startsWith("/oauth/")).map(({ status }) => status);
  assert.deepEqual(writes(), [401]);
  assert.equal(await ask("run", 1, `fetch("/api/v1/uploads", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(answer => answer.status)`), 201);
  await ask("run", 1, "window.menu.remove()");
});

withSession("names the account in what the interface asks for, so that nothing is published for nobody", async () => {
  const { user: { id } } = await ask("run", 1, `fetch("/api/v1/auth/me").then(answer => answer.json())`);
  const before = server.calls.length;
  const upload = (credentials: string) => `fetch("/api/v1/uploads", { method: "POST", credentials: "${credentials}", headers: { "content-type": "application/json" }, body: "{}" }).then(async answer => [answer.status, (await answer.json()).code])`;
  assert.deepEqual(await ask("run", 1, upload("omit")), [401, "session_ended"]);
  await checked();
  await ask("loseCookies", 1);
  assert.deepEqual(await ask("run", 1, upload("include")), [201, null]);
  const named = server.calls.slice(before).filter(({ path }) => path.startsWith("/api/v1/")).map(({ path, headers }) => ({ path, account: headers["reslope-account"] }));
  for (const { path, account } of named) assert.equal(account, /\/(instance|explore|auth\/(me|app-session))$/.test(path) ? undefined : id, path);
  for (const path of ["/api/v1/auth/me", "/api/v1/auth/app-session"]) assert.ok(named.some(call => call.path === path), path);
});

withSession("sends a large upload once and only for its own account, also after the session has ended or belongs to somebody else", async () => {
  const { user: { id } } = await ask("run", 1, `fetch("/api/v1/auth/me").then(answer => answer.json())`);
  const other = server.browser("collaborator"), path = "/api/v1/uploads/large", size = 30_000_000, sent: unknown[] = [];
  await other.signIn();
  server.answerInstead((asked, response, request) => {
    if (asked !== path) return false;
    let length = 0;
    request.on("data", part => { length += part.length; }).on("end", () => {
      sent.push([request.headers["reslope-account"], request.headers.cookie?.includes(other.session()), length]);
      response.writeHead(201).end();
    });
    return true;
  });
  await ask("run", 1, "void (window.doing = true)");
  try {
    for (const spoil of [() => ask("loseCookies", 1), () => ask("spoilCookies", 1, server.address), () => ask("spoilCookies", 1, server.address, other.session())]) {
      await spoil();
      assert.equal(await ask("run", 1, `fetch("${path}", { method: "PUT", body: new Blob([new Uint8Array(${size})]) }).then(answer => answer.status)`), 201);
      await pause(300);
      assert.deepEqual(sent.splice(0), [[id, false, size]]);
      assert.equal(await personIn(1), "owner@team.example.test");
    }
  } finally { server.answerInstead(null); }
  assert.equal(await ask("run", 1, "window.doing"), true);
});

withSession("keeps what a page copies away from the clipboard of this computer", async () => {
  await ask("run", 1, `navigator.clipboard.writeText("by the interface")`);
  await ask("run", 1, `{
    const text = document.body.appendChild(document.createElement("p"));
    text.textContent = "by a selection";
    getSelection().selectAllChildren(text);
    document.execCommand("copy");
    text.remove();
  }`);
  await eventually(() => copied, ["by the interface", "by a selection"]);
});

withSession("does not take a request of an uploaded page for one of the interface", async () => {
  const before = server.calls.length, of = (path: string) => server.calls.slice(before).filter(call => call.path === path && call.headers.origin === "null");
  server.answerInstead((path, response) => {
    const page = path === "/api/preview/hostile/";
    if (!page && !of(path).length) return false;
    response.writeHead(200, { "content-type": page ? "text/html" : "application/json", "access-control-allow-origin": "*" }).end(page
      ? `<script>for (const path of ["auth/logout", "uploads"]) fetch("/api/v1/" + path, { method: "POST" });</script>` : `{"ok":true}`);
    return true;
  });
  try {
    await ask("run", 1, `void document.body.append(Object.assign(document.createElement("iframe"), { sandbox: "allow-scripts", src: "/api/preview/hostile/" }))`);
    await eventually(() => of("/api/v1/auth/logout").length + of("/api/v1/uploads").length, 2);
    await pause(500);
  } finally { server.answerInstead(null); }
  for (const { headers } of [...of("/api/v1/auth/logout"), ...of("/api/v1/uploads")]) assert.equal(headers["reslope-account"], undefined);
  assert.equal(await personIn(1), "owner@team.example.test");
  assert.equal(await shows("h1"), null);
  assert.ok(!server.calls.slice(before).some(({ path }) => path === "/oauth/revoke"));
});

withSession("goes to a server that is in the list and still signed in, without the browser", async () => {
  const before = opened.length, owner = server.browser("owner");
  await owner.signIn();
  const connections = (await owner.connections()).map(({ id }) => id);
  await enterAddress();
  await eventually(() => shows("h1"), null);
  await eventually(() => ask("order"), [0, 1]);
  assert.equal(await personIn(1), "owner@team.example.test");
  assert.deepEqual([opened.length, listed().length, (await owner.connections()).map(({ id }) => id)], [before, 1, connections]);
});

withSession("ends a sign-out that is still going on before the app itself ends", async () => {
  const before = opened.length, owner = server.browser("owner");
  await owner.signIn();
  server.delay("/oauth/revoke", 1500);
  const revoked = () => server.calls.filter(({ path }) => path === "/oauth/revoke").length, earlier = revoked();
  try {
    await ask("run", 1, `void fetch("/api/v1/auth/logout", { method: "POST" })`);
    await eventually(revoked, earlier + 1);
    spoken += await ask("spoken");
    app.send([0, "quit"]);
    await eventually(() => ask("windows"), 0, 2000);
    await once(app, "exit");
  } finally { server.delay(null); }
  assert.deepEqual([await owner.connections(), await filesOf(join(profile, "sign-ins"))], [[], []]);
  await start();
  await eventually(() => shows("h1"), "Signed out of Reslope");

  await press("Sign in");
  await fetch(await owner.approve(await browserOpens(before)));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
});

withSession("stays signed out after the person signs out in the interface", async () => {
  const before = opened.length, owner = server.browser("owner");
  await owner.signIn();
  assert.equal((await owner.connections()).length, 1);
  const sessions = ofApp("/api/v1/auth/app-session").length;
  await ask("run", 1, `void fetch("/api/v1/auth/logout", { method: "POST" }).then(answer => answer.json()).then(() => location.assign("/"))`);
  await eventually(() => shows("h1"), "Signed out of Reslope");
  assert.match(await shows(), /owner@team\.example\.test stays in the menu\./);
  await eventually(owner.connections, []);
  await eventually(() => ask("jar", 1), []);
  await stop();
  assert.deepEqual([listed().length, await filesOf(join(profile, "sign-ins"))], [1, []]);
  await start();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  assert.equal(ofApp("/api/v1/auth/app-session").length, sessions, "It opened a new session after the sign-out");

  await press("Sign in");
  await fetch(await owner.approve(await browserOpens(before)));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  assert.deepEqual([listed().length, leftToDo()], [1, false]);
});

withSession("asks to sign in again after the server ended the connection", async () => {
  const owner = server.browser("owner");
  await owner.signIn();
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  await ask("run", 1, `void location.assign("/?scope=public")`);
  await eventually(() => shows("h1"), "Sign in to Reslope again");
  assert.match(await shows(), /Your session as owner@team\.example\.test has expired\./);
  assert.deepEqual(await ask("order"), [1, 0]);

  // Also at the next start.
  await stop();
  await start();
  await eventually(() => shows("h1"), "Sign in to Reslope again");

  // Somebody else signs in, and nothing of theirs stays.
  const before = opened.length, other = server.browser("collaborator");
  await press("Sign in");
  let address = await browserOpens(before);
  assert.match(await shows(), /Sign in to Reslope as owner@team\.example\.test/);
  await fetch(await other.approve(address));
  await eventually(() => shows("h1"), "You signed in as collaborator@team.example.test");
  assert.equal(await shows(":focus"), "Try again");
  assert.equal(await listens(address), null);
  assert.deepEqual(await other.connections(), []);

  await press("Try again");
  address = await browserOpens(before + 1);
  assert.equal(new URL(address).searchParams.get("switch_account"), "1");
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  assert.equal(listed().length, 1);
});

withSession("ends the sign-in on the server and leaves nothing behind when a server is removed", async () => {
  const [{ id }] = listed(), secret = join(profile, "sign-ins", id), owner = server.browser("owner");
  await owner.signIn();
  assert.equal((await owner.connections()).length, 1);
  assert.equal(statSync(secret).mode & 0o777, 0o600);
  const { tokens, cookies } = secretsOf();
  // A page's last request gets its answer after the removal, with a new cookie.
  server.answerInstead((path, response) => {
    if (path !== "/api/v1/late") return false;
    setTimeout(() => response.writeHead(200, { "set-cookie": "late=1; Path=/; Max-Age=9999" }).end(), 1500);
    return true;
  });
  // Left behind by a write that did not end.
  writeFileSync(secret + ".next", "left");
  await ask("run", 1, `void fetch("/api/v1/late", { method: "POST", keepalive: true })`);
  await eventually(() => server.calls.some(({ path }) => path === "/api/v1/late"), true);
  await ask("key", 1, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await press("Remove Reslope");
  const removed = Date.now();
  await press("Remove");
  await eventually(() => shows("h1"), "Settings");
  await eventually(listed, []);
  assert.deepEqual(await owner.connections(), []);
  const revoke = server.calls.findLast(({ path }) => path === "/oauth/revoke")!;
  const steps = await ask("steps") as { step: string; at: number; listed?: number }[];
  const first = (step: string) => steps.find(item => item.step === step && item.at >= removed)!;
  assert.ok(first("page ended").at <= revoke.at && revoke.at <= first("cleared").at, JSON.stringify([steps, revoke.at]));
  assert.equal(first("cleared").listed, 1, "It left the list before everything was cleared");
  assert.ok(server.calls.every(({ at, headers, path }) => at <= revoke.at || path === "/api/v1/late" || headers["user-agent"]?.startsWith("Bun")), "The app asked again after the sign-out");
  await pause(2000);
  assert.deepEqual(await ask("jar", 1), []);
  server.answerInstead(null);

  await stop();
  await start();
  await eventually(() => shows("h1"), "Welcome to Reslope");
  await eventually(() => existsSync(join(profile, "Partitions/connection-" + id)), false);
  await stop();
  assert.deepEqual([listed(), await filesOf(join(profile, "sign-ins"))], [[], []]);
  for (const file of await filesOf(profile)) {
    const content = readFileSync(file);
    for (const value of [...tokens, ...cookies, "late=1"]) assert.ok(!content.includes(value), file);
  }
});

it("tells no page, log or file a token", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await stop();
  const { tokens, cookies } = secretsOf();
  assert.ok(tokens.length >= 6 && spoken.includes("owner@team.example.test") && cookies.length >= 3);
  for (const token of tokens) {
    assert.ok(!spoken.includes(token), "A page was told a token");
    assert.ok(!printed.includes(token), "A token was printed");
    for (const file of await filesOf(profiles)) assert.ok(!readFileSync(file).includes(token), file);
  }
  for (const cookie of cookies) assert.ok(!(spoken + printed).includes(cookie));
  // The address for the browser stays in the main process too.
  assert.doesNotMatch(spoken, /code_challenge|signed-in\?|127\.0\.0\.1:\d+\/signed-in/);
});

const kept = () => filesOf(join(profile, "sign-ins")).then(files => files.length);
const leftToDo = () => existsSync(join(profile, "clean-up.json"));
const pressSignOut = () => ask("run", 1, `void fetch("/api/v1/auth/logout", { method: "POST" })`);

const endings: Record<string, { act(): Promise<unknown>; shows: string; listed: number }> = {
  "a sign-out": { act: pressSignOut, shows: "Signed out of Reslope", listed: 1 },
  "a removal": { act: async () => {
    await ask("menu", "File", "Add server…");
    await ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
    await press("Remove Reslope");
    await press("Remove");
  }, shows: "Welcome to Reslope", listed: 0 },
  "a cancelled sign-in": { act: () => press("Cancel"), shows: "Welcome to Reslope", listed: 0 },
};
for (const [ending, { act, shows: screen, listed: rows }] of Object.entries(endings)) for (const answer of ["at once", "late", "not at all"]) {
  it(`finishes ${ending} after a crash, with a server that answers ${answer}`, async () => {
    await startFresh();
    const owner = server.browser("owner"), session = "/api/v1/auth/app-session", revoke = "/oauth/revoke";
    await owner.signIn();
    const others = await owner.connections(), calls = (path: string) => ofApp(path).length;
    const silent = (...paths: string[]) => server.answerInstead(path => paths.includes(path));
    try {
      if (ending === "a cancelled sign-in") {
        await enterAddress();
        const back = await owner.approve(await browserOpens()), before = calls(session);
        silent(session, revoke);
        await fetch(back);
        await eventually(() => calls(session), before + 1);
      } else {
        await signIn();
        await press("Open Reslope");
        await showsPage(1, "Owned 13");
        silent(revoke);
      }
      await act();
      await eventually(leftToDo, true);
      await kill();
      assert.deepEqual([await kept(), listed().length], [1, 1]);

      const sessions = calls(session);
      server.answerInstead(answer === "not at all" ? (_path, response) => !!response.destroy() : null);
      if (answer === "late") server.delay(revoke, 4000);
      await start();
      await eventually(() => shows("h1"), screen);
      if (answer === "late") assert.equal(await kept(), 1, "The screen waited for the server");
      // The app says "Signed out" until the next sign-in.
      await eventually(async () => [await kept(), leftToDo()], [0, ending === "a sign-out"]);
      assert.deepEqual([listed().length, calls(session), await shows("h1")], [rows, sessions, screen]);
      // A server that does not answer keeps the approval until it runs out.
      server.answerInstead(null);
      assert.equal((await owner.connections()).length, others.length + (answer === "not at all" ? 1 : 0));
    } finally {
      server.answerInstead(null);
      server.delay(null);
    }
  });
}

it("quits soon although the server does not answer, and finishes the sign-out at the next start", async () => {
  await startFresh();
  const owner = await signIn();
  await owner.signIn();
  const approvals = (await owner.connections()).length;
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  server.answerInstead(path => ["/api/v1/auth/logout", "/oauth/revoke"].includes(path));
  try {
    await pressSignOut();
    await eventually(() => shows("h1"), "Signed out of Reslope");
    spoken += await ask("spoken");
    const quit = Date.now(), exit = once(app, "exit");
    app.send([0, "quit"]);
    await eventually(() => ask("windows"), 0, 2000);
    // The app is opened again meanwhile, and the computer changes its theme.
    await ask("activate");
    await ask("theme", "dark");
    assert.equal((await ask("steps")).at(-1).step, "starts again");
    // A link from the browser goes to the new app.
    const link = "dev.reslope.desktop:/open?url=https%3A%2F%2Fteam.example.test%2Fs%2Fplan";
    await ask("link", link);
    const { step, args } = (await ask("steps")).at(-1);
    assert.deepEqual([step, args.at(-1)], ["starts again", link]);
    await exit;
    const took = Date.now() - quit;
    assert.ok(took > 2500 && took < 8000, `It took ${took} ms`);
  } finally { server.answerInstead(null); }
  assert.deepEqual([await kept(), leftToDo()], [1, true]);
  await start();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  await eventually(kept, 0);
  assert.equal((await owner.connections()).length, approvals - 1);
});

it("signs out while the server cannot be reached, and asks it nothing about that later", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  const asked = () => ["/oauth/revoke", "/oauth/token", "/api/v1/auth/app-session"].map(path => ofApp(path).length), before = asked();
  await server.reachable(false);
  try {
    await ask("run", 1, `void fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {})`);
    await eventually(() => shows("h1"), "Signed out of Reslope");
    await eventually(kept, 0);
    await eventually(() => ask("jar", 1), []);
  } finally { await server.reachable(true); }
  await stop();
  await start();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  await quiet();
  assert.deepEqual(asked(), before);
});

/** Lets the server say something else about itself, and take back addresses that it does not know then. */
const pretend = (instance: object, ...unknown: string[]) => server.answerInstead((path, response) => {
  if (path !== "/api/v1/instance" && !unknown.includes(path)) return false;
  return !!response.writeHead(unknown.includes(path) ? 404 : 200, { "content-type": "application/json" }).end(JSON.stringify({ displayName: "Reslope", signInEnabled: true, ...instance }));
});
const tooOld = "The server has to be on version 0.3.1 or newer. Ask the person who runs it to update it. Until then, use it in your browser.";
const tooNew = "Update the app. Until then, use the server in your browser.";

it("shows the same page with its open dialog after Try again, when the session check found the server down or busy", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await chooseFile();
  await ask("run", 1, "void (window.doing = true)");
  const session = "/api/v1/auth/app-session";
  // The interface asks for a list, or who is signed in because the person comes back to the window.
  const feed = () => ask("run", 1, readFeed), comesBack = () => ask("run", 1, `void window.dispatchEvent(new Event("focus"))`);
  for (const [status, title, first] of [[503, host() + " answers with error 503", feed], [429, "Reslope is busy", feed], [429, "Reslope is busy", comesBack]] as const) {
    await quiet();
    await endSession();
    server.answerInstead((path, response) => path === session && !!response.writeHead(status, { "retry-after": "1" }).end("{}"));
    try {
      await first();
      await eventually(() => shows("h1"), title);
      assert.deepEqual(await ask("order"), [1, 0]);
      // Meanwhile the interface asks who is signed in.
      await comesBack();
      await quiet();
      await press("Try again");
      await eventually(() => shows("main .primary"), "Try again");
      assert.equal(await shows("h1"), title);
    } finally { server.answerInstead(null); }
    await press("Try again");
    await eventually(() => shows("h1"), null);
    await quiet();
    assert.deepEqual(await ask("order"), [0, 1]);
    assert.equal(await ask("run", 1, "window.doing"), true, "The page was loaded again");
    assert.match(await reading(1), /Upload this file\?[^]*kept\.html/);
    assert.equal(await ask("run", 1, readFeed), 200);
  }
});

it("does not cover a page that was loaded again with what a check from before says late", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await quiet();
  await endSession();
  // The server is being updated. The app asks twice what it can do, and the second answer takes a while.
  let late: ServerResponse | undefined, asks = 0;
  const say = (response: ServerResponse, features: string[]) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ displayName: "Reslope", signInEnabled: true, apiVersions: ["1"], features }));
  server.answerInstead((path, response) => {
    if (path === "/api/v1/auth/app-session") return !!response.writeHead(404).end("{}");
    if (path !== "/api/v1/instance") return false;
    if (++asks > 1) late = response;
    else say(response, []);
    return true;
  });
  try {
    await ask("run", 1, `void window.dispatchEvent(new Event("focus"))`);
    await eventually(() => !!late, true);
  } finally { server.answerInstead(null); }
  await ask("run", 1, "void (window.old = true)");
  await ask("menu", "View", "Reload page");
  await eventually(() => ask("run", 1, "!window.old").catch(() => null), true);
  await showsPage(1, "Owned 13");
  await eventually(() => ask("order"), [0, 1]);
  say(late!, ["app-session"]);
  await pause(1000);
  assert.deepEqual([await shows("h1"), await ask("order")], [null, [0, 1]]);
});

it("signs in to a server that reports itself as release 0.3.1 does, and shows its library without a warning", async () => {
  await startFresh();
  // It names the version of its API, and neither its release nor its features.
  pretend({ apiVersions: ["1"] });
  try {
    await signIn();
    assert.equal(await shows(".row"), `O owner@team.example.test ${host()}`);
    await press("Open Reslope");
    await showsPage(1, "Owned 13");
    assert.equal(await personIn(1), "owner@team.example.test");
    assert.equal(await shows("h1"), null);
    assert.ok(ofApp("/api/v1/auth/app-session").some(({ method, status }) => method === "GET" && status === 405), "The app did not find out what the server can do");
  } finally { server.answerInstead(null); }
});

it("says which side is too old when a person opens a server or signs in to it, and opens no browser", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  const session = ["/api/v1/auth/me", "/api/v1/auth/app-session"], count = opened.length;
  for (const [instance, title, text] of [
    [{ release: "0.2.4" }, "This server runs an older Reslope", tooOld],
    [{ apiVersions: ["2"], release: "9.0.0", features: ["app-session"] }, "This app is too old for this server", tooNew],
  ] as const) {
    await quiet();
    pretend(instance, ...session);
    try {
      await ask("run", 1, "void location.reload()");
      await eventually(() => shows("h1"), title);
      assert.equal(await shows(".card > p"), text);
    } finally { server.answerInstead(null); }
    await press("Try again");
    await eventually(() => shows("h1"), null);
    await showsPage(1, "Owned 13");
  }
  await pressSignOut();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  for (const [instance, title, text] of [
    [{ release: "0.2.4" }, "This server runs Reslope 0.2.4", tooOld],
    [{ apiVersions: ["2"], features: ["app-session"] }, "This app is too old for this server", tooNew],
    [{ apiVersions: ["1"], features: ["app-session"], signInEnabled: false }, "Sign-in isn’t set up on this server",
      "Ask the person who runs the server to set up sign-in."],
  ] as const) {
    pretend(instance, "/api/v1/auth/app-session");
    try {
      await press("Sign in");
      await eventually(() => shows("h1"), title);
      assert.equal(await shows(".card > p"), text);
      await press("Back to Reslope");
      await eventually(() => shows("h1"), "Signed out of Reslope");
    } finally { server.answerInstead(null); }
  }
  assert.equal(opened.length, count);
});

it("does not call a server too old while a proxy answers 404 in its place", async () => {
  await startFresh();
  const owner = server.browser("owner"), token = "/oauth/token";
  await enterAddress();
  const back = await owner.approve(await browserOpens());
  let refused = 0;
  server.answerInstead((path, response) => path === token && !refused++ && !!response.writeHead(404).end("Not found"));
  try {
    await fetch(back);
    await eventually(() => shows("h1"), `No answer from ${host()}`);
    await press("Try again");
    await fetch(await owner.approve(await browserOpens(1)));
    await eventually(() => shows("h1"), "Signed in to Reslope");
  } finally { server.answerInstead(null); }
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await quiet();
  server.answerInstead((_path, response) => !!response.writeHead(404).end("Not found"));
  try {
    await ask("run", 1, "void location.reload()");
    await eventually(() => shows("h1"), "This server can’t be reached.");
  } finally { server.answerInstead(null); }
  await press("Try again");
  await eventually(() => shows("h1"), null);
  await showsPage(1, "Owned 13");
});

it("says that the person signed out only if they did, also after a sign-in that did not work out", async () => {
  await startFresh();
  const owner = await signIn(), session = "/api/v1/auth/app-session", expired = "Sign in to Reslope again", signedOut = "Signed out of Reslope";
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  async function signInAgain() {
    const count = opened.length;
    await press("Sign in");
    await fetch(await owner.approve(await browserOpens(count)));
    await eventually(() => shows("h1"), "Signed in to Reslope");
  }
  /** Approves a sign-in whose session does not open. Returns what the app says then, and after a restart. */
  async function tryInVain(cancel: boolean) {
    const others = await owner.connections(), before = ofApp(session).length, count = opened.length, held: ServerResponse[] = [];
    await press("Sign in");
    const back = await owner.approve(await browserOpens(count));
    server.answerInstead((path, response) => path === session && !!(cancel ? held.push(response) : response.writeHead(500).end()));
    try {
      await fetch(back);
      await eventually(() => ofApp(session).length > before, true);
      if (!cancel) await eventually(() => shows("h1"), `${host()} answers with error 500`);
      await press("Cancel");
      // The server goes away. Chromium can ask it once more by itself.
      server.answerInstead((path, response) => path === session && !!response.destroy());
      for (const response of held) response.destroy();
      await eventually(kept, 0);
      await eventually(owner.connections, others);
    } finally { server.answerInstead(null); }
    const title = await shows("h1");
    await stop();
    await start();
    await eventually(async () => [expired, signedOut].includes(await shows("h1")), true);
    return [title, await shows("h1"), leftToDo()];
  }
  await owner.disconnect((await owner.connections())[0].id);
  await ask("run", 1, `void location.assign("/?scope=public")`);
  await eventually(() => shows("h1"), expired);
  for (const cancel of [false, true]) assert.deepEqual(await tryInVain(cancel), [expired, expired, false]);

  await signInAgain();
  await stop();
  writeFileSync((await filesOf(join(profile, "sign-ins")))[0], "damaged");
  await start();
  await eventually(() => shows("h1"), expired);

  await signInAgain();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await pressSignOut();
  await eventually(() => shows("h1"), signedOut);
  await eventually(kept, 0);
  for (const cancel of [false, true]) assert.deepEqual(await tryInVain(cancel), [signedOut, signedOut, true]);
});

it("shows the newest state when an answer about an older one arrives late", async () => {
  await startFresh();
  await signIn();
  await stop();
  server.answerInstead((path, response) => path === "/api/v1/auth/me" && !!setTimeout(() => response.writeHead(500).end(), 2000));
  try {
    await start("--late-answer");
    await eventually(async () => (await ask("steps")).some(({ step }: { step: string }) => step === "late answer"), true);
    // The message before it can be an earlier one, and then the server has not answered yet.
    await eventually(() => shows("h1"), host() + " answers with error 500");
  } finally { server.answerInstead(null); }
});

it("removes a server although the list cannot be written", async () => {
  await startFresh();
  await signIn();
  await stop();
  const path = join(profile, "servers.json"), blocked = path + ".next", list = JSON.parse(readFileSync(path, "utf8"));
  list.connections.push({ ...list.connections[0], id: "other", label: "Other", baseUrl: "http://127.0.0.1:9", account: {} });
  writeFileSync(path, JSON.stringify(list));
  mkdirSync(join(blocked, "in the way"), { recursive: true });
  await start();
  await ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await press("Remove Reslope");
  await press("Remove");
  await eventually(kept, 0);
  assert.deepEqual([listed().length, leftToDo()], [2, true]);
  await kill();
  rmSync(blocked, { recursive: true });
  await start();
  await eventually(() => listed().map(({ label }) => label), ["Other"]);
  await eventually(leftToDo, false);
});

it("says that the server could not be saved when the list cannot be written", async () => {
  await startFresh();
  const owner = server.browser("owner"), blocked = join(profile, "servers.json.next");
  await enterAddress();
  const back = await owner.approve(await browserOpens());
  mkdirSync(join(blocked, "in the way"), { recursive: true });
  await fetch(back);
  await eventually(() => shows("h1"), "The server couldn’t be saved");
  rmSync(blocked, { recursive: true });
  await press("Try again");
  await fetch(await owner.approve(await browserOpens(1)));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  // Also where the person is signed in already, and no browser opens.
  mkdirSync(join(blocked, "in the way"), { recursive: true });
  await enterAddress();
  await eventually(() => shows(".msg b"), "The server couldn’t be saved");
  assert.deepEqual([await shows("main .primary"), await shows(":focus") !== null], ["Try again", true]);
  rmSync(blocked, { recursive: true });
  await press("Try again");
  await eventually(() => shows("h1"), null);
  await showsPage(1, "Owned 13");
  assert.equal(opened.length, 2);
});

it("starts with a clean-up list that is damaged or cannot be written, and still signs out", async () => {
  await startFresh();
  await signIn();
  await stop();
  const list = join(profile, "clean-up.json");
  const damaged = `[["${listed()[0].id}","sign-`;
  writeFileSync(list, damaged);
  await start();
  await showsPage(1, "Owned 13");
  assert.equal(await personIn(1), "owner@team.example.test");
  await stop();
  const saved = readdirSync(profile).filter(name => name.startsWith("clean-up.json.damaged-"));
  assert.equal(saved.length, 1);
  assert.equal(readFileSync(join(profile, saved[0]), "utf8"), damaged);
  mkdirSync(join(list, "in the way"), { recursive: true });
  await start();
  await showsPage(1, "Owned 13");
  await pressSignOut();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  await eventually(kept, 0);
  await stop();
  await start();
  // Nothing says any more that it was the person.
  await eventually(() => shows("h1"), "Sign in to Reslope again");
});

it("adds nothing when the person declines or cancels, and stops listening", async () => {
  await startFresh();
  const owner = server.browser("owner");
  await enterAddress();
  let address = await browserOpens();
  assert.equal((await fetch(redirectOf(address) + "?code=1&state=wrong")).status, 404);
  await eventually(() => shows(":focus"), "Open the browser again");
  await press("Copy link");
  await eventually(() => copied, [address]);
  await eventually(() => shows(".toast"), "Copied");
  await press("Open the browser again");
  await eventually(() => opened, [address, address]);
  const answer = await fetch(await owner.approve(address, "deny"));
  assert.match(await answer.text(), /You can return to Reslope/);
  await eventually(() => shows("h1"), "Sign-in wasn’t approved");
  assert.match(await shows(), /declined or timed out\. Nothing was added\./);
  assert.equal(await shows(":focus"), "Try again");
  assert.equal(await listens(address), null);
  await press("Try again");
  address = await browserOpens(2);
  assert.equal(await listens(address), 404);
  await press("Cancel");
  await eventually(() => listens(address), null);
  await eventually(() => shows("h1"), "Welcome to Reslope");
  assert.ok(!existsSync(join(profile, "servers.json")) && !existsSync(join(profile, "sign-ins")));
});

/** Nothing of a sign-in is here or on the server, also after a restart. `others` came from the tests before. */
async function nothingLeft(owner: ReturnType<typeof server.browser>, others: { id: string }[]) {
  await eventually(owner.connections, others);
  await eventually(listed, []);
  await stop();
  assert.deepEqual([listed(), await filesOf(join(profile, "sign-ins"))], [[], []]);
  await start();
  await eventually(() => shows("h1"), "Welcome to Reslope");
}

it("leaves nothing of a sign-in that was cancelled while its session opens", async () => {
  await startFresh();
  const owner = server.browser("owner"), session = "/api/v1/auth/app-session", before = ofApp(session).length;
  await owner.signIn();
  const others = await owner.connections();
  await enterAddress();
  const back = await owner.approve(await browserOpens());
  const held: ServerResponse[] = [];
  server.answerInstead((path, response) => path === session && !!held.push(response));
  try {
    assert.equal((await fetch(back)).status, 200);
    await eventually(() => ofApp(session).length, before + 1);
    await eventually(() => shows("h1"), "Finishing your sign-in");
    assert.equal(await shows("main .acts"), "Cancel");
    await press("Cancel");
    await eventually(() => shows("h1"), "Welcome to Reslope");
    // The server goes away. Chromium can ask it once more by itself.
    server.answerInstead((path, response) => path === session && !!response.destroy());
    for (const response of held) response.destroy();
    await nothingLeft(owner, others);
  } finally { server.answerInstead(null); }
});

it("does not go to a server whose sign-in was cancelled before its session opened", async () => {
  const other = createServer((_request, response) => response.writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ displayName: "Other", signInEnabled: false, apiVersions: ["1"], features: ["app-session"] })));
  const otherAddress = await listen(other), session = "/api/v1/auth/app-session";
  const shown = () => JSON.parse(readFileSync(join(profile, "servers.json"), "utf8")).currentId;
  try {
    await startFresh();
    const owner = await signIn();
    await press("Open Reslope");
    await enterAddress(otherAddress);
    await eventually(() => listed().map(({ label }) => label), ["Reslope", "Other"]);
    await owner.signIn();
    for (const { id } of await owner.connections()) await owner.disconnect(id);
    const [, { id }] = listed(), before = ofApp(session).length, browsers = opened.length;
    await eventually(shown, id);
    // It opens, but only after the person has cancelled.
    await enterAddress();
    const back = await owner.approve(await browserOpens(browsers));
    server.delay(session, 2000);
    await fetch(back);
    await eventually(() => ofApp(session).length > before, true);
    await press("Cancel");
    await eventually(() => server.calls.findLast(({ path }) => path === session)!.status, 200);
    await eventually(owner.connections, []);
    await pause(500);
    assert.equal(shown(), id);
    assert.equal(await shows(".switch"), `Other ${new URL(otherAddress).host}`);
  } finally {
    server.delay(null);
    other.close();
  }
});

it("keeps the newest sign-in when a server answers late, and starts none that the person left", async () => {
  const other = await startReslope(), session = "/api/v1/auth/app-session", held: ServerResponse[] = [];
  /** Lets the server say that the session has ended, which it did not say until now. */
  const answer = async () => {
    await eventually(() => held.length, 1);
    held.pop()!.writeHead(401, { "content-type": "application/json" }).end("{}");
    await pause(1000);
  };
  try {
    await startFresh();
    const owner = await signIn(), browsers = opened.length;
    await press("Open Reslope");
    await showsPage(1, "Owned 13");
    await owner.signIn();
    for (const { id } of await owner.connections()) await owner.disconnect(id);
    await ask("run", 1, `void location.assign("/?scope=public")`);
    await eventually(() => shows("h1"), "Sign in to Reslope again");
    await quiet();
    server.answerInstead((path, response) => path === session && !!held.push(response));

    // The person presses twice.
    await ask("run", 0, `(button => { button.click(); button.click(); })(document.querySelector("main .primary"))`);
    await eventually(() => shows("[role=status]"), `Waiting for ${host()}…`);
    await answer();
    const address = await browserOpens(browsers);
    assert.notEqual(await listens(address), null);
    await press("Cancel");
    await eventually(() => listens(address), null);

    // The person goes somewhere else.
    await press("Sign in");
    await ask("menu", "File", "Add server…");
    await answer();
    assert.deepEqual([await shows("h1"), opened.length], ["Add a server", browsers + 1]);
    await press("Cancel");

    // The person adds another server meanwhile.
    await press("Sign in");
    await enterAddress(other.address);
    const newest = await browserOpens(browsers + 1);
    await answer();
    assert.deepEqual([await shows("h1"), opened.length], ["Finish signing in with your browser", browsers + 2]);
    assert.equal((await fetch(await other.browser("owner").approve(newest))).status, 200);
    await eventually(() => shows("h1"), "Signed in to Reslope");
    assert.equal(listed().length, 2);
  } finally {
    server.answerInstead(null);
    await other.stop();
  }
});

it("starts no sign-in to a server that was removed meanwhile", async () => {
  await startFresh();
  const owner = await signIn(), token = "/oauth/token", held: ServerResponse[] = [];
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await owner.signIn();
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  await ask("run", 1, `void location.assign("/?scope=public")`);
  await eventually(() => shows("h1"), "Sign in to Reslope again");
  await quiet();
  // Removing the server does not cut this request off.
  server.answerInstead((path, response) => path === token && !!held.push(response));
  try {
    await press("Sign in");
    await eventually(() => held.length, 1);
    await openSettings();
    await press("Remove Reslope");
    await eventually(() => shows(".dialog h2"), "Remove this Reslope account?");
    await press("Remove");
    await press("Back to Reslope");
    await eventually(() => shows("h1"), "Welcome to Reslope");
    held[0].writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid_grant"}');
    await eventually(listed, []);
    await pause(1000);
    assert.deepEqual([opened.length, await shows("h1")], [1, "Welcome to Reslope"]);
  } finally { server.answerInstead(null); }
});

it("waits as long as a server asks that is too busy to finish the sign-in", async () => {
  await startFresh();
  const owner = server.browser("owner"), token = "/oauth/token", asked = ofApp(token).length;
  server.answerInstead((path, response) => path === token && !!response.writeHead(429, { "retry-after": "120" }).end("{}"));
  try {
    await enterAddress();
    await fetch(await owner.approve(await browserOpens()));
    await eventually(() => shows("h1"), "Reslope is busy");
    assert.match(await shows(), /You can try again in (2:00|1:5\d)\./);
    assert.equal(await shows("main button:disabled"), "Try again");
    assert.deepEqual([opened.length, ofApp(token).length], [1, asked + 1]);
    const time = async () => (await shows())!.match(/You can try again (.*?)\./)![1], chosen = () => ask("run", 0, "document.activeElement === window.chosen");
    // The countdown leaves the button alone that the person has chosen.
    await ask("run", 0, `(window.chosen = [...document.querySelectorAll("main .btn")].find(({ innerText }) => innerText === "Cancel")).focus()`);
    const before = await time();
    await pause(2500);
    assert.notEqual(await time(), before);
    assert.equal(await chosen(), true);
    const state = await ask("run", 0, "reslope.state()");
    for (const [seconds, text] of [[7200, "in 2 h"], [5000, "in 1 h 24 min"], [3599, "in 59:59"], [-1, "now"], [100, "in 1:40"]] as const) {
      await ask("sendState", { ...state, busyUntil: Date.now() + seconds * 1000 });
      await eventually(time, text);
    }
    assert.equal(await chosen(), true);
    await ask("enter", 0);
    await eventually(() => shows("h1"), "Welcome to Reslope");
  } finally { server.answerInstead(null); }
});

it("says that it is signed in only when the session opened, and waits as long as the server asks", async () => {
  await startFresh();
  const owner = server.browser("owner"), session = "/api/v1/auth/app-session";
  const count = (path: string) => ofApp(path).length;
  await owner.signIn();
  const others = await owner.connections();
  let before = [count(session), count("/oauth/token")], address = "";
  server.answerInstead((path, response) => path === session && !!response.writeHead(401, { "content-type": "application/json" }).end("{}"));
  try {
    await enterAddress();
    await fetch(await owner.approve(await browserOpens()));
    await eventually(() => shows("h1"), "Sign-in wasn’t approved");
    // With the first tokens, and once more with renewed ones.
    assert.deepEqual([count(session), count("/oauth/token")], [before[0] + 2, before[1] + 2]);
    await nothingLeft(owner, others);

    server.answerInstead((path, response) => path === session && !!response.writeHead(429, { "retry-after": "8" }).end("{}"));
    before = [count(session), opened.length];
    await enterAddress();
    address = await browserOpens(before[1]);
    await fetch(await owner.approve(address));
    await eventually(() => shows("h1"), "Reslope is busy");
    assert.match(await shows(), /You can try again in 0:0\d\./);
    assert.equal(await shows("main button:disabled"), "Try again");
    assert.deepEqual([count(session), opened.length], [before[0] + 1, before[1] + 1], "It did not wait");
    assert.deepEqual(await owner.connections(), others);
  } finally { server.answerInstead(null); }
  // The button has the focus as soon as the time is over.
  // Not :focus, which needs the window in front of the ones of a person at this computer.
  await eventually(() => ask("run", 0, "document.activeElement.innerText.trim()"), "Try again");
  assert.match(await shows(), /You can try again now\./);
  await press("Try again");
  address = await browserOpens(before[1] + 1);
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  assert.equal(count(session), before[0] + 2);
});

it("sends nothing any more that waited for the session when the person signed out or removed the server", async () => {
  const session = "/api/v1/auth/app-session", path = "/api/v1/uploads";
  for (const ending of ["removal", "sign-out"]) {
    await startFresh();
    await signIn();
    await press("Open Reslope");
    await showsPage(1, "Owned 13");
    await quiet();
    const before = server.calls.length, held: ServerResponse[] = [];
    server.answerInstead((asked, response) => asked === session && !!held.push(response));
    try {
      await ask("loseCookies", 1);
      await ask("run", 1, `void (window.sent = fetch("${path}", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: "{}" }).then(({ status }) => status, () => "stopped"))`);
      await eventually(() => held.length, 1);
      if (ending === "sign-out") {
        await pressSignOut();
        await eventually(() => shows("h1"), "Signed out of Reslope");
      } else {
        await ask("key", 1, ",", [process.platform === "darwin" ? "meta" : "control"]);
        await press("Remove Reslope");
        await press("Remove");
        await eventually(leftToDo, true);
      }
      server.answerInstead(null);
      for (const response of held) response.destroy();
      if (ending === "sign-out") assert.equal(await ask("run", 1, "window.sent"), "stopped");
      await eventually(kept, 0);
      await pause(500);
      assert.deepEqual(server.calls.slice(before).filter(call => call.path === path), [], ending);
    } finally { server.answerInstead(null); }
  }
});

it("does not sign in where the sign-in would be stored as plain text", async () => {
  await startFresh("--no-keychain");
  await enterAddress();
  await eventually(() => shows("h1"), "Your sign-in can’t be kept safely");
  if (process.platform === "linux") assert.match(await shows(), /Unlock yours, or set up GNOME Keyring or KWallet\. Then try again\./);
  assert.deepEqual(opened, []);
  assert.ok(!existsSync(join(profile, "sign-ins")));
  // An earlier change of the list that could not be written has nothing to do with it.
  await stop();
  const path = join(profile, "servers.json"), blocked = path + ".next";
  writeFileSync(path, JSON.stringify({ connections: ["One", "Two"].map(id => ({ id, baseUrl: "http://127.0.0.1:9/" + id, label: id, createdAt: 1 })) }));
  await start("--no-keychain");
  mkdirSync(join(blocked, "in the way"), { recursive: true });
  await ask("menu", "Servers", "Two");
  // Else the switch that still goes on closes the form.
  await eventually(async () => (await ask("run", 0, "reslope.state()")).servers.find((entry: { current: boolean }) => entry.current)?.name, "Two");
  await pause(500);
  faults.length = 0;
  rmSync(blocked, { recursive: true });
  await enterAddress();
  await eventually(() => shows("h1"), "Your sign-in can’t be kept safely");
});

it("starts once, and shows the first window at the second start", async () => {
  await startFresh();
  const second = launch();
  const timer = setTimeout(() => second.kill(), 20_000);
  const [code] = await once(second, "exit");
  clearTimeout(timer);
  assert.equal(code, 0);
  await eventually(async () => (await ask("steps")).some(({ step }: { step: string }) => step === "to the front"), true);
  assert.equal(app.exitCode, null);
});

it("goes on with a sign-in while the window is closed on macOS, and shows it at the end", { skip: process.platform !== "darwin" }, async () => {
  await startFresh();
  const person = server.browser("owner"), front = async () => (await ask("steps")).filter(({ step }: { step: string }) => step === "to the front").length;
  await enterAddress();
  const address = await browserOpens();
  await ask("shut");
  assert.equal(await front(), 0);
  // In the middle of it, the window comes back as it was.
  await ask("activate");
  assert.equal(await front(), 1);
  assert.equal(await shows("[role=status]"), "Waiting for your browser…");
  await ask("shut");
  assert.equal((await fetch(await person.approve(address))).status, 200);
  await eventually(() => shows("h1"), "Signed in to Reslope");
  assert.equal(await front(), 2);

  // An upload goes on too.
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  let arrived = 0, answer = () => {};
  server.answerInstead((path, response, request) => {
    if (path !== "/api/v1/uploads/large") return false;
    request.on("data", part => { arrived += part.length; }).on("end", () => { answer = () => response.writeHead(201).end(); });
    return true;
  });
  try {
    await ask("run", 1, `void fetch("/api/v1/uploads/large", { method: "PUT", body: new Blob([new Uint8Array(30_000_000)]) }).then(({ status }) => { window.uploaded = status; })`);
    await ask("shut");
    await eventually(() => arrived, 30_000_000);
    answer();
    await eventually(() => ask("run", 1, "window.uploaded ?? null"), 201);
  } finally { server.answerInstead(null); }
  assert.equal(await front(), 2);
});

/** What Electron's network does with the two kinds of requests, without the rest of the app. */
it("follows no redirect with a token", async () => {
  const seen: string[] = [];
  const elsewhere = createServer((request, response) => { seen.push(request.url!); response.end("{}"); });
  const address = await listen(elsewhere);
  try {
    await startFresh();
    const owner = server.browser("owner");
    await enterAddress();
    const back = await owner.approve(await browserOpens());
    server.answerInstead((path, response) => {
      if (path !== "/oauth/token") return false;
      response.writeHead(307, { location: address + "/token" }).end();
      return true;
    });
    await fetch(back);
    await eventually(() => shows("h1"), `No answer from ${host()}`);
    assert.deepEqual(seen, []);
  } finally {
    server.answerInstead(null);
    elsewhere.close();
  }
});

const emails = ["owner@team.example.test", "collaborator@team.example.test"];
/** Shows an account, as a person does in the menu bar. View 1 is the owner's and view 2 the collaborator's. */
async function show(view: number, wait = true) {
  await ask("menu", "Servers", "Reslope · " + emails[view - 1]);
  if (wait) await eventually(() => shows(".switch"), "Reslope " + emails[view - 1]);
}
/** Signs in to the server with one account, then adds the other. Returns their browsers. */
async function startWithTwo() {
  await startFresh();
  const owner = await signIn(), other = server.browser("collaborator");
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await fetch(await other.approve(await addAccount()));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await press("Open Reslope");
  await eventually(() => shows(".switch"), "Reslope " + emails[1]);
  await showsPage(2, "Collaborator handoff");
  return [owner, other];
}
/** Opens Settings from wherever the app is. */
async function openSettings() {
  await ask("menu", "File", "Add server…");
  await ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await eventually(() => shows("h1"), "Settings");
}
/** Starts a sign-in to another account. Returns the address for the browser. */
async function addAccount() {
  const count = opened.length;
  await openSettings();
  await press("Add account on " + host());
  return browserOpens(count, "Add another account on Reslope");
}
/** The accounts in Settings, with what each says and offers. */
const accounts = () => ask("run", 0, `[...document.querySelectorAll(".row")].map(row => [...row.querySelectorAll("b, small, .btn:not(.icon)")].map(({ innerText }) => innerText).join(" "))`);
const signedInRow = " Signed in Open Sign out", signedOutRow = " Signed out Sign in";

it("keeps two accounts on one server apart, and says which one is shown", async () => {
  await startWithTwo();
  assert.deepEqual([await personIn(1), await personIn(2)], emails);
  assert.ok(!(await reading(2)).includes("Owned 13"));
  await ask("run", 1, `{ localStorage.draft = sessionStorage.draft = "mine"; document.cookie = "draft=mine"; void caches.open("mine"); indexedDB.open("mine"); }`);
  const left = (view: number) => ask("run", view, `(async () => [localStorage.draft, sessionStorage.draft, document.cookie.includes("draft"), await caches.has("mine"), (await indexedDB.databases()).some(({ name }) => name === "mine")])()`);
  await eventually(() => left(1), ["mine", "mine", true, true, true]);
  assert.deepEqual(await left(2), [null, null, false, false, false]);
  await ask("key", 2, "1", [process.platform === "darwin" ? "meta" : "control"]);
  await eventually(() => shows(".switch"), "Reslope " + emails[0]);
  // The address is there already, so this goes to the account that is shown.
  await show(2);
  await enterAddress();
  await eventually(() => shows(".switch"), "Reslope " + emails[1]);
  assert.equal(listed().length, 2);
});

/** The first account publishes an artifact for the team. */
const publishShared = () => ask("run", 1, `(async () => {
  const { slug, versionId } = await fetch("/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Shared", mode: "folder", files: [{ path: "index.html", content: "<h1>Shared</h1>" }] }) }).then(answer => answer.json());
  await fetch("/api/v1/artifacts/" + slug + "/sharing", { method: "PUT", headers: { "content-type": "application/json" }, body: '{"visibility":"team"}' });
  const { discussion: { siteId } } = await fetch("/api/v1/artifacts/" + slug + "?view=metadata&controls=reader").then(answer => answer.json());
  return { slug, versionId, siteId };
})()`);

it("sends an upload and a comment under the account that made them, also while the person switches and a session is renewed", async () => {
  await startWithTwo();
  const ids: string[] = [];
  for (const view of [1, 2]) ids.push((await ask("run", view, `fetch("/api/v1/auth/me").then(answer => answer.json())`)).user.id);
  // The sample artifacts have no files, and a comment needs one.
  const page = await publishShared();
  const place = `/api/v1/artifacts/${page.slug}/comments`, scope = { entry: { kind: "main" }, siteId: page.siteId, versionId: page.versionId };
  const before = server.calls.length, rounds = 4;
  server.delay("/api/v1/auth/app-session", 300);
  try {
    for (let round = 0; round < rounds; round++) {
      // Both sessions are lost, and both accounts send while the app opens new ones.
      await quiet();
      if (round % 2) for (const view of [1, 2]) await ask("loseCookies", view);
      for (const view of [1, 2]) {
        await show(view, false);
        await ask("run", view, `{
          const send = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(answer => answer.status);
          (window.sent ??= []).push(send("/api/v1/uploads", { title: "From ${view}" }), send("${place}", { clientRequestId: crypto.randomUUID(), body: "From ${view}, ${round}",
            anchor: { filePath: "index.html", schemaVersion: 1, kind: "document" }, scope: ${JSON.stringify(scope)} }));
        }`);
      }
    }
    for (const view of [1, 2]) assert.deepEqual(await ask("run", view, "Promise.all(window.sent)"), Array(rounds * 2).fill(201));
  } finally { server.delay(null); }
  const sent = server.calls.slice(before).filter(({ method, path }) => method === "POST" && ["/api/v1/uploads", place].includes(path));
  for (const id of ids) assert.equal(sent.filter(({ headers }) => headers["reslope-account"] === id).length, rounds * 2);
  assert.equal(sent.length, rounds * 4);
  // The server's own record of who wrote what.
  const { items } = await ask("run", 1, `fetch("${place}?versionId=${scope.versionId}").then(answer => answer.json())`);
  const written = items.map(({ messages }: { messages: { items: { authorUserId: string; content: { body: string } }[] } }) => messages.items[0].authorUserId + " " + messages.items[0].content.body);
  assert.deepEqual(written.sort(), ids.flatMap((id, at) => Array.from({ length: rounds }, (_, round) => `${id} From ${at + 1}, ${round}`)).sort());
});

it("says what is unread for each account, as the bell of that account counts it, and when a sign-in has ended", async () => {
  const [owner] = await startWithTwo(), { slug, versionId, siteId } = await publishShared();
  const inbox = "/api/v1/notifications", place = `/api/v1/artifacts/${slug}/comments`;
  const send = (view: number, path: string, body: object) => ask("run", view, `fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientRequestId: crypto.randomUUID(), ...${JSON.stringify(body)} }) }).then(async answer => [answer.status, await answer.json()])`);
  const scope = { entry: { kind: "main" }, siteId, versionId };
  const [status, { thread }] = await send(1, place, { body: "First", anchor: { filePath: "index.html", schemaVersion: 1, kind: "document" }, scope });
  assert.equal(status, 201);
  const reply = async (view: number, body: string) => assert.equal((await send(view, `${place}/${thread.id}/messages`, { body }))[0], 200);
  const bell = (view: number) => ask("run", view, `Promise.all(["?badge=1", "?unread=1"].map(query => fetch("${inbox}" + query).then(answer => answer.json()))).then(([{ hasUnread }, { items }]) => [hasUnread, items.length])`);
  const lines = () => ask("run", 0, `[...document.querySelectorAll(".menu .conn")].map(row => row.querySelector(".news").innerText)`);
  const marks = () => ask("run", 0, `[...document.querySelectorAll(".switch .marks > *")].map(({ classList }) => classList.value)`);
  const openMenu = () => ask("run", 0, `void document.querySelector(".switch").click()`);
  const tip = () => ask("run", 0, `document.querySelector(".switch").title.split("\\n").slice(1)`);

  // Each writes to the other. The owner gets one answer, and the collaborator, who follows the discussion from then on, two.
  await reply(2, "One");
  await reply(1, "Two");
  await reply(1, "Three");
  assert.deepEqual([await bell(1), await bell(2)], [[true, 1], [true, 2]]);
  assert.deepEqual(await marks(), []);
  await openMenu();
  await eventually(lines, ["1 unread mention or reply", "2 unread mentions and replies"]);
  assert.deepEqual([await marks(), await tip()], [["dot"], [`Reslope · ${emails[0]}: 1 unread mention or reply`]]);
  // The answers arrive while the menu is open, and the focus stays in it.
  assert.equal(await ask("run", 0, "document.activeElement.dataset.id === document.querySelector('.conn[aria-checked=true]').dataset.id"), true);
  // Asking has marked nothing as read, and each question named its own account.
  assert.deepEqual([await bell(1), await bell(2)], [[true, 1], [true, 2]]);

  // Whoever reads them in the page finds no mark after the switch.
  await show(1);
  await eventually(marks, ["dot"]);
  assert.deepEqual(await tip(), [`Reslope · ${emails[1]}: 2 unread mentions and replies`]);
  assert.equal(await ask("run", 1, `fetch("${inbox}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ through: Date.now() }) }).then(answer => answer.status)`), 200);
  await show(2);
  await eventually(marks, []);
  assert.deepEqual([await bell(1), await bell(2)], [[false, 0], [true, 2]]);

  // The server cannot say it. Then there is no mark, and not the number from before.
  await show(1);
  await eventually(marks, ["dot"]);
  server.answerInstead((path, response) => path === inbox && !!response.writeHead(404, { "content-type": "application/json" }).end("{}"));
  try {
    await openMenu();
    await eventually(marks, []);
    assert.deepEqual(await lines(), ["", ""]);
  } finally { server.answerInstead(null); }

  // The list of the first account always fails. The other one is asked all the same, each time that the menu opens.
  const mine = (await ask("run", 1, `fetch("/api/v1/auth/me").then(answer => answer.json())`)).user.id;
  server.answerInstead((path, response, request) => path === inbox && request.headers["reslope-account"] === mine
    && !!response.writeHead(500, { "content-type": "application/json" }).end("{}"));
  try {
    for (const count of [2, 3]) {
      if (count === 3) await reply(1, "Four");
      for (const _ of ["close", "open"]) await openMenu();
      await eventually(lines, ["", `${count} unread mentions and replies`]);
    }
  } finally { server.answerInstead(null); }

  // The server ends a sign-in while its page is behind the other one. The app finds out by itself, and says so in Settings too.
  await show(2);
  await quiet();
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  await openSettings();
  await eventually(accounts, [emails[0] + " Session expired Sign in", emails[1] + signedInRow]);
  await press("Back to Reslope");
  assert.deepEqual([await marks(), await tip()], [["alert"], [`Reslope · ${emails[0]}: Session expired`]]);
  assert.equal(await personIn(2), emails[1]);
  await quiet();
  const before = server.calls.length;
  await openMenu();
  await quiet();
  const asked = server.calls.slice(before).filter(({ path, query }) => path === inbox && query === "unread=1");
  assert.equal(asked.length, 1, "It asks for an account whose sign-in has ended");
});

for (const [ending, killed] of [["a sign-out", false], ["a sign-out", true], ["a removal", false], ["a removal", true]] as const) {
  it(`leaves the other account signed in after ${ending} and ${killed ? "a crash" : "a restart"}`, async () => {
    const [owner, other] = await startWithTwo(), out = ending === "a sign-out", mine = await owner.connections(), theirs = await other.connections();
    if (killed) server.answerInstead(path => path === "/oauth/revoke");
    try {
      if (out) await ask("run", 2, `void fetch("/api/v1/auth/logout", { method: "POST" })`);
      else {
        await ask("key", 2, ",", [process.platform === "darwin" ? "meta" : "control"]);
        await press("Remove Reslope · " + emails[1]);
        await eventually(() => shows(".dialog").then(text => text?.includes(emails[1])), true);
        await press("Remove");
        await eventually(() => ask("run", 0, "document.querySelectorAll('.row').length"), 1);
        await press("Back to Reslope");
      }
      await eventually(() => shows(".switch"), "Reslope " + emails[out ? 1 : 0]);
      if (out || killed) await eventually(leftToDo, true);
      assert.equal(await personIn(1), emails[0]);
      if (killed) await kill();
      else {
        await eventually(kept, 1);
        await stop();
      }
    } finally { server.answerInstead(null); }
    await start();
    await eventually(kept, 1);
    if (out) {
      await eventually(() => shows("h1"), "Signed out of Reslope");
      assert.match(await shows(), /collaborator@team\.example\.test stays in the menu\./);
      await show(1);
    } else await eventually(() => shows(".switch"), "Reslope " + emails[0]);
    // The view of the account that is shown first after the start is the first one.
    const view = out ? 2 : 1;
    await showsPage(view, "Owned 13");
    assert.equal(await personIn(view), emails[0]);
    await eventually(async () => (await other.connections()).length, theirs.length - 1);
    assert.equal((await owner.connections()).length, mine.length);
    // The list loses it last.
    await eventually(() => listed().length, out ? 2 : 1);
    if (!out) return;

    // Signing in again is for the account on the screen, although the other one still is signed in.
    await show(2);
    const count = opened.length;
    await press("Sign in");
    await fetch(await other.approve(await browserOpens(count)));
    await eventually(() => shows("h1"), "Signed in to Reslope");
    await press("Open Reslope");
    await eventually(() => shows(".switch"), "Reslope " + emails[1]);
    await showsPage(1, "Collaborator handoff");
    assert.deepEqual([await personIn(1), await personIn(2), listed().length], [emails[1], emails[0], 2]);
  });
}

it("gives an uploaded page no cookie, storage, person or message, whichever account shows it", async () => {
  await startWithTwo();
  server.answerInstead((path, response) => path === "/api/preview/curious/" && !!response.writeHead(200, { "content-type": "text/html" }).end(`<script>
    const heard = [], attempt = async read => { try { return await read(); } catch { return "refused"; } };
    const channel = Object.assign(new BroadcastChannel("curious"), { onmessage: ({ data }) => heard.push(data) });
    setInterval(async () => {
      channel.postMessage("hello from " + location.hash);
      parent.postMessage({ heard, cookie: await attempt(() => document.cookie), storage: await attempt(() => JSON.stringify(localStorage)),
        me: await attempt(() => fetch("/api/v1/auth/me", { credentials: "include" }).then(answer => answer.text())) }, "*");
    }, 100);
  </script>`));
  try {
    for (const view of [1, 2]) await ask("run", view, `{
      new BroadcastChannel("curious").onmessage = ({ data }) => (window.overheard ??= []).push(data);
      addEventListener("message", ({ data }) => { if (data?.heard) window.told = data; });
      void document.body.append(Object.assign(document.createElement("iframe"), { sandbox: "allow-scripts", src: "/api/preview/curious/#${view}" }));
    }`);
    for (const view of [1, 2]) await eventually(() => ask("run", view, "!!window.told"), true);
    await pause(1000);
    for (const view of [1, 2]) {
      assert.deepEqual(await ask("run", view, "[window.told, window.overheard ?? null]"), [{ heard: [], cookie: "refused", storage: "refused", me: "refused" }, null]);
    }
  } finally { server.answerInstead(null); }
});

it("shows every account in Settings, and adds one that is there already only once", async () => {
  const [owner] = await startWithTwo(), rows = [emails[0] + signedInRow, emails[1] + signedInRow], there = "You’re already signed in as " + emails[0];
  await openSettings();
  await eventually(accounts, rows);
  assert.equal(await shows("section .sec"), `Reslope ${host()} Add account`);
  await owner.signIn();
  const mine = await owner.connections(), ids = listed().map(({ id }) => id);

  let address = await addAccount();
  assert.equal(new URL(address).searchParams.get("switch_account"), "1");
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), there);
  await eventually(owner.connections, mine);
  const count = opened.length;
  await press("Try another account");
  address = await browserOpens(count, "Add another account on Reslope");
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), there);
  await press("Open Reslope");
  await eventually(() => shows(".switch"), "Reslope " + emails[0]);
  assert.equal(await personIn(1), emails[0]);

  // The server ends the sign-in, and the app has not noticed yet.
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  await fetch(await owner.approve(await addAccount()));
  await eventually(() => shows("h1"), `Your sign-in as ${emails[0]} has ended`);
  const before = opened.length;
  await press("Sign in again");
  address = await browserOpens(before);
  assert.match(await shows(), new RegExp(`as ${emails[0]}`));
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await openSettings();
  await eventually(accounts, rows);
  assert.deepEqual(listed().map(({ id }) => id), ids);
});

it("says what is wrong when the server cannot be asked to sign the person in again", async () => {
  const [owner] = await startWithTwo(), session = "/api/v1/auth/app-session";
  await owner.signIn();
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  for (const [status, title] of [[500, host() + " answers with error 500"], [429, "Reslope is busy"]] as const) {
    await fetch(await owner.approve(await addAccount()));
    await eventually(() => shows("h1"), `Your sign-in as ${emails[0]} has ended`);
    const count = opened.length;
    const held: ServerResponse[] = [];
    server.answerInstead((path, response) => path === session && !!held.push(response));
    try {
      await press("Sign in again");
      await eventually(() => held.length, 1);
      assert.deepEqual([await shows("h1"), await shows("[role=status]")], ["Preparing sign-in", `Waiting for ${host()}…`]);
      const refuse = (response: ServerResponse) => !!response.writeHead(status, { "retry-after": "2" }).end("{}");
      server.answerInstead((path, response) => path === session && refuse(response));
      held.forEach(refuse);
      await eventually(() => shows("h1"), title);
      assert.deepEqual([await shows(".switch"), opened.length], ["Reslope " + emails[0], count]);
    } finally { server.answerInstead(null); }
    await pause(2000);
  }
  await press("Try again");
  await eventually(() => shows("h1"), "Sign in to Reslope again");
});

/** Does what every "Switch account" in the interface does: see desktop/switch-account.ts of apps/web. */
async function switchInPage(view: number) {
  await eventually(() => ask("run", view, `!!document.querySelector("#feed-filters")`), true);
  // Nobody presses twice in a menu while the screen before it still closes.
  await pause(500);
  await ask("run", view, `void location.assign("/api/auth/login?switch_account=1")`);
}

it("switches to another account without signing anybody out, and keeps the page as it was", async () => {
  await startFresh();
  const owner = await signIn(), other = server.browser("collaborator");
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await owner.signIn();
  await other.signIn();
  const mine = await owner.connections(), theirs = await other.connections(), before = server.calls.length;
  await ask("run", 1, `{
    window.doing = true;
    document.body.insertAdjacentHTML("beforeend", "<dialog id=open><textarea></textarea></dialog>");
    document.querySelector("#open").show();
    document.querySelector("#open textarea").value = "half a comment";
  }`);
  const page = () => ask("run", 1, `[window.doing, document.querySelector("#open")?.open, document.querySelector("#open textarea")?.value, location.pathname]`);
  const asItWas = [true, true, "half a comment", "/"];
  async function unchanged() {
    await eventually(() => shows("h1"), null);
    assert.deepEqual([await page(), await personIn(1), listed().length], [asItWas, emails[0], 1]);
    await eventually(other.connections, theirs);
    assert.deepEqual(await owner.connections(), mine);
  }
  // The only account: the browser asks which other one.
  const adding = "Add another account on Reslope";
  let count = opened.length;
  await switchInPage(1);
  assert.equal(new URL(await browserOpens(count, adding)).searchParams.get("switch_account"), "1");
  await press("Cancel");
  await unchanged();
  count = opened.length;
  await switchInPage(1);
  await fetch(await other.approve(await browserOpens(count, adding), "deny"));
  await eventually(() => shows("h1"), "Sign-in wasn’t approved");
  await press("Cancel");
  await unchanged();
  count = opened.length;
  await switchInPage(1);
  await fetch(await other.approve(await browserOpens(count, adding)));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await press("Open Reslope");
  await eventually(() => shows(".switch"), "Reslope " + emails[1]);

  // With two accounts the person picks one in the app's own menu.
  await eventually(() => personIn(2).catch(() => null), emails[1]);
  count = opened.length;
  await switchInPage(2);
  await eventually(() => ask("run", 0, `[...document.querySelectorAll(".menu .conn .line")].map(({ innerText }) => innerText)`), emails);
  await press("Reslope · " + emails[0]);
  await eventually(() => shows(".switch"), "Reslope " + emails[0]);
  assert.equal(await shows(".menu"), null);
  assert.deepEqual([await page(), await personIn(1), await personIn(2), opened.length], [asItWas, emails[0], emails[1], count]);
  assert.ok(!server.calls.slice(before).some(({ path }) => path === "/api/v1/auth/logout"), "Somebody was signed out");
  // The person went elsewhere while the app looked at its accounts.
  await ask("together", ["show", "switch-account"], ["show", "servers"]);
  await eventually(() => shows("h1"), "Settings");
  await pause(300);
  assert.deepEqual([await shows("h1"), await shows(".menu")], ["Settings", null]);
  await press("Back to Reslope");
  await eventually(() => shows("h1"), null);

  // A person who has signed out in the page gets the screen that says so.
  await pressSignOut();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  // The page is often still leaving after its sign-out, and then never answers. The next one does.
  await eventually(() => Promise.race([ask("run", 1, `location.assign("/api/auth/login?switch_account=1"), true`).catch(() => false), pause(1000).then(() => false)]), true);
  await pause(500);
  assert.deepEqual([await shows("h1"), await shows(".menu"), opened.length], ["Signed out of Reslope", null, count]);
});

it("opens and closes the sidebar from the strip on every screen that has one, and keeps what the person is doing", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  const button = () => ask("run", 0, `(button => button && (button.disabled ? "off" : button.ariaPressed))(document.querySelector("#sidebar"))`);
  const inPage = () => ask("run", 1, `[document.querySelector("#feed-filters")?.inert, document.querySelectorAll(".app-brand, [aria-controls=feed-filters]").length]`);
  async function is(open: boolean) {
    await eventually(inPage, [!open, 0]);
    await eventually(button, String(open));
  }
  const toggle = () => press("Show or hide the sidebar");
  await is(true);
  // The pictures of the cards come a moment after the page, and must not count as loaded again.
  await pause(1500);
  // A dialog with a draft in it, over cards that show their artifacts.
  await ask("run", 1, `{
    document.querySelectorAll("iframe").forEach(frame => { frame.kept = true; frame.addEventListener("load", () => { window.loadedAgain = true; }); });
    document.body.insertAdjacentHTML("beforeend", "<dialog id=open><input></dialog>");
    document.querySelector("#open").showModal();
    window.field = document.querySelector("#open input");
    window.field.focus();
    document.execCommand("insertText", false, "Half a name");
  }`);
  const doing = () => ask("run", 1, `[window.field.isConnected, window.field.value, document.activeElement === window.field, !!window.loadedAgain]`);
  for (const open of [false, true, false]) {
    await toggle();
    await is(open);
    assert.deepEqual(await doing(), [true, "Half a name", true, false]);
  }
  // Settings remembers it, and has no name and no button of its own either.
  await ask("run", 1, `void location.assign("/account")`);
  await eventually(() => ask("run", 1, `document.querySelector("h1")?.innerText ?? null`).catch(() => null), "Settings");
  await is(false);
  await toggle();
  await is(true);
  await pressSignOut();
  await eventually(() => shows("h1"), "Signed out of Reslope");
  await eventually(button, "off");
});

it("shows its strip in the theme that the person chooses in Settings of the interface", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await ask("run", 1, `void location.assign("/account")`);
  await showsPage(1, "Appearance");
  const strip = () => ask("run", 0, "getComputedStyle(document.documentElement).colorScheme");
  const choose = (name: string) => ask("run", 1, `document.querySelector("#appearance [role=radio][aria-label=${name}]").click()`);
  await eventually(strip, "light");
  for (const [name, system, look] of [["Dark", "light", "dark"], ["Light", "light", "light"], ["System", "dark", "dark"]]) {
    await choose(name);
    await ask("theme", system);
    await eventually(strip, look);
  }
});

it("does not let a page in a frame switch the account, even one that may leave its frame", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  const count = opened.length, tried: string[] = [];
  server.answerInstead((path, response) => {
    if (path === "/api/preview/tried/") return !!tried.push(path) && !!response.writeHead(204).end();
    return path === "/api/preview/hostile/" && !!response.writeHead(200, { "content-type": "text/html" }).end(`<script>
      try { top.location.href = "/api/auth/login?switch_account=1"; } catch {}
      open("/api/auth/login?switch_account=1", "_top"); open("/api/auth/login?switch_account=1");
      fetch("/api/preview/tried/", { mode: "no-cors" });</script>`);
  });
  try {
    await ask("run", 1, `void document.body.append(Object.assign(document.createElement("iframe"), { sandbox: "allow-scripts allow-popups allow-top-navigation", src: "/api/preview/hostile/" }))`);
    await eventually(() => tried.length, 1);
    await pause(500);
  } finally { server.answerInstead(null); }
  assert.deepEqual([await shows("h1"), await shows(".menu"), opened.length, await personIn(1)], [null, null, count, emails[0]]);
});

it("keeps a new account when an earlier attempt to sign in again gives up while its session opens", async () => {
  await startFresh();
  const owner = await signIn(), other = server.browser("collaborator"), session = "/api/v1/auth/app-session";
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await owner.signIn();
  await other.signIn();
  const theirs = (await other.connections()).length;
  for (const { id } of await owner.connections()) await owner.disconnect(id);
  await fetch(await owner.approve(await addAccount()));
  await eventually(() => shows("h1"), `Your sign-in as ${emails[0]} has ended`);
  const count = opened.length, before = ofApp(session).length, held: ServerResponse[] = [];
  // The first request waits until the test ends it, and the next one gets its answer late.
  server.answerInstead((path, response) => path === session && !held.length && !!held.push(response));
  server.delay(session, 3000);
  try {
    await press("Sign in again");
    await eventually(() => held.length, 1);
    await press("Cancel");
    await fetch(await other.approve(await addAccount()));
    assert.equal(opened.length, count + 1);
    await eventually(() => ofApp(session).length, before + 2);
    held[0].writeHead(500).end();
    await eventually(() => shows("h1"), "Signed in to Reslope");
    assert.match(await shows(), new RegExp(emails[1]));
  } finally {
    server.answerInstead(null);
    server.delay(null);
  }
  await eventually(kept, 2);
  assert.deepEqual(listed().map(({ account }) => account.email), emails);
  assert.equal((await other.connections()).length, theirs + 1);
});

it("leaves the first account as it is when adding another one does not work out", async () => {
  await startFresh();
  const owner = await signIn(), other = server.browser("collaborator"), session = "/api/v1/auth/app-session";
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await owner.signIn();
  await other.signIn();
  const mine = await owner.connections(), theirs = await other.connections(), list = listed();
  async function unchanged() {
    await eventually(other.connections, theirs);
    await eventually(listed, list);
    await eventually(kept, 1);
    assert.deepEqual([await owner.connections(), await personIn(1), leftToDo()], [mine, emails[0], false]);
  }
  let address = await addAccount();
  assert.equal((await fetch(redirectOf(address) + "?code=1&state=wrong")).status, 404);
  assert.equal(await shows("h1"), "Add another account on Reslope");
  await fetch(await other.approve(address, "deny"));
  await eventually(() => shows("h1"), "Sign-in wasn’t approved");
  assert.match(await shows(), /Nothing was added\./);
  await unchanged();
  const count = opened.length;
  await press("Try again");
  address = await browserOpens(count, "Add another account on Reslope");
  await press("Cancel");
  await eventually(() => listens(address), null);
  await eventually(() => shows("h1"), null);
  await unchanged();

  // The person has approved, and cancels while the session opens.
  const back = await other.approve(await addAccount()), held: ServerResponse[] = [];
  server.answerInstead((path, response) => path === session && !!held.push(response));
  try {
    await fetch(back);
    await eventually(() => held.length > 0, true);
    await press("Cancel");
    server.answerInstead((path, response) => path === session && !!response.destroy());
    for (const response of held) response.destroy();
    await eventually(kept, 1);
  } finally { server.answerInstead(null); }
  await unchanged();
  await stop();
  await start();
  await showsPage(1, "Owned 13");
  await unchanged();
});

it("signs one account out in Settings, and signs in to it again after a restart", async () => {
  const [owner, other] = await startWithTwo(), named = "Reslope · " + emails[0];
  await owner.signIn();
  await other.signIn();
  const mine = await owner.connections(), theirs = await other.connections(), rows = [emails[0] + signedOutRow, emails[1] + signedInRow];
  await openSettings();
  await press("Sign out of " + named);
  await eventually(() => shows(".dialog .body"), `Sign out of Reslope? ${emails[0]} ${host()} The artifacts stay on the server. The account stays in the menu. Unsent comments, pins and folders kept here are deleted.`);
  await press("Cancel");
  await eventually(accounts, [emails[0] + signedInRow, rows[1]]);
  assert.equal(await shows(".dialog"), null);
  await press("Sign out of " + named);
  await press("Sign out");
  await eventually(accounts, rows);
  assert.equal(await ask("run", 0, "document.activeElement.ariaLabel"), "Sign in to " + named);
  await eventually(kept, 1);
  await eventually(async () => (await owner.connections()).length, mine.length - 1);
  assert.deepEqual([await other.connections(), await personIn(2), listed().length], [theirs, emails[1], 2]);
  assert.deepEqual(await ask("jar", 1), []);

  await stop();
  await start();
  await showsPage(1, "Collaborator handoff");
  await openSettings();
  await eventually(accounts, rows);
  const count = opened.length;
  await press("Sign in to " + named);
  const address = await browserOpens(count);
  assert.match(await shows(), new RegExp(`as ${emails[0]}`));
  await fetch(await owner.approve(address));
  await eventually(() => shows("h1"), "Signed in to Reslope");
  await openSettings();
  await eventually(accounts, [emails[0] + signedInRow, rows[1]]);
});

it("shows at once that a new sign-in waits for what still ends on that server", async () => {
  await startFresh();
  const owner = await signIn(), other = server.browser("collaborator"), adding = "Add another account on Reslope", waits = `Waiting for ${host()}…`;
  const held: ServerResponse[] = [], hold = (address: string) => server.answerInstead((path, response) => path === address && !!held.push(response));
  const letGo = () => {
    server.answerInstead(null);
    for (const response of held.splice(0)) response.destroy();
  };
  /** The browser opens only after the server has let go. */
  async function waitsFirst(title: string, start: () => Promise<unknown>) {
    const count = opened.length;
    await start();
    const first = title === adding ? adding : "Preparing sign-in";
    await eventually(() => shows("h1"), first, 2000);
    await pause(500);
    assert.deepEqual([await shows("[role=status]"), await shows(".acts button:enabled"), opened.length], [waits, "Cancel", count]);
    // The title has the keyboard, so that Enter does not cancel, and the button gets it once it can be pressed.
    assert.equal(await shows(":focus"), first);
    letGo();
    await browserOpens(count, title);
    await eventually(() => shows("[role=status]"), "Waiting for your browser…");
    await eventually(() => shows(":focus"), "Open the browser again");
    await press("Cancel");
  }
  async function cancelAtTheEnd() {
    const back = await other.approve(await addAccount());
    hold("/api/v1/auth/app-session");
    await fetch(back);
    await eventually(() => shows("h1"), "Finishing your sign-in");
    await eventually(() => held.length > 0, true);
    await press("Cancel");
    // The new account leaves the list first, and the server hears of it later.
    await eventually(async () => (await ask("run", 0, "reslope.state()")).servers.length, 1);
    await eventually(() => shows("h1"), null);
  }
  try {
    await press("Open Reslope");
    await showsPage(1, "Owned 13");
    await cancelAtTheEnd();
    const now = await ask("run", 0, "reslope.state()");
    await waitsFirst(adding, async () => {
      // The app's own page has not heard yet that the other account is gone.
      await ask("sendOldState", { ...now, servers: now.servers.map((entry: object) => ({ ...entry, shared: true })) });
      await switchInPage(1);
    });
    await cancelAtTheEnd();
    await openSettings();
    await waitsFirst(adding, () => press("Add account on " + host()));

    await openSettings();
    hold("/oauth/revoke");
    await press("Sign out of Reslope");
    await press("Sign out");
    await eventually(() => held.length, 1);
    await waitsFirst("Finish signing in with your browser", () => press("Sign in to Reslope"));
    await eventually(() => shows("h1"), "Signed out of Reslope");
    const count = opened.length;
    await press("Sign in");
    await fetch(await owner.approve(await browserOpens(count)));
    await eventually(() => shows("h1"), "Signed in to Reslope");

    // The same from the screen of the account that has just signed out. Escape ends it like Cancel.
    await press("Open Reslope");
    await showsPage(1, "Owned 13");
    hold("/oauth/revoke");
    await pressSignOut();
    await eventually(() => shows("h1"), "Signed out of Reslope");
    await eventually(() => held.length, 1);
    await press("Sign in");
    await eventually(() => shows("[role=status]"), waits, 2000);
    await ask("key", 0, "Escape", []);
    await eventually(() => shows("h1"), "Signed out of Reslope", 2000);
    await waitsFirst("Finish signing in with your browser", () => press("Sign in"));
    await eventually(() => shows("h1"), "Signed out of Reslope");
  } finally { letGo(); }
});

it("removes one account and then the last one, and the server with it", async () => {
  const [owner, other] = await startWithTwo();
  await owner.signIn();
  await other.signIn();
  const mine = await owner.connections(), theirs = await other.connections();
  await openSettings();
  await press("Remove Reslope · " + emails[0]);
  await eventually(async () => (await shows(".dialog"))?.startsWith(`Remove this Reslope account? ${emails[0]} ${host()} `), true);
  assert.match(await shows(".dialog"), /Your other accounts stay\./);
  await press("Remove");
  await eventually(accounts, [emails[1] + signedInRow]);
  assert.equal(await ask("run", 0, "document.activeElement.ariaLabel"), "Open Reslope");
  await eventually(() => listed().map(({ account }) => account.email), [emails[1]]);
  assert.deepEqual([(await owner.connections()).length, await other.connections(), await personIn(2)], [mine.length - 1, theirs, emails[1]]);
  await press("Remove Reslope");
  assert.match(await shows(".dialog"), /It is the only account on Reslope here, so the server leaves the app too\./);
  await press("Remove");
  await eventually(listed, []);
  assert.equal(await shows("section"), null);
  await press("Back");
  await eventually(() => shows("h1"), "Welcome to Reslope");
  await eventually(kept, 0);
  assert.deepEqual([(await other.connections()).length, leftToDo(), await ask("jar", 2)], [theirs.length - 1, false, []]);
});

it("shows only the error of the latest session check on retry", async () => {
  await startFresh();
  await signIn();
  await press("Open Reslope");
  await showsPage(1, "Owned 13");
  await quiet();
  await endSession();
  let status = 503;
  server.answerInstead((path, response) => path === "/api/v1/auth/app-session" && !!response.writeHead(status).end("{}"));
  try {
    // A failed background identity check leaves the current page in place.
    await ask("run", 1, 'fetch("/api/v1/auth/me").catch(() => null).then(() => true)');
    assert.deepEqual(await ask("run", 0, "reslope.state().then(({ trouble, status }) => [trouble, status ?? null])"), [null, null]);
    await ask("run", 1, readFeed);
    await eventually(() => shows("h1"), host() + " answers with error 503");
    status = 502;
    await press("Try again");
    await eventually(() => shows("h1"), host() + " answers with error 502");
  } finally { server.answerInstead(null); }
});
