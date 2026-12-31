import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import tailwindcss from "@tailwindcss/vite";
import { createServer } from "vite";
import { openChromium } from "../../apps/web/test/chromium.mts";
import type { AddressInfo } from "node:net";

test("catalogue gallery browser interactions", { timeout: 30_000 }, async t => {
  const server = await createServer({ configFile: false, plugins: [tailwindcss()], server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } });
  await server.listen();
  const browser = await openChromium(t).catch(async error => {
    await server.close();
    throw error;
  });
  t.after(() => server.close());
  const address = server.httpServer!.address();
  const url = `http://127.0.0.1:${(address as AddressInfo).port}/test/design-gallery/`;
  const out = process.env.DESIGN_SHOTS;
  if (out) await mkdir(out, { recursive: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors: any[] = [];
  page.on("pageerror", (error: any) => errors.push(error.message));

  async function load(scheme: any, width: any, height: any) {
    await page.setViewport({ width, height, isMobile: width < 720, hasTouch: width < 720 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await page.goto(url);
    await page.waitForSelector(".gallery-columns");
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }

  async function click(name: string) {
    await page.locator(`::-p-aria([name="${name}"][role="button"])`).click();
  }

  async function settle(selector: string) {
    await page.waitForSelector(`${selector}:not([data-starting-style])`);
    await page.$eval(selector, node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  }

  for (const scheme of ["light", "dark"]) {
    for (const [device, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]]) {
      await load(scheme, width, height);
      if (out) await page.screenshot({ path: join(out, `catalogue-${device}-${scheme}.png`), fullPage: true });
      await click("Dialog");
      await page.waitForSelector(".ds-dialog", { visible: true });
      await settle(".ds-dialog");
      if (device === "phone") {
        const bounds = await page.$eval(".ds-dialog", dialog => {
          const rect = dialog.getBoundingClientRect();
          return { width: rect.width, bottom: rect.bottom };
        });
        assert.deepEqual(bounds, { width, bottom: height });
      }
      if (out) await page.screenshot({ path: join(out, `dialog-${device}-${scheme}.png`) });
      await page.keyboard.press("Escape");
      await page.waitForSelector(".ds-dialog", { hidden: true });
    }
  }

  await load("light", 1440, 900);
  await page.focus('[role="radio"][aria-label="Grid"]');
  await page.keyboard.press("ArrowRight");
  await page.waitForSelector('[role="radio"][aria-label="List"][aria-checked="true"]');
  await page.focus('[role="tab"][aria-selected="true"]');
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.startsWith("Private"));

  await click("Menu");
  await page.waitForSelector('[role="menuitem"]');
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.activeElement?.textContent === "Delete");
  await page.keyboard.press("Escape");
  await page.waitForSelector('[role="menu"]', { hidden: true });
  await page.waitForFunction(() => document.activeElement?.textContent === "Menu");
  await click("Rich menu");
  await page.waitForSelector('[role="menuitemradio"][aria-checked="true"]');
  await settle(".ds-popover");
  if (out) await page.screenshot({ path: join(out, "menu-desktop-light.png") });
  await page.keyboard.press("Escape");

  await click("Filter menu");
  await settle(".ds-popover");
  await page.waitForFunction(() => document.activeElement?.closest('[role="menu"]'));
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.activeElement?.textContent === "Tags");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.activeElement?.textContent === "report");
  await settle('[data-nested].ds-popover');
  if (out) await page.screenshot({ path: join(out, "submenu-desktop-light.png") });
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => document.activeElement?.textContent === "Tags");
  await page.keyboard.press("Escape");

  await click("Danger dialog");
  await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
  await page.keyboard.down("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.up("Shift");
  await page.waitForFunction(() => document.activeElement?.textContent === "Delete");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector("output")?.textContent === "Kept");
  await page.waitForFunction(() => document.activeElement?.textContent === "Danger dialog");
  await click("Danger dialog");
  await page.locator('[role="alertdialog"] ::-p-aria([name="Delete"][role="button"])').click();
  await page.waitForFunction(() => document.querySelector("output")?.textContent === "Deleted");
  await click("Prompt");
  await page.waitForSelector(".ds-dialog input");
  await page.waitForFunction(() => document.activeElement === document.querySelector(".ds-dialog input"));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("output")?.textContent === "Q3 pricing review");

  await click("Display popover");
  await settle('.ds-popover[aria-label="Display"]');
  if (out) await page.screenshot({ path: join(out, "popover-desktop-light.png") });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ds-popover", { hidden: true });

  const more = await page.$('button[aria-label="More actions"]');
  await more!.hover();
  const start = performance.now();
  await page.waitForSelector(".ds-tooltip");
  assert.ok(performance.now() - start >= 400, "first tooltip waits for its hover delay");
  await page.locator('::-p-aria([name="Focus title search"][role="button"])').hover();
  const warm = performance.now();
  await page.waitForFunction(() => document.querySelector(".ds-tooltip .ds-kbd")?.textContent === "/");
  assert.ok(performance.now() - warm < 350, "warm tooltip switches without the first-open delay");
  await settle(".ds-tooltip");
  if (out) await page.screenshot({ path: join(out, "tooltip-desktop-light.png") });

  await click("Show undo toast");
  await settle(".ds-toast");
  assert.equal(await page.$$(".ds-toast-region").then(regions => regions.length), 1);
  if (out) await page.screenshot({ path: join(out, "toast-desktop-light.png") });
  await click("Undo");
  await page.waitForSelector(".ds-toast", { hidden: true });

  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  assert.equal(await page.$eval(".ds-skeleton", node => getComputedStyle(node).animationName), "late");
  assert.deepEqual(errors, []);
});
