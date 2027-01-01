import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import type { TestContext } from "node:test";
import type { BrowserContext, ElementHandle, Page } from "puppeteer-core";

/** Gives every artifact the whole screen as soon as the page can hear it, for what is about the controls that float over it. */
export function goFull() {
  if ("goesFull" in window) return;
  const seen = new WeakSet<Element>();
  const look = Object.assign(window, { goesFull: () => {
    // A page that still arrives can have its bar before its state, and nothing hears a press on it yet.
    const button = document.readyState !== "loading" && !document.getElementById("web-state") && !document.querySelector("[role=dialog]") && document.querySelector<HTMLElement>('.reader-bar [aria-label="Full screen"]');
    if (button && !seen.has(button)) { seen.add(button); button.click(); }
  } }).goesFull;
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
  look();
}

/** An artifact opens below a bar. With `bar` it stays there. */
export async function openChromium(t: TestContext, { bar = false } = {}) {
  const executablePath = process.env.E2E_CHROME;
  if (!executablePath) throw new Error("Set E2E_CHROME to a Chrome or Chromium executable");

  const profile = await mkdtemp(join(tmpdir(), "artifact-web-chrome-"));
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    userDataDir: join(profile, "profile"),
    env: { ...process.env, XDG_CONFIG_HOME: join(profile, "config"), XDG_CACHE_HOME: join(profile, "cache") },
    args: [
      "--disable-gpu-compositing", "--disable-partial-raster", "--disable-checker-imaging", "--num-raster-threads=1",
      "--disable-gpu", "--disable-skia-runtime-opts", "--force-color-profile=srgb",
      "--font-render-hinting=none", "--disable-lcd-text", "--disable-dev-shm-usage", "--lang=en-US",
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
  if (!bar) {
    // browser.newPage() asks its default context, so every page passes one of these.
    const full = (context: BrowserContext) => {
      const { newPage } = context;
      context.newPage = async (...options) => {
        const page = await newPage.apply(context, options);
        // Not with evaluateOnNewDocument, which a sandboxed frame reports as a blocked script.
        page.on("framenavigated", frame => { if (frame === page.mainFrame()) void frame.evaluate(goFull).catch(() => {}); });
        return page;
      };
      return context;
    };
    full(browser.defaultBrowserContext());
    const { createBrowserContext } = browser;
    browser.createBrowserContext = async (...options) => full(await createBrowserContext.apply(browser, options));
  }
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

export async function revealReader(page: Page, back?: string) {
  // Back can change the address before replacing the previous reader.
  await page.waitForFunction((resting, open, expected) => {
    const button = document.querySelector<HTMLElement>(resting);
    if (button?.checkVisibility()) {
      button.click();
      return false;
    }
    return document.querySelector(open)?.checkVisibility() &&
      (!expected || document.querySelector<HTMLAnchorElement>("[data-viewer-return]")?.href === expected);
  }, {}, restingReader, openReader, back);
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

/** Narrows the library down with a filter from the menu above the list. */
export async function openPlace(page: Page, place: "owned" | "collab" | "recent" | "public") {
  await chooseFilter(page, { owned: "Yours", collab: "Shared with you", recent: "Recent", public: "Public" }[place]);
}

export async function chooseFilter(page: Page, name: string, tag = false) {
  await page.locator('.app-head [aria-label="Display"]').click();
  if (tag) await page.locator('::-p-aria([name="Tags"][role="menuitem"])').click();
  await page.locator(`::-p-aria([name="${name}"][role="menuitemcheckbox"])`).click();
  await page.waitForSelector("[role=menu]", { hidden: true });
}
