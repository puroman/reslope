import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/** What counts as the same: how many shades of 255 a color may be off, and how many pixels may be off by more. */
type Slack = { shades: number; pixels: number };
const update = process.env.UPDATE_GALLERY === "1";

// Compare decoded pixels, independent of the encoder. A size change leaves unmatched edges in pink.
async function difference(expected: Buffer, actual: Buffer, { shades, pixels }: Slack) {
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
      if ([0, 1, 2].every(part => Math.abs(a.data[left + part] - b.data[right + part]) <= shades)) {
        data.fill(190 + Math.floor(b.data[right] / 4), i, i + 3);
        continue;
      }
    }
    changed++;
    data.writeUIntBE(0xff0066, i, 3);
  }
  if (changed <= pixels) return;
  return { changed, image: sharp(data, { raw: { width, height, channels: 3 } }).png() };
}

/** Compares pictures with the saved ones in `baselines`, or saves them with UPDATE_GALLERY=1. What differs goes to `output`.
 *  Without `slack`, every pixel has to be the same. */
export async function compare(pictures: Map<string, Buffer>, baselines: string, output: string, slack: Slack = { shades: 0, pixels: 0 }) {
  assert.equal(process.platform, "linux", "Use Chrome on Linux to check or update gallery pictures. Other platforms render fonts differently.");
  await rm(output, { recursive: true, force: true });
  if (update) await mkdir(baselines, { recursive: true });
  const failures: string[] = [];
  for (const [mode, actual] of pictures) {
    const file = join(baselines, mode + ".webp");
    if (update) {
      await sharp(actual).webp({ lossless: true, effort: 6 }).toFile(file);
      continue;
    }
    const expected = await readFile(file).catch(() => undefined);
    if (!expected) { failures.push(`${mode} has no saved picture`); continue; }
    const diff = await difference(expected, actual, slack);
    if (!diff) continue;
    await mkdir(output, { recursive: true });
    await Promise.all([
      sharp(expected).png().toFile(join(output, mode + "-expected.png")),
      diff.image.toFile(join(output, mode + "-diff.png")),
    ]);
    failures.push(`${mode} changed by ${diff.changed} pixels`);
  }
  if (failures.length) {
    await mkdir(output, { recursive: true });
    for (const [mode, actual] of pictures) await writeFile(join(output, mode + "-actual.png"), actual);
  }
  assert.ok(!failures.length, `${failures.join(", ")}. Inspect ${output}/. Run bun run update:gallery only for an intentional change.`);
}
