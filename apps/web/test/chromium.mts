import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import type { TestContext } from "node:test";
import type { Page } from "puppeteer-core";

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

export async function revealReader(page: Page) {
  await page.waitForSelector(".reader-indicator[data-placed], #reader-tools", { visible: true });
  if (await page.$(".reader-indicator")) await page.locator(".reader-indicator").click();
  await page.waitForSelector("#reader-tools", { visible: true });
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
  await page.locator("#reader-tools").wait();
  await page.keyboard.press("Escape");
  await page.waitForSelector(".reader-indicator", { visible: true });
}
