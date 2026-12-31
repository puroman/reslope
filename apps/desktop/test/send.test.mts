/** Send and Get, with two real servers: one stands behind the library on this computer, and the other is the one that a person signs in to. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { build } from "../build.mjs";
import { openApp, type App } from "../parts/open-app.mts";
import { pretend } from "./local-programs.mts";
import { startReslope } from "./reslope.mts";

type Server = Awaited<ReturnType<typeof startReslope>>;
const name = process.platform === "darwin" ? "This Mac" : "This computer";
let mine: Server, acme: Server, profile = "", app: App, opened: string[] = [];
/** Asks a server as its owner, without the app. */
const asOwner = async (server: Server) => {
  const person = server.browser("owner");
  await person.signIn();
  const cookie = "reslope_session=" + person.session();
  const ask = ((path: string, init?: RequestInit) => fetch(server.address + path, { ...init, headers: { ...init?.headers as Record<string, string>, cookie, origin: server.address } })) as typeof fetch;
  const { user } = await (await ask("/api/v1/auth/me")).json();
  return { ask, cookie, id: user.id as string, person };
};
let library: Awaited<ReturnType<typeof asOwner>>, there: Awaited<ReturnType<typeof asOwner>>;

before(async () => {
  await build();
  const { status, stderr } = spawnSync(process.execPath, ["run", "build"], { cwd: join(import.meta.dirname, "../../api"), encoding: "utf8" });
  assert.equal(status, 0, stderr);
  [mine, acme] = await Promise.all([startReslope(), startReslope()]);
  [library, there] = await Promise.all([asOwner(mine), asOwner(acme)]);
});
after(async () => { await Promise.all([mine?.stop(), acme?.stop()]); });
beforeEach(() => {
  profile = realpathSync(mkdtempSync("/tmp/reslope-"));
  pretend(join(profile, "parts"));
  writeFileSync(join(profile, "parts/upstream"), JSON.stringify({ address: mine.address, cookie: library.cookie, id: library.id }));
});
afterEach(async () => {
  acme.answerInstead(null);
  app?.kill("SIGKILL");
  await app?.gone;
  rmSync(profile, { recursive: true, force: true });
  assert.deepEqual(app?.faults ?? [], []);
});

/** Asks again after two seconds. A question that comes while one page takes the place of another never gets an answer. */
async function until(ready: () => unknown, what: string, ms = 8000) {
  for (const end = Date.now() + ms; !await Promise.race([ready(), pause(2000, false)]); await pause(50)) if (Date.now() > end) throw new Error(`${what}. The app shows: ${await text()}`);
}
const text = () => app.ask<string>("run", 0, "document.body.innerText").catch(() => "");
const says = (words: string) => until(async () => (await text()).replace(/\s+/g, " ").includes(words), `It does not say “${words}”`);
async function press(label: string) {
  const find = `[...document.querySelectorAll("button:not(:disabled)")].findLast(button => button.checkVisibility() && (button.ariaLabel ?? button.innerText).trim() === ${JSON.stringify(label)})`;
  await until(() => app.ask("run", 0, `!!(${find})`), `There is no button “${label}”`);
  await app.ask("run", 0, `void ${find}.click()`);
}
const dialog = () => app.ask<string | null>("run", 0, `document.querySelector("[role=dialog]")?.innerText ?? null`);
/** The app's own view hears of it a moment after the page has moved. */
const closes = () => until(async () => await dialog() === null, "The window does not close");
async function start() {
  opened = [];
  app = openApp(profile, join(profile, "parts"));
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await until(() => app.ask("ready").catch(() => false), "The app does not start");
}
/** The view of the page of this computer's library, which comes to the front. */
async function openLibrary() {
  await app.ask("menu", "Servers", name);
  let view = 0;
  await until(async () => {
    view = (await app.ask<number[]>("order")).at(-1)!;
    return view && !(await app.ask<string>("address", view)).startsWith(acme.address) && await app.ask("run", view, `!!document.querySelector("#feed-results, .fs-viewer")`).catch(() => false);
  }, "The library is not there");
  return view;
}
async function signIn(server = acme, person = there.person) {
  const before = opened.length;
  await app.ask("menu", "File", "Add server…");
  await until(() => app.ask("run", 0, `!!document.querySelector("#address")`), "There is no field for the address");
  await app.ask("run", 0, `void (document.querySelector("#address").value = ${JSON.stringify(server.address)})`);
  await press("Continue");
  await until(() => opened.length > before, "The browser does not open");
  assert.equal((await fetch(await person.approve(opened.at(-1)!))).status, 200);
  await says("Signed in to Reslope");
  await press("Open Reslope");
  await until(async () => (await app.ask<number[]>("order")).at(-1), "The server is not there");
  return (await app.ask<number[]>("order")).at(-1)!;
}
/** A new artifact in the library on this computer, or more versions of one, also on the other server. */
async function publish(count: number, last?: { slug: string; versionId: string }, { ask } = library) {
  for (let n = 1; n <= count; n++) {
    const answer = await ask(last ? `/api/v1/artifacts/${last.slug}/versions` : "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", title: "Autumn plan", html: `<title>Autumn plan</title><p>${crypto.randomUUID()}</p>`, ...last && { expectedVersion: last.versionId } }) });
    const result = await answer.json();
    assert.ok(answer.ok, JSON.stringify(result));
    last = { slug: result.slug, versionId: result.versionId };
  }
  return last!;
}
const back = (view: number) => until(async () => (await app.ask<number[]>("order")).at(-1) === view, "The page is not back");
/** Once the page is in front, because the app listens to no other one. */
async function askFor(view: number, slug: string) {
  await back(view);
  await app.ask("run", view, `void location.assign("/api/desktop/move?artifact=${slug}")`);
}
const links = () => JSON.parse(readFileSync(join(profile, "library/links.json"), "utf8")) as { link: { here: string; there: string; state: string } }[];
const versionsThere = async (slug: string) => (await (await there.ask(`/api/v1/artifacts/${slug}/versions`)).json()).versions as { id: string; number: number }[];
const linkOf = (here: string) => ({ slug: links().find(({ link }) => link.here === here)!.link.there });
/** Requests of the app that could publish something on the other server. */
const writes = () => acme.calls.filter(({ method, path }) => method === "POST" && /\/(publications|versions|commit)$/.test(path));
/** Lets the first versions through, and gives no answer to the one after them. */
function holdAfter(count: number) {
  let seen = 0;
  acme.answerInstead((path, _response, request) => request.method === "POST" && /\/(publications|versions)$/.test(path) && ++seen > count);
}

it("keeps focus on the selected server for the next arrow key", async () => {
  await start();
  const state = await app.ask<object>("run", 0, "reslope.state()");
  const places = ["Acme", "North", "South"].map(server => ({ id: server, server, account: "maya@example.org", signedIn: true }));
  await app.ask("sendState", { ...state, move: { at: "choose", title: "Plan", versions: 1, places, press: { move: "new" } } }, 100_000);
  await says("Send to Acme");
  await app.ask("focus", 0);
  await app.ask("run", 0, 'document.querySelector(".move input:checked").focus()');
  for (const server of ["North", "South"]) {
    await app.ask("key", 0, "Down", []);
    await says("Send to " + server);
    assert.equal(await app.ask("run", 0, "document.activeElement.value"), server);
  }
});

it("sends an artifact for the first time, later sends only what is new, and opens it there", async () => {
  const plan = await publish(3);
  await start();
  const page = await signIn(), view = await openLibrary();
  await askFor(view, plan.slug);
  await says("Send “Autumn plan” to a server");
  await says("All 3 versions go to Reslope");
  // Only the app's own view is in front, with the page still below it.
  assert.deepEqual((await app.ask<number[]>("order")).slice(-2), [view, 0]);
  assert.equal(await app.ask("run", 0, "document.activeElement.ariaLabel"), "Close");
  assert.equal(writes().length, 0);
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  const [{ link }] = links();
  assert.deepEqual([link.here, link.state], [plan.slug, "same"]);
  assert.equal((await versionsThere(link.there)).length, 3);
  assert.equal((await (await there.ask(`/api/v1/artifacts/${link.there}?view=metadata&controls=reader`)).json()).details.visibility, "private");
  await press("Close");
  await back(view);

  await publish(1, plan);
  await askFor(view, plan.slug);
  await says("1 version from " + name + " is not on Reslope yet.");
  await press("Send 1 version");
  await says("Both have the same newest version.");
  assert.equal((await versionsThere(link.there)).length, 4);
  // The page of the server can hold something that is not finished.
  await app.ask("run", page, `void addEventListener("beforeunload", event => event.preventDefault())`);
  const before = await app.ask("address", page);
  await press("Open on Reslope");
  await says("Leave this page?");
  await press("Cancel");
  await back(page);
  await closes();
  assert.equal(await app.ask("address", page), before);
  await openLibrary();
  await askFor(view, plan.slug);
  await press("Open on Reslope");
  await says("Leave this page?");
  await press("Leave");
  await until(async () => (await app.ask<string>("address", (await app.ask<number[]>("order")).at(-1)!)) === `${acme.address}/s/${link.there}`, "It does not open there");
  await closes();
});

/** What the page in this view has heard about the links, which comes to it later than to the window. */
const knows = (view: number, links: object) => until(async () => isDeepStrictEqual(await app.ask("run", view, "window.reslopeMoves"), links), "The page does not hear of it");
/** Waits for the first element of the page with this selector and text, and presses it. */
async function pressIn(view: number, selector: string, words = "") {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.innerText.replace(/\\s+/g, " ").includes(${JSON.stringify(words)}))`;
  await until(() => app.ask("run", view, `!!(${find})`), `The page has no ${selector} “${words}”`);
  await app.ask("run", view, `void ${find}.click()`);
}

it("tells two servers called Reslope apart in Send, but gives the page only the name", async () => {
  const plan = await publish(1);
  await start();
  await signIn();
  const view = await openLibrary();
  await signIn(mine, library.person);
  await app.ask("menu", "Servers", name);
  await askFor(view, plan.slug);
  await says("Send “Autumn plan” to a server");
  const titles = [acme, mine].map(server => "Reslope · " + new URL(server.address).host);
  assert.deepEqual(await app.ask("run", 0, '[...document.querySelectorAll(".choice b")].map(row => row.textContent)'), titles);
  await press("Send to " + titles[0]);
  await says("Both have the same newest version.");
  await knows(view, { [plan.slug]: { server: "Reslope", state: "same", maySend: true } });
  await press("Send to another server");
  await press("Send to " + titles[1]);
  await says("Both have the same newest version.");
  await press("Close");
  await askFor(view, plan.slug);
  await says("It is on more than one server.");
  assert.deepEqual(await app.ask("run", 0, '[...document.querySelectorAll(".dialog .pick b")].map(row => row.textContent).sort()'), titles.sort());
});

it("shows in the library what is on a server, and opens the window from the menus and from the reader", async () => {
  const plan = await publish(1);
  await start();
  const other = await signIn(), view = await openLibrary();
  const card = `[data-slug="${plan.slug}"]`, word = () => app.ask<string>("run", view, `document.querySelector('${card} .lib-word')?.innerText ?? ""`);
  await pressIn(view, card + " .ds-card-actions button");
  await pressIn(view, "[role=menuitem]", "Send to a server");
  await says("Send “Autumn plan” to a server");
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  await press("Close");
  assert.equal(await word(), "");
  await pressIn(view, card + " .ds-card-actions button");
  await until(() => app.ask("run", view, `document.querySelector("[role=menuitem]")?.innerText.replace(/\\s+/g, " ").trim() === "On Reslope Same on both"`), "The menu does not say where it is");
  // The page gets the server's name and the state, and neither an address nor an account.
  await knows(view, { [plan.slug]: { server: "Reslope", state: "same", maySend: true } });

  await app.ask("run", view, `void location.assign("/s/${plan.slug}")`);
  await until(() => app.ask("run", view, `!!document.querySelector(".fs-viewer")`), "The reader does not open");
  await publish(1, plan);
  // A page that nobody sees does not wait for new versions, so it loads again. The app hears of the version from what the reader asks for.
  await app.ask("run", view, "void location.reload()");
  await until(() => app.ask("run", view, `window.reslopeMoves?.[${JSON.stringify(plan.slug)}]?.state === "not-sent"`), "The page does not hear it", 15_000);
  await until(() => app.ask("run", 0, `document.querySelector(".about")?.innerText === "Changes not sent"`), "The strip does not say it");
  await press("More");
  await pressIn(view, "[role=menuitem]", "On Reslope Changes not sent");
  await says("1 version from " + name + " is not on Reslope yet.");
  // An artifact gets none of it, and the page of the server only what is about its own artifact.
  assert.equal(await app.ask("runInUpload", view, "let seen; try { seen = typeof top.reslopeMoves; } catch { seen = 'refused'; } [typeof window.reslopeMoves, seen].join()"), "undefined,refused");
  await knows(other, { [linkOf(plan.slug).slug]: { server: "Reslope", state: "not-sent", maySend: true } });
  await press("Close");
  await app.ask("run", view, `void location.assign("/")`);
  await until(async () => await word() === "Changes not sent", "The card does not say it");
});

it("keeps the shortcut fallback inside a local library", async () => {
  const { slug } = await publish(1);
  await start();
  const view = await openLibrary();
  const action = process.platform === "darwin" ? "Create Finder shortcut"
    : process.platform === "win32" ? "Create desktop shortcut" : "Create app shortcut";
  await pressIn(view, `[data-slug="${slug}"] .ds-card-actions button`);
  await pressIn(view, "[role=menuitem]", action);
  await pressIn(view, "[role=dialog] button", action);
  await until(() => app.ask("run", view, 'document.body.innerText.includes("pin the artifact in your local library")'), "No local fallback");
  assert.doesNotMatch(await app.ask<string>("run", view, 'document.querySelector("[role=dialog]").innerText'), /browser|bookmark/i);
  assert.deepEqual(opened, []);
});

it("says in the library on this computer that nobody else can open an artifact, and shares as before on a server", async () => {
  const plan = await publish(1), theirs = await publish(1, undefined, there);
  await start();
  const other = await signIn(), view = await openLibrary();
  const words = (page: number, selector: string) => app.ask<string | null>("run", page, `document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
  const shows = (page: number, words: string) => until(() => app.ask("run", page, `document.body.innerText.replace(/\\s+/g, " ").includes(${JSON.stringify(words)})`), `The page does not say “${words}”`);
  const gone = (page: number) => until(async () => await words(page, "[role=dialog]") === null, "The dialog stays");
  const cardMenu = (slug: string) => `[data-slug="${slug}"] .ds-card-actions button`;
  /** Chooses a file, reads who will be able to open it, and leaves. */
  async function upload(page: number, sentence: string) {
    await app.ask("run", page, `{ const files = new DataTransfer(), input = document.querySelector("input[type=file]"); files.items.add(new File(["<title>Plan</title>"], "plan.html")); input.files = files.files; input.dispatchEvent(new Event("change", { bubbles: true })); }`);
    await shows(page, sentence);
    await pressIn(page, "[role=dialog] button", "Cancel");
    await gone(page);
  }
  // Without the pins and the tags of the test's own library.
  const rows = (page: number) => app.ask<string[]>("run", page, `[...document.querySelectorAll("#feed-filters :is(.ds-nav-item:not([data-pinned-artifact]), .ds-nav-fold:not([aria-controls=feed-tags]))")].map(row => row.innerText.split("\\n")[0].trim())`);
  /** Opens More first. */
  async function places(page: number) {
    await pressIn(page, ".ds-nav-fold[aria-controls=feed-places]");
    await until(() => app.ask("run", page, `!!document.querySelector("#feed-scope-owned")`), "More does not open");
    return rows(page);
  }
  assert.deepEqual(await places(view), ["All artifacts", "Collections", "Templates", "Notifications", "More", "Yours", "Recent", "Connect an agent", "Settings"], "nothing can be shared or public here");
  await upload(view, "Only on this computer. Nobody else can open it.");
  await pressIn(view, cardMenu(plan.slug));
  await pressIn(view, "[role=menuitem]", "Share");
  await shows(view, "Nobody else can open it here. Send it to a server to share it.");
  assert.equal(await words(view, "[role=dialog] h2"), "Only on this computer");
  assert.doesNotMatch((await words(view, "body"))!, /Copy link|administrators/);
  await pressIn(view, "[role=dialog] button", "Send to a server");
  await says("Send “Autumn plan” to a server");
  await gone(view);
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  await press("Close");
  // The reader has the same dialog, which now names the server.
  await app.ask("run", view, `void location.assign("/s/${plan.slug}")`);
  await press("Share");
  await shows(view, "Nobody else can open this copy. It is also on Reslope, and you can share it there.");
  assert.equal(await words(view, "[role=dialog] h2"), "Share “Autumn plan”");
  await pressIn(view, "[role=dialog] button", "Share it on Reslope");
  await says("Both have the same newest version.");
  await press("Close");
  await app.ask("run", view, `void location.assign("/account")`);
  await shows(view, "Appearance");
  assert.equal(await words(view, "#new-artifacts"), null);

  // The page of a server, from the same files, is as it was.
  await app.ask("menu", "Servers", "Reslope");
  await back(other);
  assert.deepEqual(await places(other), ["All artifacts", "Collections", "Templates", "Notifications", "More", "Yours", "Shared with you", "Recent", "Public", "Connect an agent", "Settings"]);
  await upload(other, "Only you and administrators will be able to open it.");
  await pressIn(other, cardMenu(theirs.slug));
  await pressIn(other, "[role=menuitem]", "Share");
  await shows(other, "Share “Autumn plan”");
  await shows(other, "Copy link");
  await app.ask("run", other, `void location.assign("/account")`);
  await shows(other, "Who can open them");
});

it("gets an artifact from the page of a server, also when nobody has opened the library yet", async () => {
  const plan = await publish(2, undefined, there);
  await start();
  await signIn();
  // Nothing says Get before there is a library here.
  assert.equal(await app.ask("run", 1, "window.reslopeMoves ?? null"), null);
  await openLibrary();
  app.kill("SIGTERM");
  await app.gone;
  await start();
  await app.ask("menu", "Servers", "Reslope");
  let view = 0;
  await until(async () => {
    view = (await app.ask<number[]>("order")).at(-1)!;
    return view && await app.ask("run", view, `!!document.querySelector("#feed-results") && !!window.reslopeMoves`).catch(() => false);
  }, "The server's page does not hear that there is a library");
  await pressIn(view, `[data-slug="${plan.slug}"] .ds-card-actions button`);
  await app.ask("size", 480, 360);
  await until(() => app.ask("run", 0, "innerWidth <= 480 && innerHeight <= 360"), "The window does not get small");
  await pressIn(view, "[role=menuitem]", "Get to " + name);
  await says("Get “Autumn plan” to " + name);
  await says("You can then open it without internet. A Word, Excel or PowerPoint file opens in another program.");
  await until(async () => await app.ask("run", 0, "document.activeElement.innerText") === "Get to " + name, "The keyboard is not on the button");
  assert.equal(await app.ask("run", 0, `document.querySelector(".move .dialog").scrollTop`), 0, "The window about Get does not begin at its top");
  await app.ask("size", 1200, 800);
  // An uploaded page cannot ask for it. Only the app's own view starts it.
  assert.equal(existsSync(join(profile, "library/links.json")), false);
  await press("Get to " + name);
  await says("The newest version is on " + name + ".");
  const [{ link }] = links();
  assert.equal(link.there, plan.slug);
  await knows(view, { [plan.slug]: { server: "Reslope", state: "same", maySend: true } });
  await press("Open on " + name);
  await until(async () => {
    const front = (await app.ask<number[]>("order")).at(-1)!;
    return front && (await app.ask<string>("address", front)).endsWith("/s/" + link.here);
  }, "The artifact here does not open");
});

it("tells the page of a server nothing any more once its account is signed out", async () => {
  await start();
  const other = await signIn();
  await openLibrary();
  await until(() => app.ask("run", other, "!!window.reslopeMoves"), "The server's page does not hear that there is a library");
  await app.ask("menu", "File", "Add server…");
  await app.ask("key", 0, ",", [process.platform === "darwin" ? "meta" : "control"]);
  await says("Settings");
  await until(() => app.ask("run", 0, `!!document.querySelector("[aria-label^='Sign out of ']")`), "Settings does not offer to sign out");
  await app.ask("run", 0, `document.querySelector("[aria-label^='Sign out of ']").click()`);
  await press("Sign out");
  await until(async () => await app.ask("run", other, "window.reslopeMoves ?? null") === null, "The page still hears it");
});

it("does not open the window above another page when the person has left the one that asked for it", async () => {
  const plan = await publish(1, undefined, there);
  await start();
  await signIn();
  await openLibrary();
  // The next start opens this one, and not the library.
  await app.ask("menu", "Servers", "Reslope");
  await pause(500);
  app.kill("SIGTERM");
  await app.gone;
  await start();
  let view = 0;
  await until(async () => {
    view = (await app.ask<number[]>("order")).at(-1)!;
    return view && await app.ask("run", view, "!!window.reslopeMoves").catch(() => false);
  }, "The server's page does not hear that there is a library");
  await app.ask("slowLooks", true);
  await askFor(view, plan.slug);
  await pause(300);
  await app.ask("menu", "Servers", name);
  await pause(2500);
  assert.equal(await dialog(), null);
});

it("gets the newest version of the server", async () => {
  const plan = await publish(1);
  await start();
  await signIn();
  const view = await openLibrary();
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  const { slug } = linkOf(plan.slug), [{ id }] = await versionsThere(slug);
  await publish(2, { slug, versionId: id }, there);
  await press("Close");
  await askFor(view, plan.slug);
  await says("Reslope has a newer version. Only the newest one comes. Older ones stay on Reslope.");
  await press("Close");
  await until(() => app.ask("run", view, `document.querySelector('[data-slug="${plan.slug}"] .lib-word')?.innerText === "Newer on Reslope"`), "The card does not say it");
  await askFor(view, plan.slug);
  const versionsHere = async () => (await (await library.ask(`/api/v1/artifacts/${plan.slug}/versions`)).json()).versions.length;
  assert.equal(await versionsHere(), 1);
  await press("Get newest version");
  await says("The newest version is on " + name + ".");
  assert.equal(await versionsHere(), 2);
  assert.equal((await versionsThere(slug)).length, 3);
});

it("says on the page of the server that there is a newer version, without a visit to the library", async () => {
  const plan = await publish(1);
  await start();
  const other = await signIn(), view = await openLibrary();
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  await press("Close");
  const { slug } = linkOf(plan.slug), [{ id }] = await versionsThere(slug);
  /** The line under the button More in the reader. */
  const line = async (words: string) => {
    await until(() => app.ask("run", other, `!!document.querySelector(".fs-viewer")`).catch(() => false), "The reader does not open");
    await pressIn(other, "button[aria-label=More]");
    await until(() => app.ask("run", other, `[...document.querySelectorAll("[role=menuitem]")].some(item => item.innerText.replace(/\\s+/g, " ").trim() === ${JSON.stringify(`On ${name} ${words}`)})`), `The menu does not say “${words}”`, 15_000);
  };
  await app.ask("menu", "Servers", "Reslope");
  await back(other);
  await app.ask("run", other, `void location.assign("/s/${slug}")`);
  await line("Same on both");
  // The page is there already.
  acme.answerInstead((path, response) => {
    if (!path.startsWith("/api/v1/artifacts/")) return false;
    response.writeHead(503).end();
    return true;
  });
  await app.ask("focusWindow");
  await until(() => app.ask("run", other, `window.reslopeMoves["${slug}"].unsure`), "The page does not hear that nobody could compare", 15_000);
  acme.answerInstead(null);
  await publish(1, { slug, versionId: id }, there);
  await app.ask("run", other, "void location.reload()");
  await pause(500);
  await line("Newer on Reslope");
});

it("lets the person choose when both sides changed, saves mine before it takes theirs, and opens it", async () => {
  const plan = await publish(1);
  await start();
  await signIn();
  const view = await openLibrary();
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Both have the same newest version.");
  const { slug } = linkOf(plan.slug), count = async (from: typeof library, slug: string) => (await (await from.ask(`/api/v1/artifacts/${slug}/versions`)).json()).versions.length;
  let last = plan;
  for (const choice of ["Keep mine", "Take theirs"]) {
    await press("Close");
    last = await publish(1, last);
    await publish(1, { slug, versionId: (await versionsThere(slug))[0].id }, there);
    await askFor(view, plan.slug);
    await says("It was changed on " + name + " and on Reslope. Which one do you want as the newest on both?");
    await press(choice);
    if (choice === "Keep mine") await says("Both have the same newest version.");
  }
  await says("Your version is saved as “Autumn plan (my version)”, a separate private artifact on " + name + ".");
  assert.deepEqual([await count(library, plan.slug), await count(there, slug)], [4, 4]);
  await press("Open your version");
  const { savedHere } = (links().find(({ link }) => link.here === plan.slug)!.link as { savedHere?: string });
  assert.ok(savedHere);
  await until(async () => (await app.ask<string>("address", view)).endsWith("/s/" + savedHere), "The saved version does not open");
  await closes();
  assert.equal(await count(library, savedHere), 1);
});

it("goes on with its window closed, stops when told to, and goes on from there", async () => {
  const plan = await publish(4);
  await start();
  await signIn();
  const view = await openLibrary();
  holdAfter(2);
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Sending version 3 of 4");
  await app.ask("run", 0, `void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await until(async () => await dialog() === null, "Escape does not close the window");
  await askFor(view, plan.slug);
  await says("Sending version 3 of 4");
  acme.answerInstead(null);
  await press("Stop");
  await says("Stopped. 2 of 4 versions are on Reslope. The next Send goes on from there.");
  await press("Send 2 versions");
  await says("Both have the same newest version.");
  assert.deepEqual((await versionsThere(links()[0].link.there)).map(({ number }) => number), [4, 3, 2, 1]);
});

it("ends a Send with a quit, and goes on only when the person asks for it", async () => {
  const plan = await publish(3);
  await start();
  await signIn();
  const view = await openLibrary();
  holdAfter(1);
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Sending version 2 of 3");
  const began = Date.now();
  app.kill();
  assert.deepEqual(await app.gone, [0, null]);
  assert.ok(Date.now() - began < 5000, "The quit waits for the Send");
  acme.answerInstead(null);
  const before = writes().length;
  await start();
  const next = await openLibrary();
  await askFor(next, plan.slug);
  await says("2 versions from " + name + " are not on Reslope yet.");
  assert.equal(writes().length, before);
  await press("Send 2 versions");
  await says("Both have the same newest version.");
  assert.equal((await versionsThere(links()[0].link.there)).length, 3);
});

it("says what a server refused, that it is not there any more, and that the person is signed out", async () => {
  const plan = await publish(2);
  await start();
  await signIn();
  const view = await openLibrary();
  let seen = 0;
  acme.answerInstead((path, response, request) => {
    if (request.method !== "POST" || !/\/(publications|versions)$/.test(path) || ++seen !== 2) return false;
    request.resume().once("end", () => response.writeHead(413, { "content-type": "application/json" }).end(JSON.stringify({ error: "<b>Too large</b>" })));
    return true;
  });
  await askFor(view, plan.slug);
  await press("Send to Reslope");
  await says("Reslope did not take version 2");
  await says("Version 1 is there. Reslope says: “<b>Too large</b>”");
  acme.answerInstead(null);
  await press("Send again");
  await says("Both have the same newest version.");

  const first = links()[0].link.there;
  assert.ok((await there.ask("/api/v1/artifacts/" + first, { method: "DELETE" })).ok);
  await press("Close");
  await askFor(view, plan.slug);
  await says("It was deleted on Reslope, or you lost access to it.");
  await press("Send as new artifact");
  await says("Both have the same newest version.");
  assert.notEqual(links()[0].link.there, first);
  assert.equal((await versionsThere(links()[0].link.there)).length, 2);
  await press("Close");

  await app.ask("menu", process.platform === "darwin" ? "Reslope" : "File", "Settings…").catch(() => app.ask("show", "servers"));
  await until(() => app.ask("run", 0, `!!document.querySelector("[aria-label^='Sign out of']")`), "Nobody is signed in");
  await app.ask("run", 0, `void document.querySelector("[aria-label^='Sign out of']").click()`);
  await press("Sign out");
  await says("Signed out");
  await app.ask("show", null);
  await publish(1, plan);
  await askFor(view, plan.slug);
  await says("You are signed out of Reslope. This is what was known last.");
  const count = writes().length;
  await press("Sign in to Reslope");
  await says("Finish signing in with your browser");
  assert.equal(writes().length, count);
});

it("opens the window only for the interface, and never for an artifact", async () => {
  const plan = await publish(1);
  await start();
  // Without a server the person first adds one.
  const view = await openLibrary();
  await askFor(view, plan.slug);
  await until(() => app.ask("run", 0, `!!document.querySelector("#address")`), "There is no field for the address");
  await press("Cancel");
  const other = await signIn();
  // On a server's page the name of an artifact here means nothing.
  await askFor(other, plan.slug);
  await says("You cannot open it on Reslope any more");
  await press("Close");

  const theirs = await publish(1, undefined, there);
  /** An uploaded page tries each way to ask for the window about itself. */
  async function tries(page: number, slug: string) {
    await app.ask("run", page, `void location.assign("/s/${slug}")`);
    const frame = (script: string) => app.ask("runInUpload", page, script).then(() => true, () => false);
    await until(() => frame("0"), "The artifact is not there");
    const { origin } = new URL(await app.ask("address", page));
    for (const script of [`top.location.href = "${origin}/api/desktop/move?artifact=${slug}"`, `location.href = "${origin}/api/desktop/move?artifact=${slug}"`, `open("${origin}/api/desktop/move?artifact=${slug}")`]) {
      await frame(`try { ${script}; } catch {} 0`);
      await pause(400);
      assert.equal(await dialog(), null, script);
    }
    return origin;
  }
  await tries(other, theirs.slug);
  await openLibrary();
  const origin = await tries(view, plan.slug);
  // Neither page can call the app or read the links.
  for (const page of [view, other]) assert.deepEqual(await app.ask("run", page, "[typeof window.reslope?.move, typeof window.reslope?.state]"), ["undefined", "undefined"]);
  await askFor(view, "../../x");
  await pause(300);
  assert.equal(await dialog(), null);
  assert.equal(writes().filter(({ headers }) => headers.origin === origin).length, 0);
});

it("opens the library when the file with the links is damaged, and only this window says so", async () => {
  const plan = await publish(1);
  await start();
  await signIn();
  await openLibrary();
  app.kill();
  await app.gone;
  writeFileSync(join(profile, "library/links.json"), "{");
  await start();
  const view = await openLibrary();
  await askFor(view, plan.slug);
  await says("Get and Send do not work now");
  await press(process.platform === "darwin" ? "Show in Finder" : "Show in folder");
  await until(() => app.shown.length, "The file is not shown");
  assert.deepEqual(app.shown, [join(profile, "library/links.json")]);
  assert.equal(readFileSync(join(profile, "library/links.json"), "utf8"), "{");
  rmSync(join(profile, "library/links.json"));
  await press("Try again");
  await says("Send “Autumn plan” to a server");
});
