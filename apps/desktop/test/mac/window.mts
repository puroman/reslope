/**
 * Pictures and a film of the window for what only macOS draws: its material, its round buttons and full screen. For a Mac that nobody works at,
 * because the app comes to the front. The program that starts this needs the permission for screen recording.
 *   RESLOPE_TRANSPORT_TEST_DATABASE_URL=… bun apps/desktop/test/mac/window.mts <empty folder> [dark]
 * At the end the window stays for what a hand has to try, until Enter.
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { build } from "../../build.mjs";
import { openApp } from "../../parts/open-app.mts";
import { pretend } from "../local-programs.mts";
import { startReslope } from "../reslope.mts";

const byHand = `
Look at the pictures
 1 open, 2 closed   The three round buttons are in the middle of the 44 px at the top, and nothing touches them. The sidebar button is in the right corner of the sidebar, and beside the round buttons without one.
 2 hover            The shape under the sidebar button does not touch the green button.
 1 open             The sidebar lets the colours behind the window through, from the top to the bottom, without a line under its first two rows.
 3 light, 4 dark    One bar in the colour of the artifact. The round buttons are easy to see on it.
 5 full             No round buttons over the artifact. In 6 they are back.
 7 large            At 125 % the page's bar leaves the round buttons free.
toggles.mov         Frame by frame: no white, no empty place, nothing twice, in all 20. The sidebar button is there once, and the server's name is never faint.
Try by hand
 - Move the window by the first row of the sidebar, by the page's bar beside its buttons, and by the bar of an artifact.
 - Click twice at the same three places: the window does what System Settings says.
 - Go to another app and back: the material turns grey and comes back, also in the first two rows.
 - Full screen with the green button, there open and close the sidebar and an artifact, and leave full screen.
 - Type in the search field, press Cmd+\\ twice: the text and the keyboard stay.
 - Reduce transparency in System Settings: the sidebar has one solid colour.
`;

const out = resolve(process.argv[2] ?? "window"), dark = process.argv[3] === "dark";
mkdirSync(out, { recursive: true });
await build();
const profile = realpathSync(mkdtempSync("/tmp/reslope-")), server = await startReslope(), person = server.browser("owner");
await person.signIn();
pretend(join(profile, "parts"));
const app = openApp(profile, join(profile, "parts"), "--in-front", ...dark ? ["--dark"] : []);
const run = <T,>(view: number, script: string) => app.ask<T>("run", view, script);
async function until<T>(look: () => Promise<T>, what: string): Promise<T> {
  for (const end = Date.now() + 20_000; Date.now() < end; await pause(50)) {
    const found = await look().catch(() => null);
    if (found) return found;
  }
  throw new Error(what);
}
const press = async (view: number, find: string) => { await until(() => run(view, `!!(${find})`), "Not there: " + find); await run(view, `void (${find}).click()`); };
const named = (label: string) => `[...document.querySelectorAll("button:enabled")].findLast(button => (button.ariaLabel ?? button.innerText).trim() === ${JSON.stringify(label)})`;
const front = async () => (await app.ask<number[]>("order")).at(-1)!;
async function picture(name: string) {
  await pause(900);
  execFileSync("screencapture", ["-x", "-o", "-l" + await app.ask<string>("number"), join(out, name + ".png")]);
}
try {
  await until(() => app.ask("ready"), "The app does not start");
  await app.ask("size", 1280, 860);
  await app.ask("move", 80, 80);
  await app.ask("menu", "File", "Add server…");
  await until(() => run(0, `!!document.querySelector("#address")`), "There is no form");
  await run(0, `void (document.querySelector("#address").value = ${JSON.stringify(server.address)})`);
  await press(0, named("Continue"));
  await fetch(await person.approve(await until(async () => app.opened.at(-1) ?? "", "The browser does not open")));
  await press(0, named("Open Reslope"));
  const view = await until(front, "The library does not come"), library = `document.querySelector("#feed-results")`;
  await until(() => run(view, `!!${library}`), "There is no library");
  const pages: string[] = [];
  for (const [title, back, text] of [["Autumn plan", "#fff7e6", "#222"], ["Night report", "#101b34", "#fff"]] as const) {
    pages.push(await run<string>(view, `fetch("/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ mode: "paste", title, html: `<title>${title}</title><style>body { background: ${back}; color: ${text}; font: 16px system-ui; padding: 40px }</style><h1>${title}</h1>` }))} }).then(answer => answer.json()).then(({ slug }) => slug)`));
  }
  const open = async (slug: string) => { await app.ask("load", view, `${server.address}/s/${slug}`); await until(() => run(0, `!!document.querySelector("#full:enabled")`), "The artifact does not open"); };
  const home = async () => { await app.ask("load", view, server.address + "/"); await until(() => run(0, `document.documentElement.dataset.rail === "open"`), "The library does not come back"); };
  await home();
  await picture("1-open");
  await press(0, named("Show or hide the sidebar"));
  await picture("2-closed");
  const { x, width } = await run<{ x: number; width: number }>(0, `(({ x, width }) => ({ x, width }))((${named("Show or hide the sidebar")}).getBoundingClientRect())`);
  await app.ask("mouse", 0, "mouseMoved", x + width / 2, 22);
  await picture("2-hover");
  await app.ask("mouse", 0, "mouseMoved", 2, 2);
  await press(0, named("Show or hide the sidebar"));
  await pause(600);
  const film = spawn("screencapture", ["-x", "-v", "-V12", "-R80,80,1280,860", join(out, "toggles.mov")]);
  await pause(1500);
  for (let n = 0; n < 20; n++) {
    await press(0, named("Show or hide the sidebar"));
    await pause(450);
  }
  if (film.exitCode === null) await once(film, "exit");
  await open(pages[0]!);
  await picture("3-light");
  await open(pages[1]!);
  await picture("4-dark");
  await press(0, `document.querySelector("#full")`);
  await picture("5-full");
  await app.ask("key", view, "Escape", []);
  await picture("6-full-over");
  if (!await app.ask("sameLights", join(out, "4-dark.png"), join(out, "6-full-over.png"))) throw new Error("The round buttons are not where they were before Full screen: see 4-dark.png and 6-full-over.png");
  await home();
  for (let n = 0; n < 2; n++) await app.ask("menu", "View", "Zoom in");
  await press(0, named("Show or hide the sidebar"));
  await picture("7-large");
  await app.ask("menu", "View", "Actual size");
  console.log(`${out}\n${byHand}\nEnter ends the app.`);
  if (process.stdin.isTTY) await once(process.stdin, "data");
} finally {
  app.kill("SIGKILL");
  await server.stop();
  rmSync(profile, { recursive: true, force: true });
}
process.exit();
