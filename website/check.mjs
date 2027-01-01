/* What a visitor does on the built site, opened from files: `bun website/check.mjs` after `bun website/build.mts`.
   It fails on page errors, on anything that comes from another server, on a lost address and on a first load of 1 MB. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { CASES, each, HOME, launch, openPage, report, SITE, startApps, wait } from "./checks/browser.mts";
import { pressLinks } from "./checks/frames.mts";
import { AGENT_LINK, HOST, MODES } from "./src/content.ts";

/** What GitHub Pages sends: text is compressed, pictures and fonts are already. */
const FIRST_LOAD = 1024 * 1024, sent = file => /\.(?:html|css|js|svg|txt)$/.test(file) ? gzipSync(readFileSync(file)).length : statSync(file).size;
/** What people, agents and search engines have links to. An address may join this list and never leave it. */
const ADDRESSES = ["index.html", "neon-reaper.html", "llms.txt", "traffic.html", "social.png", "icon.svg", "inter.woff2", "inter-license.txt", "licenses.txt", "robots.txt", "sitemap.xml", "analytics.js", "CNAME", ".nojekyll"];
const ANCHORS = ["home", "main", "demo", "features", "agents", "start"];
/** Words that only this screen of the app has. */
const SCREENS = { library: "All artifacts", apps: "Espresso Dial-In", games: "Sunset Sprint", dashboards: "Sandboxed bridge latency", templates: "Launch slide deck", docs: "Commands, device sign-in" };

const wrong = [];
for (const address of ADDRESSES) {
  if (!existsSync(join(SITE, address))) wrong.push(`${address} is gone`);
  else if (address === "llms.txt" && statSync(join(SITE, address)).size < 500) wrong.push("llms.txt says nothing");
}
if (!readFileSync(join(import.meta.dirname, "../README.md"), "utf8").includes(HOST)) wrong.push("The commands are not those of README.md");
const written = readFileSync(join(SITE, "index.html"), "utf8");
for (const text of ["for all your", "Talk on the page itself", "OpenID Connect", HOST.split("\n").at(-1).replaceAll("&&", "&amp;&amp;").split(" ").slice(1).join(" ")]) if (!written.includes(text)) wrong.push(`Without scripts, the page does not say "${text}"`);

const browser = await launch();
let heaviest = 0;
await each(CASES, async ({ width, theme, name }) => {
  const say = text => wrong.push(`${name}: ${text}`), files = new Set(), closed = width === 320;
  const page = await openPage(browser, "about:blank", { width, height: 900, theme, scale: width === 1440 ? 2 : 1 });
  page.on("pageerror", error => say("error on the page: " + String(error.message ?? error).split("\n")[0]));
  page.on("requestfailed", request => { if (request.failure()?.errorText !== "net::ERR_ABORTED") say("not loaded: " + request.url()); });
  page.on("request", request => { if (/^file:/.test(request.url())) files.add(request.url().split(/[?#]/)[0]); else if (!/^(data|blob|about):/.test(request.url())) say("asks another server: " + request.url()); });
  await page.evaluateOnNewDocument(closed => {
    Object.defineProperty(navigator, "clipboard", { value: { async writeText(text) { if (closed) throw new Error("Clipboard denied"); window.copied = text; } } });
  }, closed);
  await page.goto(HOME, { waitUntil: "networkidle0" });

  const weight = [...files].map(fileURLToPath).filter(existsSync).reduce((sum, file) => sum + sent(file), 0);
  heaviest = Math.max(heaviest, weight);
  if (weight >= FIRST_LOAD) say(`the first load is ${Math.round(weight / 1024)} KB`);
  if (await page.$("iframe")) say("an app opens before anybody asks");
  const sideways = async when => { 
    const lost = await page.evaluate(() => {
      if (document.documentElement.scrollWidth > innerWidth) return "The page moves sideways";
      // The page clips what is too wide. Nobody would see the rest of it, unless a part inside clips or scrolls on purpose.
      return [...document.querySelectorAll(".mkt *")].filter(part => {
        const { left, right, width } = part.getBoundingClientRect();
        if (!width || left >= -1 && right <= innerWidth + 1 || part.closest(".skip, picture")) return false;
        for (let box = part.parentElement; !box.matches(".mkt"); box = box.parentElement) if (getComputedStyle(box).overflowX !== "visible") return false;
        return true;
      }).map(part => `${part.localName}.${part.className} is wider than the page`)[0];
    });
    if (lost) say(`${lost} ${when}`);
  };
  await sideways("at first");
  const choices = await page.$$eval(".hero-choices button", buttons => buttons.map(button => button.textContent));
  if (choices[choices.indexOf("Apps") + 1] !== "Games") say("Games is missing next to Apps");
  for (const anchor of ANCHORS) if (!await page.$("#" + anchor)) say(`#${anchor} is gone`);
  for (const link of await page.$$eval("a", links => links.filter(a => !(a.protocol === "https:" || a.hash && a.getAttribute("href").startsWith("#") && document.getElementById(a.hash.slice(1)) || ["traffic.html", "licenses.txt"].includes(a.getAttribute("href")))).map(a => a.outerHTML))) say("a link that goes nowhere: " + link);

  for (const cut of await page.$$eval(".mkt-app", apps => apps.filter(app => {
    const { left, right, width } = app.getBoundingClientRect();
    for (let box = app.parentElement; width && box; box = box.parentElement) {
      const edge = box.getBoundingClientRect();
      if (getComputedStyle(box).overflowX !== "visible" && (left < edge.left - 1 || right > edge.right + 1)) return true;
    }
    return false;
  }).map(app => app.querySelector("img").alt))) say(`${cut} is cut off at the side`);

  // Every picture of the page, also those further down.
  for (const image of await page.$$("img")) await image.evaluate(img => { img.loading = "eager"; });
  await page.waitForNetworkIdle({ idleTime: 300 });
  for (const lost of await page.$$eval("img", images => images.filter(img => img.getClientRects().length && !img.naturalWidth).map(img => img.currentSrc))) say("a picture without a file: " + lost);
  if (process.env.CAPTURES) { await wait(500); await page.screenshot({ path: `${process.env.CAPTURES}/${name.replace(" ", "-")}.png`, fullPage: true }); }

  for (const [button, text] of [[".hero .mkt-pill", AGENT_LINK], [".start .mkt-terminal .mkt-pill", HOST]]) {
    await page.$eval(button, el => el.click());
    await wait(150);
    const got = await page.evaluate(closed => closed ? document.querySelector("dialog[open] textarea")?.value : window.copied, closed);
    if (got !== text) say(`${button} copies "${got}"`);
    if (closed) { await page.keyboard.press("Escape"); await wait(100); if (await page.$("dialog")) say("the dialog with the text stays open"); }
  }

  // The apps, on a click. Then the choices move the one under the headline, and the theme of the system reaches all of them.
  try {
    if (!await startApps(page)) say("no app to start");
  } catch { say("an app does not open"); await page.close(); return; }
  const inFrames = async test => {
    for (const frame of page.frames()) if (frame !== page.mainFrame() && (!test.parent || test.parent.test(frame.parentFrame()?.url()))) {
      // An artifact in the app can close its frame at any moment.
      try { if (await frame.evaluate(test.run, test.with)) return true; } catch { /* the next one */ }
    }
    return false;
  };
  const until = async test => { for (let tries = 0; tries < 40; tries++) { if (await inFrames(test)) return true; await wait(150); } return false; };
  for (const { label, screen } of [...MODES.slice(1), MODES[0]]) {
    await page.$$eval(".hero-choices button", (buttons, label) => buttons.find(button => button.textContent === label).click(), label);
    if (!await until({ run: text => document.body.innerText.includes(text), with: SCREENS[screen] })) say(`${label} does not show in the app`);
    if (screen === "games") {
      if (!await page.$('#demo a[href="neon-reaper.html"]')) say("the full game is unreachable");
      // A phone on the same page may already have the game open. Check the desktop or web reader separately.
      const opened = await until({ run: () => {
        const cards = document.querySelectorAll("#feed-results [data-artifact-id]");
        const game = cards[0]?.querySelector('a[href="/s/neon-reaper"]');
        if (!game || cards.length < 2 || !game.getClientRects().length || !document.querySelector(".app-heading")?.textContent.includes("Games")) return false;
        game.click();
        return true;
      } });
      if (!opened) say("the Games collection does not lead with a playable Neon Reaper card");
      else if (!await until({ parent: /\/app\/(desktop-page|web)\.html/, run: () => !!document.querySelector("#enter-run") })) say("the game did not open in the reader");
    }
  }
  if (width > 720) {
    if (!await until({ run: () => document.body.innerText.includes("⌘K") })) say("the Mac window names the shortcuts of another computer");
    if (await inFrames({ run: () => Boolean(document.querySelector(".marks .alert")) })) say("the sample has an account that needs attention");
  }
  const other = theme === "dark" ? "light" : "dark";
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: other }, { name: "prefers-reduced-motion", value: "reduce" }]);
  const old = { run: theme => Boolean(document.documentElement.dataset.theme) && document.documentElement.dataset.theme !== theme, with: other };
  let tries = 40;
  while (await inFrames(old) && --tries) await wait(150);
  if (!tries) say("an app keeps the old theme");
  await sideways("with the apps open");
  // A link to Games must still be a lightweight story until the visitor chooses to play.
  files.clear();
  await page.goto(HOME + "?demo=games", { waitUntil: "networkidle0" });
  if (!await page.$('#demo a[href="neon-reaper.html"]') || await page.$eval("h1 button", word => word.textContent) !== "games") say("the Games link does not select its story");
  if (await page.$("iframe") || [...files].some(url => url.includes("/previews/neon-reaper/"))) say("the game loads before a visitor opens it");
  await sideways("on the Games story");
  await page.close();
});

const table = await openPage(browser, new URL("traffic.html", HOME).href, { width: 390, height: 800, theme: "light" });
if (await table.$$eval("meter", meters => meters.slice(-2).reduce((sum, meter) => sum + meter.value, 0)) !== 1340) wrong.push("The sample report has other numbers");
// One run for all widths: the apps in the frames have their own.
if (!process.env.ONLY) { const links = await pressLinks(browser); wrong.push(...links.wrong); console.log(`${links.count} links in the frames`); }
await browser.close();
console.log(`The first load is ${Math.round(heaviest / 1024)} KB at most`);
report(`${CASES.length} pages`, wrong);
