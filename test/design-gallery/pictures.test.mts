import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { trackGallery } from "./coverage.mts";
import { openGallery } from "./browser.mts";
import { compare } from "./compare.mts";

const baselines = join(import.meta.dirname, "pictures");
const output = "test-results/gallery";

test("the gallery matches its Linux Chrome pictures in light and dark", async t => {
  const { browser, url } = await openGallery(t);
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.evaluateOnNewDocument(trackGallery);
  const pictures = new Map<string, Buffer>();
  for (const mode of ["light", "dark"]) {
    await page.setViewport({ width: 1120, height: 900, deviceScaleFactor: 1 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
    await page.goto(url);
    await page.waitForSelector(".gallery-columns");
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }" });
    await page.evaluate(async () => { await document.fonts.ready; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), mode);
    pictures.set(mode, Buffer.from(await page.screenshot({ fullPage: true })));
    await page.evaluate(() => window.recordGallery());
    await page.locator('::-p-aria([name="Dark artifact"][role="radio"])').click();
    const panel = await page.waitForSelector('.gallery-artifact[data-tone="dark"]');
    pictures.set(mode + "-dark-artifact", Buffer.from(await panel!.screenshot()));

    await page.setViewport({ width: 800, height: 480 });
    await page.evaluate(tone => {
      window.scrollTo(0, 0);
      document.body.classList.add("gallery-stage");
      document.body.dataset.tone = tone;
    }, mode);
    for (const [name, trigger, selector] of [
      ["menu", "Menu", '[role="menu"]'],
      ["radio", "Rich menu", '[role="menuitemradio"]'],
      ["submenu", "Filter menu", '[data-nested] [role="menuitemcheckbox"]'],
      ["inline", "Inline menu", ".gallery-inline [role=menu]"],
      ["popover", "Display popover", ".ds-popover"],
      ["dialog", "Dialog", ".ds-dialog"],
      ["alert", "Danger dialog", '[role="alertdialog"]'],
      ["native-dialog", "Native dialog", "dialog:modal"],
      ["native-popover", "Native popover", ":popover-open"],
      ["select", "Access", "select:open"],
      ["tooltip", "Focus title search", ".ds-tooltip"],
      ["toast", "Show undo toast", ".ds-toast"],
    ]) {
      await page.evaluate(label => {
        document.querySelector(".gallery-trigger")?.classList.remove("gallery-trigger");
        const target = label === "Access" ? document.querySelector("select")
          : [...document.querySelectorAll("button")].find(button => button.textContent === label);
        if (!target) throw new Error("Missing trigger " + label);
        target.classList.add("gallery-trigger");
      }, trigger);
      if (name === "tooltip") await page.hover(".gallery-trigger");
      else await page.click(".gallery-trigger");
      if (name === "submenu") {
        await page.waitForFunction(() => document.activeElement?.closest('[role="menu"]'));
        await page.keyboard.press("End");
        await page.keyboard.press("ArrowRight");
      }
      await page.waitForSelector(selector, { visible: true, timeout: 4000 });
      await page.waitForFunction(() => !document.querySelector("[data-starting-style]"));
      await page.evaluate(() => window.recordGallery());
      pictures.set(mode + "-" + name, Buffer.from(await page.screenshot()));
      if (name === "toast") break;
      await page.mouse.move(0, 0);
      await page.keyboard.press("Escape");
      if (name === "submenu") await page.keyboard.press("Escape");
      await page.waitForSelector(selector, { hidden: true, timeout: 4000 });
    }
    assert.deepEqual(await page.evaluate(() => window.recordGallery()), [], "Unpictured design components");
  }
  assert.deepEqual(errors, []);
  await compare(pictures, baselines, output);
});
