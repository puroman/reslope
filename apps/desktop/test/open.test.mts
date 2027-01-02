/** Every kind of artifact opens inside the app, from wherever a person opens it. With two real servers that the person is signed in to. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { pageFetch } from "../parts/page-fetch.mts";
import { buildWithApi } from "./build.mts";
import { openApp, type App } from "../parts/open-app.mts";
import { contrast } from "../src/app/tint.ts";
import { pretend } from "./local-programs.mts";
import { startReslope } from "./reslope.mts";
import { answerApi, listen, pathOf, sendJson } from "./server.mts";

type Server = Awaited<ReturnType<typeof startReslope>>;
/** A server with its owner, who also works there without the app, and the place of its view. */
interface Place { server: Server; person: ReturnType<Server["browser"]>; ask(path: string, init?: RequestInit): Promise<any>; view: number }
let acme: Place, north: Place, app: App, profile = "", opened: string[] = [];

async function place(): Promise<Place> {
  const server = await startReslope();
  return { server, view: 0, ...await personAt(server, "owner") };
}
async function personAt(server: Server, account: "owner" | "collaborator") {
  const person = server.browser(account);
  await person.signIn();
  const cookie = "reslope_session=" + person.session();
  return { person, async ask(path: string, init?: RequestInit) {
    const answer = await pageFetch(server.address + "/api/v1" + path, { ...init, headers: { ...init?.headers as Record<string, string>, cookie, origin: server.address } });
    const text = await answer.text();
    assert.ok(answer.ok, `${path}: ${answer.status} ${text}`);
    return text && JSON.parse(text);
  } };
}
const json = (body: object, method = "POST") => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const publish = async (at: Place, title: string, html = "", capabilities?: object): Promise<{ slug: string; versionId: string }> =>
  at.ask("/artifacts", json({ mode: "paste", title, html: `<title>${title}</title><h1>${title}</h1>${html}`, capabilities }));
/** Starts a discussion about the whole page. */
async function comment({ ask }: Pick<Place, "ask">, slug: string, versionId: string, body: string): Promise<string> {
  const { discussion: { siteId } } = await ask(`/artifacts/${slug}?view=metadata&controls=reader`);
  const { detail, thread = detail?.thread } = await ask(`/artifacts/${slug}/comments`, json({ body, bodyFormat: "lightweight", clientRequestId: crypto.randomUUID(),
    scope: { siteId, versionId, entry: { kind: "main" } }, anchor: { kind: "document", filePath: "index.html", schemaVersion: 1 } }));
  return thread.id;
}

before(async () => {
  await buildWithApi();
  [acme, north] = await Promise.all([place(), place()]);
});
after(async () => { await Promise.all([acme?.server.stop(), north?.server.stop()]); });
beforeEach(async () => {
  profile = realpathSync(mkdtempSync("/tmp/reslope-"));
  pretend(join(profile, "parts"));
  opened = [];
  app = openApp(profile, join(profile, "parts"), "--disable-backgrounding-occluded-windows");
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await until(() => app.ask("ready").catch(() => false), "The app does not start");
  for (const at of [acme, north]) at.view = await signIn(at);
  opened = [];
});
afterEach(async () => {
  app?.kill("SIGKILL");
  await app?.gone;
  rmSync(profile, { recursive: true, force: true });
  assert.deepEqual(app?.faults ?? [], []);
});

async function until(ready: () => unknown, what: string, ms = 8000) {
  for (const end = Date.now() + ms; !await Promise.race([ready(), pause(2000, false)]); await pause(50)) if (Date.now() > end) throw new Error(`${what}. In the browser: ${opened.join()}. In front: ${await front().then(view => app.ask("address", view))}`);
}
const front = async () => (await app.ask<number[]>("order")).at(-1)!;
const run = <T,>(view: number, script: string) => app.ask<T>("run", view, script);
async function press(label: string) {
  const find = `[...document.querySelectorAll("button:not(:disabled)")].findLast(button => (button.ariaLabel ?? button.innerText).trim() === ${JSON.stringify(label)})`;
  await until(() => run(0, `!!(${find})`), `There is no button “${label}”`);
  await run(0, `void ${find}.click()`);
}
async function signIn({ server, person }: Place) {
  const before = opened.length, old = await front();
  await app.ask("menu", "File", "Add server…");
  await until(() => run(0, `!!document.querySelector("#address")`), "There is no field for the address");
  await run(0, `void (document.querySelector("#address").value = ${JSON.stringify(server.address)})`);
  await press("Continue");
  await until(() => opened.length > before, "The browser does not open");
  assert.equal((await fetch(await person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => await front() !== old && (await app.ask<string>("address", await front())).startsWith(server.address), "The server is not there");
  return front();
}
/** Waits for a painted, stationary target before either a click or a held press. */
async function clickPoint(view: number, find: string, inside = false) {
  const point = `(element => { element?.scrollIntoView({ block: "center" }); const box = element?.getBoundingClientRect(); return box?.width ? [box.x + box.width / 2, box.y + box.height / 2] : null; })(${find})`;
  let at: [number, number] | null = null;
  // Chromium drops clicks until a page has drawn something.
  await until(() => app.ask(inside ? "runInUpload" : "run", view, `performance.getEntriesByType("paint").length > 0`).catch(() => false), "The page draws nothing");
  // It has to stay in one place, because a page moves while it is built.
  await until(async () => { const last = String(at); return (at = await app.ask<[number, number] | null>(inside ? "runInUpload" : "run", view, point).catch(() => null)) && String(at) === last; }, "There is nothing to click: " + find);
  // Until what has just opened is drawn, Chromium gives the click to the artifact below it.
  await Promise.race([app.ask(inside ? "runInUpload" : "run", view, "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))))").catch(() => {}), pause(1000)]);
  const [left, top] = inside ? await run<[number, number]>(view, `(({ x, y }) => [x, y])(document.querySelector("main iframe").getBoundingClientRect())`) : [0, 0];
  return [at![0] + left, at![1] + top] as const;
}
/** Clicks with the mouse, as a person does. `inside` finds it in the page of the artifact, whose frame has a place of its own. */
async function click(view: number, find: string, inside = false) {
  const [x, y] = await clickPoint(view, find, inside);
  const press = () => app.ask("click", view, x, y);
  if (!inside) return press();
  // Right after a switch to the server, Chromium can drop a click for the frame. One that the artifact has seen is never repeated.
  await app.ask("runInUpload", view, `void addEventListener("click", () => { document.documentElement.dataset.clicked = "yes"; }, { capture: true, once: true })`);
  await until(async () => {
    await press();
    await pause(300);
    return app.ask("runInUpload", view, "!!document.documentElement.dataset.clicked").catch(() => true);
  }, "The artifact sees no click");
}
const button = (label: string) => `[...document.querySelectorAll("button")].find(button => !button.disabled && button.innerText.trim() === ${JSON.stringify(label)})`;
const link = (href: string) => `[...document.querySelectorAll("a[href]")].find(link => link.href === ${JSON.stringify(href)})`;
/** Chooses the server in the menu bar. */
async function inMenu(at: Place) {
  const { host } = new URL(at.server.address);
  await app.ask("menu", "Servers", (await app.ask<string[]>("labels", "Servers")).find(label => label.includes(host)));
}
/** Brings the server to the front, and its page to this address. The page before it can have the same one, so it gets a mark. A page that goes away meanwhile never answers. */
async function go(at: Place, path: string) {
  await inMenu(at);
  await until(async () => await front() === at.view, "The server is not in front");
  await Promise.race([run(at.view, `void (window.left = true)`).catch(() => {}), pause(1000)]);
  await app.ask("load", at.view, at.server.address + path);
  await until(async () => (await app.ask<string>("address", at.view)) === at.server.address + path && await run(at.view, `!window.left && !!document.querySelector("#feed-results, .fs-viewer")`).catch(() => false), "The page does not open: " + path);
}
/** The artifact is on the screen, and nothing went to the browser. */
async function showsIn(at: Place, path: string, title: string) {
  const address = at.server.address + path;
  await until(async () => await front() === at.view && (await app.ask<string>("address", at.view)) === address, `“${title}” does not open at ${address}`);
  await until(() => run(at.view, `!!document.querySelector(".fs-viewer") && document.body.innerText.includes(${JSON.stringify(title)})`).catch(() => false), `“${title}” is not on the screen`);
  await pause(300);
  assert.deepEqual(opened, [], title);
}

it("opens every kind of artifact from the library", async () => {
  const form = (name: string, content: string) => { const body = new FormData(); body.set("file", new File([Buffer.from(content, "latin1")], name)); body.set("title", name); body.set("mode", "file"); return { method: "POST", body }; };
  const kinds: [title: string, slug: string][] = [["Plain page", (await publish(acme, "Plain page")).slug]];
  for (const [title, capabilities] of Object.entries({
    "Shared data": { db: {}, user: {} }, Connected: { connectors: { numbers: { type: "posthog", host: "us.posthog.com", project: "1", every: "1h", run: "admin", requests: { days: { endpoint: "days", into: { collection: "days", key: "date" } } } } }, db: {} }, "Asks for comments": { comments: {} }, "Makes files": { downloads: true },
    "Changes itself": { artifact: {} }, "Not known yet": { teleport: {} },
  })) kinds.push([title, (await publish(acme, title, "", capabilities)).slug]);
  for (const [name, content] of [["Handbook.pdf", "%PDF-1.7\nHandbook"], ["Letter.docx", "PK\x03\x04 letter"]] as const)
    kinds.push([name, (await acme.ask("/artifacts", form(name, content))).slug]);
  for (const [title, slug] of kinds) {
    await go(acme, "/");
    await click(acme.view, link(`${acme.server.address}/s/${slug}`));
    await showsIn(acme, "/s/" + slug, title.replace(/\.\w+$/, ""));
  }
});

it("opens a link to another artifact of the server in the same view, also one that asks for a new tab", async () => {
  const target = await publish(acme, "Second page"), path = "/s/" + target.slug;
  const { slug, versionId } = await publish(acme, "Has links", `<p><a id="same" href="${path}">same</a></p><p><a id="tab" target="_blank" href="${path}">tab</a></p>`);
  const thread = await comment(acme, slug, versionId, `See ${acme.server.address + path}`);
  for (const id of ["same", "tab"]) {
    await go(acme, "/s/" + slug);
    await click(acme.view, `document.querySelector("#${id}")`, true);
    await click(acme.view, button("Continue"));
    await showsIn(acme, path, "Second page");
  }
  await go(acme, `/s/${slug}?thread=${thread}`);
  await click(acme.view, link(acme.server.address + path));
  await showsIn(acme, path, "Second page");
});

it("opens a link to an artifact of another server in the list there, and any other link in the browser", async () => {
  const far = await publish(north, "Far away"), address = `${north.server.address}/s/${far.slug}`, outside = "https://example.com/s/" + far.slug;
  const { slug, versionId } = await publish(acme, "Has links", `<p><a id="far" href="${address}?version=${far.versionId}">far</a></p><p><a id="out" href="${outside}">out</a></p>`);
  const thread = await comment(acme, slug, versionId, `See ${address}`);
  await go(acme, `/s/${slug}?thread=${thread}`);
  await click(acme.view, link(address));
  await showsIn(north, "/s/" + far.slug, "Far away");
  await go(acme, "/s/" + slug);
  await click(acme.view, `document.querySelector("#far")`, true);
  await click(acme.view, button("Open link"));
  await showsIn(north, `/s/${far.slug}?version=${far.versionId}`, "Far away");
  await go(acme, "/s/" + slug);
  await click(acme.view, `document.querySelector("#out")`, true);
  await click(acme.view, button("Open link"));
  await until(() => opened.length, "The browser does not open");
  assert.deepEqual(opened, [outside]);
  assert.equal(await front(), acme.view);
});

it("opens an artifact in the app from a notice about a comment, an older version and a search", async () => {
  const { slug, versionId } = await publish(acme, "Much discussed"), colleague = await personAt(acme.server, "collaborator");
  await acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy: { audience: "login", comments: true } }, "PUT"));
  const thread = await comment(acme, slug, versionId, "Is this right?");
  await colleague.ask(`/artifacts/${slug}/comments/${thread}/messages`, json({ body: "It is.", bodyFormat: "lightweight", clientRequestId: crypto.randomUUID() }));
  await acme.ask(`/artifacts/${slug}/versions`, json({ mode: "paste", html: "<title>Much discussed</title>Second", expectedVersion: versionId }));
  await go(acme, "/?q=discussed");
  await click(acme.view, link(`${acme.server.address}/s/${slug}`));
  await showsIn(acme, "/s/" + slug, "Much discussed");
  await go(acme, `/s/${slug}?version=${versionId}`);
  await showsIn(acme, `/s/${slug}?version=${versionId}`, "Much discussed");
  await go(acme, "/");
  await click(acme.view, `document.querySelector("#feed-inbox")`);
  await click(acme.view, `[...document.querySelectorAll("a[href*='/notifications/']")].find(link => link.innerText.includes("Much discussed"))`);
  // It comes beside the message, in the inbox, and its own page is one press further.
  await until(() => run(acme.view, `!!document.querySelector("[data-artifact-beside='${slug}'] iframe")`), "The artifact does not come beside the message");
  await strips("sidebar");
  await click(acme.view, `document.querySelector("[data-artifact-beside='${slug}'] header a")`);
  await until(() => run(acme.view, `!!document.querySelector(".fs-viewer") && document.body.innerText.includes("Is this right?")`), "The notice does not open");
  await strips(...all);
  await inStrip("more");
  await sees(acme, pageMenu);
  await inStrip("more");
  await sees(acme, pageMenu, false);
  await pause(500);
  assert.deepEqual(opened, []);
  // Back to the inbox, where the notice was.
  await inStrip("back");
  await until(async () => new URL(await app.ask<string>("address", acme.view)).pathname === "/inbox", "The inbox is not back");
  await strips("sidebar");
});

it("has only the way back and the comments in the strip for a person who has the discussion by a link", async () => {
  const colleague = await personAt(acme.server, "collaborator"), page = "<style>html { background: #ff5a36 }</style>By a link";
  const { slug, versionId } = await colleague.ask("/artifacts", json({ mode: "paste", title: "By a link", html: page }));
  const { discussion: { siteId } } = await colleague.ask(`/artifacts/${slug}?view=metadata&controls=reader`);
  const { token, share } = await colleague.ask(`/artifacts/${slug}/shares`, json({ policy: "login", mode: "comment", versionId }));
  const byLink = (body: object) => ({ ...json(body), headers: { "content-type": "application/json", "x-artifact-share": token } });
  const { detail, thread = detail?.thread } = await acme.ask(`/artifacts/${slug}/comments`, byLink({ body: "Is this done?", bodyFormat: "lightweight", clientRequestId: crypto.randomUUID(),
    scope: { siteId, versionId, entry: { kind: "share", shareId: share.id } }, anchor: { kind: "document", filePath: "index.html", schemaVersion: 1 } }));
  await colleague.ask(`/artifacts/${slug}/comments/${thread.id}/messages`, byLink({ body: "It is.", bodyFormat: "lightweight", clientRequestId: crypto.randomUUID() }));
  await go(acme, "/");
  await click(acme.view, `document.querySelector("#feed-inbox")`);
  await click(acme.view, `[...document.querySelectorAll("a[href*='/notifications/']")].find(link => link.innerText.includes("By a link"))`);
  await until(() => run(acme.view, `!!document.querySelector(".fs-viewer") && document.body.innerText.includes("Is this done?")`), "The notice does not open");
  await strips("back", "comments", "full");
  await until(async () => await run(0, `getComputedStyle(document.querySelector(".strip")).backgroundColor`) === "rgb(255, 90, 54)", "The strip does not have the colour of the artifact");
  await inStrip("back");
  await until(async () => new URL(await app.ask<string>("address", acme.view)).pathname === "/inbox", "The inbox is not back");
});

const linkTo = (address: string, account = "") => "dev.reslope.desktop:/open?" + new URLSearchParams({ url: address, account });

it("creates shortcuts only from the trusted interface and explains unsupported builds", async () => {
  const { slug } = await publish(acme, "Calendar");
  await go(acme, "/s/" + slug);
  const action = process.platform === "darwin" ? "Create Finder shortcut"
    : process.platform === "win32" ? "Create desktop shortcut" : "Create app shortcut";
  const tickets = () => acme.server.calls.filter(call => call.path.endsWith("/" + slug + "/launch"));
  await strips(...all);
  await inStrip("more");
  await choose(acme, action);
  await click(acme.view, button("Cancel"));
  assert.equal(tickets().length, 0);
  await idle();
  await inStrip("more");
  await choose(acme, action);
  await click(acme.view, button(action));
  await until(() => run(acme.view, '/This installation cannot create shortcuts.*browser.*Create shortcut.*bookmark/.test(document.body.innerText)'), "No browser fallback");
  assert.deepEqual(tickets().map(call => call.status), [200]);
  assert.deepEqual(readdirSync(join(profile, "shortcuts")), []);
  assert.deepEqual(opened, []);
});

/** Only the system handoff is supplied by the harness. Real accounts, site ids, sessions and iframe. */
async function makeShortcut(at: Place, title: string) {
  mkdirSync(join(profile, "shortcuts"), { mode: 0o700, recursive: true });
  const { slug } = await publish(at, title);
  const { id, account } = await at.ask("/artifacts/" + slug + "/launch");
  const key = crypto.randomUUID().replaceAll("-", "");
  const keyFile = join(profile, "shortcuts", key + ".json");
  writeFileSync(keyFile, JSON.stringify({ id, account, server: at.server.address }), { mode: 0o600 });
  return { slug, path: "/launch/" + id + "/" + account, keyFile, launch: "dev.reslope.desktop:/launch/" + key };
}

async function typeNewTitle(at: Place) {
  await press("More");
  await choose(at, "Rename");
  await until(() => run(at.view, `document.activeElement?.matches(".reader-title-input")`), "There is no field for the title");
  await run(at.view, `document.activeElement.select(); void document.execCommand("insertText", false, "New title")`);
  await until(() => run(at.view, `document.activeElement.value === "New title"`), "The title is not typed");
}

it("names the account with unfinished work before a shortcut can replace its page", async () => {
  const next = await makeShortcut(acme, "Next week");
  const draft = "/s/" + (await publish(acme, "Work in progress")).slug;
  await go(acme, draft);
  await typeNewTitle(acme);
  const visible = "/s/" + (await publish(north, "Trip")).slug;
  await go(north, visible);
  acme.server.calls.length = 0;
  await app.ask("link", next.launch);
  await until(() => run(0, '!!document.querySelector("[role=alertdialog]")'), "No warning");
  const message = await run<string>(0, 'document.querySelector("[role=alertdialog]").innerText');
  assert.ok(message.includes(new URL(acme.server.address).host));
  assert.ok(!message.includes(new URL(north.server.address).host));
  await press("Cancel");
  await showsIn(north, visible, "Trip");
  assert.equal(await app.ask("address", acme.view), acme.server.address + draft);
  assert.equal(await run(acme.view, 'document.querySelector(".reader-title-input").value'), "New title");
  assert.equal(acme.server.calls.some(call => call.path.includes("/launch/")), false);
  await app.ask("link", next.launch);
  await press("Discard and open");
  await showsIn(acme, next.path, "Next week");
});

it("reconnects a missing shortcut account even with another one signed in on the same server", async () => {
  const other = { ...acme, ...await personAt(acme.server, "collaborator") };
  const next = await makeShortcut(other, "Field trip");
  await go(north, "/");
  const before = opened.length;
  acme.server.calls.length = 0;
  await app.ask("link", next.launch);
  await says("Reconnect the original account");
  await until(() => run(0, '!!document.querySelector("[data-early]:not([aria-disabled])")'), "The link stays disabled");
  await press("Continue");
  await until(() => opened.length > before, "The app did not ask for the original account");
  // Switching the browser's account ends that browser's previous session.
  // Keep the sessions that publish the fixtures independent.
  const browser = acme.server.browser("owner");
  assert.equal((await fetch(await browser.approve(opened.at(-1)!))).status, 200);
  await says("Use the account that created this shortcut");
  assert.ok(!acme.server.calls.some(call => call.path.endsWith("/feed") || call.path.startsWith("/api/preview/")));
  const wrong = opened.length;
  await press("Try again");
  await until(() => opened.length > wrong, "The app did not let the person try again");
  assert.equal((await fetch(await acme.server.browser("collaborator").approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => ![0, acme.view, north.view].includes(await front()), "The shortcut did not open in its own account");
  assert.deepEqual(opened.map(url => new URL(url).origin), [acme.server.address, acme.server.address]);
  opened = [];
  other.view = await front();
  await showsIn(other, next.path, "Field trip");
  assert.ok(!acme.server.calls.some(call => call.path.endsWith("/feed")));
});

it("keeps an authenticated shortcut frame on first display and removes it when hidden", async () => {
  const report = await makeShortcut(acme, "Weekly report");
  await app.ask("link", report.launch);
  await showsIn(acme, report.path, "Weekly report");
  // A desktop view can finish loading behind the shell. Its first visibility
  // event is then a reveal, with no corresponding background transition.
  const visible = (value: boolean) => run<boolean>(acme.view, `{
    Object.defineProperty(document, "hidden", { configurable: true, value: ${!value} });
    document.dispatchEvent(new Event("visibilitychange"));
    !!document.querySelector(".fs-viewer iframe");
  }`);
  await run(acme.view, 'document.querySelector(".fs-viewer iframe").dataset.first = "yes"');
  acme.server.calls.length = 0;
  assert.equal(await visible(true), true);
  await until(() => acme.server.calls.filter(call => call.path === "/api/v1" + report.path && call.status === 200).length >= 2,
    "The shortcut did not check access on first display");
  await showsIn(acme, report.path, "Weekly report");
  assert.ok(await run(acme.view, '!!document.querySelector("iframe[data-first]")'));
  assert.equal(await visible(false), false);
  assert.equal(await visible(true), false);
  await showsIn(acme, report.path, "Weekly report");
  assert.ok(await run(acme.view, '!!document.querySelector(".fs-viewer iframe:not([data-first])")'));
  assert.equal(await visible(false), false);
  await acme.ask("/artifacts/" + report.slug, { method: "DELETE" });
  acme.server.calls.length = 0;
  assert.equal(await visible(true), false);
  await until(() => run(acme.view, 'document.body.innerText.includes("Can’t open this shortcut")'), "The revoked shortcut reappeared");
  assert.equal(await run(acme.view, '!!document.querySelector("iframe") || document.body.innerText.includes("Weekly report")'), false);
  assert.ok(!acme.server.calls.some(call => call.path.startsWith("/api/preview/")));
  await run(acme.view, 'delete document.hidden');
});

it("opens the original account and reader directly from two warm and cold shortcuts", async () => {
  const one = await makeShortcut(acme, "Weekly report"), two = await makeShortcut(north, "Flight plan");
  await app.ask("link", one.launch);
  await showsIn(acme, one.path, "Weekly report");
  await app.ask("link", two.launch);
  await showsIn(north, two.path, "Flight plan");
  // Last used library is North. Starting from the other shortcut must not load it.
  acme.server.calls.length = north.server.calls.length = 0;
  await restart(false, one.launch);
  await until(async () => (await front()) !== 0, "No reader on cold start");
  acme.view = await front();
  await showsIn(acme, one.path, "Weekly report");
  assert.equal([...acme.server.calls, ...north.server.calls].some(call => call.path.endsWith("/feed")), false);
  const transitions: number[][] = [];
  app.on("message", (message: { shortcutViews?: number[] }) => {
    if (message.shortcutViews) transitions.push(message.shortcutViews);
  });
  // Once the old reader disappears its account and actions should disappear too.
  const watchSwitch = () => run(0, `{
    window.sawNeutral = false;
    const watch = new MutationObserver(() => {
      if (document.querySelector(".strip:empty") && document.querySelector("main .wait")) {
        window.sawNeutral = true;
        watch.disconnect();
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }`);
  await watchSwitch();
  await app.ask("link", two.launch);
  await until(async () => (await front()) !== 0 && (await front()) !== acme.view, "Did not switch libraries");
  north.view = await front();
  await showsIn(north, two.path, "Flight plan");
  assert.equal(await run(0, "window.sawNeutral"), true);
  // A cached view can already contain another private reader when it comes to the front.
  const another = await makeShortcut(acme, "Next week");
  const [first] = transitions.splice(0);
  await watchSwitch();
  await app.ask("link", another.launch);
  await showsIn(acme, another.path, "Next week");
  assert.equal(await run(0, "window.sawNeutral"), true);
  // Until the shell (0) draws the full waiting screen the outgoing account
  // stays paired with its reader. The incoming page must never be underneath.
  assert.deepEqual([first, transitions[0]], [[acme.view, 0], [north.view, 0]]);
  assert.equal([...acme.server.calls, ...north.server.calls].some(call => call.path.endsWith("/feed")), false);
  rmSync(one.keyFile);
  assert.equal((await acme.ask("/artifacts/" + one.slug + "?view=metadata&controls=reader")).discussion.siteId, one.path.split("/")[2]);
});
const says = (words: string) => until(async () => (await run<string>(0, "document.body.innerText")).replace(/\s+/g, " ").includes(words), `The app does not say “${words}”`);
/** Starts the app again, with the same data or without any. */
async function restart(fresh: boolean, ...words: string[]) {
  app.kill("SIGTERM");
  await app.gone;
  assert.deepEqual(app.faults, []);
  if (fresh) for (const name of ["servers.json", "window.json"]) rmSync(join(profile, name), { force: true });
  await startAgain(...words);
}
async function startAgain(...words: string[]) {
  app = openApp(profile, join(profile, "parts"), "--disable-backgrounding-occluded-windows", ...words);
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await until(() => app.ask("ready").catch(() => false), "The app does not start");
}

it("opens an artifact from the browser on its server, also when the link starts the app", async () => {
  const { slug } = await publish(acme, "From the browser"), address = `${acme.server.address}/s/${slug}`;
  await go(north, "/");
  // Settings is no question, so the link closes it.
  await app.ask("show", "servers");
  await app.ask("link", linkTo(address));
  await showsIn(acme, "/s/" + slug, "From the browser");
  // Nothing of a link that is not one.
  for (const text of [linkTo(address.replace("/s/", "/v/")), linkTo("https://maya@" + address.slice(7)), "dev.reslope.desktop:/open", linkTo(acme.server.address + "/api/v1/auth/logout")]) await app.ask("link", text);
  await pause(300);
  assert.equal(await app.ask("address", acme.view), address);

  await go(north, "/");
  await restart(false, linkTo(address));
  await until(async () => await app.ask<string>("address", await front()) === address, "The link does not open at the start");
  await until(async () => run(await front(), `document.body.innerText.includes("From the browser")`).catch(() => false), "The artifact is not there");
  assert.deepEqual(opened, []);
});

// As the browser does it on Linux: it starts the program with the link, also when the app runs already.
it("hands the link of a second start to the app that runs, and the second one ends", async () => {
  const { slug } = await publish(acme, "From a second start"), address = `${acme.server.address}/s/${slug}`;
  await go(north, "/");
  const second = openApp(profile, join(profile, "parts"), linkTo(address)), late = setTimeout(() => second.kill("SIGKILL"), 20_000);
  assert.deepEqual(await second.gone, [0, null]);
  clearTimeout(late);
  assert.deepEqual(second.faults, []);
  await showsIn(acme, "/s/" + slug, "From a second start");
});

// Written on Linux. It has never run (#716).
it("shows its window again with the artifact when a link comes while the window is closed on macOS", { skip: process.platform !== "darwin" }, async () => {
  const { slug } = await publish(acme, "Behind the window"), address = `${acme.server.address}/s/${slug}`;
  await go(north, "/");
  await app.ask("shut");
  await until(async () => (await app.ask("visible")) === false, "The window is still there");
  await app.ask("link", linkTo(address));
  await until(() => app.ask("visible"), "The window does not come back");
  await showsIn(acme, "/s/" + slug, "Behind the window");
});

/** Adds a second account on the first server, whose page is then in front. */
async function addColleague() {
  const second = await personAt(acme.server, "collaborator"), { user } = await second.ask("/auth/me");
  return { ...second, user, view: await addAccount(second.person) };
}
async function addAccount(person: Place["person"]) {
  const before = [0, acme.view, north.view, await front()];
  await app.ask("show", "servers");
  const add = `document.querySelector('[aria-label="Add account on ${new URL(acme.server.address).host}"]')`;
  await until(() => run(0, `!!${add}`), "Settings has no button for another account");
  await run(0, `void ${add}.click()`);
  await until(() => opened.length, "The browser does not open");
  assert.equal((await fetch(await person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => !before.includes(await front()), "The second account is not there");
  return front();
}

it("asks which account opens the link, and takes the one that the page names", async () => {
  const { slug } = await publish(acme, "For two"), address = `${acme.server.address}/s/${slug}`;
  const { user, view } = await addColleague();
  await go(north, "/");
  await app.ask("link", linkTo(address));
  await says("Open with");
  // What the person was typing elsewhere does not choose.
  assert.equal(await run(0, "document.activeElement.tagName"), "H2");
  await press("Close");
  await until(async () => await front() === north.view, "The page is not back");
  // The later link to the same server takes the place of the first one, and one to another server does not.
  await app.ask("link", linkTo(`${acme.server.address}/s/${(await publish(acme, "The first link")).slug}`));
  await says("Open with");
  await app.ask("link", linkTo(address));
  await app.ask("link", linkTo("https://evil.example.test/s/plan"));
  const pick = () => run(0, `void [...document.querySelectorAll(".dialog .pick")].at(-1).click()`);
  await pick();
  await pause(1100);
  await says("Open with");
  await pick();
  await until(async () => await app.ask<string>("address", await front()) === address, "It does not open with the chosen account");

  const library = async () => {
    await app.ask("load", view, acme.server.address + "/");
    await until(() => run(view, `!!document.querySelector("#feed-results")`).catch(() => false), "The library does not open");
  };
  // Else the page has the address of the link before the link opens.
  await library();
  await go(north, "/");
  await app.ask("link", linkTo(address, user.id));
  await until(async () => await front() === view && await app.ask<string>("address", view) === address, "It does not open with the account of the page");

  // The person goes on to the other account while a link opens for the first one.
  await library();
  await go(north, "/");
  await run(0, `reslope.state().then(({ servers }) => {
    const [first, second] = servers.filter(({ address }) => address.includes(${JSON.stringify(new URL(acme.server.address).host)}));
    return Promise.all([reslope.openLink(${JSON.stringify(address)}, first.id), reslope.open(second.id)]);
  })`);
  await pause(1500);
  assert.deepEqual([await front(), await app.ask("address", view)], [view, acme.server.address + "/"]);
});

// A link temporarily blocks the primary button so a press meant for another window cannot accept it.
const continueReady = () => until(() => run(0, `document.querySelector(".btn.primary")?.ariaDisabled === null`), "Continue stays blocked");

it("fills in the address of a server that is not in the app, and asks it nothing before the press", async () => {
  const { slug } = await publish(acme, "On a new server"), address = `${acme.server.address}/s/${slug}`;
  await restart(true);
  acme.server.calls.length = 0;
  await app.ask("link", linkTo(`${acme.server.address}/s/first`));
  await says("Add a server");
  await app.ask("link", linkTo(address));
  await says(`A link in your browser leads to ${acme.server.address}.`);
  assert.equal(await run(0, `document.querySelector("#address").value`), acme.server.address);
  // The person is in the middle of this now.
  await app.ask("link", linkTo("https://evil.example.test/s/plan"));
  await pause(300);
  assert.equal(await run(0, `document.querySelector("#address").value`), acme.server.address);
  // An Enter or a click that was meant for something else.
  assert.equal(await run(0, "document.activeElement.tagName"), "H1");
  await app.ask("link", linkTo(address));
  await app.ask("enter", 0);
  await press("Continue");
  // The button shows that it does nothing yet.
  assert.equal(await run(0, `document.querySelector(".btn.primary").ariaDisabled`), "true");
  await continueReady();
  assert.deepEqual(acme.server.calls, []);
  assert.deepEqual(opened, []);
  await press("Continue");
  await until(() => opened.length, "The browser does not open");
  assert.equal((await fetch(await acme.person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => await app.ask<string>("address", await front()) === address, "The artifact does not open after the sign-in");
});

it("lets a person who is signed out sign in first, and then opens the artifact of the link", async () => {
  const { slug } = await publish(acme, "After the sign-in"), address = `${acme.server.address}/s/${slug}`;
  const other = await publish(acme, "Before the sign-out");
  await go(acme, "/s/" + other.slug);
  await run(acme.view, `void fetch("/api/v1/auth/logout", { method: "POST" })`);
  await says("Signed out of");
  await go(north, "/");
  await app.ask("link", linkTo(address));
  await says("Signed out of");
  assert.deepEqual(opened, []);
  await press("Sign in");
  await until(() => opened.length, "The browser does not open");
  assert.equal((await fetch(await acme.person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => await app.ask<string>("address", await front()) === address, "The artifact does not open after the sign-in");
  await until(async () => run(await front(), `document.body.innerText.includes("After the sign-in")`).catch(() => false), "The artifact is not there");
});

it("opens the artifact after its server was added, also when the link starts the app", async () => {
  const { slug } = await publish(acme, "From the start"), address = `${acme.server.address}/s/${slug}`;
  await restart(true, linkTo(address));
  await says("Add a server");
  await continueReady();
  await press("Continue");
  await until(() => opened.length, "The browser does not open");
  assert.equal((await fetch(await acme.person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => await app.ask<string>("address", await front()) === address, "The artifact does not open after the sign-in");
});

it("drops a link that comes in the same moment as a question", async () => {
  await go(north, "/");
  await app.ask("together", ["show", "add"], ["link", linkTo("https://evil.example.test/s/plan")]);
  await says("Enter the address you use for Reslope in the browser.");
  await pause(300);
  assert.equal(await run(0, `document.querySelector("#address").value`), "");
});

it("says that a link was not opened while the person adds a server, and keeps what they typed", async () => {
  const { slug } = await publish(acme, "Comes too early"), address = `${acme.server.address}/s/${slug}`;
  await go(north, "/");
  await app.ask("menu", "File", "Add server…");
  await until(() => run(0, `document.activeElement?.id === "address"`), "There is no field for the address");
  await run(0, `{ const field = document.querySelector("#address"); field.value = "studio.exam"; field.dispatchEvent(new Event("input")); field.setSelectionRange(3, 3); window.field = field; }`);
  await app.ask("link", linkTo(address));
  await says("The link was not opened. Finish here, then open it again.");
  const kept = () => run(0, `(field => [field === window.field, field === document.activeElement, field.value, field.selectionStart])(document.querySelector("#address"))`);
  assert.deepEqual(await kept(), [true, true, "studio.exam", 3]);
  await until(async () => !await run(0, `!!document.querySelector(".toast")`), "The notice stays");
  assert.deepEqual(await kept(), [true, true, "studio.exam", 3]);
  // The app does not open it later by itself.
  await press("Cancel");
  await until(async () => await front() === north.view, "The page is not back");
  await app.ask("link", linkTo(address));
  await showsIn(acme, "/s/" + slug, "Comes too early");
});

it("does not take away a page that holds something unfinished", async () => {
  const { slug } = await publish(acme, "Waits"), address = `${acme.server.address}/s/${slug}`;
  await go(acme, "/s/" + (await publish(acme, "Being written")).slug);
  const before = await app.ask("address", acme.view);
  await run(acme.view, `void addEventListener("beforeunload", event => event.preventDefault())`);
  // Chromium asks only pages that someone has used.
  await click(acme.view, `document.querySelector("main")`);
  await until(() => run(acme.view, "navigator.userActivation.hasBeenActive"), "Nobody has used the page");
  await go(north, "/");
  await app.ask("link", linkTo(address));
  await says("Leave this page?");
  await press("Cancel");
  await until(async () => await front() === acme.view, "The page is not back");
  await pause(500);
  assert.equal(await app.ask("address", acme.view), before);
  assert.equal(await run(acme.view, `document.body.innerText.includes("Being written")`), true);
  // A page that is only busy is asked too.
  await run(acme.view, `void setTimeout(() => { for (const end = Date.now() + 1200; Date.now() < end;); }, 50)`);
  await pause(100);
  await app.ask("link", linkTo(address));
  await says("Leave this page?");
  await press("Leave");
  await showsIn(acme, "/s/" + slug, "Waits");
});

it("keeps a title that is being typed when a link on another server leads there", async () => {
  const { slug } = await publish(acme, "Old title"), other = `${acme.server.address}/s/${(await publish(acme, "Linked")).slug}`;
  const { slug: from } = await publish(north, "Has a link", `<p><a id="far" href="${other}">far</a></p>`);
  await go(acme, "/s/" + slug);
  await typeNewTitle(acme);
  await go(north, "/s/" + from);
  await click(north.view, `document.querySelector("#far")`, true);
  await click(north.view, button("Open link"));
  await says("Leave this page?");
  await press("Cancel");
  await until(async () => await front() === acme.view, "The page is not back");
  assert.equal(await run(acme.view, `document.querySelector(".reader-title-input").value`), "New title");
  await run(acme.view, `[...document.querySelectorAll("[role=dialog] button")].find(({ innerText }) => innerText === "Cancel").click()`);
});

it("loads a page again that came by a link, although a picture in it never arrives", async () => {
  const { slug } = await publish(acme, "Slow picture");
  acme.server.answerInstead(path => path === "/api/v1/never.png");
  try {
    // Early enough to hold up the end of the load.
    await app.ask("atStart", acme.view, `if (top === window) new Image().src = "/api/v1/never.png"`);
    await app.ask("link", linkTo(`${acme.server.address}/s/${slug}`));
    await showsIn(acme, "/s/" + slug, "Slow picture");
    assert.equal(await run(acme.view, "document.readyState"), "interactive");
    await run(acme.view, `void (window.old = true, addEventListener("beforeunload", event => event.preventDefault()))`);
    await click(acme.view, `document.querySelector("main")`);
    await until(() => run(acme.view, "navigator.userActivation.hasBeenActive"), "Nobody has used the page");
    // Another link finds the page unfinished, and nothing else takes it away either.
    await app.ask("link", linkTo(acme.server.address + "/s/other"));
    await says("Leave this page?");
    await pause(500);
    assert.equal(await run(acme.view, "window.old"), true);
    await press("Cancel");
    await until(async () => await front() === acme.view, "The page is not back");
    // The page always says that it is not finished. That costs one more press, and it cannot stop it.
    await app.ask("menu", "View", "Reload page");
    await says("Reload this page?");
    await press("Reload");
    await until(() => run(acme.view, "!window.old").catch(() => false), "The page does not load again");
    await until(async () => await front() === acme.view, "The page is not in front");
  } finally { acme.server.answerInstead(null); }
});

it("opens a link that comes while the app says that the person is signed in", async () => {
  const [first, second] = [await publish(acme, "First"), await publish(acme, "Second")].map(({ slug }) => `${acme.server.address}/s/${slug}`);
  await restart(true);
  await app.ask("link", linkTo(first));
  await says("Add a server");
  await continueReady();
  await press("Continue");
  await until(() => opened.length, "The browser does not open");
  assert.equal((await fetch(await acme.person.approve(opened.at(-1)!))).status, 200);
  await says("Signed in to");
  await app.ask("link", linkTo(second));
  await until(async () => await app.ask<string>("address", await front()) === second, "The second link does not open");
});

// Last, because the other tests count the views.
it("opens the server of a second start in the app that runs", async () => {
  await go(north, "/");
  const more = createServer((request, response) => sendJson(response, answerApi("More", ["guide"], pathOf(request)))), address = await listen(more);
  try {
    const second = openApp(profile, join(profile, "parts"), "--server=" + address), late = setTimeout(() => second.kill("SIGKILL"), 20_000);
    assert.deepEqual(await second.gone, [0, null]);
    clearTimeout(late);
    await until(async () => ![acme.view, north.view].includes(await front()) && (await app.ask<string>("address", await front())).startsWith(address), "The server of the second start is not there");
    await app.ask("run", 0, `reslope.state().then(({ servers }) => reslope.remove(servers.find(server => server.current).id))`);
  } finally { more.closeAllConnections(); more.close(); }
});

it("gives the strip the colour of the artifact on the screen", async () => {
  const page = (color: string, more = "") => `<style>body { margin: 0; min-height: 100vh; background: ${color}; }</style>${more}`;
  // This one does not follow the theme of the reader, so it says its colour only once.
  const own = `<script>document.documentElement.dataset.theme = "own";</script>`;
  const [orange, dark, white, unknown, second] = await Promise.all([publish(acme, "Orange", page("oklch(0.7 0.2 40)", own)), publish(acme, "Dark", page("#10182b")), publish(acme, "White", page("#fff")),
    publish(acme, "See-through", page("rgba(255, 0, 0, .5)")), publish(acme, "For the team", page("#0a7d5a"))]);
  await acme.ask(`/artifacts/${second.slug}/sharing`, json({ visibility: "team" }, "PUT"));
  const strip = () => run<string>(0, `getComputedStyle(document.querySelector(".strip")).backgroundColor`), usual = "oklch(0.975 0.001 286)";
  const has = (color: string, what: string) => until(async () => await strip() === color, `${what}: the strip is not ${color}`);
  const theme = (mode: string) => run(acme.view, `{ localStorage.setItem("reslope:theme", "${mode}"); void dispatchEvent(new StorageEvent("storage", { key: "reslope:theme" })); }`);
  const open = async ({ slug }: { slug: string }) => go(acme, "/s/" + slug);

  await open(dark);
  await has("rgb(16, 24, 43)", "Dark");
  assert.equal(await run(0, `getComputedStyle(document.querySelector(".name")).color`), "rgb(255, 255, 255)");
  await open(white);
  await has("rgb(255, 255, 255)", "White");
  await open(unknown);
  await has(usual, "Not opaque");
  await open(orange);
  await until(async () => /^rgb\(2\d\d, \d+, \d+\)$/.test(await strip()), "Orange: the strip has another colour");
  const color = await strip();

  // A screen of the app is not about the artifact.
  await app.ask("show", "servers");
  await has(usual, "Settings");
  await app.ask("show", null);
  await has(color, "Back from Settings");

  await theme("dark");
  await until(() => run(0, `document.documentElement.dataset.theme === "dark"`), "The app does not take the theme");
  await pause(500);
  assert.equal(await strip(), color, "The theme has painted over the artifact");
  await theme("light");

  // By the page itself, without a load.
  await run(acme.view, "void history.back()");
  await has(usual, "Not opaque, after Back");
  await open(orange);
  await has(color, "Orange again");
  await go(acme, "/");
  // The page is what is behind the strip there.
  await has("rgba(0, 0, 0, 0)", "The library");

  const colleague = await addColleague(), of = async () => (await run<{ servers: { id: string; current: boolean }[] }>(0, "reslope.state()")).servers.find(({ current }) => current)!.id;
  const id = await of();
  await app.ask("load", colleague.view, `${acme.server.address}/s/${second.slug}`);
  await has("rgb(10, 125, 90)", "The second account");
  await open(dark);
  await has("rgb(16, 24, 43)", "The first account");
  await run(0, `reslope.open(${JSON.stringify(id)})`);
  await has("rgb(10, 125, 90)", "The second account again");
  await app.ask("crash", colleague.view);
  await says("This page stopped working.");
  await has("oklch(0.975 0.001 286)", "A page that has ended");
});

/** The buttons of the strip that a person sees there beside the account, from left to right, and those that are off. */
const buttons = () => run<string[]>(0, `[...document.querySelectorAll(".strip .tall:not(#account)")].filter(button => button.checkVisibility()).map(button => button.id + (button.disabled ? " off" : ""))`);
const strips = async (...wanted: string[]) => {
  let seen: string[] = [];
  await until(async () => String(seen = await buttons()) === String(wanted), "The strip has " + wanted).catch(error => { throw new Error(`${error.message}. It has ${seen}`); });
};
const open = () => run<string[]>(0, `[...document.querySelectorAll(".group [aria-expanded=true]")].map(({ id }) => id)`);
/** The app drops a press on a button that it drew for an earlier state of the page, and a page that opens changes a few times. */
const settled = () => {
  const at = () => run<number | undefined>(0, "reslope.state().then(({ reader }) => reader?.at)");
  return until(async () => { const before = await at(); await pause(300); return await at() === before; }, "The page does not settle");
};
const inStrip = async (id: string) => { await settled(); await click(0, `document.querySelector("#${id}")`); };
const sees = (at: Place, selector: string, there = true) => until(async () => await run(at.view, `!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`) === there, `${there ? "There is no" : "There is still a"} ${selector}`);
const atHome = (at: Place) => until(async () => new URL(await app.ask<string>("address", at.view)).pathname === "/" && await run(at.view, `!!document.querySelector("#feed-results")`).catch(() => false), "The library is not there");
const pageMenu = ".reader-panel-menu [role=menu]";
/** Closes what has opened from More. */
async function idle() {
  if (String(await open()) || !await run(0, `!document.querySelector("#more").disabled`)) await app.ask("key", acme.view, "Escape", []);
  await until(async () => !String(await open()), "Something stays open");
  await strips(...all);
  await pause(400);
}
/** Whether the menu's part is on the strip, and the colours and the look of its last button. */
const seen = `(more => [document.querySelector(".tab").checkVisibility({ visibilityProperty: true }), getComputedStyle(more).color, getComputedStyle(more, "::before").backgroundColor, [...more.querySelectorAll("svg")].findIndex(icon => icon.checkVisibility()), getComputedStyle(more).opacity].join(" "))(document.querySelector("#more"))`;
const hexOf = (color: string) => "#" + /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)!.slice(1).map(part => Number(part).toString(16).padStart(2, "0")).join("");
const all = ["sidebar", "back", "comments", "share", "full", "more"], noneButBack = ["sidebar", "back", "comments off", "share off", "full off", "more off"];
/** Presses an entry of the open menu, once it has its size. */
async function choose(at: Place, entry: string) {
  await sees(at, pageMenu);
  await pause(400);
  await click(at.view, `[...document.querySelectorAll("[role=menuitem]")].find(item => item.innerText.trim() === ${JSON.stringify(entry)})`);
}

it("comes back to the same place in the library with Back in the strip", async () => {
  for (let n = 0; n < 14; n++) await publish(acme, "One of many " + n);
  await go(acme, "/");
  await app.ask("size", 900, 520);
  const list = `[...document.querySelectorAll("#main, #main *")].find(part => part.scrollHeight > part.clientHeight + 300 && /auto|scroll/.test(getComputedStyle(part).overflowY))`, top = () => run<number>(acme.view, `Math.round(${list}?.scrollTop ?? -1)`);
  await until(async () => await top() === 0, "The library does not scroll");
  await run(acme.view, `void (${list}.scrollTop = 260)`);
  await until(async () => await top() === 260, "The library has not scrolled");
  // Not with click(), which scrolls.
  await run(acme.view, `void [...document.querySelectorAll("#feed-results a[href*='/s/']")].find(link => { const box = link.getBoundingClientRect(); return box.top > 60 && box.top < innerHeight - 60; }).click()`);
  await strips(...all);
  await inStrip("back");
  await atHome(acme);
  await until(async () => await top() === 260, "The library is at another place");
  await until(async () => !(await buttons()).some(button => button.startsWith("more")), "The strip still has the reader's buttons");
});

it("brings news into the library without taking the keyboard or the menu, and asks nothing for a server behind", async () => {
  // The server is shared across tests. Wait for this window's delayed account check.
  const session = north.server.calls.findLastIndex(call => call.path === "/api/v1/auth/app-session");
  assert.ok(session >= 0);
  await until(() => north.server.calls.slice(session).some(call => call.path === "/api/v1/auth/me" && call.query === "controls=feed" && call.status === 200),
    "The second library has not loaded its account controls");
  await inMenu(acme);
  await until(async () => await front() === acme.view, "The server is not in front");
  await atHome(acme);
  const hidden = (at: Place) => run<boolean>(at.view, "document.hidden");
  assert.deepEqual([await hidden(acme), await hidden(north)], [false, true]);
  await click(0, `document.querySelector(".switch")`);
  await until(() => run(0, `!!document.querySelector(".menu")`), "The menu does not open");
  await publish(acme, "Just arrived");
  const focused = `document.activeElement.className + " " + document.activeElement.innerText`, before = await run(0, focused);
  for (const { view } of [acme, north]) await run(view, `void dispatchEvent(new Event("reslope:library-changed"))`);
  await until(() => run(acme.view, `document.querySelector("#feed-results").innerText.includes("Just arrived")`), "The library does not show what is new");
  assert.deepEqual([await front(), await run(0, focused), await run(0, `!!document.querySelector(".menu")`)], [0, before, true]);
  const count = north.server.calls.length;
  await pause(1000);
  assert.equal(north.server.calls.slice(count).length, 0);
  await app.ask("key", 0, "Escape", []);
  await until(async () => await front() === acme.view, "The page is not back");
});

it("leaves an artifact with Back, also when its page hangs or knows nothing of it", async () => {
  const { slug } = await publish(acme, "Hangs");
  await go(acme, "/s/" + slug);
  await strips(...all);
  void run(acme.view, "while (true);").catch(() => {});
  await pause(300);
  await inStrip("more");
  await strips(...noneButBack);
  await inStrip("back");
  await atHome(acme);
  await strips("sidebar");
  // A page that says that there is no such artifact has no buttons for one.
  await app.ask("load", acme.view, acme.server.address + "/s/nothing-here");
  await strips("back");
  await inStrip("back");
  await atHome(acme);
});

it("leaves the keyboard in the page when the next press comes just while a menu closes", async () => {
  await go(acme, "/s/" + (await publish(acme, "Quick")).slug);
  await strips(...all);
  await inStrip("more");
  await sees(acme, pageMenu);
  await app.ask("focusOnceClosed", acme.view);
  await app.ask("key", acme.view, "Escape", []);
  await sees(acme, pageMenu, false);
  await pause(500);
  assert.equal(await app.ask("hasKeyboard", acme.view), true, "The app took the keyboard after the press");
});

it("takes a press also when the page writes its own address anew meanwhile, but not for another artifact", async () => {
  const [one, other] = [await publish(acme, "One"), await publish(acme, "Other")];
  await go(acme, "/s/" + one.slug);
  await strips(...all);
  const drawn = () => run<number>(0, "reslope.state().then(({ reader }) => reader.at)");
  const moves = (path: string) => run(acme.view, `history.replaceState(history.state, "", ${JSON.stringify(path)})`);
  // The strip was drawn just before the page wrote its address.
  let at = await drawn();
  await moves(`/s/${one.slug}?a=1#b`);
  await run(0, `reslope.readerAct("more", true, 120, ${at})`);
  await sees(acme, pageMenu);
  await inStrip("more");
  await sees(acme, pageMenu, false);
  at = await drawn();
  await moves("/s/" + other.slug);
  await run(0, `reslope.readerAct("more", true, 120, ${at})`);
  await pause(500);
  assert.equal(await run(acme.view, `!!document.querySelector("${pageMenu}")`), false, "The press was for another artifact");
});

it("goes back also when a page writes its own address anew right after the press, as each does while it starts", async () => {
  await go(acme, "/");
  await app.ask("load", acme.view, acme.server.address + "/s/nothing-here");
  await strips("back");
  await until(() => run(acme.view, `document.readyState === "complete"`), "The page does not load");
  await run(acme.view, `void addEventListener("reslope:reader-act", () => history.replaceState(history.state, "", location.href))`);
  await inStrip("back");
  await atHome(acme);
});

it("stays itself when a page ends while Back waits for it, and takes two presses as one", async () => {
  const { slug } = await publish(acme, "Ends");
  const hangs = async () => {
    await go(acme, "/s/" + slug);
    await strips(...all);
    void run(acme.view, "while (true);").catch(() => {});
    await pause(300);
  };
  await hangs();
  await inStrip("back");
  await pause(300);
  await app.ask("crash", acme.view);
  await atHome(acme);
  await strips("sidebar");
  await hangs();
  await run(0, `{ const back = document.querySelector("#back"); back.click(); back.click(); }`);
  await atHome(acme);
  await pause(1500);
  await atHome(acme);
  await strips("sidebar");
});

it("has the reader's buttons in the strip, with the mouse and the keyboard", async () => {
  const { slug, versionId } = await publish(acme, "Harbor lights", "<style>html { background: #ff5a36 }</style>"), colleague = await personAt(acme.server, "collaborator");
  await acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy: { audience: "login", comments: true } }, "PUT"));
  // What was there before the first visit is not new.
  await go(acme, "/s/" + slug);
  await strips(...all);
  await comment(acme, slug, versionId, "Mine");
  await comment(colleague, slug, versionId, "Theirs");
  await go(acme, "/");
  await strips("sidebar");
  await click(acme.view, link(`${acme.server.address}/s/${slug}`));
  await showsIn(acme, "/s/" + slug, "Harbor lights");
  await strips(...all);
  await until(() => run(0, `document.querySelector("#comments").ariaLabel === "Comments. 2 open, 1 unread" && document.querySelector(".badge")?.textContent === "1"`), "The strip does not count the comments").catch(async error => { throw new Error(`${error.message} ${await run(0, `document.querySelector("#comments").ariaLabel`)}`); });
  assert.equal(await run(acme.view, `document.querySelector(".reader-group, .reader-indicator")`), null, "Nothing floats over the page");

  await inStrip("comments");
  await sees(acme, ".activity-panel");
  await until(async () => String(await open()) === "comments", "The button does not say that it is open");
  await inStrip("comments");
  await sees(acme, ".activity-panel", false);

  // A second press closes the menu, and does not open it again.
  await inStrip("more");
  await sees(acme, pageMenu);
  await until(() => run(0, `document.querySelector(".tab").checkVisibility({ visibilityProperty: true })`), "The strip does not join the menu");
  assert.match(await run(acme.view, `document.documentElement.style.getPropertyValue("--reader-tab")`), /#ff5a36/);
  await inStrip("more");
  await sees(acme, pageMenu, false);
  await pause(500);
  assert.equal(await run(acme.view, `!!document.querySelector("${pageMenu}")`), false);
  assert.equal(await run(0, `document.querySelector(".tab").checkVisibility({ visibilityProperty: true })`), false);

  // From the keyboard, into the page and back to the button.
  for (const [id, shown] of [["share", ".unified-share"], ["more", pageMenu]]) {
    await app.ask("focus", 0);
    await run(0, `document.querySelector("#${id}").focus()`);
    await app.ask("enter", 0);
    await sees(acme, shown);
    await until(() => run(acme.view, `!!document.activeElement?.closest("${shown}")`), "The keyboard is not in " + shown);
    await pause(300);
    await app.ask("key", acme.view, "Escape", []);
    await sees(acme, shown, false);
    await until(() => run(0, `document.hasFocus() && document.activeElement.id === "${id}"`), "The keyboard is not back at " + id);
  }

  // Versions has no part in the strip, and its button closes it.
  await inStrip("more");
  await choose(acme, "Versions");
  await sees(acme, ".version-list");
  await until(() => run(0, `!document.documentElement.hasAttribute("data-tab")`), "The strip still belongs to a menu");
  await inStrip("more");
  await sees(acme, ".version-list", false);

  // What is typed into a dialog is safe from the strip.
  await inStrip("more");
  await choose(acme, "Rename");
  await strips(...noneButBack);
  await until(() => run(acme.view, `!!document.activeElement?.matches(".reader-title-input")`), "There is no field for the title");
  await app.ask("key", acme.view, "Escape", []);
  await strips(...all);
  // The button was off while the dialog was there.
  await until(() => run(0, `document.hasFocus() && document.activeElement.id === "more"`), "The keyboard is not back at More");
  await inStrip("back");
  await atHome(acme);
  await strips("sidebar");
});

/** The view that has the keyboard. */
const keyboardIn = async () => (await Promise.all([0, acme.view].map(async view => await app.ask("hasKeyboard", view) ? view : -1))).find(view => view >= 0);

it("keeps the comment field in view and brings the keyboard into Comments", async () => {
  const { slug, versionId } = await publish(acme, "Short window");
  await comment(acme, slug, versionId, "One comment");
  await go(acme, "/s/" + slug);
  await strips(...all);
  await app.ask("size", 480, 360);
  await app.ask("focus", 0);
  await run(0, 'document.querySelector("#comments").focus()');
  await app.ask("enter", 0);
  await sees(acme, ".comment-panel");
  await pause(600);
  assert.equal(await run(acme.view, '!!document.activeElement.closest(".activity-panel")'), true);
  assert.equal(await run(acme.view, `${field}.getBoundingClientRect().bottom <= innerHeight`), true);
});

it("returns from the start of the page to the strip on Shift+Tab", async () => {
  await go(acme, "/s/" + (await publish(acme, "Keyboard")).slug);
  await strips(...all);
  await app.ask("focus", acme.view);
  await run(acme.view, "document.activeElement.blur()");
  // A background macOS test window can have no system keyboard. The strip
  // still receives the focus request, and an active window must act on it.
  const active = await keyboardIn() === acme.view;
  const home = () => run<number>(0, "reslope.state().then(state => state.reader.said.home)");
  const before = await home();
  await app.ask("key", acme.view, "Tab", ["shift"]);
  await until(async () => await home() > before, "The page did not return the keyboard");
  if (active) await until(async () => await keyboardIn() === 0, "The keyboard stayed on the page");
});

it("keeps Back in reach above a wide menu", async () => {
  await go(acme, "/s/" + (await publish(acme, "Zoom")).slug);
  await strips(...all);
  await app.ask("size", 480, 360);
  await app.ask("zoomTo", acme.view, 2);
  await inStrip("more");
  await sees(acme, pageMenu);
  await pause(500);
  // Hit testing should also count the opaque tab that normally lets clicks pass through.
  await run(0, 'void (document.querySelector(".tab").style.pointerEvents = "auto")');
  assert.equal(await run(0, `[...document.querySelectorAll("#back, #account")].filter(b => b.checkVisibility()).every(b => {
    const r = b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })`), true);
});

it("asks before Back leaves a pending change to sharing", async () => {
  await go(acme, "/s/" + (await publish(acme, "Sharing")).slug);
  await strips(...all);
  await inStrip("share");
  await run(acme.view, `{
    const send = window.fetch;
    window.fetch = async (...args) => {
      if (args[1]?.method === "PUT" && String(args[0]).endsWith("/main-sharing")) await new Promise(resolve => { window.releaseShare = resolve; });
      return send(...args);
    };
  }`);
  for (const selector of [".unified-share [data-ask=audience]", "[role=menuitemradio][aria-checked=false]", ".unified-share .ds-dialog-foot button:last-child"]) {
    await click(acme.view, `document.querySelector("${selector}")`);
  }
  await until(() => run(acme.view, "!!window.releaseShare"), "No change to save");
  await inStrip("back");
  await says("Leave this page?");
  await run(acme.view, "window.releaseShare()");
});


it("gives the keyboard to the question about a new version, and switches the strip off meanwhile", async () => {
  const { slug } = await publish(acme, "Price list");
  await go(acme, "/s/" + slug);
  await strips(...all);
  // No test can press in the window of the system that asks for a file.
  await run(acme.view, `void (HTMLInputElement.prototype.click = function () {
    const chosen = new DataTransfer();
    chosen.items.add(new File(["<title>Price list</title><h1>New prices</h1>"], "prices.html", { type: "text/html" }));
    this.files = chosen.files;
    this.dispatchEvent(new Event("change", { bubbles: true }));
  })`);
  for (const key of ["Escape", "Enter"]) {
    await app.ask("focus", 0);
    await run(0, `document.querySelector("#more").focus()`);
    await app.ask("enter", 0);
    await choose(acme, "Versions");
    await click(acme.view, button("Upload new version"));
    await until(() => run(acme.view, `document.activeElement?.closest(".ds-dialog")?.innerText.includes("Upload a new version")`), "The question does not have the focus of the page");
    await strips(...noneButBack);
    await until(async () => await keyboardIn() === acme.view, "The question does not have the keyboard");
    if (key === "Enter") await until(() => run(acme.view, `document.activeElement.innerText === "Upload"`), "Upload does not have the keyboard");
    await (key === "Enter" ? app.ask("enter", acme.view) : app.ask("key", acme.view, key, []));
    await sees(acme, ".ds-dialog", false);
    await strips(...all);
  }
  await until(() => app.ask("runInUpload", acme.view, "document.body.innerText").then(text => String(text).includes("New prices")).catch(() => false), "The new version is not there");
});

it("keeps the button for the comments on while a new version waits for somebody who writes", async () => {
  const { slug, versionId } = await publish(acme, "Being discussed");
  await acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy: { audience: "login", comments: true } }, "PUT"));
  // The owner can still comment on the version before.
  const { view, ask } = await addColleague(), place = { ...acme, ask, view };
  await app.ask("load", view, `${acme.server.address}/s/${slug}`);
  await openField(place);
  await write(place, thought);
  const { versionId: next } = await acme.ask(`/artifacts/${slug}/edit?expected_version=${versionId}`, json({ content: "<title>Being discussed</title><h1>Again</h1>" }));
  await until(() => run(view, `document.body.innerText.includes("There is a new version of this page.")`), "Nobody hears of the new version", 25_000);
  await strips(...all.slice(1));
  assert.deepEqual(await open(), ["comments"]);
  await inStrip("comments");
  await sees(place, ".activity-panel", false);
  await until(async () => await run(view, 'document.querySelector("[data-artifact-version]")?.dataset.artifactVersion') === next, "The new version is not there");
  // The next version reads the saved drafts after the panel has closed.
  await pause(1000);
  assert.equal(await run(view, '!!document.querySelector(".activity-panel")?.checkVisibility()'), false);
  await strips(...all.slice(1));
  assert.deepEqual(await open(), []);
  await inStrip("comments");
  await sees(place, ".comment-draft-recovery a");
  assert.equal(await run(view, `document.querySelector(".comment-draft-recovery")?.textContent.includes(${JSON.stringify(thought)})`), true);
});

it("leaves only the way back and Full screen in the strip when the access ends while the person writes, and keeps the text", async () => {
  const { slug } = await publish(acme, "Budget"), change = (policy: object) => acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy }, "PUT"));
  await change({ audience: "login", comments: true });
  const { view, ask } = await addColleague(), place = { ...acme, ask, view };
  await app.ask("load", view, `${acme.server.address}/s/${slug}`);
  await openField(place);
  await write(place, thought);
  await change({ audience: "private", comments: true });
  await until(() => run(view, `document.body.innerText.includes("This page is no longer open to you.")`), "The page does not close", 25_000);
  await strips("back", "full");
  assert.equal(await run(view, `${field}?.checkVisibility() && ${field}.value`), thought);
});

it("saves a file of a folder under its own name after the question of the page", async () => {
  const { versionId } = await acme.ask("/uploads", json({ package: { source: "folder" } }));
  for (const [name, content] of [["index.html", `<title>Harbor</title><h1>Harbor</h1><a href="data/Tide table.csv" download>Tides</a>`], ["data/Tide table.csv", "high;low"]]) {
    await acme.ask(`/uploads/${versionId}/files/${name.split("/").map(encodeURIComponent).join("/")}`, { method: "PUT", body: new Blob([content]) });
  }
  const { slug } = await acme.ask(`/uploads/${versionId}/commit`, json({}));
  mkdirSync(join(profile, "saved"));
  await restart(false, "--saves");
  await until(async () => (await app.ask<string>("address", await front())).startsWith("http"), "No server is there");
  await inMenu(acme);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(acme.server.address), "The server is not there");
  acme.view = await front();
  await go(acme, "/s/" + slug);
  await strips(...all);
  await until(() => app.ask("runInUpload", acme.view, `!!document.querySelector("a")`).catch(() => false), "The folder does not open");
  await click(acme.view, `document.querySelector("a")`, true);
  await until(() => run(acme.view, `/Download file\\?[^]*Tide table\\.csv/.test(document.querySelector("[role=alertdialog]")?.innerText)`), "The page does not ask");
  await strips(...noneButBack);
  await click(acme.view, button("Download"));
  await until(() => readdirSync(join(profile, "saved")).join() === "Tide table.csv" && readFileSync(join(profile, "saved/Tide table.csv"), "utf8") === "high;low", "The file is not saved");
  await strips(...all);
});

it("gives the keyboard to the page with Back after a new title", async () => {
  const { slug } = await publish(acme, "Expenses");
  await go(acme, "/");
  await click(acme.view, link(`${acme.server.address}/s/${slug}`));
  await showsIn(acme, "/s/" + slug, "Expenses");
  await strips(...all);
  await inStrip("more");
  await choose(acme, "Rename");
  await until(() => run(acme.view, `!!document.activeElement?.matches(".reader-title-input")`), "There is no field for the title");
  await run(acme.view, `document.activeElement.select(); void document.execCommand("insertText", false, "Expenses Q")`);
  await app.ask("enter", acme.view);
  await strips(...all);
  await pause(1000);
  await app.ask("focus", 0);
  await inStrip("back");
  await atHome(acme);
  await strips("sidebar");
  await until(async () => await keyboardIn() === acme.view, "The page does not have the keyboard").catch(async error => { throw new Error(`${error.message} It is in ${await keyboardIn()}, on ${await run(0, "document.activeElement.outerHTML.slice(0, 80)")}`); });
});

it("leaves the keyboard in the page when a discussion is resolved and the comments stay open", async () => {
  const { slug, versionId } = await publish(acme, "Being discussed");
  await comment(acme, slug, versionId, "Is this right?");
  await go(acme, "/s/" + slug);
  await strips(...all);
  await inStrip("comments");
  await click(acme.view, `document.querySelector(".activity-panel .comment-summary")`);
  const resolve = "button[title^='Resolve and open']";
  await sees(acme, resolve);
  await app.ask("focus", acme.view);
  await click(acme.view, `document.querySelector("${resolve}")`);
  await sees(acme, resolve, false);
  await sees(acme, ".activity-panel");
  await pause(700);
  assert.equal(await keyboardIn(), acme.view, "The strip took the keyboard");
});

for (const end of ["ends", "ends while Share is open"]) it(`takes the reader's buttons away when the access of the person ${end}, and gives the page the keyboard`, async () => {
  const { slug } = await publish(acme, "Budget"), change = (policy: object) => acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy }, "PUT"));
  await change({ audience: "login", comments: true });
  const { view } = await addColleague();
  await app.ask("load", view, `${acme.server.address}/s/${slug}`);
  await strips(...all.slice(1));
  // From the strip, as after a press on a button there.
  if (end === "ends") {
    await app.ask("focus", 0);
    await run(0, `document.querySelector("#share").focus()`);
  } else {
    await inStrip("share");
    await until(() => run(view, `!!document.querySelector(".unified-share")`), "Share does not open");
  }
  await change({ audience: "private", comments: true });
  await until(() => run(view, `!document.querySelector("iframe") && document.body.innerText.includes("Access denied")`).catch(() => false), "The page does not close", 25_000);
  await strips("back");
  await until(async () => await app.ask("hasKeyboard", view) && !await app.ask("hasKeyboard", 0), "The page does not have the keyboard");
});

it("takes the strip's part of the menu away with the last of the menu, and its colours with it", async () => {
  const { slug } = await publish(acme, "Orange", "<style>body { background: #ff5a00; min-height: 100vh; }</style>");
  await go(acme, "/s/" + slug);
  await strips(...all);
  await until(async () => await run(0, `document.documentElement.style.getPropertyValue("--tint-back")`) === "#ff5a00", "The strip has another colour");
  /** What each frame shows until `films` is taken away. */
  const film = (view: number, what: string) => run(view, `{ const frames = window.films = []; const look = () => { if (window.films !== frames) return; frames.push([Date.now(), ${what}]); requestAnimationFrame(look); }; look(); }`);
  const films = <T,>(view: number) => run<[number, T][]>(view, `(frames => { window.films = null; return frames; })(window.films)`);
  /** The longest time around the moments `from` and `to` in which a process did nothing. */
  const still = (times: number[], from: number, to: number) => Math.max(0, ...times.slice(1).flatMap((time, index) => time > from - 100 && times[index]! < to ? time - times[index]! : []));
  const wrong: string[] = [];
  /** Opens the menu, ends it, and compares when the two views show it. A busy computer can stop a process longer than the 50 ms, and then the way is taken again. */
  const ends = async (name: string, next: () => unknown, tries = 3): Promise<unknown> => {
    await inStrip("more");
    await sees(acme, pageMenu);
    // Off the button, which would show that too.
    await app.ask("mouse", 0, "mouseMoved", 700, 300);
    await pause(600);
    const before = await run<string>(0, seen);
    await film(0, seen);
    await film(acme.view, `!!document.querySelector("${pageMenu}")`);
    await app.ask("beat");
    await next();
    await until(() => run(acme.view, `!document.querySelector("${pageMenu}")`), "The menu stays");
    await pause(500);
    const beats = await app.ask<number[]>("beats"), [strip, page] = [await films<string>(0), await films<boolean>(acme.view)], last = await run<string>(0, seen);
    const from = strip.find(([, look]) => look !== before)?.[0] ?? Infinity, gone = page.find(([, there]) => !there)![0], [start, end] = [Math.min(from, gone), Math.max(from, gone)];
    const looks = [...new Set(strip.map(([, look]) => look))];
    if (String(looks) !== String([before, last])) wrong.push(`${name}: ${looks.join(" then ")}`);
    await idle();
    if (end - start <= 50) return;
    const stops = { strip: still(strip.map(([time]) => time), start, end), page: still(page.map(([time]) => time), start, end), main: still(beats, start, end) }, busy = Math.max(...Object.values(stops)) > 50;
    if (busy && tries > 1) return ends(name, next, tries - 1);
    wrong.push(`${name}: the strip changes ${from - gone} ms after the menu, ${strip.filter(([time]) => time > start && time < end).length} frames later. ${busy ? "Not measurable in three tries" : "No process stood still"}: ${JSON.stringify(stops)}`);
  };
  await ends("closed", () => app.ask("key", acme.view, "Escape", []));
  await ends("Versions", () => choose(acme, "Versions"));
  await ends("Share", () => inStrip("share"));
  await ends("Rename", () => choose(acme, "Rename"));
  assert.deepEqual(wrong, []);

  // The keyboard's ring, on the strip and on the menu's part.
  const ring = async (id: string) => {
    let said = "";
    // A press on the strip gives the keyboard to the page, and that can come after this has taken it.
    await until(async () => {
      await app.ask("focus", 0);
      said = await run<string>(0, `(button => { button.focus({ focusVisible: true }); return [button.matches(":focus-visible"), getComputedStyle(button, "::before").outlineColor].join(" "); })(document.querySelector("#${id}"))`);
      return said.startsWith("true ");
    }, `${id} has no ring`);
    return said;
  };
  for (const color of ["#ff5a00", "#0f766e", "#0b6b57", "#ffffff", "#0b0b0c"]) {
    const other = await publish(acme, color, `<style>body { background: ${color}; min-height: 100vh; }</style>`);
    await go(acme, "/s/" + other.slug);
    await strips(...all);
    await until(async () => await run(0, `document.documentElement.hasAttribute("data-tint") && document.documentElement.style.getPropertyValue("--tint-back")`) === color, "The strip is not " + color);
    for (const id of all) {
      const said = await ring(id);
      assert.match(said, /^true rgb\(/, `${id} on ${color}`);
      const seen = hexOf(said.slice(5));
      assert.ok(contrast(seen, color) >= 3, `${id} on ${color}: ${seen}, ${contrast(seen, color).toFixed(2)} to 1`);
    }
  }
  await inStrip("more");
  await until(() => run(0, `document.documentElement.hasAttribute("data-tab")`), "The strip does not join the menu");
  assert.equal(await ring("share"), "true " + await run(0, `{ const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--ring)"; const color = getComputedStyle(probe).color; probe.remove(); color; }`));
});

it("does not rejoin a closing menu between More and Versions", async () => {
  await go(acme, "/s/" + (await publish(acme, "Versions")).slug);
  await strips(...all);
  await inStrip("more");
  await sees(acme, pageMenu);
  await pause(500);
  // Force the strip's deadline to pass before the page removes the closing menu.
  // A resize then reports the same menu again, with no animation time left.
  await run(acme.view, `{
    const menu = document.querySelector("${pageMenu}");
    menu.getAnimations = () => window.finished ? [] : [{ effect: { getComputedTiming: () => ({ endTime: 1 }) }, currentTime: 0 }];
    menu.style.transitionDuration = "5s";
    void (window.closingMenu = menu);
  }`);
  await choose(acme, "Versions");
  const joined = () => run<boolean>(0, 'document.documentElement.hasAttribute("data-tab")');
  await until(async () => !await joined(), "The strip kept the menu");
  assert.equal(await run(acme.view, `{
    window.finished = true;
    dispatchEvent(new Event("resize"));
    window.closingMenu.isConnected;
  }`), true, "The menu was already removed");
  await pause(250);
  assert.equal(await joined(), false);
  assert.equal(await run(0, 'document.querySelector("#more").ariaExpanded'), "true");
});


it("does not bring the strip's part of the menu back when the page names a later time for the same end", async () => {
  await go(acme, "/s/" + (await publish(acme, "Plain page")).slug);
  await strips(...all);
  const state = await run<{ reader: { said: object } }>(0, "reslope.state()"), joined = () => run<boolean>(0, `document.documentElement.hasAttribute("data-tab")`);
  // With a number that the app does not reach, so that no state of its own comes in between.
  const tell = (gone?: number) => app.ask("sendState", { ...state, number: 1e9, reader: { ...state.reader, said: { ...state.reader.said, tab: { left: 100, width: 270, ...gone && { gone } } } } });
  await tell();
  await until(joined, "The strip does not join the menu");
  // Leave time for both IPC calls before the strip is due to disappear.
  await tell(Date.now() + 3000);
  assert.equal(await joined(), true);
  await until(async () => !await joined(), "The strip's part stays");
  await tell(Date.now() + 5000);
  await pause(100);
  assert.equal(await joined(), false);
  // The next menu has it again.
  await tell();
  await until(joined, "The strip does not join the next menu");
});

it("joins the strip and the menu to the pixel, also in the smallest window and with a large page", async () => {
  const { slug } = await publish(acme, "Harbor lights");
  const moreIcons = () => run<boolean[]>(0, `[...document.querySelectorAll("#more svg")].map(icon => icon.checkVisibility())`);
  await go(acme, "/s/" + slug);
  await strips(...all);
  for (const [width, height, zoom] of [[1200, 800, 1], [1200, 800, 2], [1200, 800, 1.25], [480, 360, 1], [480, 360, 1.5]]) {
    await app.ask("size", width, height);
    await app.ask("zoomTo", acme.view, zoom);
    await pause(300);
    await inStrip("more");
    await sees(acme, pageMenu);
    await pause(500);
    const [left, right, top] = await run<number[]>(acme.view, `(({ left, right, top }) => [left, right, top])(document.querySelector("${pageMenu}").getBoundingClientRect())`);
    const [from, to, inner] = await run<number[]>(0, `(({ left, right }) => [left, right, innerWidth])(document.querySelector(".tab").getBoundingClientRect())`), group = await run<number>(0, `document.querySelector(".group").getBoundingClientRect().right`);
    const as = JSON.stringify({ width, zoom, left, right, from, to, group });
    assert.ok(Math.abs(left * zoom - from) < 1 && Math.abs(right * zoom - to) < 1 && top === 0, as);
    assert.ok(from >= 0 && to <= inner + 1 && group <= to + 1, as);
    assert.deepEqual(await moreIcons(), [false, true]);
    await inStrip("more");
    await sees(acme, pageMenu, false);
    await until(async () => String(await moreIcons()) === "true,false", "More has the wrong icon");
  }
  await app.ask("zoomTo", acme.view, 1);
});

it("asks on every way out before it takes away a title that is being typed, and then does what was pressed", async () => {
  const [before, here, next] = [await publish(acme, "Before"), await publish(acme, "Old title"), await publish(acme, "Next")].map(({ slug }) => "/s/" + slug);
  const title = () => run(acme.view, `document.querySelector(".reader-title-input")?.value`), asked = () => run(0, `document.querySelector("#leaves")?.textContent ?? null`);
  const at = (path: string) => async () => { await until(async () => await app.ask("address", acme.view) === acme.server.address + path, "It does not go to " + path); };
  const history = (by: number, path: string) => async () => { await run(acme.view, `void history.go(${by})`); await at(path)(); };
  const loadsAgain = () => until(() => run(acme.view, `!window.old && !!document.querySelector(".fs-viewer")`).catch(() => false), "It does not load again");
  /** Each way with its question, its button, and what the button leads to. */
  const ways: [name: string, press: () => unknown, question: string, button: string, leads: () => unknown][] = [
    ["Back in the strip", () => inStrip("back"), "Leave this page?", "Leave", () => atHome(acme)],
    ["View, Back", () => app.ask("menu", "View", "Back"), "Leave this page?", "Leave", at(before)],
    ["View, Forward", () => app.ask("menu", "View", "Forward"), "Leave this page?", "Leave", at(next)],
    ["the mouse, back", () => app.ask("side", acme.view, "back"), "Leave this page?", "Leave", at(before)],
    ["the mouse, forward", () => app.ask("side", acme.view, "forward"), "Leave this page?", "Leave", at(next)],
    ["Reload page", () => app.ask("menu", "View", "Reload page"), "Reload this page?", "Reload", loadsAgain],
    ["Quit", () => { app.send([0, "quitItem"]); }, "Quit Reslope?", "Quit", () => until(() => app.exitCode !== null, "It does not quit")],
  ];
  const wrong: string[] = [];
  for (const [name, press_, question, button, leads] of ways) {
    for (const path of [before, here, next]) {
      await go(acme, path);
      // It can have been there already, and then it only starts to load again.
      await pause(100);
      await until(async () => !await app.ask("loading", acme.view), "The page loads for ever");
    }
    await history(-1, here)();
    await showsIn(acme, here, "Old title");
    await strips(...all);
    await inStrip("more");
    await choose(acme, "Rename");
    await until(() => run(acme.view, `document.activeElement?.matches(".reader-title-input")`), "There is no field for the title");
    await run(acme.view, `document.activeElement.select(); void document.execCommand("insertText", false, "New title")`);
    await until(async () => await title() === "New title", "The title is not typed");
    await run(acme.view, "void (window.old = true)");
    await strips(...noneButBack);
    await press_();
    if (!await until(async () => await asked() === question, name).then(() => true, () => false)) { wrong.push(name); continue; }
    if (!await run(0, `document.querySelector("#loses").textContent.includes("such as a title or an upload")`)) wrong.push(name + ", with other words");
    await press("Cancel");
    await until(async () => await front() === acme.view, "The page is not back");
    await pause(name === "Back in the strip" ? 1500 : 300);
    assert.deepEqual([await title(), await asked(), await app.ask("address", acme.view)], ["New title", null, acme.server.address + here], name);
    // As a page does during an upload. The person has answered the app by then, so the page must not ask again.
    await run(acme.view, `void (navigation.addEventListener("navigate", event => { if (event.cancelable && event.navigationType === "traverse") event.preventDefault(); }))`);
    await press_();
    await until(async () => await asked() === question, name + " does not ask again");
    // The app can be gone before it answers.
    await press(button).catch(error => { if (name !== "Quit") throw error; });
    await leads();
  }
  assert.deepEqual(wrong, [], "These ways do not ask");
});

it("goes back also when the address changes just while the page is asked", async () => {
  const [before, here] = [await publish(acme, "Before"), await publish(acme, "Here")].map(({ slug }) => "/s/" + slug);
  for (const path of [before, here]) await go(acme, path);
  await showsIn(acme, here, "Here");
  await strips(...all);
  await run(acme.view, `void addEventListener("beforeunload", () => history.replaceState(history.state, "", location.href))`);
  await app.ask("menu", "View", "Back");
  await until(async () => await app.ask("address", acme.view) === acme.server.address + before, "The press on Back is lost");
});

it("has the reader's buttons and the colour on a page inside an artifact, which a link in a comment opens", async () => {
  const html = (color: string) => `<!doctype html><title>Guide</title><style>html { background: ${color} }</style><h1>Guide</h1>`;
  const { slug, versionId } = await acme.ask("/artifacts", json({ mode: "folder", title: "Guide", files: [{ path: "index.html", content: html("#fff") }, { path: "part2.html", content: html("#0a7d5a") }] }));
  const part = `/s/${slug}/part2.html`;
  await comment(acme, slug, versionId, `See [part 2](${acme.server.address}${part})`);
  await go(acme, "/s/" + slug);
  await strips(...all);
  await inStrip("comments");
  await click(acme.view, `document.querySelector(".activity-panel [data-thread-id]")`);
  await click(acme.view, link(acme.server.address + part));
  await showsIn(acme, part, "Guide");
  await until(async () => await app.ask("runInUpload", acme.view, `getComputedStyle(document.documentElement).backgroundColor`).catch(() => "") === "rgb(10, 125, 90)", "The reader does not show the second page");
  await until(async () => String((await buttons()).map(button => button.replace(" off", ""))) === String(all), "The strip has no buttons");
  await until(async () => await run(0, `getComputedStyle(document.querySelector(".strip")).backgroundColor`) === "rgb(10, 125, 90)", "The strip has another colour");
  await inStrip("back");
  await until(async () => await app.ask("address", acme.view) !== acme.server.address + part, "Back does nothing");
});

it("drops a press that was meant for the page before, and keeps the servers apart", async () => {
  const [mine, theirs] = [await publish(acme, "Mine"), await publish(north, "Theirs")];
  await go(north, "/s/" + theirs.slug);
  await strips(...all);
  await go(acme, "/s/" + mine.slug);
  await strips(...all);
  const { reader } = await run<{ reader: { at: number } }>(0, "reslope.state()");
  await inStrip("more");
  await sees(acme, pageMenu);
  await go(north, "/s/" + theirs.slug);
  await strips(...all);
  assert.deepEqual([await open(), await run(0, `document.documentElement.hasAttribute("data-tab")`)], [[], false]);
  await run(0, `reslope.readerAct("more", true, 100, ${reader.at})`);
  await pause(500);
  assert.equal(await run(north.view, `!!document.querySelector("${pageMenu}")`), false);
});

const field = `document.querySelector(".comment-panel .comment-composer textarea")`, thought = "A long thought that took me ten minutes";
/** Opens the discussion of the page on the screen. Returns what its field says, once a draft had the time to come back. */
async function openField(at: Place) {
  // Only somebody with a library of their own has the button of the sidebar here.
  await until(async () => String((await buttons()).filter(id => id !== "sidebar")) === String(all.slice(1)), "The strip does not have the buttons of the artifact");
  await inStrip("comments");
  await until(() => run(at.view, `!!${field}?.checkVisibility()`), "There is no field for a comment");
  await pause(500);
  return run<string>(at.view, field + ".value");
}
async function write(at: Place, text: string) {
  await until(() => run(at.view, `{ const field = ${field}; field.focus(); field.select(); document.execCommand("insertText", false, ${JSON.stringify(text)}); field.value === ${JSON.stringify(text)}; }`), "The comment is not typed");
}
it("checks a nameless desktop answer again before replacing the page", async () => {
  const { slug } = await publish(acme, "Same reader");
  for (const path of ["/", "/s/" + slug]) {
    await go(acme, path);
    await pause(500);
    await run(acme.view, `{
      const original = window.fetch;
      window.identityChecks = 0;
      window.fetch = async (...args) => {
        if (String(args[0]?.url ?? args[0]).includes("/api/v1/auth/me") && ++window.identityChecks === 1) return Response.json({ user: null });
        return original(...args);
      };
      void dispatchEvent(new Event("focus"));
    }`);
    // Read from the current document. A promise in the original one would vanish on reload.
    await pause(1500);
    const count = await run(acme.view, "window.identityChecks");
    assert.ok(Number(count) >= 2, path + ": " + count);
  }
});

it("invites another send after a desktop comment is refused", async () => {
  const { slug } = await publish(acme, "Same reader");
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  acme.server.answerInstead((path, response, request) => request.method === "POST" && path.endsWith("/comments") &&
    !!response.writeHead(401, { "content-type": "application/json" }).end("{}"));
  try {
    await click(acme.view, 'document.querySelector(".comment-composer button[type=submit]")');
    await sees(acme, ".comment-error");
    assert.match(await run<string>(acme.view, 'document.querySelector(".comment-error").innerText'), /not sent.*Try again/);
    assert.equal(await run(acme.view, field + ".value"), thought);
  } finally { acme.server.answerInstead(null); }
});

const stored = (at: Place) => run<string[]>(at.view, "Object.keys(localStorage).sort()");
const drafts = async (at: Place) => (await stored(at)).filter(key => key.startsWith("artifact:comment-drafts:"));

it("keeps a comment that is being written when the app quits or its window closes", async () => {
  const { slug } = await publish(acme, "Being discussed"), last = [];
  for (const way of ["quitItem", ...process.platform === "darwin" ? [] : ["shut"]]) {
    await go(acme, "/s/" + slug);
    last.push(await openField(acme));
    await write(acme, thought + way);
    app.send([0, way]);
    await until(() => app.exitCode !== null, "The app asks, or does not end");
    await startAgain();
    await until(async () => (await app.ask<string>("address", await front())).startsWith(acme.server.address), "The server is not there");
    acme.view = await front();
    await go(acme, "/s/" + slug);
    assert.equal(await openField(acme), thought + way);
    assert.equal((await drafts(acme)).length, 1);
    // The next round opens the page with it.
    await go(acme, "/");
  }
  assert.equal(last[0], "");
});

it("opens the address of a discussion", async () => {
  const { slug, versionId } = await publish(acme, "Being discussed");
  const thread = await comment(acme, slug, versionId, "Is this right?");
  await go(acme, "/");
  await go(acme, `/s/${slug}#comment=${thread}`);
  await until(() => run(acme.view, `!!document.querySelector(".comment-thread")?.innerText.includes("Is this right?")`), "The discussion does not open");
});

it("takes a press on the bar of an artifact also when the button of the sidebar comes or goes meanwhile", async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await strips(...all);
  await run(acme.view, `{ window.presses = 0; addEventListener("reslope:reader-act", () => { window.presses++; }); }`);
  const [x, y] = await clickPoint(0, `document.querySelector("#comments:enabled")`);
  await app.ask("mouse", 0, "mousePressed", x, y);
  assert.ok(await run(0, `!!document.querySelector("#comments:active")`), "The press did not start on Comments");
  const now = await run<object>(0, "reslope.state()");
  for (const sidebar of [null, "closed"]) {
    // A state of the app itself can come in between.
    await until(async () => {
      await app.ask("sendState", { ...now, sidebar });
      return await run(0, `!!document.querySelector("#sidebar")`) === !!sidebar;
    }, `The button of the sidebar does not follow: ${sidebar}`);
  }
  await app.ask("mouse", 0, "mouseReleased", x, y);
  await until(() => run(acme.view, `!!${field}?.checkVisibility()`), "The press is lost");
  await pause(500);
  assert.equal(await run(acme.view, "window.presses"), 1);
});

it("asks nothing before a comment, a reply or an edit, because the app keeps them", async () => {
  const { slug, versionId } = await publish(acme, "Being discussed");
  await comment(acme, slug, versionId, "Is this right?");
  for (const kind of ["create", "reply", "edit"]) {
    await go(acme, "/");
    await go(acme, "/s/" + slug);
    await openField(acme);
    // The reply that was begun opens its discussion again.
    if (kind === "reply") await click(acme.view, `document.querySelector(".activity-panel [data-thread-id], .comment-panel [data-thread-id]")`);
    if (kind === "edit") {
      await click(acme.view, `document.querySelector(".comment-message-menu")`);
      await click(acme.view, `[...document.querySelectorAll("[role=menuitem]")].find(item => item.innerText.trim() === "Edit")`);
    }
    const at = `document.querySelector(".comment-composer[data-kind=${kind}] textarea")`, text = `A long ${kind}`;
    await until(() => run(acme.view, `{ const field = ${at}; field.focus(); field.select(); document.execCommand("insertText", false, "${text}"); field.value === "${text}"; }`), `Nothing can be typed: ${kind}`);
    await run(acme.view, "void (window.old = true)");
    await app.ask("menu", "View", "Reload page");
    await until(async () => !await run(acme.view, "window.old").catch(() => true), `The page does not load again: ${kind}`);
    assert.equal(await run(0, `!!document.querySelector(".dialog")`), false, kind);
    await until(async () => (await Promise.all((await drafts(acme).catch(() => [])).map(key => run<string>(acme.view, `localStorage.getItem(${JSON.stringify(key)})`)))).some(kept => kept.includes(text)), `It is not kept: ${kind}`);
  }
});

for (const left of [false, true]) it("keeps a comment that was written some seconds before a crash" + (left ? ", also after a switch to another account" : ""), async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await openField(acme);
  // Chromium writes the first change to the disk by itself after some seconds, and those after it more and more rarely.
  for (const more of ["", " And", " more."]) {
    await write(acme, thought + more);
    if (left && more === " more.") await inMenu(north);
    // The page stores a text after 0.25 s, or up to a second later once it is off the screen, and the app writes to the disk every 5 s.
    await pause(8000);
  }
  app.kill("SIGKILL");
  await app.gone;
  await startAgain();
  await until(async () => (await app.ask<string>("address", await front())).startsWith((left ? north : acme).server.address), "The server is not there");
  if (left) await inMenu(acme);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(acme.server.address), "The other server is not there");
  acme.view = await front();
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), thought + " more.");
});

/** From the screen that says that the session has ended, or that the person signed out. */
async function signInAgain(at: Place) {
  const count = opened.length;
  await press("Sign in");
  await until(() => opened.length > count, "The browser does not open");
  assert.equal((await fetch(await at.person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => await front() === at.view, "The page is not back");
  opened = [];
}
async function signOutInSettings() {
  await app.ask("show", "servers");
  const name = new URL(acme.server.address).host, find = `[...document.querySelectorAll("section")].find(section => section.innerText.includes(${JSON.stringify(name)}))?.querySelector("[aria-label^='Sign out of']")`;
  await until(() => run(0, `!!(${find})`), "Settings does not offer to sign out");
  await run(0, `void ${find}.click()`);
  await press("Sign out");
}

for (const way of ["in Settings", "in the page", "without a page"]) it(`takes a comment that is being written from this computer after a sign-out ${way}`, async () => {
  const { slug } = await publish(acme, "Being discussed");
  await run(acme.view, `{ localStorage.setItem("reslope:theme", "dark"); localStorage.setItem("reslope:pins", "[]"); }`);
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  if (way === "in the page") await run(acme.view, `void fetch("/api/v1/auth/logout", { method: "POST" }).then(() => location.assign("/"))`);
  else {
    await go(north, "/");
    if (way === "without a page") {
      // Only the page on the screen opens at the start.
      await restart(false);
      await until(async () => (await app.ask<string>("address", await front())).startsWith(north.server.address), "The server is not there");
      north.view = await front();
      await sees(north, "#feed-results");
    }
    await signOutInSettings();
    await until(() => run(0, `document.body.innerText.includes("Signed out")`), "It does not sign out");
    await pause(1000);
    await app.ask("show", null);
    await inMenu(acme);
  }
  await says("Signed out of");
  if (way === "without a page") acme.view = north.view + 1;
  else await until(async () => !(await stored(acme)).some(key => !key.startsWith("reslope:") || key === "reslope:pins"), "Something of the person stays");
  await signInAgain(acme);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), "");
  assert.deepEqual([await drafts(acme), await run(acme.view, `localStorage.getItem("reslope:theme")`)], [[], way === "without a page" ? null : "dark"]);
});

const question = () => run<string | null>(0, `document.querySelector(".dialog")?.innerText ?? null`);
/** Does what "Sign out" in the interface does: see desktop/switch-account.ts of apps/web. */
async function signOutInPage() {
  await until(() => run(acme.view, `!!document.querySelector("#feed-filters")`), "The page is not there");
  await run(acme.view, `void location.assign("/api/desktop/sign-out")`);
}

it("asks about the account whose page wants to sign out, also right after a switch", async () => {
  await go(acme, "/");
  const state = await run<{ servers: { address: string; current: boolean }[] }>(0, "reslope.state()"), theirs = new URL(north.server.address).host;
  const strip = () => run<string>(0, `document.querySelector(".switch").innerText`), before = await strip();
  // The page comes to the screen a moment before the app's own view hears of it.
  await app.ask("sendOldState", { ...state, servers: state.servers.map(server => ({ ...server, current: server.address.includes(theirs) })) });
  await until(async () => await strip() !== before, "The app still names the other account");
  await signOutInPage();
  await until(question, "The app does not ask");
  const asked = String(await question());
  await press("Cancel");
  assert(asked.includes(new URL(acme.server.address).host) && !asked.includes(theirs), asked);
});

it("asks before a sign-out in the page, because it deletes a comment that is being written", async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  await go(acme, "/");
  async function signOut() {
    await signOutInPage();
    await until(question, "The app does not ask");
  }
  for (const no of ["Cancel", "Escape"]) {
    await signOut();
    assert.match(String(await question()), /^Sign out of .+\?[^]*Unsent comments, pins and folders kept here are deleted\./);
    assert.equal(await run(0, "document.activeElement.innerText"), "Cancel");
    if (no === "Cancel") await press("Cancel");
    else await app.ask("key", 0, "Escape", []);
    await until(async () => !await question(), "The question stays: " + no);
    await pause(500);
    assert.deepEqual([await front(), await app.ask("address", acme.view), (await drafts(acme)).length], [acme.view, acme.server.address + "/", 1], no);
  }
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), thought);
  await go(acme, "/");
  await signOut();
  await press("Sign out");
  await until(() => run(0, `document.body.innerText.includes("Signed out of")`), "It does not sign out");
  await until(async () => !(await drafts(acme)).length, "The draft stays");
  await signInAgain(acme);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), "");
});

/** The files of the pages' storage that have these words, as they are or with two bytes for a letter. Chromium replaces a file at any time. If one is gone before it is read, all are looked at anew, because its words can be in the next one. */
function filesWith(words: string, tries = 5): string[] {
  try {
    return readdirSync(join(profile, "Partitions"), { recursive: true, withFileTypes: true }).filter(file => file.isFile())
      .map(file => join(file.parentPath, file.name)).filter(path => (text => text.includes(words) || text.includes(Buffer.from(words, "utf16le")))(readFileSync(path)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || tries < 2) throw error;
    return filesWith(words, tries - 1);
  }
}

it("leaves nothing of a signed-out person in a file after the next start, also when the storage could not be cleared", async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  await go(north, "/");
  await restart(false);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(north.server.address), "The server is not there");
  await app.ask("keepWork");
  await signOutInSettings();
  await until(() => run(0, `document.body.innerText.includes("Signed out")`), "It does not sign out");
  await pause(1000);
  app.kill("SIGTERM");
  await app.gone;
  assert.ok(filesWith(thought).length, "The test does not find the words where they still are");
  await startAgain();
  assert.deepEqual(filesWith(thought), []);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(north.server.address), "The server is not there");
  north.view = await front();
  await sees(north, "#feed-results");
  await inMenu(acme);
  await says("Signed out of");
  acme.view = north.view + 1;
  await signInAgain(acme);
  // The view is in front before its initial navigation has finished.
  await atHome(acme);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), "");
});

it("clears again before the next sign-in what the sign-out could not clear", async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  await go(north, "/");
  // Without a page of the account, the app clears the storage itself.
  await restart(false);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(north.server.address), "The server is not there");
  north.view = await front();
  await app.ask("keepWork");
  await signOutInSettings();
  await until(() => run(0, `document.body.innerText.includes("Signed out")`), "It does not sign out");
  await pause(1000);
  await app.ask("keepWork", false);
  await app.ask("show", null);
  await inMenu(acme);
  await says("Signed out of");
  acme.view = north.view + 1;
  await signInAgain(acme);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), "");
});

it("takes the comment away also when its page hangs at the sign-out and wakes up later", async () => {
  const { slug } = await publish(acme, "Being discussed");
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  await go(north, "/");
  // It goes to another page as soon as it wakes up, and a page that goes stores its drafts.
  await run(acme.view, `void setTimeout(() => { for (const end = Date.now() + 3000; Date.now() < end;); location.assign("/?scope=public"); }, 50)`);
  await pause(100);
  await signOutInSettings();
  await pause(4000);
  await app.ask("show", null);
  await inMenu(acme);
  await says("Signed out of");
  await signInAgain(acme);
  await go(acme, "/");
  assert.deepEqual(await drafts(acme), []);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), "");
});

it("gives a comment back to the same person after the session has ended, and never to another one", async () => {
  const { slug } = await publish(acme, "Being discussed"), { person } = await personAt(acme.server, "collaborator");
  await acme.ask(`/artifacts/${slug}/main-sharing`, json({ action: "custom", policy: { audience: "login", comments: true } }, "PUT"));
  await go(acme, "/s/" + slug);
  await openField(acme);
  await write(acme, thought);
  await until(async () => (await drafts(acme)).length, "The draft is not stored");
  for (const { id } of await acme.person.connections()) await acme.person.disconnect(id);
  await run(acme.view, `void location.reload()`);
  await says("again");
  await signInAgain(acme);
  await go(acme, "/s/" + slug);
  assert.equal(await openField(acme), thought);
  const [key] = await drafts(acme), text = await run(acme.view, `localStorage.getItem(${JSON.stringify(key)})`);

  // Another account has a place of its own, and even there the text would not be theirs.
  const before = opened.length;
  await app.ask("show", "servers");
  const { host } = new URL(acme.server.address);
  await run(0, `void [...document.querySelectorAll("button")].find(button => (button.ariaLabel ?? button.innerText).includes("Add account on ${host}")).click()`);
  await until(() => opened.length > before, "The browser does not open");
  assert.equal((await fetch(await person.approve(opened.at(-1)!))).status, 200);
  await press("Open Reslope");
  await until(async () => ![0, acme.view, north.view].includes(await front()), "The other account is not there");
  const other = { ...acme, view: await front() };
  const visit = async () => {
    await app.ask("load", other.view, `${acme.server.address}/s/${slug}`);
    await until(() => run(other.view, `!!document.querySelector(".fs-viewer")`).catch(() => false), "The page does not open");
    return openField(other);
  };
  assert.equal(await visit(), "");
  assert.deepEqual(await drafts(other), []);
  await run(other.view, `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(text)})`);
  await app.ask("load", other.view, acme.server.address + "/");
  await until(() => run(other.view, `!!document.querySelector("#feed-results")`).catch(() => false), "The library does not open");
  assert.equal(await visit(), "");
});

const drawing = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>`;
const publishDrawn = (at: Place, title: string, color: string): Promise<{ slug: string; versionId: string }> => at.ask("/artifacts", json({ mode: "folder", title, files: [
  { path: "index.html", content: `<title>${title}</title><h1>${title}</h1>` }, { path: "icon.svg", content: drawing(color) }, { path: "reslope.json", content: JSON.stringify({ icon: "icon.svg" }) }] }));
/** What a page of the interface gets to see at this address: the size of the picture and the colour in its middle, or nothing. */
const picture = async (view: number, { slug, versionId }: { slug: string; versionId: string }) => {
  let seen: string | false = false;
  // A page that goes away meanwhile never answers.
  await until(async () => (seen = await Promise.race([look(view, slug, versionId).catch(() => false as const), pause(1500, false as const)])), "The page does not say what it sees", 15_000);
  return seen;
};
const look = (view: number, slug: string, versionId: string) => run<string>(view, `new Promise(done => {
  const image = new Image();
  image.onerror = () => done("nothing");
  image.onload = () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }), paper = canvas.getContext("2d");
    paper.drawImage(image, 64, 64, 1, 1, 0, 0, 1, 1);
    done(image.naturalWidth + " " + paper.getImageData(0, 0, 1, 1).data.join());
  };
  image.src = "/api/icons/${slug}?v=${versionId}";
})`);
const red = "128 255,0,0,255", blue = "128 0,0,255,255";
const askedFor = ({ server }: Pick<Place, "server">, { slug }: { slug: string }) => server.calls.filter(({ path }) => path === "/api/icons/" + slug).map(({ status }) => status);

it("draws the icon of an artifact, and keeps the two servers apart", async () => {
  const [mine, theirs] = [await publishDrawn(acme, "Drawn", "red"), await publishDrawn(north, "Drawn", "blue")];
  await go(acme, "/");
  await go(north, "/");
  assert.deepEqual([await picture(acme.view, mine), await picture(north.view, theirs)], [red, blue]);
  // Neither server knows the artifact of the other one, and nothing from one comes out of what the app keeps for the other.
  assert.deepEqual([await picture(north.view, mine), await picture(acme.view, theirs)], ["nothing", "nothing"]);
  assert.deepEqual([askedFor(acme, mine), askedFor(north, mine)], [[200], [404]]);
});

it("asks again for an icon with each account and after a sign-out, and takes nothing from what another sign-in has left", async () => {
  const icon = await publishDrawn(acme, "Drawn", "red");
  await acme.ask(`/artifacts/${icon.slug}/main-sharing`, json({ action: "custom", policy: { audience: "login", comments: true } }, "PUT"));
  await go(acme, "/");
  assert.deepEqual([await picture(acme.view, icon), await picture(acme.view, icon), askedFor(acme, icon)], [red, red, [200]]);
  const colleague = await addColleague();
  assert.deepEqual([await picture(colleague.view, icon), askedFor(acme, icon)], [red, [200, 200]]);
  await go(acme, "/");
  await signOutInPage();
  await until(question, "The app does not ask");
  await press("Sign out");
  await until(() => run(0, `document.body.innerText.includes("Signed out of")`), "It does not sign out");
  await acme.ask("/artifacts/" + icon.slug, { method: "DELETE" });
  // Signing out of one account must leave the other account’s cache alone.
  assert.deepEqual([await picture(colleague.view, icon), askedFor(acme, icon)], [red, [200, 200]]);
  await signInAgain(acme);
  await go(acme, "/");
  assert.deepEqual([await picture(acme.view, icon), askedFor(acme, icon)], ["nothing", [200, 200, 404]]);
});

const PINNED = "reslope:pinned-folders";
/** The pinned part of a sidebar as a person sees it: each row with the colour of its icon, or its letter. */
const pinnedIn = (view: number) => run<string[]>(view, `[...document.querySelectorAll("#feed-pins .ds-nav-item")].map(row => {
  const image = row.querySelector("img"), paper = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
  if (image?.naturalWidth) paper.drawImage(image, image.naturalWidth / 2, image.naturalHeight / 2, 1, 1, 0, 0, 1, 1);
  const color = [...paper.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
  return row.textContent.slice(row.querySelector(".artifact-icon")?.textContent.length ?? 0).trim() + ": " + (image ? color : row.querySelector("[data-fallback]")?.innerText.trim() ?? "collection");
})`).catch(() => ["no answer"]);
async function pins(view: number, ...wanted: string[]) {
  let seen: string[] = [];
  await until(async () => String(seen = await pinnedIn(view)) === String(wanted), `The sidebar does not have [${wanted}]`, 15_000).catch(error => { throw new Error(`It has [${seen}]. ${error.message}`); });
}
/** The people of the test server have pins from the start. */
const noPins = async (...people: Pick<Place, "ask">[]) => {
  for (const { ask } of people) for (const { slug } of (await ask("/feed")).pinnedSites) await ask("/me/pins/" + slug, { method: "DELETE" });
};
const pin = ({ ask }: Pick<Place, "ask">, { slug }: { slug: string }) => ask("/me/pins/" + slug, { method: "PUT" });
/** Loads a page of the first server without a script in the page before it, which might never answer. */
const load = (view: number, path: string) => app.ask("load", view, acme.server.address + path);
/** Makes a collection, and pins it with its menu. */
async function pinCollection(at: Pick<Place, "ask" | "view">, name: string) {
  await at.ask("/me/folders", json({ name }));
  await load(at.view, "/?scope=collections");
  const row = `[...document.querySelectorAll("[data-collection-id]")].find(row => row.innerText.includes(${JSON.stringify(name)}))`;
  await click(at.view, row + `?.querySelector("button")`);
  await click(at.view, `[...document.querySelectorAll("[role=menuitem]")].find(item => item.innerText.trim() === "Pin to sidebar")`);
  await until(() => run(at.view, `document.querySelector("#feed-pins")?.innerText.includes(${JSON.stringify(name)})`), "The collection is not in the sidebar");
}
const pinnedIds = (view: number) => run<string | null>(view, `localStorage.getItem("${PINNED}")`);

it("has the pins of each server beside its own library, also for artifacts with the same address there", async () => {
  const [mine, theirs] = [await publishDrawn(acme, "Red here", "red"), await publishDrawn(north, "Blue there", "blue")];
  await noPins(acme, north);
  await Promise.all([pin(acme, mine), pin(north, theirs)]);
  // A server chooses the address itself, so the other one answers for an artifact with the address of the first.
  const same = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(theirs.slug, mine.slug)), feed = same(await north.ask("/feed"));
  const icon = Buffer.from(await (await fetch(`${north.server.address}/api/icons/${theirs.slug}?v=${theirs.versionId}`, { headers: { cookie: "reslope_session=" + north.person.session() } })).arrayBuffer());
  assert.ok(icon.length > 60);
  north.server.answerInstead((path, response) => {
    if (path === "/api/v1/feed") return !!response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(feed));
    return path === "/api/icons/" + mine.slug && !!response.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable" }).end(icon);
  });
  await go(acme, "/");
  await pinCollection(acme, "Only on Acme");
  await go(north, "/");
  await pins(north.view, "Blue there: 0,0,255");
  assert.equal(await pinnedIds(north.view), null);
  await go(acme, "/");
  await pins(acme.view, "Red here: 255,0,0", "Only on Acme: collection");
  for (const [at, title] of [[acme, "Red here"], [north, ""]] as const) {
    await inMenu(at);
    await until(async () => await front() === at.view, "The server is not in front");
    const before = at.server.calls.length;
    await click(at.view, `document.querySelector("[data-pinned-artifact]")`);
    await until(async () => await app.ask("address", at.view) === `${at.server.address}/s/${mine.slug}`, "The pin does not open its own artifact");
    if (title) await showsIn(at, "/s/" + mine.slug, title);
    await until(() => at.server.calls.slice(before).some(({ path }) => path === "/api/v1/artifacts/" + mine.slug), "The page does not ask its own server");
  }
  north.server.answerInstead(null);
  assert.deepEqual(opened, []);
});

it("shows nothing of the account before, also when its page is still waiting for an answer", async () => {
  const [mine, theirs] = [await publishDrawn(acme, "Of the owner", "red"), await publishDrawn(north, "On the other server", "blue")];
  await noPins(acme, north);
  await Promise.all([pin(acme, mine), pin(north, theirs)]);
  await go(acme, "/");
  await pinCollection(acme, "Secret plans");
  await pins(acme.view, "Of the owner: 255,0,0", "Secret plans: collection");
  assert.match((await pinnedIds(acme.view))!, /^\{"[0-9a-f]{64}":\["[^"]+"\]\}$/, "More than ids is stored");
  await go(north, "/");
  await pins(north.view, "On the other server: 0,0,255");

  // A switch, while the first page still loads.
  acme.server.delay("/api/v1/feed", 2500);
  await inMenu(acme);
  await load(acme.view, "/?scope=owned");
  await inMenu(north);
  // Only the app's own loading screen may precede the new server. Never wait past the previous account.
  await until(async () => {
    const view = await front();
    if (view === 0) {
      assert.doesNotMatch(await run<string>(0, "document.body.innerText"), /Of the owner|Secret plans/);
      return false;
    }
    assert.equal(view, north.view);
    return true;
  }, "The other server did not come to the front");
  for (let n = 0; n < 12; n++) {
    assert.deepEqual([await front(), await pinnedIn(north.view)], [north.view, ["On the other server: 0,0,255"]]);
    await pause(300);
  }
  // A sign-out, while it loads again.
  await inMenu(acme);
  await load(acme.view, "/");
  await pause(300);
  await signOutInSettings();
  await app.ask("show", null);
  await inMenu(acme);
  await says("Signed out of");
  await pause(3000);
  assert.doesNotMatch(await run<string>(0, "document.body.innerText"), /Of the owner|Secret plans/);
  acme.server.delay(null);

  // The same person has the pins of the server again, and no collection from before.
  await signInAgain(acme);
  await go(acme, "/");
  await pins(acme.view, "Of the owner: 255,0,0");
  assert.equal(await pinnedIds(acme.view), null);
});

it("keeps pinned collections for the same person when the session has ended", async () => {
  await noPins(acme);
  await go(acme, "/");
  await pinCollection(acme, "Kept");
  for (const { id } of await acme.person.connections()) await acme.person.disconnect(id);
  await load(acme.view, "/");
  await says("again");
  await signInAgain(acme);
  await go(acme, "/");
  await pins(acme.view, "Kept: collection");
});

it("gives pinned collections to no other account, and to nobody after the account was removed", async () => {
  await go(acme, "/");
  await pinCollection(acme, "Mine alone");
  // Another account on the same server has neither the ids nor the names.
  const colleague = await addColleague();
  await until(() => run(colleague.view, `!!document.querySelector("#feed-collections")`).catch(() => false), "The library does not open");
  assert.deepEqual([(await pinnedIn(colleague.view)).filter(row => row.includes("Mine")), await pinnedIds(colleague.view)], [[], null]);

  await app.ask("show", "servers");
  const { user } = await acme.ask("/auth/me"), host = new URL(acme.server.address).host;
  const remove = `[...document.querySelectorAll("[aria-label^='Remove ']")].find(button => button.ariaLabel.includes(${JSON.stringify(user.email)}) && button.closest("section").innerText.includes("${host}"))`;
  await until(() => run(0, `!!(${remove})`), "Settings does not offer to remove the account");
  await run(0, `void ${remove}.click()`);
  await press("Remove");
  await until(() => run(0, `!(${remove})`), "The account is still there");
  await app.ask("show", null);
  opened = [];
  // With a browser of its own: a new sign-in ends the session that these tests use.
  const again = await addAccount((await personAt(acme.server, "owner")).person);
  await until(() => run(again, `!!document.querySelector("#feed-collections")`).catch(() => false), "The library does not open");
  assert.deepEqual([(await pinnedIn(again)).filter(row => row.includes("Mine")), await pinnedIds(again)], [[], null]);
});

it("takes a pin and its icon away when the access has ended", async () => {
  const shared = await publishDrawn(acme, "Shared for now", "red"), change = (policy: object) => acme.ask(`/artifacts/${shared.slug}/main-sharing`, json({ action: "custom", policy }, "PUT"));
  await change({ audience: "login", comments: true });
  // With a session of its own, because adding the account ended the one that it began with.
  const { view } = await addColleague(), colleague = { ...await personAt(acme.server, "collaborator"), view };
  await noPins(colleague);
  await pin(colleague, shared);
  await load(colleague.view, "/");
  await pins(colleague.view, "Shared for now: 255,0,0");
  await change({ audience: "private", comments: true });
  await run(colleague.view, `void dispatchEvent(new Event("reslope:library-changed"))`);
  await pins(colleague.view);
  for (const path of ["/account", "/?scope=pinned", "/"]) {
    await load(colleague.view, path);
    await pause(700);
    await until(() => run(colleague.view, `!!document.querySelector("#feed-collections")`).catch(() => false), "The page does not open: " + path);
    assert.deepEqual([await run(colleague.view, `document.querySelectorAll("img[src*='${shared.slug}']").length`), await run(colleague.view, `document.body.innerText.includes("Shared for now")`)], [0, false], path);
  }
});

it("shows letters for a server that knows no icons, and asks it for none", async () => {
  const drawn = await publishDrawn(acme, "Zebra", "red");
  await noPins(acme);
  await pin(acme, drawn);
  const without = (value: unknown) => JSON.stringify(value, (key, part) => key === "iconVersion" ? undefined : key === "features" ? part.filter((name: string) => name !== "template-library") : part);
  const [feed, instance] = await Promise.all(["/feed", "/instance"].map(path => acme.ask(path)));
  acme.server.answerInstead((path, response) => {
    const old = { "/api/v1/feed": feed, "/api/v1/instance": instance }[path];
    return !!old && !!response.writeHead(200, { "content-type": "application/json" }).end(without(old));
  });
  await restart(false);
  await inMenu(acme);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(acme.server.address), "The server is not there");
  const view = await front(), before = acme.server.calls.length;
  await load(view, "/");
  await pins(view, "Zebra: Z");
  await until(() => run(view, `!!document.querySelector("#feed-inbox")`), "The inbox is not in the sidebar");
  await pause(500);
  acme.server.answerInstead(null);
  assert.deepEqual(acme.server.calls.slice(before).filter(({ path }) => path.startsWith("/api/icons")), []);
  assert.equal(await run(view, `!!document.querySelector("#feed-templates")`), false);
});

it("starts without a server and shows none of its pins until it answers", async () => {
  const drawn = await publishDrawn(acme, "Not without the server", "red");
  await noPins(acme);
  await pin(acme, drawn);
  await go(acme, "/");
  await pins(acme.view, "Not without the server: 255,0,0");
  await acme.server.reachable(false);
  await restart(false);
  await until(async () => /offline|reach|connect/i.test(await run<string>(0, "document.body.innerText")), "The app does not say it");
  assert.doesNotMatch(await run<string>(0, "document.body.innerText"), /Not without the server/);
  await acme.server.reachable(true);
  await until(async () => (await app.ask<string>("address", await front())).startsWith(acme.server.address), "The page does not come back", 40_000);
  await pins(await front(), "Not without the server: 255,0,0");
});

it("opens each place of the sidebar inside the app", async () => {
  await go(acme, "/");
  const title = (words: string) => until(() => run(acme.view, `document.querySelector("#main h1")?.innerText.startsWith(${JSON.stringify(words)})`).catch(() => false), "The page is not " + words);
  const row = (id: string) => click(acme.view, `document.querySelector("#${id}")`), at = async (path: string) => assert.equal(await app.ask("address", acme.view), acme.server.address + path);
  await row("feed-collections");
  await title("Collections");
  await at("/?scope=collections");
  await row("feed-scope-feed");
  await title("All artifacts");
  await at("/");
  await row("feed-templates");
  await title("Templates");
  await at("/#templates");
  await row("feed-inbox");
  await title("Inbox");
  await at("/inbox");
  await click(acme.view, `document.querySelector("#feed-filters a[href='/account']")`);
  await title("Settings");
  await at("/account");
  // From another page.
  await row("feed-templates");
  await title("Templates");
  assert.deepEqual([opened, acme.server.strays, await run(acme.view, `document.querySelectorAll(".app-brand, [aria-controls=feed-filters]").length`)], [[], [], 0]);
});

it("has the server on the sidebar and the library in the whole window, and an artifact below its one bar", async () => {
  interface At { view: number; x: number; y: number; width: number; height: number }
  const places = () => app.ask<At[]>("places"), { slug } = await publish(acme, "Harbor");
  await go(acme, "/");
  await app.ask("size", 1200, 800);
  const settles = async (what: string, ready: (page: At, own: At, order: number[]) => boolean) => {
    let seen: At[] = [];
    await until(async () => { seen = await places(); return ready(seen.find(({ view }) => view === acme.view)!, seen.find(({ view }) => !view)!, seen.map(({ view }) => view)); }, what).catch(error => { throw new Error(`${error.message}. The views: ${JSON.stringify(seen)}`); });
  };
  const place = () => run<string>(acme.view, "document.documentElement.dataset.place");
  const open = () => settles("The server is not on the open sidebar", (page, own, order) => page.y === 0 && page.width > 1100 && own.width === 243 && own.height === 84 && order.at(-1) === 0);
  await open();
  assert.equal(await place(), "top");
  // The rows of the app end where the page's sidebar has its next one, and at its edge.
  assert.deepEqual(await run(acme.view, `(side => [side.getBoundingClientRect().top, side.getBoundingClientRect().right >= 243, document.querySelector("#feed-filters input").getBoundingClientRect().top >= 84])(document.querySelector("#feed-filters"))`), [0, true, true]);
  // The button is off until the new page has said how its sidebar is.
  await strips("sidebar");
  for (let n = 0; n < 3; n++) {
    await inStrip("sidebar");
    await settles("The page's bar does not have the button", (page, own, order) => page.y === 0 && own.width <= (process.platform === "darwin" ? 124 : 112) && own.height === 44 && order.at(-1) === 0);
    // The bar of the page leaves the button free.
    const { width } = (await places()).find(({ view }) => !view)!;
    assert.ok(await run<number>(acme.view, `Math.min(...[...document.querySelectorAll(".app-head :is(h1, a, button)")].filter(part => part.checkVisibility()).map(part => part.getBoundingClientRect().left))`) >= width);
    await inStrip("sidebar");
    await open();
  }

  await go(acme, "/s/" + slug);
  await settles("The artifact is not below its bar", (page, own) => page.y === 44 && own.width === page.width);
  await strips(...all);
  assert.deepEqual([await place(), await run(acme.view, `[...document.querySelectorAll(".app-head, .reader-bar")].filter(part => part.checkVisibility()).length`)], ["below", 0]);
  await inStrip("full");
  await settles("The artifact does not have the window", (page, _own, order) => page.y === 0 && order.at(-1) === acme.view);
  await app.ask("key", acme.view, "Escape", []);
  await settles("The bar does not come back", page => page.y === 44);
  await inStrip("back");
  await atHome(acme);
  await open();
});

it("keeps the field for a search near the top of the sidebar in every window, with its shortcut, the text and the keyboard", async () => {
  await go(acme, "/");
  const field = `document.querySelector("#feed-filters input[aria-label='Search artifacts']")`, modifier = process.platform === "darwin" ? "meta" : "control";
  const only = async () => assert.deepEqual(await run(acme.view, `[document.querySelectorAll("input[aria-label='Search artifacts']").length, [...document.querySelectorAll("button")].filter(({ innerText, ariaLabel }) => /^Search/.test(ariaLabel ?? innerText.trim())).length, document.querySelectorAll(".app-side-tools, .app-search, .app-brand, [aria-controls=feed-filters], #feed-filters [aria-label=Account]").length]`), [1, 0, 0]);
  const top = () => run<number | null>(acme.view, `(field => field?.closest("[inert]") ? null : Math.round(field.getBoundingClientRect().top))(${field})`);
  const typed = () => run<[string, boolean, number, number]>(acme.view, `(field => [field.value, document.activeElement === field, field.selectionStart, field.selectionEnd])(${field})`);
  const sidebar = async (open: boolean) => {
    await until(() => run(acme.view, `document.querySelector("#feed-filters").inert === ${!open}`), `The sidebar is not ${open ? "open" : "closed"}`);
    await until(() => run(0, `document.querySelector("#sidebar:enabled")?.ariaPressed === "${open}" && !document.documentElement.dataset.slide`), "The strip did not follow the sidebar");
  };
  const find = async () => { await app.ask("focus", acme.view); await app.ask("key", acme.view, "K", [modifier]); };
  const inField = () => until(async () => (await typed())[1], "The field does not have the keyboard");
  for (const [width, height] of [[1200, 800], [900, 520], [480, 360]]) {
    await app.ask("size", width, height);
    await until(() => run(acme.view, `Math.abs(innerWidth - ${width}) < 40`), "The page does not have the size");
    await run(acme.view, "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
    await only();
    for (const open of [true, false]) {
      if (await run(acme.view, `document.querySelector("#feed-filters").inert`) === open) await inStrip("sidebar");
      await sidebar(open);
      await run(acme.view, "document.activeElement.blur()");
      await find();
      await sidebar(true);
      await inField();
      await until(async () => { const y = await top(); return y !== null && y >= 84 && y < 110; }, "The field is not right below the rows of the app");
      await only();
      await app.ask("key", acme.view, "Escape", []);
      // Escape closes the drawer asynchronously. A second toggle would open it again.
      await sidebar(width === 1200);
    }
  }

  // Text and the keyboard's place, from narrow to wide and back.
  await find();
  await sidebar(true);
  await inField();
  await run(acme.view, `void document.execCommand("insertText", false, "harbor lights")`);
  await until(async () => new URL(await app.ask<string>("address", acme.view)).search === "?q=harbor+lights", "It does not search");
  await run(acme.view, `${field}.setSelectionRange(3, 6)`);
  const was = await typed(), resize = async (width: number) => {
    await app.ask("size", width, 700);
    await until(() => run(acme.view, `Math.abs(innerWidth - ${width}) < 40`), "The page does not have the size");
    await pause(500);
  };
  assert.deepEqual(was, ["harbor lights", true, 3, 6]);
  await resize(1200);
  assert.deepEqual(await typed(), was);
  for (const width of [480, 1200]) {
    await resize(width);
    await sidebar(true);
    assert.deepEqual(await typed(), was);
  }
  // It closes for a person who is not typing.
  await run(acme.view, "document.activeElement.blur()");
  await resize(480);
  await sidebar(false);
  assert.equal((await typed())[0], "harbor lights");
  await only();
});

it("keeps a typed title when the same account signs in again", async () => {
  const { slug } = await publish(acme, "Original title");
  await go(acme, "/s/" + slug);
  await typeNewTitle(acme);
  for (const { id } of await acme.person.connections()) await acme.person.disconnect(id);
  await run(acme.view, 'void fetch("/api/v1/auth/me").catch(() => {})');
  await says("Sign in to Reslope again");
  await signInAgain(acme);
  assert.equal(await run(acme.view, 'document.querySelector(".reader-title-input")?.value'), "New title");
});
