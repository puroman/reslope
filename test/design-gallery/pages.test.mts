/* Whole pages of the four apps, compared with saved pictures. The apps are the real ones, with the sample data of the website. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { glob, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { Page } from "puppeteer-core";
import { writePreviews } from "../../website/app/shared/previews.ts";
import { each, launch, THEMES, wait } from "../../website/checks/browser.mts";
import { compare } from "./compare.mts";

const WIDE = [1280, 800] as const, PHONE = [393, 812] as const;
const PAGES: { name: string; app: string; size: readonly [number, number]; query?: Record<string, string>; show?: string }[] = [
  ...Object.entries({ library: "/", artifact: "/s/q4-design-review", inbox: "/inbox", templates: "/#templates", account: "/account" })
    .flatMap(([name, path]) => ["web", "desktop"].map(app => ({ name, app, size: WIDE, query: { path } }))).filter(({ name, app }) => app === "web" || name !== "account"),
  { name: "settings", app: "desktop", size: WIDE, show: "servers" },
  { name: "library", app: "web-phone", size: PHONE, query: { path: "/" } },
  ...Object.entries({ library: "/", inbox: "/notifications", templates: "/templates", settings: "/settings" })
    .flatMap(([name, screen]) => ["ios", "android"].map(app => ({ name, app, size: PHONE, query: { screen } }))),
];
/** The sample data counts back from now. */
const NOON = Date.UTC(2027, 0, 1, 12);

/** Takes pictures until two in a row are the same. */
async function still(page: Page) {
  let last = Buffer.alloc(0);
  for (let turn = 0; turn < 40; turn++) {
    await wait(250);
    const next = Buffer.from(await page.screenshot());
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error("It never stands still");
}

test("whole pages of the apps match their pictures in light and dark", async t => {
  const apps = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "reslope-pages-"));
  t.after(() => rm(apps, { recursive: true, force: true }));
  // In a process of its own: inside a test, Vite would make a development build.
  execFileSync("bun", [join(import.meta.dirname, "../../website/app/build.mts"), apps], { env: { ...process.env, NODE_ENV: "production" }, stdio: ["ignore", "ignore", "inherit"] });
  const font = await readFile(join(import.meta.dirname, "../../website/public/inter.woff2"));
  writePreviews(join(apps, "previews"), "data:font/woff2;base64," + font.toString("base64"));
  // Every letter comes from the font of the app, and none from the computer. Chrome may draw a small picture before the font inside it is there, and never again, so those have no words.
  for await (const file of glob(join(apps, "previews/*/{thumb,icon}.svg"))) await writeFile(file, (await readFile(file, "utf8")).replace(/<text[^]*?<\/text>/g, ""));
  for await (const file of glob(join(apps, "previews/*/index.html"))) await writeFile(file, (await readFile(file, "utf8")) + "<style>*{font-family:Inter!important}</style>");
  const browser = await launch();
  t.after(() => browser.close());
  const pictures = new Map<string, Buffer>(), errors: string[] = [];
  await each(THEMES.flatMap(theme => PAGES.map(each => ({ theme, ...each }))), async ({ theme, name, app, size: [width, height], query, show }) => {
    const page = await browser.newPage({ type: "window" }), id = `${app}-${name}-${theme}`;
    page.on("pageerror", error => errors.push(`${id}: ${error}`));
    await page.setViewport({ width, height });
    await page.emulateTimezone("UTC");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await page.evaluateOnNewDocument(noon => {
      const Real = Date;
      // For the page it is always the same moment.
      Date = class extends Real { constructor(...at: []) { super(...(at.length ? at : [noon] as unknown as [])); } static now() { return noon; } } as DateConstructor;
    }, NOON);
    const address = new URL(app.replace("-phone", "") + ".html", pathToFileURL(apps + "/"));
    address.search = String(new URLSearchParams({ theme, ...query }));
    await page.goto(address.href);
    await page.addStyleTag({ content: ":root{--font-mono:InterVariable!important}" });
    await page.evaluate(() => document.fonts.ready);
    await wait(1500);
    if (show) await page.evaluate(show => postMessage({ type: "site:desktop-show", show }, "*"), show);
    pictures.set(id, await still(page));
    await page.close();
  });
  assert.deepEqual(errors, []);
  // Chrome smooths the edges of a few icons differently each time: up to 13 pixels of a page. A moved or recolored part is hundreds.
  await compare(pictures, join(import.meta.dirname, "pictures/pages"), "test-results/gallery/pages", { shades: 3, pixels: 60 });
});
