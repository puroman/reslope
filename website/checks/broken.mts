/* Breaks the built site on purpose, one thing at a time, and expects the check for it to fail and to say why.
   `bun website/checks/broken.mts`, after `bun website/build.mts` */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { each, report } from "./browser.mts";

const here = import.meta.dirname, dist = join(here, "../dist");
type Break = (site: string) => void;
const change = (file: string, from: string, to: string): Break => site => {
  const path = join(site, file), text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no "${from}"`);
  writeFileSync(path, text.replaceAll(from, to));
};
const style = (css: string): Break => site => appendFileSync(join(site, "site.css"), css);
const gone = (file: string): Break => site => rmSync(join(site, file));
const all = (...breaks: Break[]): Break => site => { for (const one of breaks) one(site); };

const PAGE = "../check.mjs", LINKS = "frames.mts";
const CASES: [what: string, check: string, only: string, says: RegExp, doing: Break][] = [
  ["a pale text", "contrast.mts", "768 light", /for "Agents make pages/, style(".mkt .mkt-lead{color:#aaa}")],
  ["a headline that is too large", "headline.mts", "", /a line breaks|leaves the page/, style(".mkt .mkt-hero{font-size:90px}")],
  ["a picture with square corners", "corners.mts", "1440 light", /picture: the .* is square/, style(".mkt-app,.mkt-app *{border-radius:0!important}")],
  ["an app with square corners", "corners.mts", "1440 light", /running: the .* is square/, style(".mkt-app iframe{clip-path:none!important;background:#f0f}")],
  ["a lost address", PAGE, "390 light", /llms\.txt is gone/, gone("llms.txt")],
  ["a lost anchor", PAGE, "390 light", /#agents is gone/, all(change("index.html", 'id="agents"', ""), change("site.js", "agents", "agent-panel"))],
  ["another server", PAGE, "390 light", /asks another server/, change("index.html", "</body>", '<img src="https://example.com/pixel.png" alt=""></body>')],
  ["a heavy first load", PAGE, "390 light", /the first load is/, site => { writeFileSync(join(site, "heavy.js"), "//" + randomBytes(1024 * 1024).toString("base64")); change("index.html", "</head>", '<script src="heavy.js"></script></head>')(site); }],
  ["a part that is wider than the page", PAGE, "320 dark", /is wider than the page/, style(".foot{width:700px!important}")],
  ["phones that do not fit", PAGE, "1024 light", /is cut off at the side/, style(".phones-pair>:last-child{display:block!important}")],
  ["other commands than the guide", PAGE, "390 light", /copies "/, change("site.js", "make doctor", "make doctors")],
  ["an app without its file", PAGE, "390 light", /an app does not open/, gone("app/web.html")],
  ["an app that never answers", PAGE, "1440 light", /an app does not open/, change("app/desktop.html", "./desktop.js", "./desktop.css")],
  ["a Mac with other shortcuts", PAGE, "1440 light", /names the shortcuts of another computer/, change("app/desktop-page.js", "MacIntel", "Win32")],
  ["a warning in the sample", PAGE, "1440 light", /an account that needs attention/, change("app/desktop.js", "person:`Sam Patel`,signedIn:!0", "person:`Sam Patel`,signedIn:!1,expired:!0")],
  ["an app that stays in the old theme", PAGE, "390 light", /an app keeps the old theme/, change("app/ios.js", "site:theme", "site:nothing")],
  ["a missing picture", PAGE, "390 light", /a picture without a file|not loaded/, gone("img/share-light.webp")],
  ["an error in the script", PAGE, "390 light", /error on the page/, site => appendFileSync(join(site, "site.js"), ";undefined.broken")],
  ["a link that leaves its app", LINKS, "web", /to \/s\/.*leaves the app/, all(change("app/web.js", "a[href]:not([href^='#'])", "a[nowhere]"), change("app/web.js", "addEventListener(`navigate`", "addEventListener(`nothing`"))],
  ["a floating button that no press reaches", LINKS, "ios", /a press does not reach "Show controls"/, change("app/ios.css", "data-through", "data-nothing")],
  ["an artifact that stays light on a dark phone", LINKS, "ios", /the theme of an artifact is "none" and not "dark"/, change("app/ios.js", "__artifactCanvas", "__nothing")],
  ["a title under the buttons of the window", LINKS, "desktop", /the title begins at/, change("app/desktop-page.html", ' data-window="mac"', "")],
];

const wrong: string[] = [];
/** Each case has a copy of the site and a Chrome of its own, so they run side by side. */
const run = (file: string, env: NodeJS.ProcessEnv) => new Promise<{ code: number | null; said: string }>(done => {
  const child = execFile(process.execPath, [file], { env, encoding: "utf8" }, (_, stdout, stderr) => done({ code: child.exitCode, said: stdout + stderr }));
});
await each(CASES, async ([what, check, only, says, doing]) => {
  const site = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "reslope-broken-"));
  try {
    cpSync(dist, site, { recursive: true });
    doing(site);
    const { code, said } = await run(join(here, check), { ...process.env, SITE: site, [check === LINKS ? "FRAMES" : "ONLY"]: only, CAPTURES: "" });
    const noticed = code !== 0 && says.test(said);
    console.log(`${noticed ? "noticed" : "MISSED "} ${what}`);
    if (!noticed) wrong.push(`${what}: exit ${code}, ${said.trim().slice(0, 400)}`);
  } catch (error) {
    wrong.push(`${what}: ${(error as Error).message}`);
  } finally { rmSync(site, { recursive: true, force: true }); }
});
report(`${CASES.length} broken pages`, wrong);
