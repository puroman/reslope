import { readFileSync } from "node:fs";
import sharp from "sharp";

/** The names that macOS has for the sizes of a picture, in pixels. */
const sizes = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

/** The app's icon for macOS, from the one drawing of the project. An .icns file is only a list of pictures, each with a name and its length. */
export async function macIcon(drawing) {
  // Apple's grid: a tile of 824 in a picture of 1024, a little less round than in the browser.
  const tile = await sharp(Buffer.from(readFileSync(drawing, "utf8").replace('rx="8"', 'rx="7.2"')), { density: 72 * 824 / 32 }).resize(824).png().toBuffer();
  const whole = await sharp(tile).extend({ top: 100, bottom: 100, left: 100, right: 100, background: "#0000" }).png().toBuffer();
  const part = (name, body) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  };
  return part("icns", Buffer.concat(await Promise.all(Object.entries(sizes).map(async ([name, size]) => part(name, await sharp(whole).resize(size).png().toBuffer())))));
}
