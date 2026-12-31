import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { openGallery } from "./browser.mts";

const baselines = join(import.meta.dirname, "pictures");
const output = "test-results/gallery";
const update = process.env.UPDATE_GALLERY === "1";

// Compare decoded pixels, independent of the encoder. A size change leaves unmatched edges in pink.
async function difference(expected: Buffer, actual: Buffer) {
  const decode = (image: Buffer) => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([decode(expected), decode(actual)]);
  if (a.info.width === b.info.width && a.info.height === b.info.height && a.data.equals(b.data)) return;
  const width = Math.max(a.info.width, b.info.width), height = Math.max(a.info.height, b.info.height);
  const data = Buffer.alloc(width * height * 3);
  let changed = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    if (x < a.info.width && x < b.info.width && y < a.info.height && y < b.info.height) {
      const left = (y * a.info.width + x) * 3, right = (y * b.info.width + x) * 3;
      if (a.data.readUIntBE(left, 3) === b.data.readUIntBE(right, 3)) {
        data.fill(190 + Math.floor(b.data[right] / 4), i, i + 3);
        continue;
      }
    }
    changed++;
    data.writeUIntBE(0xff0066, i, 3);
  }
  return { changed, image: sharp(data, { raw: { width, height, channels: 3 } }).png() };
}

test("the gallery matches its Linux Chrome pictures in light and dark", async t => {
  assert.equal(process.platform, "linux", "Use Chrome on Linux to check or update gallery pictures. Other platforms render fonts differently.");
  const { browser, url } = await openGallery(t);
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.setViewport({ width: 1120, height: 900, deviceScaleFactor: 1 });
  await rm(output, { recursive: true, force: true });
  if (update) await mkdir(baselines, { recursive: true });
  const pictures = new Map<string, Buffer>();
  for (const mode of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
    await page.goto(url);
    await page.waitForSelector(".gallery-columns");
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }" });
    await page.evaluate(async () => { await document.fonts.ready; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), mode);
    pictures.set(mode, Buffer.from(await page.screenshot({ fullPage: true })));
  }
  assert.deepEqual(errors, []);
  const failures: string[] = [];
  for (const [mode, actual] of pictures) {
    const file = join(baselines, mode + ".webp");
    if (update) {
      await sharp(actual).webp({ lossless: true, effort: 6 }).toFile(file);
      continue;
    }
    const expected = await readFile(file);
    const diff = await difference(expected, actual);
    if (!diff) continue;
    await mkdir(output, { recursive: true });
    await Promise.all([
      sharp(expected).png().toFile(join(output, mode + "-expected.png")),
      diff.image.toFile(join(output, mode + "-diff.png")),
    ]);
    failures.push(`${mode} changed by ${diff.changed} pixels`);
  }
  if (failures.length) {
    for (const [mode, actual] of pictures) await writeFile(join(output, mode + "-actual.png"), actual);
  }
  assert.ok(!failures.length, `${failures.join(", ")}. Inspect ${output}/. Run bun run update:gallery only for an intentional change.`);
});
