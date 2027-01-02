/** Draws background.tiff from window.html, for both kinds of screens. On a Mac: `E2E_CHROME=<Chrome> bun apps/desktop/package/image/draw.mjs`. It is in git, because the signing runs nothing from npm. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { launch } from "puppeteer-core";

const here = name => join(import.meta.dirname, name), work = mkdtempSync(join(tmpdir(), "reslope-"));
const run = (command, ...values) => execFileSync(command, values, { stdio: ["ignore", "ignore", "inherit"] });
const browser = await launch({ executablePath: process.env.E2E_CHROME, args: ["--force-color-profile=srgb"] });
try {
  for (const scale of [1, 2]) {
    const page = await browser.newPage(), png = join(work, scale + ".png"), dots = String(72 * scale);
    // The window of layout.py shows all but the last points. How many those are depends on the title bar of the macOS version.
    await page.setViewport({ width: 680, height: 448, deviceScaleFactor: scale });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await page.goto(pathToFileURL(here("window.html")).href, { waitUntil: "networkidle0" });
    await page.screenshot({ path: png });
    run("sips", "-s", "dpiWidth", dots, "-s", "dpiHeight", dots, "-s", "format", "tiff", "-s", "formatOptions", "lzw", png, "--out", join(work, scale + ".tiff"));
  }
  run("tiffutil", "-cat", join(work, "1.tiff"), join(work, "2.tiff"), "-out", here("background.tiff"));
} finally {
  await browser.close();
  rmSync(work, { recursive: true });
}
