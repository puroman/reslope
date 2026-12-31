import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import type { TestContext } from "node:test";
import type { ElementHandle, Page } from "puppeteer-core";

export async function openChromium(t: TestContext) {
  const executablePath = process.env.E2E_CHROME;
  if (!executablePath) throw new Error("Set E2E_CHROME to a Chrome or Chromium executable");

  const profile = await mkdtemp(join(tmpdir(), "artifact-web-chrome-"));
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    userDataDir: join(profile, "profile"),
    env: { ...process.env, XDG_CONFIG_HOME: join(profile, "config"), XDG_CACHE_HOME: join(profile, "cache") },
    args: [
      "--disable-dev-shm-usage",
      ...(process.env.E2E_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    ],
  }).catch(async error => {
    await rm(profile, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  });
  return browser;
}

/** The page inside an iframe. Puppeteer hears of it a little later than the element is there. */
export async function frameOf(iframe: ElementHandle | null) {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) {
    const frame = await iframe!.contentFrame();
    if (frame) return frame;
  }
  throw new Error("The iframe had no page for 10 seconds");
}

/** The button of the reader's controls at rest, and their row while it is open. */
export const restingReader = ".reader-indicator[data-placed]", openReader = '.reader-group:not([data-stage="rest"]) #reader-tools';

export async function revealReader(page: Page) {
  const found = await page.waitForSelector(`${restingReader}, ${openReader}`, { visible: true });
  if (await found!.evaluate(node => node.matches(".reader-indicator"))) await page.locator(restingReader).click();
  await page.waitForSelector(openReader, { visible: true });
}

/** The menu of the reader and one of its lines. */
export const readerMenu = '[role="menu"][data-open]:has(.reader-access, [role="menuitem"])';
export const readerItem = (name: string) => `::-p-aria([name="${name}"][role="menuitem"])`;

export async function openReaderMore(page: Page) {
  await revealReader(page);
  if (!(await page.$(readerMenu))) await page.locator('#reader-tools [aria-label="More"]').click();
  await page.waitForSelector(readerMenu, { visible: true });
}

export async function hideReader(page: Page) {
  if (await page.$(readerMenu)) {
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="menu"]', { hidden: true });
  }
  await page.waitForSelector(openReader, { visible: true });
  await page.keyboard.press("Escape");
  await page.waitForSelector(restingReader, { visible: true });
}

/** Opens a place of the library. Those that are not for every day are in the sidebar under "More", which starts closed. */
export async function openPlace(page: Page, place: "owned" | "collab" | "recent" | "public") {
  const row = "#feed-scope-" + place, more = ".ds-nav-fold[aria-controls=feed-places]";
  await page.waitForSelector(`${row}, ${more}`);
  await page.evaluate((row, more) => { if (!document.querySelector(row)) document.querySelector<HTMLElement>(more)!.click(); }, row, more);
  await page.waitForSelector(row);
  await page.$eval(row, button => (button as HTMLElement).click());
}
