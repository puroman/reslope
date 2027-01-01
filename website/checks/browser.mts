/* Chrome for the build and the checks of the site. Pages open from files, as they do for a visitor without a network. */
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import puppeteer, { type Page } from "puppeteer-core";

/** `SITE` checks another folder, which is how the test of the checks shows them a broken page. */
export const SITE = process.env.SITE ?? join(import.meta.dirname, "../dist");
export const HOME = pathToFileURL(join(SITE, "index.html")).href;
export type Theme = "light" | "dark";
/** `ONLY="390 dark"` leaves one width or one theme, or both. */
const only = process.env.ONLY?.split(" ") ?? [];
const chosen = <T extends number | Theme>(all: readonly T[]) => { const some = all.filter(one => only.includes(String(one))); return some.length ? some : all; };
export const WIDTHS = chosen([320, 390, 768, 1024, 1440]);
export const THEMES = chosen<Theme>(["light", "dark"]);
export const CASES = WIDTHS.flatMap(width => THEMES.map(theme => ({ width, theme, name: `${width} ${theme}` })));

export async function launch() {
  if (!process.env.E2E_CHROME) throw new Error("Set E2E_CHROME to the path of Chrome");
  return await puppeteer.launch({
    executablePath: process.env.E2E_CHROME,
    // Chrome draws a frame from another process at half its size when the picture is taken at 2x.
    args: [
      "--disable-features=IsolateSandboxedIframes",
      "--disable-gpu-compositing", "--disable-partial-raster", "--disable-checker-imaging", "--num-raster-threads=1",
      "--disable-gpu", "--disable-skia-runtime-opts", "--force-color-profile=srgb",
      "--font-render-hinting=none", "--disable-lcd-text", "--disable-dev-shm-usage", "--lang=en-US",
      ...(process.env.E2E_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    ],
  });
}

export async function openPage(browser: Awaited<ReturnType<typeof launch>>, url: string, { width, height, theme, scale = 1, still = true, errors }: { width: number; height: number; theme: Theme; scale?: number; still?: boolean; /** Gets every error of the page, from its start. */ errors?: Error[] }) {
  // Chrome draws nothing in a tab behind another one, and a press waits for a drawing. In a window of its own a page is never behind.
  const page = await browser.newPage({ type: "window" });
  page.on("pageerror", error => { errors?.push(error as Error); });
  await page.setViewport({ width, height, deviceScaleFactor: scale });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: still ? "reduce" : "no-preference" }]);
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

export const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

/** Opens every app in its frame and waits until it says that it is there. */
export async function startApps(page: Page) {
  const starts = await page.$$(".mkt-app-start");
  let started = 0;
  for (const start of starts) if (await start.evaluate(button => button.getClientRects().length > 0)) { await start.evaluate(button => (button as HTMLButtonElement).click()); started++; }
  await page.waitForFunction(count => document.querySelectorAll('.mkt-app[data-state="live"]').length === count, { timeout: 30_000 }, started);
  await wait(600);
  return started;
}

/** Runs the cases, a few at a time. */
export async function each<T>(cases: readonly T[], work: (item: T) => Promise<void>, together = 4) {
  const queue = [...cases];
  await Promise.all(Array.from({ length: together }, async () => { for (let next; (next = queue.shift()) !== undefined;) await work(next); }));
}

/** Says what a check found and ends it. */
export function report(what: string, wrong: string[]): never {
  console.log(`${what}, ${wrong.length} wrong`);
  for (const line of new Set(wrong)) console.log("  " + line);
  process.exit(wrong.length ? 1 : 0);
}
