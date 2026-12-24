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
  await page.waitForSelector(".reader-indicator, .reader-header", { visible: true });
  if (await page.$(".reader-indicator")) await page.locator(".reader-indicator").click();
  await page.waitForSelector(".reader-header", { visible: true });
}

export async function openReaderMore(page: Page) {
  await revealReader(page);
  const more = '#reader-tools [aria-label="More"]';
  if (!(await page.$('.reader-card[aria-label="More"]'))) await page.locator(more).click();
  await page.waitForSelector('.reader-card[aria-label="More"]', { visible: true });
}

export async function hideReader(page: Page) {
  await openReaderMore(page);
  await page.locator(".reader-card .reader-close").click();
  await page.waitForSelector(".reader-indicator", { visible: true });
}
