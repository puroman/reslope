import { mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUTO_NOTE_MS } from "@reslope/ui/reader/site-version-watcher";
import { POLL_INTERVAL_MS } from "@reslope/ui/reader/version-feed";
import { PREVIEW_SANDBOX_CSP } from "@/lib/preview";
import { framePage } from "@/lib/viewing/page";
import { tailwind } from "./fixtures/tailwind";

const toast = ".version-toast";
const refresh = ".version-toast [data-variant=primary]";
const content = `<html><head></head><body>
  <button id="artifact" onclick="this.dataset.clicks=String(Number(this.dataset.clicks||0)+1)">Read the artifact</button>
</body></html>`;
const shell = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>`;

async function readerAssets() {
  const built = await build({
    configFile: false, logLevel: "silent", plugins: tailwind("test/fixtures/site-version-watcher.tsx"), resolve: { alias: { "@": resolve("src") } },
    define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
    build: {
      minify: false, write: false,
      lib: { entry: resolve("test/fixtures/site-version-watcher.tsx"), name: "VersionWatcherFixture", formats: ["iife"] },
    },
  });
  const bundle = Array.isArray(built) ? built[0] : built;
  if (!("output" in bundle)) throw new Error("Missing version notice fixture");
  const script = bundle.output.find(file => file.type === "chunk")!.code;
  const style = bundle.output.flatMap(file => file.type === "asset" && file.fileName.endsWith(".css") ? [String(file.source)] : []);
  return { script, css: [readFileSync("packages/ui/design/tokens.css", "utf8"), ...style].join("\n") };
}

describe.skipIf(!process.env.E2E_CHROME)("Updates while reading a publication", () => {
  let browser: Browser, page: Page, server: Server, origin: string;
  let reads: number, status: number;

  beforeAll(async () => {
    const { script, css } = await readerAssets();
    server = createServer((request, response) => {
      const resource = request.url!;
      if (resource === "/bundle.js") {
        response.writeHead(200, { "content-type": "text/javascript" }).end(script);
      } else if (resource === "/style.css") {
        response.writeHead(200, { "content-type": "text/css" }).end(css);
      } else if (resource.startsWith("/api/preview/")) {
        const root = origin + "/api/preview/fixture/";
        response.writeHead(200, { "content-type": "text/html", "content-security-policy": PREVIEW_SANDBOX_CSP });
        response.end(framePage(content, { root, mount: "", path: "index.html", reader: "*" }));
      } else if (resource.endsWith("/versions")) {
        reads++;
        response.writeHead(status, { "content-type": "application/json" }).end('{"currentVersionId":"v2"}');
      } else response.writeHead(200, { "content-type": "text/html" }).end(shell);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing reader port");
    origin = "http://127.0.0.1:" + address.port;
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 60_000);

  async function visit(query = "") {
    await page.goto(origin + "/" + query);
    await page.waitForFunction(() => Boolean(window.watcherFixture));
  }

  beforeEach(async () => {
    reads = 0;
    status = 200;
    page = await browser.newPage();
    page.setDefaultTimeout(2000);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    await page.setViewport({ width: 1280, height: 800 });
    await visit();
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function update(id = "v2", number?: number) {
    await page.evaluate((key, n) => window.watcherFixture.announce(key, n), id, number);
    await page.waitForSelector(toast);
  }
  const dismissed = () => page.waitForSelector(toast, { hidden: true });
  const block = (blocked: boolean) => page.evaluate(value => { window.watcherFixture.blocked = value; }, blocked);
  const asked = () => page.evaluate(() => window.watcherFixture.asked);

  async function preview() {
    const iframe = await page.waitForSelector("iframe");
    const frame = (await iframe!.contentFrame())!;
    await frame.waitForSelector("#artifact");
    return frame;
  }

  it("a successful automatic update expires even after the reader renders its new version", async () => {
    await update();
    await page.evaluate(() => window.watcherFixture.renderVersion("v2"));
    await pause(AUTO_NOTE_MS + 200);
    expect(await page.$(toast)).toBeNull();
  });

  it("keeps the way to close it beside the text when the button needs a line of its own", async () => {
    await page.evaluate(() => window.watcherFixture.setAutomatic(false));
    for (const width of [1280, 320]) {
      await page.setViewport({ width, height: 640 });
      await update("v" + width, 2);
      const [close, text] = await page.$eval(toast, notice => [notice.querySelector("[aria-label=Dismiss]")!, notice.querySelector("span")!].map(node => node.getBoundingClientRect().toJSON()));
      expect(close.left).toBeGreaterThan(text.left + 100);
      expect(close.top).toBeLessThan(await page.$eval(refresh, button => button.getBoundingClientRect().bottom));
      if (width === 1280) expect(await page.$eval(refresh, button => button.getBoundingClientRect().top)).toBeLessThan(text.bottom);
      expect(await page.$eval(toast, notice => notice.scrollWidth <= notice.clientWidth)).toBe(true);
    }
  });

  it("an earlier timer cannot dismiss a newer update waiting on the editor", async () => {
    await update();
    await block(true);
    await update("v3");
    await pause(AUTO_NOTE_MS + 200);
    expect(await page.$(refresh)).not.toBeNull();
    await page.evaluate(() => window.dispatchEvent(new Event("reslope:refresh-applied")));
    await dismissed();
  });

  it("an outside click dismisses this version and leaves later announcements enabled", async () => {
    await update();
    await page.click("#outside");
    await dismissed();
    await page.evaluate(() => window.watcherFixture.setAutomatic(false));
    await pause(50);
    await page.evaluate(() => window.watcherFixture.announce("v2"));
    await pause(50);
    expect(await page.$(toast)).toBeNull();
    await update("v3");
  });

  it("an announced version is the exact target of a manual refresh", async () => {
    await visit("?reader");
    await update();
    expect(await page.$eval(toast, el => el.getAttribute("role"))).toBe("status");
    await page.click(refresh);
    await dismissed();
    expect(await asked()).toEqual([{ versionId: "v2", automatic: false }]);
  });

  it("a numbered update tells the editor what was applied", async () => {
    await update("v2", 2);
    expect(await page.$eval(toast, el => el.textContent)).toContain("Version 2 is here. The page updates itself.");
    expect(await asked()).toEqual([{ versionId: "v2", automatic: true }]);
  });

  it("waits behind the comments sheet of a phone, and is there when the sheet closes", async () => {
    await page.evaluate(() => {
      window.watcherFixture.blocked = true;
      document.body.insertAdjacentHTML("beforeend", '<div class="activity-panel" data-mode="sheet"></div>');
      window.watcherFixture.announce("v2", 2);
    });
    await expect.poll(() => page.$eval(toast, notice => notice.checkVisibility())).toBe(false);
    // Whoever works in the sheet has not seen the notice, so nothing puts it away.
    await page.mouse.click(5, 5);
    await page.keyboard.press("Escape");
    await page.$eval(".activity-panel", sheet => sheet.remove());
    await page.waitForSelector(toast, { visible: true });
  });

  it("stays silent while the page tells about its own upload, unless the update waits for the reader", async () => {
    await page.evaluate(() => { window.watcherFixture.setQuiet(true); });
    await page.evaluate(() => { window.watcherFixture.announce("v2", 2); });
    await expect.poll(asked).toHaveLength(1);
    expect(await page.$(toast)).toBeNull();
    await page.evaluate(() => { window.watcherFixture.setQuiet(false); });
    await update("v2b", 2);
    // The page may start to tell about it a moment later.
    await page.evaluate(() => { window.watcherFixture.setQuiet(true); });
    await page.waitForSelector(toast, { hidden: true });
    await page.evaluate(() => { window.watcherFixture.setQuiet(false); });
    expect(await page.$(toast)).toBeNull();
    await page.evaluate(() => { window.watcherFixture.setQuiet(true); window.watcherFixture.blocked = true; });
    await update("v3", 3);
    expect(await page.$eval(toast, el => el.textContent)).toContain("Refresh to view");
  });

  it("clicks inside the notice keep a blocked refresh available for retry", async () => {
    await visit("?reader");
    await update();
    await page.click(".version-toast span");
    expect(await page.$(toast)).not.toBeNull();
    await block(true);
    await page.click(refresh);
    expect(await page.evaluate(() => window.watcherFixture.refreshes)).toBe(1);
    expect(await page.$(toast)).not.toBeNull();
    await block(false);
    await page.click(refresh);
    await dismissed();
    await update("v3");
    await page.keyboard.press("Escape");
    await dismissed();
    await update("v4");
    await page.click('.version-toast [aria-label="Dismiss"]');
    await dismissed();
  });

  it("waits while the comments tell about the version themselves", async () => {
    await visit("?reader");
    await update();
    const shown = () => page.$eval(toast, node => node.checkVisibility());
    expect(await shown()).toBe(true);
    await page.evaluate(() => { document.body.append(Object.assign(document.createElement("p"), { className: "comment-newer" })); });
    expect(await shown()).toBe(false);
    await page.evaluate(() => document.querySelector(".comment-newer")!.remove());
    expect(await shown()).toBe(true);
  });

  it.each([false, true])("a preview click still reaches the button with prior focus %s", async focused => {
    const frame = await preview();
    if (focused) await frame.click("#artifact");
    await update();
    await frame.click("#artifact");
    await dismissed();
    expect(await frame.$eval("#artifact", node => node.getAttribute("data-clicks"))).toBe(focused ? "2" : "1");
  });

  it("the second tap on a phone both dismisses and activates", async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await visit("?reader");
    const frame = await preview();
    await frame.tap("#artifact");
    await update();
    await frame.tap("#artifact");
    await dismissed();
    expect(await frame.$eval("#artifact", node => node.getAttribute("data-clicks"))).toBe("2");
  });

  it("Escape works from the focused preview", async () => {
    const frame = await preview();
    await frame.click("#artifact");
    await update();
    await page.keyboard.press("Escape");
    await dismissed();
  });

  it("a message sent by the surrounding page cannot dismiss the notice", async () => {
    await update();
    await page.evaluate(() => window.postMessage({ type: "artifact:preview-interaction" }, location.origin));
    await pause(50);
    expect(await page.$(toast)).not.toBeNull();
  });

  it("switching to another window keeps the notice until the preview gains focus", async () => {
    await visit("?reader");
    await update();
    await page.evaluate(() => { window.dispatchEvent(new Event("blur")); });
    await pause(50);
    expect(await page.$(toast)).not.toBeNull();
    await page.evaluate(() => document.querySelector("iframe")!.focus());
    await dismissed();
  });

  it("when the stream ends, polling finds the update and a later 404 stops further reads", async () => {
    await page.evaluateOnNewDocument(() => {
      const schedule = window.setInterval;
      window.setInterval = ((run: () => void, ms: number) => schedule(run, ms / 20)) as typeof setInterval;
    });
    await visit("?reader");
    await page.evaluate(() => window.watcherFixture.endStream());
    await page.waitForSelector(toast);
    expect(reads).toBeGreaterThan(0);
    await visit("?reader");
    status = 404;
    reads = 0;
    await page.evaluate(() => window.watcherFixture.endStream());
    await pause(POLL_INTERVAL_MS / 5);
    expect(reads).toBe(1);
    expect(await page.$(toast)).toBeNull();
  });

  it("returning to the tab relies on the stream without fetching the list", async () => {
    await page.evaluate(() => {
      let hidden = false;
      Object.defineProperty(document, "hidden", { get: () => hidden });
      for (const state of [true, false]) {
        hidden = state;
        document.dispatchEvent(new Event("visibilitychange"));
      }
    });
    await pause(300);
    expect(reads).toBe(0);
  });

  it("both the editor and a narrow reader keep the whole notice on screen", async () => {
    const directory = process.env.VERSION_NOTICE_SCREENSHOTS;
    if (directory) mkdirSync(directory, { recursive: true });
    for (const [width, query] of [[1280, ""], [320, "?reader"]] as const) {
      await page.setViewport({ width, height: 800 });
      await visit(query);
      await update();
      const [left, right] = await page.$eval(toast, el => {
        const rect = el.getBoundingClientRect();
        return [rect.left, rect.right];
      });
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(width);
      if (directory) await page.screenshot({ path: join(directory, `version-notice-${width}.png`) });
    }
  });
});
