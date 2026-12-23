import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { controlFrame } from "../packages/ui/design/control-classes";
import { tailwind } from "./fixtures/tailwind";

const control = controlFrame.join(" ");

describe.skipIf(!process.env.E2E_CHROME)("Workspace primitives in the browser", () => {
  let browser: Browser;
  let server: Server;
  let page: Page;

  beforeAll(async () => {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      plugins: tailwind("test/fixtures/workspace-primitives-browser.tsx"),
      define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env.RESLOPE_BASE_PATH": JSON.stringify("") },
      build: { write: false, minify: false, lib: { entry: path.resolve("test/fixtures/workspace-primitives-browser.tsx"), name: "PrimitivesFixture", formats: ["iife"] } },
    });
    const bundle = (Array.isArray(output) ? output[0] : output) as { output: { type: string; fileName: string; code?: string; source?: string }[] };
    const code = bundle.output.find((item) => item.type === "chunk")!.code!;
    const built = bundle.output.filter(item => item.fileName.endsWith(".css")).map(item => item.source).join("\n");
    const css = built + [
      "packages/ui/design/tokens.css",
      "apps/web/src/floating-reader.css",
      "packages/ui/sharing/sharing-surfaces.css",
      "packages/ui/comments/comment-workspace.css",
      "packages/ui/comments/simple-thread.css",
      "packages/ui/comments/activity-feed.css",
      "packages/ui/comments/activity-panel.css",
      "packages/ui/comments/quick-comment.css",
      "packages/ui/comments/love-button.css",
      "packages/ui/reader/reader.css",
      "apps/web/src/base.css",
    ].map(file => readFileSync(file, "utf8")).join("\n");
    server = createServer((req, res) => {
      if (req.url === "/bundle.js") { res.setHeader("Content-Type", "text/javascript"); res.end(code); }
      else if (req.url === "/style.css") { res.setHeader("Content-Type", "text/css"); res.end(css); }
      else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>'); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
    page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    page.on("pageerror", (error) => console.error(error));
  }, 60_000);

  beforeEach(async () => {
    await page.setViewport({ width: 1024, height: 700 });
    const address = server.address() as { port: number };
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForSelector(".segmented");
  });

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("leaves reader button styling intact in both layouts", async () => {
    await page.addStyleTag({ content: ".fs-viewer .reader-home { border-radius: 37px }" });
    for (const mode of ["", "data-floating"]) {
      expect(await page.evaluate(attribute => {
        const host = document.createElement("div");
        host.className = "fs-viewer";
        if (attribute) host.setAttribute(attribute, "");
        host.innerHTML = '<a class="btn sm reader-home" href="/">Home</a>';
        document.body.append(host);
        const radius = getComputedStyle(host.firstElementChild!).borderRadius;
        host.remove();
        return radius;
      }, mode)).toBe("37px");
    }
  });

  it("shows one focus outline per field, including compound searches", async () => {
    for (const wrapper of ["ds-search", "share-pick-input", "field"]) {
      const styles = await page.evaluate((className, control) => {
        const field = document.createElement("div");
        field.className = className;
        const input = document.createElement("input");
        input.type = "search";
        if (className === "ds-search") input.className = control;
        field.append(input);
        document.body.append(field);
        const shadows = () => [field, input].map(element => getComputedStyle(element).boxShadow).join();
        const before = shadows();
        input.focus();
        const focus = { outlines: [field, input].map(element => getComputedStyle(element).outlineStyle), shadowChanged: shadows() !== before };
        field.remove();
        return focus;
      }, wrapper, control);
      expect(styles, wrapper).toEqual({ outlines: wrapper !== "share-pick-input" ? ["none", "solid"] : ["solid", "none"], shadowChanged: false });
    }
  });

  it("outlines the reader composer pill while typing and the button when tabbing", async () => {
    await page.evaluate(control => {
      const host = document.createElement("div");
      host.className = "fs-viewer";
      host.dataset.floating = "";
      host.innerHTML = `
        <div class="comment-workspace">
          <div class="quick-comment">
            <textarea class="${control} quick-comment-input" aria-label="Comment"></textarea>
            <button aria-label="Comments"></button>
          </div>
        </div>`;
      document.body.append(host);
    }, control);
    const outlines = () => page.$$eval(".quick-comment, .quick-comment > *",
      elements => elements.map(element => getComputedStyle(element).outlineStyle));
    await page.focus(".quick-comment textarea");
    expect(await outlines()).toEqual(["solid", "none", "none"]);
    await page.keyboard.press("Tab");
    expect(await outlines()).toEqual(["none", "none", "solid"]);
  });

  const tooltip = () => page.evaluate(() => document.querySelector(".ds-legacy-tooltip")?.textContent ?? null);

  it("shows a tooltip on keyboard focus without a native title, and Escape hides it", async () => {
    await page.focus("#start");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector(".ds-legacy-tooltip")?.textContent === "Grid view");
    expect(await page.$$eval(".segmented button[title]", (els) => els.length)).toBe(0);
    const { ring, expected } = await page.evaluate(() => {
      const sample = document.createElement("span");
      sample.style.color = "var(--color-focus-outline)";
      document.body.append(sample);
      const expected = getComputedStyle(sample).color;
      sample.remove();
      return { ring: getComputedStyle(document.activeElement!).outlineColor, expected };
    });
    expect(ring).toBe(expected);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".ds-legacy-tooltip"));
    const before = await page.$eval(".segmented button:nth-child(2)", (el) => JSON.stringify(el.getBoundingClientRect()));
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector(".ds-legacy-tooltip")?.textContent === "Feed view");
    expect(await page.$eval(".segmented button:nth-child(2)", (el) => JSON.stringify(el.getBoundingClientRect()))).toBe(before);
  });

  it("opens the tooltip on hover after a delay and closes it on pointer leave", async () => {
    await page.hover(".segmented button:nth-child(3)");
    expect(await tooltip()).toBeNull();
    await page.waitForFunction(() => document.querySelector(".ds-legacy-tooltip")?.textContent === "List view", { timeout: 3000 });
    await page.mouse.move(900, 600);
    await page.waitForFunction(() => !document.querySelector(".ds-legacy-tooltip"), { timeout: 3000 });
  });

  it("keeps a failed confirmation open and retryable, then closes on success", async () => {
    await page.click("#open");
    await page.waitForSelector('[role="alertdialog"][data-open]');
    // The focus moves just after the dialog appears.
    await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
    await page.click('[role="alertdialog"] button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent === "Network down");
    await page.click('[role="alertdialog"] button[type="submit"]');
    await page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'));
    expect(await page.$eval("#log", (el) => el.textContent)).toBe("confirmed,closed");
  });

  it("dismisses on Escape and keeps Tab inside the dialog", async () => {
    await page.click("#open");
    await page.waitForSelector('[role="alertdialog"][data-open]');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="alertdialog"]')), { timeout: 1000 });
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'));
    expect(await page.$eval("#log", (el) => el.textContent)).toBe("dismissed");
  });

  it("keeps a phone dialog inside the screen when its title does not wrap", async () => {
    await page.setViewport({ width: 390, height: 844 });
    await page.addStyleTag({ content: "h2 { overflow: hidden; white-space: nowrap }" });
    await page.click("#open");
    await page.waitForSelector('[role="alertdialog"]');
    const bounds = await page.$eval('[role="alertdialog"]', dialog => {
      dialog.querySelector("h2")!.textContent = "A title that is much longer than a phone is wide ".repeat(3);
      const { left, right } = dialog.getBoundingClientRect();
      return { left, right };
    });
    expect(bounds).toEqual({ left: 0, right: 390 });
  });

  it("drops transitions under reduced motion", async () => {
    const longestTransition = () => page.$eval("#open", el =>
      Math.max(...getComputedStyle(el).transitionDuration.split(",").map(value => parseFloat(value))));
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    const reduced = await longestTransition();
    expect(reduced).toBeLessThanOrEqual(0.00001);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    expect(await longestTransition()).toBeGreaterThanOrEqual(0.1);
  });
});
