import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import config from "../../scripts/design/gallery-container.json" with { type: "json" };
import sharp from "sharp";

const update = process.env.UPDATE_GALLERY === "1";

// Compare decoded pixels, independent of the encoder. A size change leaves unmatched edges in pink.
export async function difference(expected: Buffer, actual: Buffer) {
  const decode = (image: Buffer) => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([decode(expected), decode(actual)]);
  if (a.info.width === b.info.width && a.info.height === b.info.height && a.data.equals(b.data)) return { changed: 0, max: 0 };
  const width = Math.max(a.info.width, b.info.width), height = Math.max(a.info.height, b.info.height);
  const data = Buffer.alloc(width * height * 3);
  let changed = 0, max = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    if (x < a.info.width && x < b.info.width && y < a.info.height && y < b.info.height) {
      const left = (y * a.info.width + x) * 3, right = (y * b.info.width + x) * 3;
      let delta = 0;
      for (let part = 0; part < 3; part++) delta = Math.max(delta, Math.abs(a.data[left + part] - b.data[right + part]));
      max = Math.max(max, delta);
      if (delta === 0) {
        data.fill(190 + Math.floor(b.data[right] / 4), i, i + 3);
        continue;
      }
    } else max = 255;
    changed++;
    data.writeUIntBE(0xff0066, i, 3);
  }
  return { changed, max, image: sharp(data, { raw: { width, height, channels: 3 } }).png() };
}

/** Compares pictures with the saved ones in `baselines`, or saves them with UPDATE_GALLERY=1. What differs goes to `output`.
 *  Every decoded RGB pixel must match exactly. */
export async function compare(pictures: Map<string, Buffer>, baselines: string, output: string) {
  assert.equal(process.platform, "linux", "Use Chrome on Linux to check or update gallery pictures. Other platforms render fonts differently.");
  if (update) {
    assert.equal(process.env.GALLERY_IMAGE, config.image, "Use bun run design:update to regenerate in the pinned image.");
    assert.equal(process.arch, "x64");
    assert.ok(process.env.E2E_CHROME?.includes(config.chrome.split("@")[1]), "Use the pinned Chrome via bun run design:update.");
  }
  await rm(output, { recursive: true, force: true });
  if (update) await mkdir(baselines, { recursive: true });
  const failures: string[] = [];
  let maxChanged = 0, maxChannel = 0, rawTotal = 0;
  for (const [mode, actual] of pictures) {
    const file = join(baselines, mode + ".webp");
    if (update) {
      await sharp(actual).webp({ lossless: true, effort: 6 }).toFile(file);
      continue;
    }
    const expected = await readFile(file).catch(() => undefined);
    if (!expected) { failures.push(`${mode} has no saved picture`); continue; }
    const diff = await difference(expected, actual);
    rawTotal += diff.changed;
    maxChanged = Math.max(maxChanged, diff.changed);
    maxChannel = Math.max(maxChannel, diff.max);
    if (!diff.image) continue;
    await mkdir(output, { recursive: true });
    await Promise.all([
      sharp(expected).png().toFile(join(output, mode + "-expected.png")),
      diff.image.toFile(join(output, mode + "-diff.png")),
    ]);
    failures.push(`${mode} ${diff.changed} changed pixels, max channel diff=${diff.max}/255`);
  }
  if (update) console.log(`[gallery] ${output}: ${pictures.size} pictures generated`);
  else console.log(`[gallery] ${output}: ${pictures.size} pictures checked, max changed pixels=${maxChanged}, max channel diff=${maxChannel}/255 (exact), raw differing pixels (suite total)=${rawTotal}`);
  if (failures.length) {
    await mkdir(output, { recursive: true });
    for (const [mode, actual] of pictures) await writeFile(join(output, mode + "-actual.png"), actual);
    assert.fail([...failures, `Inspect ${output}/ (CI artifact: gallery).`, "For intentional changes run: bun run design:update"].join("\n"));
  }
}
